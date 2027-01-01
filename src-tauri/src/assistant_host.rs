//! The warm agents of each window, one of each kind. Starting an agent and opening an ACP session can take tens of
//! seconds (Codex refreshes its models over the network first), so the agent is started when
//! the assistant opens and stays running between messages. Each Glade conversation keeps its
//! own ACP session, so a follow-up sends only the new message. A conversation can go on with
//! another agent, which is then the only one that still knows it. The agent works in the open
//! notes folder with its own tools; its permission requests go to the chat's approval card.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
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
    /// The session mode the user chose for this agent; the session switches to it before the prompt.
    pub mode: Option<String>,
}

/// The modes an agent offers (from its sessions), as the mode picker lists them.
pub type Modes = Arc<Mutex<Option<serde_json::Value>>>;

enum Command {
    Turn(Turn),
    Forget(String),
    Configure { id: String, value: String, reply: oneshot::Sender<Result<serde_json::Value, String>> },
}

/// What a host was started with; a change in settings starts a new one.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct HostKey {
    pub provider: Provider,
    pub entry: PathBuf,
    /// The model to start with; empty uses the agent's default. Glade leaves it empty, since the
    /// chat picks a model over ACP; only the live checks set it.
    pub model: String,
    /// The notes folder the agent works in; none for a window showing a single file.
    pub folder: Option<PathBuf>,
    /// The file a single-file window shows: the one file the agent may read and write through Glade.
    pub file: Option<PathBuf>,
    /// Stands for the account it was signed in with, from `assistant_agents::account_mark`. An agent
    /// starts with a copy of its sign-in, so it goes on with the old account until it is started again.
    pub account: u64,
}

/// The largest file an agent may write through Glade.
const MAX_WRITE: usize = 5 * 1024 * 1024;

/// Where an agent may read and write through Glade's file methods: inside the notes folder (no
/// hidden paths, no symlinks leading out), or the one file a single-file window shows.
pub(crate) fn allowed_path(folder: Option<&Path>, file: Option<&Path>, path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Glade needs an absolute path without ..".into());
    }
    if file.is_some_and(|file| file == path) {
        return Ok(path.to_path_buf());
    }
    let folder = folder.ok_or("Only the open file can be read or changed here")?;
    let base = folder.canonicalize().map_err(|_| "The notes folder is gone")?;
    let rel = path.strip_prefix(folder).or_else(|_| path.strip_prefix(&base)).map_err(|_| "That path is outside the notes folder")?;
    if rel.as_os_str().is_empty() || rel.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
        return Err("Glade does not read or change hidden files and folders".into());
    }
    let full = base.join(rel);
    // The nearest folder that exists must still be inside the notes folder once links are followed.
    let existing = full.ancestors().find(|p| p.exists()).ok_or("That path is outside the notes folder")?;
    if !existing.canonicalize().map_err(|_| "That path can't be checked")?.starts_with(&base) {
        return Err("That path leads outside the notes folder".into());
    }
    Ok(full)
}

/// A file's text as the agent should see it: an open editor's unsaved body under the file's
/// frontmatter from disk (editors hold only the body), or the file as it is on disk.
pub(crate) fn file_text(path: &Path, editor_body: Option<String>, line: Option<u32>, limit: Option<u32>) -> Result<String, String> {
    let disk = std::fs::read_to_string(path).map_err(|_| "That file can't be read as text")?;
    let text = match editor_body {
        Some(body) => {
            let prefix = disk.len() - crate::frontmatter::body_of(&disk).len();
            format!("{}{}", &disk[..prefix], body)
        }
        None => disk,
    };
    if line.is_none() && limit.is_none() {
        return Ok(text);
    }
    let start = line.unwrap_or(1).saturating_sub(1) as usize;
    let count = limit.map_or(usize::MAX, |l| l as usize);
    Ok(text.split_inclusive('\n').skip(start).take(count).collect())
}

/// Permission requests waiting for the user, by request id: who asked (a host and its session, since
/// two agents may use the same session id) and where the answer goes.
type Waiting = Mutex<HashMap<String, (String, oneshot::Sender<Option<String>>)>>;

fn waiting() -> &'static Waiting {
    static WAITING: OnceLock<Waiting> = OnceLock::new();
    WAITING.get_or_init(Default::default)
}

