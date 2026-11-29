//! A warm agent per window. Starting an agent and opening an ACP session can take tens of
//! seconds (Codex refreshes its models over the network first), so the agent is started when
//! the assistant opens and stays running between messages. Each Glade conversation keeps its
//! own ACP session, so a follow-up sends only the new message. The agent works in the open
//! notes folder with its own tools; its permission requests go to the chat's approval card.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use agent_client_protocol::{schema::ProtocolVersion, v1::schema::*, ByteStreams, Client, UntypedMessage};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt};

use crate::assistant::{
    agent_command, normalize_update, prepare_directory, AssistantEvent, AssistantResult, BoundedReader, ProcessGroup, MAX_OUTPUT,
};
use crate::assistant_launch::{self, Provider};

/// An idle agent is stopped after this long; the next message starts it again.
const IDLE: Duration = Duration::from_secs(15 * 60);
/// A single turn may take this long before it is stopped.
const TURN_LIMIT: Duration = Duration::from_secs(600);

pub type Emit = Arc<dyn Fn(AssistantEvent) -> Result<(), String> + Send + Sync>;

pub struct Turn {
    /// The Glade conversation; each keeps its own ACP session while the host runs.
    pub conversation: String,
    /// Instructions and the whole transcript, for a conversation the agent has not seen.
    pub full: String,
    /// Only the newest message, for a conversation already in a session.
    pub next: String,
    pub emit: Emit,
    pub stop: watch::Receiver<bool>,
    pub reply: oneshot::Sender<Result<AssistantResult, String>>,
}

enum Command {
    Turn(Turn),
    Forget(String),
}

/// What a host was started with; a change in settings starts a new one.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct HostKey {
    pub provider: Provider,
    pub entry: PathBuf,
    pub model: String,
    /// The notes folder the agent works in; none for a window showing a single file.
    pub folder: Option<PathBuf>,
}

/// Permission requests waiting for the user, by request id: their session and where the answer goes.
type Waiting = Mutex<HashMap<String, (String, oneshot::Sender<Option<String>>)>>;

fn waiting() -> &'static Waiting {
    static WAITING: OnceLock<Waiting> = OnceLock::new();
    WAITING.get_or_init(Default::default)
}

/// Delivers the user's choice (an option id, or none to decline). False when nothing waits for it.
pub fn answer_permission(request: &str, option: Option<String>) -> bool {
    let entry = waiting().lock().ok().and_then(|mut waiting| waiting.remove(request));
    entry.is_some_and(|(_, sender)| sender.send(option).is_ok())
}

/// A turn that ended or stopped declines whatever it was still asking.
fn decline_waiting(session: &str) {
    if let Ok(mut waiting) = waiting().lock() {
        waiting.retain(|_, (owner, _)| owner != session);
    }
}

/// What the approval card shows: the tool call's title and kind, a short detail (a command or a
/// path), the files it touches, and the options the agent offers, in its order.
fn permission_card(id: &str, request: &serde_json::Value) -> String {
    let call = &request["toolCall"];
    let input = &call["rawInput"];
    let detail = ["command", "cmd", "file_path", "path", "notebook_path", "url"]
        .iter()
        .find_map(|key| match &input[*key] {
            serde_json::Value::String(text) => Some(text.clone()),
            serde_json::Value::Array(parts) => Some(parts.iter().filter_map(|p| p.as_str()).collect::<Vec<_>>().join(" ")),
            _ => None,
        })
        .map(|text| text.chars().take(500).collect::<String>());
    let locations: Vec<&str> = call["locations"].as_array().map(|all| all.iter().filter_map(|l| l["path"].as_str()).take(20).collect()).unwrap_or_default();
    let options: Vec<serde_json::Value> = request["options"].as_array().map(|all| all.iter().take(8).map(|o| serde_json::json!({ "id": o["optionId"], "name": o["name"], "kind": o["kind"] })).collect()).unwrap_or_default();
    serde_json::json!({
        "id": id,
        "title": call["title"].as_str().unwrap_or("The agent asks to use a tool").chars().take(300).collect::<String>(),
        "kind": call["kind"].as_str().unwrap_or("other"),
        "detail": detail,
        "locations": locations,
        "options": options,
    }).to_string()
}

struct Host {
    key: HostKey,
    commands: mpsc::UnboundedSender<Command>,
    alive: Arc<AtomicBool>,
    ready: Arc<AtomicBool>,
}

/// One warm agent per window.
#[derive(Default)]
pub struct AgentHosts(Mutex<HashMap<String, Host>>);

impl AgentHosts {
    /// Starts the window's agent unless the same one is already running. Returns whether it is ready.
    pub fn warm(&self, window: &str, key: HostKey) -> Result<bool, String> {
        let mut hosts = self.0.lock().map_err(|_| "Assistant state is unavailable")?;
        if let Some(host) = hosts.get(window) {
            if host.key == key && host.alive.load(Ordering::Relaxed) {
                return Ok(host.ready.load(Ordering::Relaxed));
            }
        }
        // Dropping the old sender ends that host once its running turns finish.
        hosts.insert(window.to_owned(), start(key)?);
        Ok(false)
    }

    /// Hands a turn to the window's agent, starting it if needed.
    pub fn send(&self, window: &str, key: HostKey, turn: Turn) -> Result<(), String> {
        let ready = self.warm(window, key)?;
        let _ = (turn.emit)(AssistantEvent::activity(if ready { "Thinking…".into() } else { format!("Starting {}…", self.provider(window).map_or("the agent", Provider::name)) }));
        let hosts = self.0.lock().map_err(|_| "Assistant state is unavailable")?;
        let host = hosts.get(window).ok_or("The assistant stopped unexpectedly")?;
        host.commands.send(Command::Turn(turn)).map_err(|_| "The assistant stopped unexpectedly".to_owned())
    }

    pub fn forget(&self, window: &str, conversation: String) {
        if let Ok(hosts) = self.0.lock() {
            if let Some(host) = hosts.get(window) {
                let _ = host.commands.send(Command::Forget(conversation));
            }
        }
    }

    pub fn stop_window(&self, window: &str) {
        if let Ok(mut hosts) = self.0.lock() {
            hosts.remove(window);
        }
    }

    fn provider(&self, window: &str) -> Option<Provider> {
        self.0.lock().ok()?.get(window).map(|h| h.key.provider)
    }
}

fn start(key: HostKey) -> Result<Host, String> {
    let (commands, receiver) = mpsc::unbounded_channel();
    let alive = Arc::new(AtomicBool::new(true));
    let ready = Arc::new(AtomicBool::new(false));
    let host = Host { key: key.clone(), commands, alive: alive.clone(), ready: ready.clone() };
    std::thread::Builder::new()
        .name("glade-agent".into())
        .spawn(move || {
            let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(runtime) => runtime,
                Err(_) => {
                    alive.store(false, Ordering::Relaxed);
                    return;
                }
            };
            let mut receiver = receiver;
            let error = runtime.block_on(tokio::task::LocalSet::new().run_until(serve(key, &mut receiver, ready))).err();
            alive.store(false, Ordering::Relaxed);
            // Turns that never reached the agent learn why.
            receiver.close();
            while let Ok(command) = receiver.try_recv() {
                if let Command::Turn(turn) = command {
                    let _ = turn.reply.send(Err(error.clone().unwrap_or_else(|| "The assistant stopped. Send the message again.".into())));
                }
            }
        })
        .map_err(|_| "Could not start the assistant".to_owned())?;
    Ok(host)
}

type Sinks = Arc<Mutex<HashMap<String, (Emit, Arc<AtomicUsize>)>>>;