/// Delivers the frontend's answer to a waiting request: the user's choice for a permission (an
/// option id, or none to decline), or an open editor's text for a read. False when nothing waits.
pub fn answer_permission(request: &str, option: Option<String>) -> bool {
    let entry = waiting().lock().ok().and_then(|mut waiting| waiting.remove(request));
    entry.is_some_and(|(_, sender)| sender.send(option).is_ok())
}

fn asker(host: &str, session: &str) -> String {
    format!("{host}/{session}")
}

/// A turn that ended or stopped declines whatever it was still asking.
fn decline_waiting(asker: &str) {
    if let Ok(mut waiting) = waiting().lock() {
        waiting.retain(|_, (owner, _)| owner != asker);
    }
}

/// What the approval card shows: the tool call's title and kind, its detail (a command or a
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
        });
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
    error: Arc<Mutex<Option<String>>>,
    modes: Modes,
    options: Modes,
}

/// A window and one of its agents.
type HostId = (String, &'static str);

/// The warm agents of every window, and the options last chosen for each. An agent the chat
/// switched away from stays warm until it has been idle, so switching back does not wait.
#[derive(Default)]
pub struct AgentHosts(
    Mutex<HashMap<HostId, Host>>,
    Mutex<HashMap<HostId, Arc<Mutex<Vec<(String, String)>>>>>,
);

/// A short-lived session used only for discovery. Dropping its hosts stops the process.
pub async fn catalog(key: HostKey) -> Result<serde_json::Value, String> {
    let hosts = AgentHosts::default();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
    let provider = key.provider;
    hosts.warm("catalog", key)?;
    loop {
        let ready = {
            let all = hosts.0.lock().map_err(|_| "Assistant state is unavailable")?;
            let host = all.get(&("catalog".to_owned(), provider.id())).ok_or("The agent stopped while listing models")?;
            if !host.alive.load(Ordering::Relaxed) { return Err("The agent could not list its models. Check Settings → AI.".into()); }
            host.ready.load(Ordering::Relaxed)
        };
        if ready {
            return Ok(hosts.options("catalog", provider).unwrap_or_else(|| serde_json::json!([])));
        }
        if tokio::time::Instant::now() >= deadline { return Err("The agent took too long to list its models. Try again.".into()); }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

impl AgentHosts {
    /// Starts an agent for the window unless the same one is already running. Returns whether it is ready.
    pub fn warm(&self, window: &str, key: HostKey) -> Result<bool, String> {
        let mut hosts = self.0.lock().map_err(|_| "Assistant state is unavailable")?;
        // Agents that worked in the folder or file the window showed before.
        hosts.retain(|(owner, _), host| owner != window || (host.key.folder == key.folder && host.key.file == key.file));
        let id = (window.to_owned(), key.provider.id());
        if let Some(host) = hosts.get(&id) {
            if host.key == key && host.alive.load(Ordering::Relaxed) {
                return Ok(host.ready.load(Ordering::Relaxed));
            }
            if host.key == key {
                if let Some(error) = host.error.lock().ok().and_then(|mut error| error.take()) {
                    return Err(error);
                }
            }
        }
        // Dropping the old sender ends that host once its running turns finish.
        let choices = self.1.lock().map_err(|_| "Assistant state is unavailable")?
            .entry(id.clone()).or_default().clone();
        hosts.insert(id, start(key, choices)?);
        Ok(false)
    }

    /// Hands a turn to one of the window's agents, starting it if needed.
    pub fn send(&self, window: &str, key: HostKey, turn: Turn) -> Result<(), String> {
        let provider = key.provider;
        let ready = self.warm(window, key)?;
        let _ = (turn.emit)(AssistantEvent::activity(if ready { "Thinking…".into() } else { format!("Starting {}…", provider.name()) }));
        let hosts = self.0.lock().map_err(|_| "Assistant state is unavailable")?;
        // The others miss this turn. Without their session they get the whole conversation next time.
        for ((owner, other), host) in hosts.iter() {
            if owner == window && *other != provider.id() {
                let _ = host.commands.send(Command::Forget(turn.conversation.clone()));
            }
        }
        let host = hosts.get(&(window.to_owned(), provider.id())).ok_or("The assistant stopped unexpectedly")?;
        host.commands.send(Command::Turn(turn)).map_err(|_| "The assistant stopped unexpectedly".to_owned())
    }

    pub fn forget(&self, window: &str, conversation: String) {
        if let Ok(hosts) = self.0.lock() {
            for ((owner, _), host) in hosts.iter() {
                if owner == window {
                    let _ = host.commands.send(Command::Forget(conversation.clone()));
                }
            }
        }
    }

    pub fn stop_window(&self, window: &str) {
        if let Ok(mut hosts) = self.0.lock() {
            hosts.retain(|(owner, _), _| owner != window);
        }
    }

    /// The modes an agent of the window offers, once it has opened a session: `{ current, available }`.
    pub fn modes(&self, window: &str, provider: Provider) -> Option<serde_json::Value> {
        let hosts = self.0.lock().ok()?;
        let host = hosts.get(&(window.to_owned(), provider.id()))?;
        let modes = host.modes.lock().ok()?.clone();
        modes
    }

    pub fn options(&self, window: &str, provider: Provider) -> Option<serde_json::Value> {
        let hosts = self.0.lock().ok()?;
        let host = hosts.get(&(window.to_owned(), provider.id()))?;
        let options = host.options.lock().ok()?.clone();
        options
    }

    pub async fn configure(&self, window: &str, provider: Provider, id: String, value: String) -> Result<serde_json::Value, String> {
        let (reply, answer) = oneshot::channel();
        {
            let hosts = self.0.lock().map_err(|_| "Assistant state is unavailable")?;
            let host = hosts.get(&(window.to_owned(), provider.id())).ok_or("The agent is not ready yet")?;
            host.commands.send(Command::Configure { id, value, reply }).map_err(|_| "The assistant stopped unexpectedly")?;
        }
        answer.await.map_err(|_| "The assistant stopped unexpectedly".to_owned())?
    }
}

fn start(key: HostKey, preferred: Arc<Mutex<Vec<(String, String)>>>) -> Result<Host, String> {
    let (commands, receiver) = mpsc::unbounded_channel();
    let alive = Arc::new(AtomicBool::new(true));
    let ready = Arc::new(AtomicBool::new(false));
    let failure = Arc::new(Mutex::new(None));
    let modes: Modes = Arc::default();
    let options: Modes = Arc::default();
    let host = Host { key: key.clone(), commands, alive: alive.clone(), ready: ready.clone(), error: failure.clone(), modes: modes.clone(), options: options.clone() };
    std::thread::Builder::new()
        .name("glade-agent".into())
        .spawn(move || {
            let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(runtime) => runtime,
                Err(_) => {
                    if let Ok(mut failure) = failure.lock() { *failure = Some("Could not start the assistant runtime".into()); }
                    alive.store(false, Ordering::Relaxed);
                    return;
                }
            };
            let mut receiver = receiver;
            let error = runtime.block_on(tokio::task::LocalSet::new().run_until(serve(key, &mut receiver, ready, modes, options, preferred))).err();
            if let Ok(mut failure) = failure.lock() { *failure = error.clone(); }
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

/// Only expose the agent's model and reasoning selectors; unsupported choices remain untouched.
fn picker_options(options: &[SessionConfigOption]) -> serde_json::Value {
    let options = serde_json::to_value(options).unwrap_or_default();
    serde_json::Value::Array(options.as_array().into_iter().flatten().filter(|o| {
        o["type"] == "select" && matches!(o["category"].as_str(), Some("model" | "thought_level"))
    }).cloned().collect())
}

fn selected_options(options: &[SessionConfigOption]) -> Vec<(String, String)> {
    let mut choices: Vec<_> = picker_options(options).as_array().into_iter().flatten().filter_map(|o| {
        Some((o["category"] != "model", o["id"].as_str()?.to_owned(), o["currentValue"].as_str()?.to_owned()))
    }).collect();
    choices.sort_by_key(|(later, _, _)| *later);
    choices.into_iter().map(|(_, id, value)| (id, value)).collect()
}

async fn serve(key: HostKey, commands: &mut mpsc::UnboundedReceiver<Command>, ready: Arc<AtomicBool>, offered: Modes, options: Modes, remembered: Arc<Mutex<Vec<(String, String)>>>) -> Result<(), String> {
    let HostKey { provider, entry, model, folder, file, account: _ } = key;
    let host: Arc<str> = uuid::Uuid::new_v4().to_string().into();
    let (permission_host, read_host, turn_host) = (host.clone(), host.clone(), host);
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
    let reads = sinks.clone();
    let (read_folder, read_file) = (folder.clone(), file.clone());
    let (write_folder, write_file) = (folder.clone(), file.clone());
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
                waiting.insert(id.clone(), (asker(&permission_host, &session), sender));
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
        .on_receive_request(async move |request: ReadTextFileRequest, responder, _| {
            // An open editor may hold text not saved yet; the frontend answers with it, else disk.
            let path = match allowed_path(read_folder.as_deref(), read_file.as_deref(), &request.path) {
                Ok(path) => path,
                Err(error) => return responder.respond_with_error(agent_client_protocol::Error::invalid_params().data(error)),
            };
            let session = request.session_id.0.to_string();
            let sink = reads.lock().ok().and_then(|s| s.get(&session).cloned());
            let (line, limit) = (request.line, request.limit);
            let id = uuid::Uuid::new_v4().to_string();
            let (sender, receiver) = oneshot::channel();
            if let Ok(mut waiting) = waiting().lock() {
                waiting.insert(id.clone(), (asker(&read_host, &session), sender));
            }
            let asked = sink.is_some_and(|(emit, _)| emit(AssistantEvent { kind: "fs_read", text: serde_json::json!({ "id": id, "path": path }).to_string() }).is_ok());
            if !asked {
                answer_permission(&id, None);
            }
            tokio::task::spawn_local(async move {
                let body = tokio::time::timeout(Duration::from_secs(3), receiver).await.ok().and_then(Result::ok).flatten();
                let _ = match file_text(&path, body, line, limit) {
                    Ok(content) => responder.respond(ReadTextFileResponse::new(content)),
                    Err(error) => responder.respond_with_error(agent_client_protocol::Error::invalid_params().data(error)),
                };
            });
            Ok(())
        }, agent_client_protocol::on_receive_request!())
        .on_receive_request(async move |request: WriteTextFileRequest, responder, _| {
            // A plain write, as an agent writing to disk itself would make: the watcher reloads
            // open editors, and the turn's checkpoint counts it as the agent's change.
            let path = match allowed_path(write_folder.as_deref(), write_file.as_deref(), &request.path) {
                Ok(path) if request.content.len() <= MAX_WRITE => path,
                Ok(_) => return responder.respond_with_error(agent_client_protocol::Error::invalid_params().data("That text is too large to write")),
                Err(error) => return responder.respond_with_error(agent_client_protocol::Error::invalid_params().data(error)),
            };
            let written = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&path, &request.content));
            match written {
                Ok(()) => responder.respond(WriteTextFileResponse::new()),
                Err(error) => responder.respond_with_error(agent_client_protocol::Error::internal_error().data(error.to_string())),
            }
        }, agent_client_protocol::on_receive_request!())
        .connect_with(transport, async move |cx| {
            // Reads and writes through Glade: agents that use them see unsaved text and
            // stay inside the notes folder.
            let capabilities = ClientCapabilities::new().fs(FileSystemCapabilities::new().read_text_file(true).write_text_file(true));
            let hello = cx.send_request(InitializeRequest::new(ProtocolVersion::V1)
                .client_capabilities(capabilities)
                .client_info(Implementation::new("glade", env!("CARGO_PKG_VERSION"))))
                .block_task().await?;
            if hello.protocol_version != ProtocolVersion::V1 {
                return Err(agent_client_protocol::Error::internal_error());
            }
            let open = {
                let cx = cx.clone();
                let workspace = workspace.clone();
                let offered = offered.clone();
                move || {
                    let cx = cx.clone();
                    let workspace = workspace.clone();
                    let offered = offered.clone();
                    async move {
                        let session = cx.send_request(NewSessionRequest::new(workspace)).block_task().await?;
                        let mut current = session.modes.as_ref().map(|m| m.current_mode_id.0.to_string());
                        if let Some(mode) = mode {
                            let has = session.modes.as_ref().is_some_and(|m| m.available_modes.iter().any(|m| m.id.0.as_ref() == mode));
                            if !has {
                                return Err(agent_client_protocol::Error::internal_error());
                            }
                            cx.send_request(SetSessionModeRequest::new(session.session_id.clone(), mode)).block_task().await?;
                            current = Some(mode.to_owned());
                        }
                        // What the mode picker offers: the agent's own modes and names.
                        if let Some(modes) = &session.modes {
                            let available: Vec<serde_json::Value> = modes.available_modes.iter().map(|m| serde_json::json!({ "id": m.id.0.to_string(), "name": m.name, "description": m.description })).collect();
                            if let Ok(mut offered) = offered.lock() {
                                // Opening a spare must not replace the active conversation's mode.
                                let shown = offered.as_ref().map(|o| o["current"].clone()).unwrap_or_else(|| serde_json::json!(current));
                                *offered = Some(serde_json::json!({ "current": shown, "available": available }));
                            }
                        }
                        Ok::<(SessionId, Option<String>, Vec<SessionConfigOption>), agent_client_protocol::Error>((session.session_id, current, session.config_options.unwrap_or_default()))
                    }
                }
            };
            // A session is opened ahead of time, so the first message does not wait for it.
            let mut spare = Some(open().await?);
            let mut preferred = remembered.lock().map(|choices| choices.clone()).unwrap_or_default();
            if let Some((session, _, initial)) = &mut spare {
                for (id, value) in &preferred {
                    if selected_options(initial).iter().any(|(current_id, current)| current_id == id && current == value) { continue; }
                    *initial = cx.send_request(SetSessionConfigOptionRequest::new(session.clone(), id.clone(), SessionConfigOptionValue::value_id(value.clone())))
                        .block_task().await?.config_options;
                }
                if let Ok(mut shared) = options.lock() { *shared = Some(picker_options(initial)); }
            }
            ready.store(true, Ordering::Relaxed);
            let mut sessions: HashMap<String, SessionId> = HashMap::new();
            // Each session's mode, so a turn switches only when the user chose another one.
            let mut session_modes: HashMap<String, Option<String>> = HashMap::new();
            let mut session_options: HashMap<String, Vec<SessionConfigOption>> = HashMap::new();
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
                    Command::Configure { id, value, reply } => {
                        if running.load(Ordering::Relaxed) != 0 {
                            let _ = reply.send(Err("Wait for the current response to finish before changing the model.".into()));
                            continue;
                        }
                        if spare.is_none() { spare = open().await.ok(); }
                        let Some((session, _, config)) = spare.as_mut() else {
                            let _ = reply.send(Err("The agent could not open a session.".into()));
                            continue;
                        };
                        // Reject values not advertised by the agent, including grouped selections.
                        let advertised = picker_options(config);
                        let valid = advertised.as_array().into_iter().flatten().any(|option| {
                            option["id"] == id && option["options"].as_array().into_iter().flatten().any(|item| {
                                item["value"] == value || item["options"].as_array().into_iter().flatten().any(|nested| nested["value"] == value)
                            })
                        });
                        if !valid {
                            let _ = reply.send(Err("That option is no longer offered by the agent.".into()));
                            continue;
                        }
                        let result = cx.send_request(SetSessionConfigOptionRequest::new(session.clone(), id.clone(), SessionConfigOptionValue::value_id(value.clone()))).block_task().await;
                        match result {
                            Ok(result) => {
                                *config = result.config_options;
                                preferred = selected_options(config);
                                if let Ok(mut saved) = remembered.lock() { *saved = preferred.clone(); }
                                let shown = picker_options(config);
                                if let Ok(mut shared) = options.lock() { *shared = Some(shown.clone()); }
                                let _ = reply.send(Ok(shown));
                            }
                            Err(error) => { let _ = reply.send(Err(format!("Could not change the agent option: {error}"))); }
                        }
                        continue;
                    }
                    Command::Turn(turn) => turn,
                };
                let known = sessions.get(&turn.conversation).cloned();
                let session = match known.clone() {
                    Some(session) => session,
                    None => match spare.take() {
                        Some((session, current, config)) => { session_modes.insert(session.0.to_string(), current); session_options.insert(session.0.to_string(), config); session }
                        None => match open().await {
                            Ok((session, current, config)) => { session_modes.insert(session.0.to_string(), current); session_options.insert(session.0.to_string(), config); session }
                            Err(_) => {
                                let _ = turn.reply.send(Err(format!("{} could not open a session. Try again.", provider.name())));
                                continue;
                            }
                        },
                    },
                };
                sessions.insert(turn.conversation.clone(), session.clone());
                let mut config = session_options.get(session.0.as_ref()).cloned().unwrap_or_default();
                let mut config_error = None;
                for (id, value) in &preferred {
                    if selected_options(&config).iter().any(|(current_id, current)| current_id == id && current == value) { continue; }
                    match cx.send_request(SetSessionConfigOptionRequest::new(session.clone(), id.clone(), SessionConfigOptionValue::value_id(value.clone()))).block_task().await {
                        Ok(result) => config = result.config_options,
                        Err(error) => { config_error = Some(error.to_string()); break; }
                    }
                }
                session_options.insert(session.0.to_string(), config);
                if let Some(error) = config_error {
                    let _ = turn.reply.send(Err(format!("Could not apply the selected agent options: {error}")));
                    continue;
                }
                // The mode the user picked, if the agent offers it and the session isn't in it yet.
                if let Some(wanted) = turn.mode.clone() {
                    let offers = offered.lock().ok().and_then(|o| o.clone()).is_some_and(|o| o["available"].as_array().is_some_and(|all| all.iter().any(|m| m["id"] == wanted.as_str())));
                    let current = session_modes.get(session.0.as_ref()).cloned().flatten();
                    if offers && current.as_deref() != Some(wanted.as_str())
                        && cx.send_request(SetSessionModeRequest::new(session.clone(), wanted.clone())).block_task().await.is_ok()
                    {
                        session_modes.insert(session.0.to_string(), Some(wanted.clone()));
                    }
                }
                // This also handles returning to an existing session without choosing a new mode.
                if let Ok(mut offered) = offered.lock() {
                    if let Some(offered) = offered.as_mut() {
                        offered["current"] = session_modes.get(session.0.as_ref()).cloned().flatten().into();
                    }
                }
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
                let asker = asker(&turn_host, session.0.as_ref());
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
                            decline_waiting(&asker);
                            let _ = cx.send_notification(CancelNotification::new(session.clone()));
                            // ACP may deliver final partial chunks before confirming cancellation.
                            let _ = tokio::time::timeout(Duration::from_secs(2), &mut response).await;
                            Ok("cancelled".into())
                        }
                    };
                    if let Ok(mut sinks) = sinks.lock() {
                        sinks.remove(session.0.as_ref());
                    }
                    decline_waiting(&asker);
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
    fn permission_card_preserves_the_end_of_a_long_command_for_review() {
        let command = format!("printf '{}' > note.md; rm other.md", "x".repeat(600));
        let request = serde_json::json!({ "toolCall": { "kind": "execute", "rawInput": { "command": command } } });
        let card: serde_json::Value = serde_json::from_str(&permission_card("long", &request)).unwrap();
        assert_eq!(card["detail"], command);
    }

    #[test]
    fn agents_read_and_write_only_inside_the_notes_folder() {
        let dir = tempfile::tempdir().unwrap();
        let notes = dir.path().join("notes");
        std::fs::create_dir_all(notes.join("sub")).unwrap();
        std::fs::write(dir.path().join("secret.md"), "x").unwrap();
        let ok = |path: &Path| allowed_path(Some(&notes), None, path);
        assert_eq!(ok(&notes.join("sub/plan.md")).unwrap(), notes.canonicalize().unwrap().join("sub/plan.md"));
        assert!(ok(&notes.join("new/deep/idea.md")).is_ok(), "new files in new folders are fine");
        for bad in [dir.path().join("secret.md"), notes.join("../secret.md"), notes.join(".obsidian/app.json"), notes.join("sub/.hidden.md"), PathBuf::from("relative.md"), notes.clone()] {
            assert!(ok(&bad).is_err(), "{}", bad.display());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path(), notes.join("out")).unwrap();
            assert!(ok(&notes.join("out/secret.md")).is_err(), "a link out of the folder");
        }
        // A single-file window: only that file.
        let loose = dir.path().join("secret.md");
        assert!(allowed_path(None, Some(&loose), &loose).is_ok());
        assert!(allowed_path(None, Some(&loose), &dir.path().join("other.md")).is_err());
    }

    #[test]
    fn reads_combine_the_frontmatter_on_disk_with_an_editors_unsaved_body() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("plan.md");
        std::fs::write(&note, "---\ntags: [work]\n---\n# Plan\n\nsaved\n").unwrap();
        assert_eq!(file_text(&note, None, None, None).unwrap(), "---\ntags: [work]\n---\n# Plan\n\nsaved\n");
        assert_eq!(file_text(&note, Some("# Plan\n\nunsaved\n".into()), None, None).unwrap(), "---\ntags: [work]\n---\n# Plan\n\nunsaved\n");
        assert_eq!(file_text(&note, None, Some(4), Some(2)).unwrap(), "# Plan\n\n");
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