async fn serve(key: HostKey, commands: &mut mpsc::UnboundedReceiver<Command>, ready: Arc<AtomicBool>) -> Result<(), String> {
    let HostKey { provider, entry, model, folder } = key;
    let directory = prepare_directory()?;
    let user_home = std::env::var_os("HOME").map(PathBuf::from);
    let launch = assistant_launch::launch(provider, entry, &directory.0, user_home.as_deref(), &model)?;
    let mode = launch.mode;
    let workspace = folder.clone().unwrap_or_else(|| directory.0.join("workspace"));
    let command = agent_command(&launch, &directory.0, Some(&workspace), true)?;
    let mut child = tokio::process::Command::from(command)
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| format!("Could not start {}. Check its installation.", provider.name()))?;
    let group = ProcessGroup(child.id());
    let stdin = child.stdin.take().ok_or("The agent's input pipe is unavailable")?;
    let stdout = child.stdout.take().ok_or("The agent's output pipe is unavailable")?;
    let transport = ByteStreams::new(stdin.compat_write(), BoundedReader { reader: stdout, line_bytes: 0 }.compat());

    // Updates are routed to the turn whose session they belong to.
    let sinks: Sinks = Arc::default();
    let updates = sinks.clone();
    let permissions = sinks.clone();
    let connection = Client.v1()
        .name("glade")
        .on_receive_notification(async move |notification: UntypedMessage, _| {
            if notification.method() != "session/update" {
                return Ok(());
            }
            let params = notification.params();
            let Some(session) = params["sessionId"].as_str() else { return Ok(()) };
            let sink = updates.lock().ok().and_then(|s| s.get(session).cloned());
            if let (Some((emit, size)), Some(event)) = (sink, normalize_update(&params["update"])) {
                if event.kind == "text" && size.fetch_add(event.text.len(), Ordering::Relaxed) + event.text.len() > MAX_OUTPUT {
                    return Ok(());
                }
                let _ = emit(event);
            }
            Ok(())
        }, agent_client_protocol::on_receive_notification!())
        .on_receive_request(async move |request: RequestPermissionRequest, responder, _| {
            // The user decides, on the chat's approval card. The answer arrives later, so the
            // response waits in its own task and other sessions keep streaming meanwhile.
            let session = request.session_id.0.to_string();
            let sink = permissions.lock().ok().and_then(|s| s.get(&session).cloned());
            let Some((emit, _)) = sink else {
                return responder.respond(RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled));
            };
            let id = uuid::Uuid::new_v4().to_string();
            let (sender, receiver) = oneshot::channel();
            if let Ok(mut waiting) = waiting().lock() {
                waiting.insert(id.clone(), (session, sender));
            }
            let card = permission_card(&id, &serde_json::to_value(&request).unwrap_or_default());
            if emit(AssistantEvent { kind: "permission", text: card }).is_err() {
                answer_permission(&id, None);
            }
            tokio::task::spawn_local(async move {
                let outcome = match receiver.await {
                    Ok(Some(option)) => RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(option)),
                    _ => RequestPermissionOutcome::Cancelled,
                };
                let _ = responder.respond(RequestPermissionResponse::new(outcome));
            });
            Ok(())
        }, agent_client_protocol::on_receive_request!())
        .connect_with(transport, async move |cx| {
            let hello = cx.send_request(InitializeRequest::new(ProtocolVersion::V1)
                .client_info(Implementation::new("glade", env!("CARGO_PKG_VERSION"))))
                .block_task().await?;
            if hello.protocol_version != ProtocolVersion::V1 {
                return Err(agent_client_protocol::Error::internal_error());
            }
            let open = {
                let cx = cx.clone();
                let workspace = workspace.clone();
                move || {
                    let cx = cx.clone();
                    let workspace = workspace.clone();
                    async move {
                        let session = cx.send_request(NewSessionRequest::new(workspace)).block_task().await?;
                        if let Some(mode) = mode {
                            let offered = session.modes.as_ref().is_some_and(|m| m.available_modes.iter().any(|m| m.id.0.as_ref() == mode));
                            if !offered {
                                return Err(agent_client_protocol::Error::internal_error());
                            }
                            cx.send_request(SetSessionModeRequest::new(session.session_id.clone(), mode)).block_task().await?;
                        }
                        Ok::<SessionId, agent_client_protocol::Error>(session.session_id)
                    }
                }
            };
            // A session is opened ahead of time, so the first message does not wait for it.
            let mut spare = Some(open().await?);
            ready.store(true, Ordering::Relaxed);
            let mut sessions: HashMap<String, SessionId> = HashMap::new();
            let running = Arc::new(AtomicUsize::new(0));
            loop {
                let command = tokio::select! {
                    command = commands.recv() => command,
                    _ = tokio::time::sleep(IDLE), if running.load(Ordering::Relaxed) == 0 => None,
                };
                let Some(command) = command else { break };
                let turn = match command {
                    Command::Forget(conversation) => {
                        sessions.remove(&conversation);
                        continue;
                    }
                    Command::Turn(turn) => turn,
                };
                let known = sessions.get(&turn.conversation).cloned();
                let session = match known.clone() {
                    Some(session) => session,
                    None => match spare.take() {
                        Some(session) => session,
                        None => match open().await {
                            Ok(session) => session,
                            Err(_) => {
                                let _ = turn.reply.send(Err(format!("{} could not open a session. Try again.", provider.name())));
                                continue;
                            }
                        },
                    },
                };
                sessions.insert(turn.conversation.clone(), session.clone());
                let text = if known.is_some() { turn.next } else { turn.full };
                if let Ok(mut sinks) = sinks.lock() {
                    sinks.insert(session.0.to_string(), (turn.emit.clone(), Arc::new(AtomicUsize::new(0))));
                }
                running.fetch_add(1, Ordering::Relaxed);
                let cx = cx.clone();
                let sinks = sinks.clone();
                let running = running.clone();
                let mut stop = turn.stop;
                let emit = turn.emit;
                let reply = turn.reply;
                tokio::task::spawn_local(async move {
                    let _ = emit(AssistantEvent::activity("Thinking…".into()));
                    let response = cx.send_request(PromptRequest::new(session.clone(), vec![text.into()])).block_task();
                    tokio::pin!(response);
                    let result = tokio::select! {
                        result = tokio::time::timeout(TURN_LIMIT, &mut response) => match result {
                            Ok(Ok(response)) => Ok(serde_json::to_value(response.stop_reason).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_else(|| "unknown".into())),
                            Ok(Err(error)) => Err(error.to_string()),
                            Err(_) => Err("timeout".into()),
                        },
                        _ = crate::assistant::wait_for_stop(&mut stop) => {
                            decline_waiting(session.0.as_ref());
                            let _ = cx.send_notification(CancelNotification::new(session.clone()));
                            // ACP may deliver final partial chunks before confirming cancellation.
                            let _ = tokio::time::timeout(Duration::from_secs(2), &mut response).await;
                            Ok("cancelled".into())
                        }
                    };
                    if let Ok(mut sinks) = sinks.lock() {
                        sinks.remove(session.0.as_ref());
                    }
                    decline_waiting(session.0.as_ref());
                    running.fetch_sub(1, Ordering::Relaxed);
                    let _ = reply.send(result.map(|stop_reason| AssistantResult { stop_reason }).map_err(|error| describe(provider, &error)));
                });
                // Keep a spare session ready for the next new conversation.
                if spare.is_none() && sessions.len() < 64 {
                    spare = open().await.ok();
                }
            }
            Ok(())
        });
    let result = connection.await;
    drop(group);
    let _ = child.kill().await;
    let _ = child.wait().await;
    drop(directory);
    result.map_err(|error| describe(provider, &error.to_string()))
}

fn describe(provider: Provider, error: &str) -> String {
    if error == "timeout" {
        format!("{} took too long to answer and was stopped.", provider.name())
    } else if error.to_lowercase().contains("auth") {
        format!("{} needs sign-in. Run {} in a terminal, then retry.", provider.name(), provider.login())
    } else {
        format!("{} disconnected or rejected the request. Check its sign-in and installation, then retry.", provider.name())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_card_shows_the_call_and_the_agents_own_options() {
        let request = serde_json::json!({
            "sessionId": "s",
            "toolCall": { "toolCallId": "t", "title": "Run rm old.md", "kind": "execute", "rawInput": { "command": ["rm", "old.md"] }, "locations": [{ "path": "/notes/old.md" }] },
            "options": [
                { "optionId": "allow", "name": "Allow", "kind": "allow_once" },
                { "optionId": "never", "name": "Reject", "kind": "reject_once" }
            ]
        });
        let card: serde_json::Value = serde_json::from_str(&permission_card("r1", &request)).unwrap();
        assert_eq!(card["title"], "Run rm old.md");
        assert_eq!(card["kind"], "execute");
        assert_eq!(card["detail"], "rm old.md");
        assert_eq!(card["locations"], serde_json::json!(["/notes/old.md"]));
        assert_eq!(card["options"][1], serde_json::json!({ "id": "never", "name": "Reject", "kind": "reject_once" }));
    }

    #[test]
    fn answers_reach_only_waiting_requests_and_ending_a_turn_declines() {
        let (sender, mut receiver) = oneshot::channel();
        waiting().lock().unwrap().insert("a".into(), ("session-a".into(), sender));
        assert!(answer_permission("a", Some("allow".into())));
        assert_eq!(receiver.try_recv().unwrap(), Some("allow".into()));
        assert!(!answer_permission("a", None));

        let (sender, mut receiver) = oneshot::channel::<Option<String>>();
        waiting().lock().unwrap().insert("b".into(), ("session-b".into(), sender));
        decline_waiting("session-b");
        assert!(receiver.try_recv().is_err());
        assert!(!answer_permission("b", Some("allow".into())));
    }
}
