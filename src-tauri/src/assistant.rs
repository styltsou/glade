//! A private ACP connection per turn. Glade supplies the transcript and owns edits.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use agent_client_protocol::{
    schema::ProtocolVersion, v1::schema::*, ByteStreams, Client,
};
#[cfg(test)]
use agent_client_protocol::UntypedMessage;
use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, Emitter, Manager};
use tokio::{
    io::{AsyncRead, ReadBuf},
    sync::watch,
};
use tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt};

use crate::{
    assistant_agents, assistant_auth,
    assistant_host::{self, AgentHosts},
    assistant_launch::{self, Launch, Provider},
    assistant_registry,
    config,
    workspace::Workspaces,
};

const MAX_INPUT: usize = 320_000;
pub(crate) const MAX_OUTPUT: usize = 256_000;
const MAX_FRAME: usize = 2 * 1024 * 1024;

type RunKey = (String, String);
type RunMap = Arc<Mutex<HashMap<RunKey, watch::Sender<bool>>>>;

#[derive(Default)]
pub struct AssistantRuns(RunMap);

impl AssistantRuns {
    pub fn stop_window(&self, label: &str) {
        if let Ok(runs) = self.0.lock() {
            for ((window, _), stop) in runs.iter() {
                if window == label {
                    let _ = stop.send(true);
                }
            }
        }
    }
}

#[derive(Clone, Serialize)]
pub struct AssistantEvent {
    pub(crate) kind: &'static str,
    pub(crate) text: String,
}

impl AssistantEvent {
    pub(crate) fn activity(text: String) -> Self {
        Self { kind: "activity", text }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantResult {
    pub(crate) stop_reason: String,
}

#[derive(Serialize)]
pub struct AssistantStatus {
    agent: Provider,
    /// This platform has the sandbox the assistant needs.
    supported: bool,
    available: bool,
    executable: Option<String>,
    reason: Option<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct AssistantConfig {
    /// The agent a new chat starts with: the one last picked in a chat. Chats keep their own.
    pub agent: Provider,
}

#[tauri::command]
pub fn assistant_get_config() -> Result<AssistantConfig, String> {
    let path = config::get_config_dir()
        .map_err(|_| "Could not locate settings")?
        .join("assistant.json");
    if !path.exists() {
        return Ok(AssistantConfig::default());
    }
    let data = std::fs::read(path).map_err(|_| "Could not read AI settings")?;
    parse_assistant_config(&data)
}

/// What older versions also saved here, such as a model or a runtime path, is ignored.
fn parse_assistant_config(data: &[u8]) -> Result<AssistantConfig, String> {
    serde_json::from_slice(data).map_err(|_| "AI settings could not be parsed".into())
}

/// Changes the saved settings, one change at a time: windows share them.
fn change_config(change: impl FnOnce(&mut AssistantConfig)) -> Result<(), String> {
    static CHANGING: Mutex<()> = Mutex::new(());
    let _one = CHANGING.lock().map_err(|_| "Could not save AI settings")?;
    let mut settings = assistant_get_config()?;
    change(&mut settings);
    let path = config::get_config_dir()
        .map_err(|_| "Could not locate settings")?
        .join("assistant.json");
    std::fs::write(
        path,
        serde_json::to_vec_pretty(&settings).map_err(|_| "Could not encode AI settings")?,
    )
    .map_err(|_| "Could not save AI settings".into())
}

/// New chats start with this agent.
#[tauri::command]
pub fn assistant_set_default_agent(agent: Provider) -> Result<(), String> {
    change_config(|settings| settings.agent = agent)
}

/// The entry Glade would start for an agent.
fn entry(agent: Provider, root: Option<&Path>) -> Option<PathBuf> {
    assistant_launch::locate(agent, root)
}

/// Async so the first lookup, which may wait on the login shell's PATH, stays off the main thread.
#[tauri::command]
pub async fn assistant_status(window: tauri::Window, agent: Provider) -> Result<AssistantStatus, String> {
    let root = window.state::<Workspaces>().root(window.label());
    tauri::async_runtime::spawn_blocking(move || status_for(agent, root.as_deref()))
        .await
        .map_err(|_| "Could not check the assistant".to_owned())
}

fn status_for(agent: Provider, root: Option<&Path>) -> AssistantStatus {
    let path = entry(agent, root);
    // Agents bring their own safety boundary (their sandbox and permission modes) on every platform.
    let reason = if path.is_none() {
        Some(format!("{} is not set up yet. Open Settings → AI.", agent.name()))
    } else {
        None
    };
    AssistantStatus {
        agent,
        supported: true,
        available: reason.is_none(),
        executable: path.map(|p| p.to_string_lossy().into_owned()),
        reason,
    }
}

/// Installed coding-agent CLIs, their sign-in state and whether Glade can run them.
#[tauri::command]
pub async fn assistant_agents(window: tauri::Window) -> Result<Vec<assistant_agents::AgentInfo>, String> {
    let root = window.state::<Workspaces>().root(window.label());
    tauri::async_runtime::spawn_blocking(move || {
        assistant_agents::detect(&|provider| entry(provider, root.as_deref()))
    })
    .await
    .map_err(|_| "Could not look for installed agents".to_owned())
}

#[derive(Serialize)]
pub struct AssistantAttachment {
    name: String,
    content: String,
}

#[tauri::command]
pub async fn assistant_pick_files(
    app: tauri::AppHandle,
) -> Result<Vec<AssistantAttachment>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let files = app
            .dialog()
            .file()
            .set_title("Attach text files")
            .add_filter(
                "Text and source files",
                &[
                    "md", "txt", "json", "csv", "ts", "tsx", "js", "py", "rs", "toml", "yaml",
                    "yml",
                ],
            )
            .blocking_pick_files()
            .unwrap_or_default();
        if files.len() > 8 {
            return Err("Attach at most eight files at a time".into());
        }
        files
            .into_iter()
            .map(|file| {
                let path = file
                    .into_path()
                    .map_err(|_| "This file path is not supported")?;
                if std::fs::metadata(&path)
                    .map_err(|_| "Could not read the selected file")?
                    .len()
                    > 128_000
                {
                    return Err("Attachments must be smaller than 128 KB".into());
                }
                let content =
                    std::fs::read_to_string(&path).map_err(|_| "Choose a UTF-8 text file")?;
                if content.contains('\0') {
                    return Err("Binary files cannot be attached yet".into());
                }
                Ok(AssistantAttachment {
                    name: path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    content,
                })
            })
            .collect()
    })
    .await
    .map_err(|_| "The file picker stopped unexpectedly".to_owned())?
}

#[tauri::command]
pub fn assistant_stop(
    window: tauri::Window,
    runs: tauri::State<'_, AssistantRuns>,
    id: String,
) -> Result<(), String> {
    let map = runs
        .0
        .lock()
        .map_err(|_| "Assistant state is unavailable")?;
    if let Some(stop) = map.get(&(window.label().to_owned(), id)) {
        let _ = stop.send(true);
    }
    Ok(())
}

#[tauri::command]
pub async fn assistant_prompt(
    window: tauri::Window,
    runs: tauri::State<'_, AssistantRuns>,
    hosts: tauri::State<'_, AgentHosts>,
    agent: Provider,
    id: String,
    conversation: String,
    prompt: String,
    next: String,
    mode: Option<String>,
    on_event: Channel<AssistantEvent>,
) -> Result<AssistantResult, String> {
    if uuid::Uuid::parse_str(&id).is_err() || prompt.trim().is_empty() || prompt.len() > MAX_INPUT || next.len() > MAX_INPUT || conversation.len() > 64 {
        return Err("The assistant request is empty or too large. Start a new chat or remove an attachment.".into());
    }
    if window
        .state::<Workspaces>()
        .target(window.label())
        .is_none()
    {
        return Err("Open a note or folder before using the assistant.".into());
    }
    let root = window.state::<Workspaces>().root(window.label());
    let status = status_for(agent, root.as_deref());
    if let Some(reason) = status.reason {
        return Err(reason);
    }
    let path = entry(agent, root.as_deref()).ok_or("The assistant's agent was not found")?;
    let key = (window.label().to_owned(), id);
    let (stop, receiver) = watch::channel(false);
    {
        let mut map = runs
            .0
            .lock()
            .map_err(|_| "Assistant state is unavailable")?;
        if map.contains_key(&key)
            || map
                .keys()
                .filter(|(label, _)| label == window.label())
                .count()
                >= 2
        {
            return Err(
                "An assistant request is already running. Stop it before starting another.".into(),
            );
        }
        map.insert(key.clone(), stop);
    }
    let _guard = RunGuard {
        runs: runs.0.clone(),
        key,
    };
    let (reply, answer) = tokio::sync::oneshot::channel();
    let emit: assistant_host::Emit = Arc::new(move |event| on_event.send(event).map_err(|_| "Assistant view closed".to_owned()));
    let next = if next.trim().is_empty() { prompt.clone() } else { next };
    let account = account_mark(agent).await;
    hosts.send(
        window.label(),
        assistant_host::HostKey { provider: agent, entry: path, model: String::new(), folder: agent_folder(&window), file: open_file(&window), account },
        assistant_host::Turn { conversation, full: prompt, next, emit, stop: receiver, reply, mode: mode.filter(|m| !m.is_empty() && m.len() <= 64) },
    )?;
    answer.await.map_err(|_| "The assistant stopped unexpectedly".to_owned())?
}

/// Starts an agent ahead of the first message, so it is ready when one is sent.
#[tauri::command]
pub async fn assistant_warm(window: tauri::Window, hosts: tauri::State<'_, AgentHosts>, agent: Provider) -> Result<bool, String> {
    let root = window.state::<Workspaces>().root(window.label());
    let path = tauri::async_runtime::spawn_blocking(move || entry(agent, root.as_deref()))
        .await
        .map_err(|_| "Could not check the assistant".to_owned())?;
    let Some(path) = path else { return Ok(false) };
    let account = account_mark(agent).await;
    hosts.warm(window.label(), assistant_host::HostKey { provider: agent, entry: path, model: String::new(), folder: agent_folder(&window), file: open_file(&window), account })
}

/// Which account an agent is signed in with now, read off the main thread.
async fn account_mark(agent: Provider) -> u64 {
    tauri::async_runtime::spawn_blocking(move || assistant_agents::account_mark(agent.id())).await.unwrap_or_default()
}

/// Where the agent works: the open notes folder, which its own tools read and change. A window
/// showing a single file has no folder to give, so the agent gets an empty one of its own.
fn agent_folder(window: &tauri::Window) -> Option<PathBuf> {
    match window.state::<Workspaces>().target(window.label())? {
        crate::workspace::Target::Folder(folder) => Some(folder),
        crate::workspace::Target::File(_) => None,
    }
}

/// The modes an agent offers in this window (`{ current, available: [{ id, name, description }] }`),
/// once it has opened a session; none before that, or for an agent without modes.
#[tauri::command]
pub fn assistant_modes(window: tauri::Window, hosts: tauri::State<'_, AgentHosts>, agent: Provider) -> Option<serde_json::Value> {
    hosts.modes(window.label(), agent)
}

/// Model and reasoning selectors advertised by the agent for its session.
#[tauri::command]
pub fn assistant_session_options(window: tauri::Window, hosts: tauri::State<'_, AgentHosts>, agent: Provider) -> Option<serde_json::Value> {
    hosts.options(window.label(), agent)
}

/// Discover a ready agent's advertised models without changing the active agent or sending a prompt.
#[tauri::command]
pub async fn assistant_agent_options(window: tauri::Window, provider: Provider) -> Result<serde_json::Value, String> {
    let root = window.state::<Workspaces>().root(window.label());
    let entry = entry(provider, root.as_deref())
        .ok_or("This agent is not set up yet")?;
    let account = account_mark(provider).await;
    assistant_host::catalog(assistant_host::HostKey { provider, entry, model: String::new(), folder: agent_folder(&window), file: open_file(&window), account }).await
}

/// Change an advertised option on a ready session, and use it for subsequent turns.
#[tauri::command]
pub async fn assistant_set_session_option(window: tauri::Window, hosts: tauri::State<'_, AgentHosts>, agent: Provider, id: String, value: String) -> Result<serde_json::Value, String> {
    if id.is_empty() || id.len() > 128 || value.is_empty() || value.len() > 256 {
        return Err("Invalid agent option.".into());
    }
    hosts.configure(window.label(), agent, id, value).await
}

/// The file a single-file window shows, which the agent may read and write through Glade.
fn open_file(window: &tauri::Window) -> Option<PathBuf> {
    match window.state::<Workspaces>().target(window.label())? {
        crate::workspace::Target::File(file) => Some(file),
        crate::workspace::Target::Folder(_) => None,
    }
}

/// An open editor's text for a file the agent reads (its body, without frontmatter), or none to
/// read it from disk. Returns false when the read no longer waits.
#[tauri::command]
pub fn assistant_fs_reply(request: String, content: Option<String>) -> bool {
    assistant_host::answer_permission(&request, content)
}

/// The user's answer to an agent's permission request: one of the options it offered, or none
/// to decline. Returns false when the request is no longer waiting (the turn ended or was stopped).
#[tauri::command]
pub fn assistant_permission(request: String, option: Option<String>) -> bool {
    assistant_host::answer_permission(&request, option)
}

/// A conversation was cleared; its agent session is no longer needed.
#[tauri::command]
pub fn assistant_forget(window: tauri::Window, hosts: tauri::State<'_, AgentHosts>, conversation: String) {
    hosts.forget(window.label(), conversation);
}

struct RunGuard {
    runs: RunMap,
    key: RunKey,
}
impl Drop for RunGuard {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(&self.key);
        }
    }
}

pub(crate) struct RunDirectory(pub(crate) PathBuf);
impl Drop for RunDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(crate) fn prepare_directory() -> Result<RunDirectory, String> {
    let root = config::get_config_dir()
        .map_err(|_| "Could not locate Glade's app data")?
        .join("assistant-runtime")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root)
        .map_err(|_| "Could not create the private assistant directory")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| "Could not protect the assistant directory")?;
    }
    let directory = RunDirectory(root);
    std::fs::create_dir(directory.0.join("workspace"))
        .map_err(|_| "Could not create the assistant workspace")?;
    Ok(directory)
}

pub(crate) struct ProcessGroup(pub(crate) Option<u32>);
impl Drop for ProcessGroup {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(id) = self.0 {
            // SAFETY: the child was put in its own process group at spawn.
            // Signal the group so adapter-owned app-server children cannot survive Stop.
            unsafe {
                libc::kill(-(id as i32), libc::SIGKILL);
            }
        }
    }
}

/// One message to an agent of its own. The app itself uses the warm agents in `assistant_host`.
#[cfg(test)]
async fn run_agent(
    provider: Provider,
    entry: PathBuf,
    model: &str,
    prompt: String,
    stop: watch::Receiver<bool>,
    emit: impl Fn(AssistantEvent) -> Result<(), String> + Clone + Send + Sync + 'static,
) -> Result<AssistantResult, String> {
    let directory = prepare_directory()?;
    let user_home = std::env::var_os("HOME").map(PathBuf::from);
    let launch = assistant_launch::launch(provider, entry, &directory.0, user_home.as_deref(), model)?;
    run_agent_in(launch, prompt, stop, emit, directory).await
}

/// Environment variables that only make sense inside the sandbox's private home.
const SANDBOX_ONLY_ENV: [&str; 1] = ["CODEX_HOME"];

/// The agent's process, working in `folder` (else an empty folder of its own). Chat runs get a
/// private home for Codex, Claude and OpenCode; Antigravity and sign-in use the person's own
/// environment so its profile and keyring-backed credentials remain available.
pub(crate) fn agent_command(launch: &Launch, home: &Path, folder: Option<&Path>, private_home: bool) -> Result<std::process::Command, String> {
    let mut command = std::process::Command::new(&launch.program);
    command
        .args(&launch.args)
        .current_dir(folder.map(Path::to_path_buf).unwrap_or_else(|| home.join("workspace")))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    // Antigravity stores its active identity in the OS keyring and its own profile.
    // Use the user profile so agy can find both; its settings and plugins also apply.
    if !private_home || launch.provider == Provider::Antigravity {
        command.envs(launch.env.iter().filter(|(key, _)| !SANDBOX_ONLY_ENV.contains(key)).cloned());
        return Ok(command);
    }
    command
        .env("HOME", home)
        .env("XDG_CONFIG_HOME", home.join("config"))
        .env("XDG_CACHE_HOME", home.join("cache"))
        .env("XDG_DATA_HOME", home.join("data"))
        .env("XDG_STATE_HOME", home.join("state"))
        .env("TMPDIR", home)
        .env("NO_BROWSER", "1")
        .envs(launch.env.iter().cloned());
    Ok(command)
}

#[cfg(test)]
async fn run_agent_in(
    launch: Launch,
    prompt: String,
    mut stop: watch::Receiver<bool>,
    emit: impl Fn(AssistantEvent) -> Result<(), String> + Clone + Send + Sync + 'static,
    directory: RunDirectory,
) -> Result<AssistantResult, String> {
    let command = agent_command(&launch, &directory.0, None, true)?;
    let Launch { provider, mode, .. } = launch;
    let workspace = directory.0.join("workspace");
    let mut child = tokio::process::Command::from(command).kill_on_drop(true).spawn().map_err(|_| format!("Could not start {} Check its installation.", provider.name()))?;
    let group = ProcessGroup(child.id());
    let stdin = child
        .stdin
        .take()
        .ok_or("The agent's input pipe is unavailable")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("The agent's output pipe is unavailable")?;
    let transport = ByteStreams::new(
        stdin.compat_write(),
        BoundedReader {
            reader: stdout,
            line_bytes: 0,
        }
        .compat(),
    );
    let size = AtomicUsize::new(0);
    let updates = emit.clone();
    let permission_events = emit.clone();
    let phase_events = emit.clone();
    let cancelled = Arc::new(AtomicBool::new(false));
    let did_cancel = cancelled.clone();
    let started = Arc::new(AtomicBool::new(false));
    let prompt_started = started.clone();
    let stop_reason = Arc::new(Mutex::new("end_turn".to_owned()));
    let completed_reason = stop_reason.clone();
    let mut early_stop = stop.clone();
    let active_session = Arc::new(Mutex::new(None::<SessionId>));
    let update_session = active_session.clone();
    let connection = Client.v1()
        .name("glade")
        .on_receive_notification(async move |notification: UntypedMessage, _| {
            if notification.method() != "session/update" { return Ok(()); }
            let params = notification.params();
            let expected = update_session.lock().map_err(|_| agent_client_protocol::Error::internal_error())?;
            if !expected.as_ref().is_some_and(|id| params["sessionId"].as_str() == Some(id.0.as_ref())) { return Ok(()); }
            drop(expected);
            if let Some(event) = normalize_update(&params["update"]) {
                if event.kind == "text" {
                    if size.fetch_add(event.text.len(), Ordering::Relaxed) + event.text.len() > MAX_OUTPUT { return Err(agent_client_protocol::Error::internal_error()); }
                }
                updates(event).map_err(|_| agent_client_protocol::Error::internal_error())?;
            }
            Ok(())
        }, agent_client_protocol::on_receive_notification!())
        .on_receive_request(async move |_request: RequestPermissionRequest, responder, _| {
            // The writing surface never authorizes native tools or scope expansion.
            let _ = permission_events(AssistantEvent { kind: "activity", text: "An agent tool request was blocked by the writing policy".into() });
            responder.respond(RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled))
        }, agent_client_protocol::on_receive_request!())
        .connect_with(transport, async move |cx| {
            let hello = cx.send_request(InitializeRequest::new(ProtocolVersion::V1)
                .client_info(Implementation::new("glade", env!("CARGO_PKG_VERSION"))))
                .block_task().await?;
            if hello.protocol_version != ProtocolVersion::V1 { return Err(agent_client_protocol::Error::internal_error()); }
            let _ = phase_events(AssistantEvent { kind: "activity", text: "Opening a session…".into() });
            let session = cx.send_request(NewSessionRequest::new(workspace)).block_task().await?;
            if let Some(mode) = mode {
                let offered = session.modes.as_ref().is_some_and(|modes| modes.available_modes.iter().any(|m| m.id.0.as_ref() == mode));
                if !offered { return Err(agent_client_protocol::Error::internal_error()); }
                cx.send_request(SetSessionModeRequest::new(session.session_id.clone(), mode)).block_task().await?;
            }
            if prompt.is_empty() { return Ok(()); }
            *active_session.lock().map_err(|_| agent_client_protocol::Error::internal_error())? = Some(session.session_id.clone());
            prompt_started.store(true, Ordering::Relaxed);
            let _ = phase_events(AssistantEvent { kind: "activity", text: "Thinking…".into() });
            let response = cx.send_request(PromptRequest::new(session.session_id.clone(), vec![prompt.into()])).block_task();
            tokio::pin!(response);
            tokio::select! {
                result = &mut response => {
                    let response = result?;
                    let reason = serde_json::to_value(response.stop_reason).map_err(agent_client_protocol::Error::into_internal_error)?;
                    *completed_reason.lock().map_err(|_| agent_client_protocol::Error::internal_error())? = reason.as_str().unwrap_or("unknown").to_owned();
                }
                _ = wait_for_stop(&mut stop) => {
                    did_cancel.store(true, Ordering::Relaxed);
                    cx.send_notification(CancelNotification::new(session.session_id))?;
                    // ACP may deliver final partial chunks before confirming cancellation.
                    let _ = tokio::time::timeout(Duration::from_secs(2), &mut response).await;
                }
            }
            Ok(())
        });
    emit(AssistantEvent {
        kind: "activity",
        text: format!("Connecting to {}…", provider.name()),
    })?;
    let result = tokio::select! {
        result = tokio::time::timeout(Duration::from_secs(300), connection) => result,
        _ = async {
            wait_for_stop(&mut early_stop).await;
            if started.load(Ordering::Relaxed) { std::future::pending::<()>().await; }
        } => {
            cancelled.store(true, Ordering::Relaxed);
            Ok(Ok(()))
        }
    };
    drop(group);
    let _ = child.kill().await;
    let _ = child.wait().await;
    match result {
        Ok(Ok(())) => Ok(AssistantResult {
            stop_reason: if cancelled.load(Ordering::Relaxed) {
                "cancelled".into()
            } else {
                stop_reason
                    .lock()
                    .map_err(|_| "Assistant state is unavailable")?
                    .clone()
            },
        }),
        Ok(Err(error)) => {
            let description = error.to_string();
            if description.to_lowercase().contains("auth") {
                Err(format!("{} needs sign-in. Run {} in a terminal, then retry.", provider.name(), provider.login()))
            } else {
                Err(format!("{} disconnected or rejected the request. Check its sign-in and installation, then retry.", provider.name()))
            }
        }
        Err(_) => Err("The assistant timed out. Its process was stopped; you can retry.".into()),
    }
}

pub(crate) async fn wait_for_stop(stop: &mut watch::Receiver<bool>) {
    while !*stop.borrow_and_update() {
        if stop.changed().await.is_err() {
            break;
        }
    }
}

pub(crate) fn normalize_update(update: &serde_json::Value) -> Option<AssistantEvent> {
    match update["sessionUpdate"].as_str()? {
        "agent_message_chunk" if update["content"]["type"] == "text" => Some(AssistantEvent {
            kind: "text",
            text: update["content"]["text"].as_str()?.into(),
        }),
        // A tool call, or a change to one: the chat shows it where it happens in the answer.
        "tool_call" | "tool_call_update" => Some(AssistantEvent { kind: "tool", text: tool_event(update)?.to_string() }),
        // Agents that name their sessions (OpenCode, for one) send the name here.
        "session_info_update" => update["title"]
            .as_str()
            .map(str::trim)
            .filter(|title| !title.is_empty())
            .map(|title| AssistantEvent { kind: "title", text: title.chars().take(120).collect() }),
        _ => None,
    }
}

/// Longest old or new text kept for one file in a tool call's diff; longer diffs show a summary.
const MAX_DIFF_TEXT: usize = 20_000;
/// Longest output excerpt kept for a tool call (a command's output, a search result).
const MAX_TOOL_TEXT: usize = 2_000;

fn clip(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &text[..end])
}

/// What the chat needs from one ACP tool-call update. Only the fields the update carries are
/// set, so the frontend merges updates by `id`. Diff texts over the limit are dropped (the
/// diff then shows as a changed file without lines); output is clipped.
pub(crate) fn tool_event(update: &serde_json::Value) -> Option<serde_json::Value> {
    let id = update["toolCallId"].as_str()?;
    let mut event = serde_json::json!({ "id": id });
    for key in ["title", "kind", "status"] {
        if let Some(value) = update[key].as_str() {
            event[key] = clip(value.trim(), 300).into();
        }
    }
    if let Some(locations) = update["locations"].as_array() {
        event["locations"] = locations.iter().filter_map(|l| l["path"].as_str()).take(50).collect::<Vec<_>>().into();
    }
    // Some adapters name the file only in the tool input. Keep just the activity fields,
    // rather than forwarding arbitrary input (which can include an entire note).
    let input = &update["rawInput"];
    if let Some(command) = input["command"].as_str() {
        event["command"] = clip(command, MAX_DIFF_TEXT).into();
    }
    if let Some(cwd) = input["cwd"].as_str() {
        event["cwd"] = clip(cwd, 4096).into();
    }
    if event.get("locations").and_then(|v| v.as_array()).is_none_or(Vec::is_empty) {
        let path = ["file_path", "filePath", "path"].iter()
            .filter_map(|key| input[*key].as_str())
            .filter(|path| path.len() <= 4096)
            .next();
        if let Some(path) = path {
            event["locations"] = serde_json::json!([path]);
        }
    }
    if let Some(content) = update["content"].as_array() {
        let mut diffs = Vec::new();
        let mut text = String::new();
        for item in content.iter().take(50) {
            match item["type"].as_str() {
                Some("diff") => {
                    let Some(path) = item["path"].as_str() else { continue };
                    let old = item["oldText"].as_str();
                    let new = item["newText"].as_str().unwrap_or_default();
                    let small = old.map_or(0, str::len) <= MAX_DIFF_TEXT && new.len() <= MAX_DIFF_TEXT;
                    let mut diff = if small {
                        serde_json::json!({ "path": path, "old": old, "new": new })
                    } else {
                        serde_json::json!({ "path": path, "created": old.is_none(), "large": true })
                    };
                    // Codex labels apply_patch deletions as edits; an empty replacement alone
                    // could also mean truncating a file, so keep its explicit diff metadata.
                    if item["_meta"]["kind"] == "delete" {
                        diff["deleted"] = true.into();
                    }
                    if item["_meta"]["kind"] == "add" {
                        diff["created"] = true.into();
                    }
                    diffs.push(diff);
                }
                Some("content") => {
                    if let Some(part) = item["content"]["text"].as_str() {
                        text.push_str(part);
                    }
                }
                _ => {}
            }
        }
        event["diffs"] = diffs.into();
        if !text.trim().is_empty() {
            event["output"] = clip(text.trim(), MAX_TOOL_TEXT).into();
        }
    }
    Some(event)
}

/// Bound individual protocol lines before the SDK allocates a whole frame.
pub(crate) struct BoundedReader<R> {
    pub(crate) reader: R,
    pub(crate) line_bytes: usize,
}
impl<R: AsyncRead + Unpin> AsyncRead for BoundedReader<R> {
    fn poll_read(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        let before = buffer.filled().len();
        match std::pin::Pin::new(&mut self.reader).poll_read(cx, buffer) {
            std::task::Poll::Ready(Ok(())) => {
                for byte in &buffer.filled()[before..] {
                    self.line_bytes = if *byte == b'\n' {
                        0
                    } else {
                        self.line_bytes + 1
                    };
                    if self.line_bytes > MAX_FRAME {
                        return std::task::Poll::Ready(Err(std::io::Error::other(
                            "ACP frame exceeded the limit",
                        )));
                    }
                }
                std::task::Poll::Ready(Ok(()))
            }
            result => result,
        }
    }
}

// ---- Installing and signing in ---------------------------------------------------------

/// Installs that are running, so every window can show their progress and cancel them.
#[derive(Default)]
pub struct AgentInstalls(Mutex<HashMap<String, RunningInstall>>);

struct RunningInstall {
    cancel: watch::Sender<bool>,
    progress: Option<assistant_registry::Progress>,
    /// An update of a copy that works, which no one needs to know about.
    quiet: bool,
}

/// Sent to every window as `assistant-install` when an install starts, advances or ends.
#[derive(Clone, Serialize)]
struct InstallEvent<'a> {
    agent: &'a str,
    running: bool,
    progress: Option<assistant_registry::Progress>,
    error: Option<&'a str>,
}

impl AgentInstalls {
    /// Records a new install. `None` when this agent is already being installed.
    fn start(&self, agent: &str, quiet: bool) -> Result<Option<watch::Receiver<bool>>, String> {
        let mut running = self.0.lock().map_err(|_| "Install state is unavailable")?;
        if running.contains_key(agent) {
            return Ok(None);
        }
        let (cancel, receiver) = watch::channel(false);
        running.insert(agent.into(), RunningInstall { cancel, progress: None, quiet });
        Ok(Some(receiver))
    }

    fn advance(&self, agent: &str, progress: &assistant_registry::Progress) {
        if let Ok(mut running) = self.0.lock() {
            if let Some(install) = running.get_mut(agent) {
                install.progress = Some(progress.clone());
            }
        }
    }

    fn finish(&self, agent: &str) {
        if let Ok(mut running) = self.0.lock() {
            running.remove(agent);
        }
    }

    fn cancel(&self, agent: &str) {
        if let Some(install) = self.0.lock().ok().as_ref().and_then(|running| running.get(agent)) {
            let _ = install.cancel.send(true);
        }
    }

    fn running(&self) -> HashMap<String, Option<assistant_registry::Progress>> {
        self.0
            .lock()
            .map(|running| running.iter().filter(|(_, install)| !install.quiet).map(|(agent, install)| (agent.clone(), install.progress.clone())).collect())
            .unwrap_or_default()
    }
}

/// Installs an agent from the ACP Registry into Glade's app data. Progress and the result go to
/// every window as `assistant-install` events, so they outlive the view that started it. Asking
/// for an install that is already running changes nothing.
#[tauri::command]
pub async fn assistant_install_agent(app: tauri::AppHandle, installs: tauri::State<'_, AgentInstalls>, agent: String) -> Result<(), String> {
    let provider = Provider::from_id(&agent).ok_or("Unknown agent")?;
    let Some(cancelled) = installs.start(&agent, false)? else {
        return Ok(());
    };
    let send = |running: bool, progress: Option<assistant_registry::Progress>, error: Option<&str>| {
        let _ = app.emit("assistant-install", InstallEvent { agent: &agent, running, progress, error });
    };
    send(true, None, None);
    let report = |progress: assistant_registry::Progress| {
        installs.advance(&agent, &progress);
        send(true, Some(progress), None);
    };
    let result = assistant_registry::install(provider, report, cancelled).await;
    installs.finish(&agent);
    send(false, None, result.as_ref().err().map(String::as_str));
    result.map(|_| ())
}

/// The installs running now and how far each is, for a window that opens during one.
#[tauri::command]
pub fn assistant_running_installs(installs: tauri::State<'_, AgentInstalls>) -> HashMap<String, Option<assistant_registry::Progress>> {
    installs.running()
}

#[tauri::command]
pub fn assistant_cancel_install(installs: tauri::State<'_, AgentInstalls>, agent: String) {
    installs.cancel(&agent);
}

/// Refreshes Glade's copy of the ACP Registry, and once per start of Glade brings the agents it
/// installed up to date. Offline, what there is stays in use.
#[tauri::command]
pub async fn assistant_refresh_registry(app: tauri::AppHandle) -> Result<(), String> {
    static UPDATED: AtomicBool = AtomicBool::new(false);
    assistant_registry::refresh().await?;
    if !UPDATED.swap(true, Ordering::Relaxed) {
        tauri::async_runtime::spawn(update_agents(app));
    }
    Ok(())
}

/// Updates the agents Glade installed, one after another and without showing it. An agent that is
/// running finishes its answer with the version it has. A failed update is tried at the next start.
async fn update_agents(app: tauri::AppHandle) {
    let installs = app.state::<AgentInstalls>();
    for provider in [Provider::Codex, Provider::Claude, Provider::Opencode] {
        let agent = provider.id();
        let Ok(Some(cancelled)) = installs.start(agent, true) else { continue };
        let outdated = tauri::async_runtime::spawn_blocking(move || {
            assistant_registry::tidy(provider);
            assistant_registry::outdated(provider)
        }).await.unwrap_or_default();
        if outdated {
            if let Err(error) = assistant_registry::install(provider, |_| (), cancelled).await {
                eprintln!("Could not update {}: {error}", provider.name());
            }
        }
        installs.finish(agent);
        if outdated {
            let _ = app.emit("assistant-install", InstallEvent { agent, running: false, progress: None, error: None });
        }
    }
}

/// The sign-in methods an agent announces, read from its ACP handshake inside the sandbox.
#[tauri::command]
pub async fn assistant_auth_methods(window: tauri::Window, agent: String) -> Result<Vec<assistant_auth::AuthChoice>, String> {
    let provider = Provider::from_id(&agent).ok_or("Unknown agent")?;
    let root = window.state::<Workspaces>().root(window.label());
    let methods = auth_methods(provider, root.as_deref()).await?;
    Ok(methods.into_iter().map(|(choice, _)| choice).collect())
}

/// Signs in with one of the agent's methods: in the browser through the agent, or in a terminal.
#[tauri::command]
pub async fn assistant_sign_in(window: tauri::Window, agent: String, method: String) -> Result<(), String> {
    let provider = Provider::from_id(&agent).ok_or("Unknown agent")?;
    let root = window.state::<Workspaces>().root(window.label());
    if provider == Provider::Antigravity && method == "glade-terminal-login" {
        let (launch, _) = prepare_launch(provider, root.as_deref())?;
        return assistant_auth::open_terminal(&assistant_auth::TerminalCommand {
            program: launch.program.to_string_lossy().into_owned(),
            args: vec!["acp".into(), "--login".into()],
        });
    }
    let methods = auth_methods(provider, root.as_deref()).await?;
    let (choice, command) = methods.into_iter().find(|(choice, _)| choice.id == method).ok_or("This sign-in method is no longer offered")?;
    match choice.kind {
        assistant_auth::Kind::Terminal => assistant_auth::open_terminal(&command.ok_or("This sign-in method has no command")?),
        assistant_auth::Kind::ApiKey => Err(format!(
            "{} reads this key from its environment. Set it where you start Glade, then look for agents again.",
            provider.name()
        )),
        assistant_auth::Kind::Browser => {
            let (launch, directory) = prepare_launch(provider, root.as_deref())?;
            // Unsandboxed, with the person's own home, so the agent can open the browser and save its sign-in.
            let command = agent_command(&launch, &directory.0, None, false)?;
            handshake(command, Some(choice.id), Duration::from_secs(300)).await.map(|_| ())
        }
    }
}

fn prepare_launch(provider: Provider, root: Option<&Path>) -> Result<(Launch, RunDirectory), String> {
    let entry = entry(provider, root).ok_or_else(|| format!("{} is not installed yet", provider.name()))?;
    let directory = prepare_directory()?;
    let user_home = std::env::var_os("HOME").map(PathBuf::from);
    let launch = assistant_launch::launch(provider, entry, &directory.0, user_home.as_deref(), "")?;
    Ok((launch, directory))
}

async fn auth_methods(provider: Provider, root: Option<&Path>) -> Result<Vec<(assistant_auth::AuthChoice, Option<assistant_auth::TerminalCommand>)>, String> {
    let (launch, directory) = prepare_launch(provider, root)?;
    let script = launch.args.first().filter(|first| Path::new(first).is_absolute()).map(PathBuf::from);
    let base = assistant_auth::base_command(&launch.program, script.as_deref());
    let command = agent_command(&launch, &directory.0, None, true)?;
    let methods = handshake(command, None, Duration::from_secs(30)).await?;
    drop(directory);
    Ok(assistant_auth::parse_methods(&methods, &base))
}

/// Starts the agent, reads its `authMethods`, and optionally runs `authenticate`.
async fn handshake(command: std::process::Command, method: Option<String>, limit: Duration) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|_| "Could not start the assistant runtime")?;
        runtime.block_on(tokio::task::LocalSet::new().run_until(handshake_in(command, method, limit)))
    })
    .await
    .map_err(|_| "Sign-in stopped unexpectedly".to_owned())?
}

async fn handshake_in(command: std::process::Command, method: Option<String>, limit: Duration) -> Result<serde_json::Value, String> {
    let signing_in = method.is_some();
    let mut child = tokio::process::Command::from(command).kill_on_drop(true).spawn().map_err(|_| "Could not start the agent".to_owned())?;
    let group = ProcessGroup(child.id());
    let stdin = child.stdin.take().ok_or("The agent's input pipe is unavailable")?;
    let stdout = child.stdout.take().ok_or("The agent's output pipe is unavailable")?;
    let transport = ByteStreams::new(stdin.compat_write(), BoundedReader { reader: stdout, line_bytes: 0 }.compat());
    let methods = Arc::new(Mutex::new(serde_json::Value::Null));
    let sink = methods.clone();
    let connection = Client.v1()
        .name("glade")
        .on_receive_request(async move |_request: RequestPermissionRequest, responder, _| {
            responder.respond(RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled))
        }, agent_client_protocol::on_receive_request!())
        .connect_with(transport, async move |cx| {
            let mut meta = serde_json::Map::new();
            meta.insert("terminal-auth".into(), true.into());
            let capabilities = ClientCapabilities::new().auth(AuthCapabilities::new().terminal(true)).meta(meta);
            let hello = cx.send_request(InitializeRequest::new(ProtocolVersion::V1)
                .client_capabilities(capabilities)
                .client_info(Implementation::new("glade", env!("CARGO_PKG_VERSION"))))
                .block_task().await?;
            let value = serde_json::to_value(&hello).map_err(agent_client_protocol::Error::into_internal_error)?;
            *sink.lock().map_err(|_| agent_client_protocol::Error::internal_error())? = value["authMethods"].clone();
            if let Some(method) = method {
                cx.send_request(AuthenticateRequest::new(method)).block_task().await?;
            }
            Ok(())
        });
    let result = tokio::time::timeout(limit, connection).await;
    drop(group);
    let _ = child.kill().await;
    let _ = child.wait().await;
    match result {
        Ok(Ok(())) => Ok(methods.lock().map_err(|_| "Sign-in state is unavailable")?.clone()),
        Ok(Err(_)) if signing_in => Err("Sign-in did not finish. Try again, or use another method.".into()),
        Ok(Err(_)) => Err("The agent did not answer. Check its installation.".into()),
        Err(_) if signing_in => Err("Sign-in timed out. Try again when the browser is ready.".into()),
        Err(_) => Err("The agent took too long to start.".into()),
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn a_running_install_is_listed_with_its_progress_until_it_ends() {
        let installs = AgentInstalls::default();
        let cancelled = installs.start("opencode", false).unwrap().expect("nothing is installing yet");
        assert!(installs.running()["opencode"].is_none());

        installs.advance("opencode", &assistant_registry::Progress { stage: "downloading", received: 5, total: Some(10) });
        // A second request joins the first: it neither fails nor resets it.
        assert!(installs.start("opencode", false).unwrap().is_none());
        assert_eq!(installs.running()["opencode"].as_ref().unwrap().received, 5);

        installs.cancel("opencode");
        assert!(*cancelled.borrow());

        installs.finish("opencode");
        assert!(installs.running().is_empty());
        // An update shows nowhere, but keeps an install from running beside it.
        assert!(installs.start("codex", true).unwrap().is_some());
        assert!(installs.running().is_empty());
        assert!(installs.start("codex", false).unwrap().is_none());
        assert!(installs.start("opencode", false).unwrap().is_some());
    }

    #[test]
    fn legacy_gemini_config_moves_to_antigravity() {
        let config = parse_assistant_config(br#"{"agent":"gemini","executable":"/old/gemini","model":"old-model"}"#).unwrap();
        assert_eq!(config.agent, Provider::Antigravity);
    }

    #[test]
    fn a_runtime_path_saved_before_is_ignored() {
        for old in [&br#"{"agent":"claude","executable":"/mine/claude","model":"old"}"#[..], br#"{"agent":"claude","runtimes":{"claude":"/mine/claude"}}"#] {
            let config = parse_assistant_config(old).unwrap();
            assert_eq!(config.agent, Provider::Claude);
            assert_eq!(serde_json::to_value(&config).unwrap(), serde_json::json!({ "agent": "claude" }));
        }
    }

    #[test]
    fn antigravity_keeps_the_user_profile_for_keyring_sign_in() {
        let home = tempfile::tempdir().unwrap();
        let launch = assistant_launch::launch(Provider::Antigravity, PathBuf::from("/usr/bin/true"), home.path(), None, "").unwrap();
        let command = agent_command(&launch, home.path(), None, true).unwrap();
        assert!(!command.get_envs().any(|(key, _)| key == "HOME" || key == "XDG_CONFIG_HOME"));
        assert_eq!(command.get_args().collect::<Vec<_>>(), [std::ffi::OsStr::new("acp")]);
    }

    #[test]
    #[ignore = "Requires GLADE_AGY_TEST_ENTRY and an isolated HOME without credentials"]
    fn antigravity_reports_missing_sign_in_through_the_warm_host() {
        let entry = PathBuf::from(std::env::var_os("GLADE_AGY_TEST_ENTRY").expect("Set GLADE_AGY_TEST_ENTRY"));
        let notes = tempfile::tempdir().unwrap();
        let hosts = assistant_host::AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Antigravity, entry, model: String::new(), folder: Some(notes.path().to_path_buf()), file: None, account: 0 };
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        loop {
            match hosts.warm("antigravity-test", key.clone()) {
                Err(error) => { assert!(error.to_lowercase().contains("sign-in"), "{error}"); break; }
                Ok(true) => panic!("Expected an unsigned-in profile"),
                Ok(false) if std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
                Ok(false) => panic!("Antigravity did not finish starting"),
            }
        }
    }

    fn fixture_directory() -> (tempfile::TempDir, RunDirectory, PathBuf) {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("run");
        std::fs::create_dir_all(root.join("workspace")).unwrap();
        std::fs::create_dir(root.join("codex")).unwrap();
        let adapter = parent.path().join("adapter");
        std::fs::create_dir(&adapter).unwrap();
        let script = adapter.join("agent");
        std::fs::write(&script, include_str!("../tests/fixtures/assistant-acp.py")).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        (parent, RunDirectory(root), script)
    }

    fn scenario(name: &str) -> (Result<AssistantResult, String>, Vec<AssistantEvent>) {
        let (_parent, directory, path) = fixture_directory();
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        let (stop, receiver) = watch::channel(false);
        let cancel = name == "cancel";
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mode = if name == "no-modes" { None } else { Some("read-only") };
        let launch = Launch {
            provider: Provider::Codex,
            reads: vec![assistant_launch::read_root(&path)],
            program: path,
            args: Vec::new(),
            env: Vec::new(),
            mode,
        };
        let result = runtime.block_on(tokio::task::LocalSet::new().run_until(run_agent_in(
            launch,
            name.into(),
            receiver,
            move |event| {
                if cancel && event.kind == "text" {
                    stop.send(true).unwrap();
                }
                sink.lock().unwrap().push(event);
                Ok(())
            },
            directory,
        )));
        let emitted = events.lock().unwrap().clone();
        (result, emitted)
    }

    #[test]
    fn streams_only_answer_text_and_blocks_permissions() {
        let (result, events) = scenario("normal");
        assert_eq!(result.unwrap().stop_reason, "end_turn");
        let output: String = events
            .iter()
            .filter(|e| e.kind == "text")
            .map(|e| e.text.as_str())
            .collect();
        assert_eq!(output, "Hello from ACP");
        assert!(events.iter().any(|e| e.text.contains("blocked")));
    }

    #[test]
    fn preserves_partial_output_when_cancelled() {
        let (result, events) = scenario("cancel");
        assert_eq!(result.unwrap().stop_reason, "cancelled");
        assert!(events.iter().any(|e| e.text == "Partial draft"));
    }

    #[test]
    fn token_limit_is_not_reported_as_a_complete_answer() {
        assert_eq!(scenario("incomplete").0.unwrap().stop_reason, "max_tokens");
    }

    #[test]
    fn oversized_protocol_frames_stop_the_process() {
        assert!(scenario("oversized").0.is_err());
    }

    #[test]
    fn agents_without_a_required_mode_skip_the_mode_switch() {
        let (result, events) = scenario("no-modes");
        assert_eq!(result.unwrap().stop_reason, "end_turn");
        assert!(events.iter().any(|e| e.text == "Hello "));
    }

    #[test]
    fn a_warm_agent_keeps_one_session_per_conversation() {
        let (_parent, _directory, script) = fixture_directory();
        let hosts = AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: None, file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut stops = Vec::new();
        let mut turn = |conversation: &str, message: &str| {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let sink = text.clone();
            let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| {
                if event.kind == "text" {
                    sink.lock().unwrap().push_str(&event.text);
                }
                Ok(())
            });
            let (stop, receiver) = watch::channel(false);
            stops.push(stop);
            let turn = assistant_host::Turn {
                conversation: conversation.into(),
                full: format!("echo:{message} (full)"),
                next: format!("echo:{message} (next)"),
                emit,
                stop: receiver,
                reply,
                mode: None,
            };
            hosts.send("window", key.clone(), turn).unwrap();
            let result = runtime.block_on(answer).unwrap().unwrap();
            assert_eq!(result.stop_reason, "end_turn");
            let text = text.lock().unwrap().clone();
            text
        };
        // The first message uses the session opened ahead of time and sends the whole transcript.
        assert_eq!(turn("a", "first"), "fixture-1:echo:first (full)");
        // A follow-up stays in that session and sends only the new message.
        assert_eq!(turn("a", "second"), "fixture-1:echo:second (next)");
        // Another conversation gets its own session.
        assert_eq!(turn("b", "other"), "fixture-2:echo:other (full)");
        assert_eq!(turn("a", "third"), "fixture-1:echo:third (next)");
    }

    #[test]
    fn a_conversation_can_go_on_with_another_agent_and_come_back() {
        let (_parent, _directory, script) = fixture_directory();
        let notes = tempfile::tempdir().unwrap();
        let hosts = AgentHosts::default();
        let key = |provider: Provider| assistant_host::HostKey { provider, entry: script.clone(), model: String::new(), folder: Some(notes.path().to_path_buf()), file: None, account: 0 };
        // Both can start the plain fixture as it is.
        let (one, other) = (key(Provider::Opencode), key(Provider::Antigravity));
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut stops = Vec::new();
        let mut turn = |key: &assistant_host::HostKey, conversation: &str, message: &str| {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let sink = text.clone();
            let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| {
                if event.kind == "text" { sink.lock().unwrap().push_str(&event.text); }
                Ok(())
            });
            let (stop, receiver) = watch::channel(false);
            stops.push(stop);
            hosts.send("window", key.clone(), assistant_host::Turn { conversation: conversation.into(), full: format!("echo:{message} (full)"), next: format!("echo:{message} (next)"), emit, stop: receiver, reply, mode: None }).unwrap();
            runtime.block_on(answer).unwrap().unwrap();
            let text = text.lock().unwrap().clone();
            text
        };
        assert_eq!(turn(&one, "a", "first"), "fixture-1:echo:first (full)");
        assert_eq!(turn(&one, "b", "aside"), "fixture-2:echo:aside (full)");
        // The other agent has not seen the conversation.
        assert_eq!(turn(&other, "a", "second"), "fixture-1:echo:second (full)");
        assert_eq!(turn(&other, "a", "third"), "fixture-1:echo:third (next)");
        // The first one missed those, so it gets everything, in a new session of the process still running.
        assert_eq!(turn(&one, "a", "fourth"), "fixture-3:echo:fourth (full)");
        assert_eq!(turn(&one, "b", "more"), "fixture-2:echo:more (next)");
        assert!(hosts.warm("window", one.clone()).unwrap() && hosts.warm("window", other.clone()).unwrap(), "both keep running");

        // Signed in with another account: a new process, which has seen nothing yet.
        let switched = assistant_host::HostKey { account: 1, ..one.clone() };
        assert_eq!(turn(&switched, "b", "again"), "fixture-1:echo:again (full)");
        assert!(hosts.warm("window", other.clone()).unwrap(), "the other agent goes on");

        // Agents that worked in another folder are stopped.
        let elsewhere = tempfile::tempdir().unwrap();
        hosts.warm("window", assistant_host::HostKey { folder: Some(elsewhere.path().to_path_buf()), ..one.clone() }).unwrap();
        assert!(!hosts.warm("window", other).unwrap());
        hosts.stop_window("window");
    }

    /// A warm agent in a notes folder: it starts there, and its permission requests reach the
    /// approval card and carry the user's choice back, or a refusal when the turn is stopped.
    #[test]
    fn a_warm_agent_works_in_the_folder_and_asks_the_user() {
        let (_parent, _directory, script) = fixture_directory();
        let notes = tempfile::tempdir().unwrap();
        let hosts = AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: Some(notes.path().to_path_buf()), file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let turn = |conversation: &str, message: &str, choice: Option<&'static str>| {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let cards = Arc::new(Mutex::new(Vec::<serde_json::Value>::new()));
            let (sink, seen) = (text.clone(), cards.clone());
            let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| {
                match event.kind {
                    "text" => sink.lock().unwrap().push_str(&event.text),
                    "permission" => {
                        let card: serde_json::Value = serde_json::from_str(&event.text).unwrap();
                        assert!(assistant_host::answer_permission(card["id"].as_str().unwrap(), choice.map(str::to_owned)));
                        seen.lock().unwrap().push(card);
                    }
                    _ => {}
                }
                Ok(())
            });
            let (_stop, receiver) = watch::channel(false);
            let turn = assistant_host::Turn { conversation: conversation.into(), full: message.into(), next: message.into(), emit, stop: receiver, reply, mode: None };
            hosts.send("window", key.clone(), turn).unwrap();
            assert_eq!(runtime.block_on(answer).unwrap().unwrap().stop_reason, "end_turn");
            let text = text.lock().unwrap().clone();
            let cards = cards.lock().unwrap().clone();
            (text, cards)
        };
        let (cwd, _) = turn("a", "cwd:", None);
        assert_eq!(std::fs::canonicalize(cwd).unwrap(), std::fs::canonicalize(notes.path()).unwrap());
        let (chosen, cards) = turn("b", "ask:", Some("yes"));
        assert_eq!(chosen, "chose:yes");
        assert_eq!(cards[0]["title"], "Delete old.md");
        assert_eq!(cards[0]["detail"], "rm old.md");
        assert_eq!(cards[0]["options"][1]["name"], "Reject");
        assert_eq!(turn("c", "ask:", None).0, "chose:cancelled");
    }

    #[test]
    fn tool_calls_carry_what_the_chat_shows_and_merge_by_id() {
        let call = serde_json::json!({
            "sessionUpdate": "tool_call", "toolCallId": "t1", "title": "Edit Plan.md", "kind": "edit", "status": "pending",
            "locations": [{ "path": "/notes/Plan.md", "line": 3 }],
            "content": [
                { "type": "diff", "path": "/notes/Plan.md", "oldText": "a\nb\n", "newText": "a\nc\n" },
                { "type": "diff", "path": "/notes/New.md", "oldText": null, "newText": "# New\n" },
                { "type": "diff", "path": "/notes/Big.md", "oldText": "x", "newText": "y".repeat(MAX_DIFF_TEXT + 1) },
                { "type": "content", "content": { "type": "text", "text": "done" } }
            ]
        });
        let event = normalize_update(&call).unwrap();
        assert_eq!(event.kind, "tool");
        let tool: serde_json::Value = serde_json::from_str(&event.text).unwrap();
        assert_eq!(tool["id"], "t1");
        assert_eq!(tool["title"], "Edit Plan.md");
        assert_eq!(tool["locations"], serde_json::json!(["/notes/Plan.md"]));
        assert_eq!(tool["diffs"][0], serde_json::json!({ "path": "/notes/Plan.md", "old": "a\nb\n", "new": "a\nc\n" }));
        assert_eq!(tool["diffs"][1]["old"], serde_json::Value::Null);
        assert_eq!(tool["diffs"][2], serde_json::json!({ "path": "/notes/Big.md", "created": false, "large": true }));
        assert_eq!(tool["output"], "done");
        // An update carries only what changed.
        let update = serde_json::json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed" });
        let tool: serde_json::Value = serde_json::from_str(&normalize_update(&update).unwrap().text).unwrap();
        assert_eq!(tool, serde_json::json!({ "id": "t1", "status": "completed" }));
        assert!(normalize_update(&serde_json::json!({ "sessionUpdate": "tool_call" })).is_none());
        assert_eq!(clip("ééé", 3), "é…");
    }

    #[test]
    fn codex_deletion_metadata_survives_without_guessing_from_empty_text() {
        let call = serde_json::json!({
            "toolCallId": "delete", "kind": "edit", "content": [
                { "type": "diff", "path": "/notes/gone.md", "oldText": "# Gone", "newText": "", "_meta": { "kind": "delete" } },
                { "type": "diff", "path": "/notes/empty.md", "oldText": "# Empty", "newText": "", "_meta": { "kind": "update" } },
                { "type": "diff", "path": "/notes/big.md", "oldText": "x".repeat(MAX_DIFF_TEXT + 1), "newText": "", "_meta": { "kind": "delete" } }
            ]
        });
        let tool = tool_event(&call).unwrap();
        assert_eq!(tool["diffs"][0]["deleted"], true);
        assert!(tool["diffs"][1].get("deleted").is_none());
        assert_eq!(tool["diffs"][2]["deleted"], true);
        assert_eq!(tool["diffs"][2]["large"], true);
    }

    #[test]
    fn tool_activity_keeps_creation_metadata_and_file_inputs_before_completion() {
        let call = serde_json::json!({
            "toolCallId": "create", "kind": "edit", "status": "in_progress",
            "rawInput": { "file_path": "/notes/New.md", "content": "private note text" },
            "content": [{ "type": "diff", "path": "/notes/New.md", "oldText": "", "newText": "# New", "_meta": { "kind": "add" } }]
        });
        let tool = tool_event(&call).unwrap();
        assert_eq!(tool["diffs"][0]["created"], true);
        assert_eq!(tool["locations"], serde_json::json!(["/notes/New.md"]));
        assert!(tool.get("rawInput").is_none());
        let command = tool_event(&serde_json::json!({
            "toolCallId": "read", "kind": "execute",
            "rawInput": { "command": "cat 'New.md' && cat Plan.md", "cwd": "/notes" }
        })).unwrap();
        assert_eq!(command["command"], "cat 'New.md' && cat Plan.md");
        assert_eq!(command["cwd"], "/notes");
        let partial = tool_event(&serde_json::json!({ "toolCallId": "read", "status": "completed" })).unwrap();
        assert!(partial.get("command").is_none());
        assert!(partial.get("locations").is_none());
    }

    /// Reads and writes through Glade: an open editor's unsaved body comes back under the file's
    /// frontmatter, writes land on disk, and paths outside the folder are refused.
    #[test]
    fn a_warm_agent_reads_and_writes_through_glade_inside_the_folder() {
        let (_parent, _directory, script) = fixture_directory();
        let outer = tempfile::tempdir().unwrap();
        let notes = outer.path().join("notes");
        std::fs::create_dir_all(&notes).unwrap();
        std::fs::write(notes.join("plan.md"), "---\ntags: [work]\n---\n# Plan\n\nsaved\n").unwrap();
        let hosts = AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: Some(notes.clone()), file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (reply, answer) = tokio::sync::oneshot::channel();
        let text = Arc::new(Mutex::new(String::new()));
        let sink = text.clone();
        let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| {
            match event.kind {
                "text" => sink.lock().unwrap().push_str(&event.text),
                // The note is open with unsaved text: the frontend answers with the editor's body.
                "fs_read" => {
                    let read: serde_json::Value = serde_json::from_str(&event.text).unwrap();
                    assert!(read["path"].as_str().unwrap().ends_with("plan.md"));
                    assert!(assistant_host::answer_permission(read["id"].as_str().unwrap(), Some("# Plan\n\nunsaved\n".into())));
                }
                _ => {}
            }
            Ok(())
        });
        let (_stop, receiver) = watch::channel(false);
        hosts.send("window", key, assistant_host::Turn { conversation: "fs".into(), full: "fs:".into(), next: "fs:".into(), emit, stop: receiver, reply, mode: None }).unwrap();
        assert_eq!(runtime.block_on(answer).unwrap().unwrap().stop_reason, "end_turn");
        assert_eq!(text.lock().unwrap().as_str(), "outside:refused");
        assert_eq!(std::fs::read_to_string(notes.join("new/copy.md")).unwrap(), "---\ntags: [work]\n---\n# Plan\n\nunsaved\n");
        assert!(!outer.path().join("escape.md").exists());
    }

    #[test]
    fn model_discovery_uses_a_separate_session_without_a_prompt() {
        let (_parent, _directory, script) = fixture_directory();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: None, file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let options = runtime.block_on(assistant_host::catalog(key)).unwrap();
        assert_eq!(options[0]["currentValue"], "standard");
        assert_eq!(options[0]["options"][1]["value"], "light");
    }

    #[test]
    fn model_and_effort_choices_follow_sessions_and_update_dependent_options() {
        let (_parent, _directory, script) = fixture_directory();
        let hosts = AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: None, file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        hosts.warm("window", key.clone()).unwrap();
        let started = std::time::Instant::now();
        while hosts.options("window", key.provider).is_none() && started.elapsed() < Duration::from_secs(5) { std::thread::sleep(Duration::from_millis(10)); }
        assert_eq!(hosts.options("window", key.provider).unwrap()[0]["currentValue"], "standard");
        let options = runtime.block_on(hosts.configure("window", key.provider, "model".into(), "light".into())).unwrap();
        assert_eq!(options[0]["currentValue"], "light");
        assert_eq!(options[1]["options"][0]["value"], "low");
        assert!(runtime.block_on(hosts.configure("window", key.provider, "effort".into(), "high".into())).is_err());
        runtime.block_on(hosts.configure("window", key.provider, "effort".into(), "low".into())).unwrap();
        let turn = |conversation: &str| {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let sink = text.clone();
            let emit: assistant_host::Emit = Arc::new(move |event| { if event.kind == "text" { sink.lock().unwrap().push_str(&event.text); } Ok(()) });
            let (_stop, receiver) = watch::channel(false);
            hosts.send("window", key.clone(), assistant_host::Turn { conversation: conversation.into(), full: "config:".into(), next: "config:".into(), emit, stop: receiver, reply, mode: None }).unwrap();
            runtime.block_on(answer).unwrap().unwrap();
            let answer = text.lock().unwrap().clone();
            answer
        };
        assert_eq!(turn("first"), "light:low");
        assert_eq!(turn("second"), "light:low");
        runtime.block_on(hosts.configure("window", key.provider, "model".into(), "standard".into())).unwrap();
        assert_eq!(turn("first"), "standard:medium");
        runtime.block_on(hosts.configure("window", key.provider, "model".into(), "light".into())).unwrap();
        runtime.block_on(hosts.configure("window", key.provider, "effort".into(), "low".into())).unwrap();
        hosts.stop_window("window");
        assert_eq!(turn("after-restart"), "light:low");
    }

    /// The mode picker: the agent's own modes are listed once a session is open, and a turn
    /// switches its session to the chosen mode; a mode the agent doesn't offer is ignored.
    #[test]
    fn a_warm_agent_switches_to_the_chosen_mode() {
        let (_parent, _directory, script) = fixture_directory();
        let hosts = AgentHosts::default();
        let key = assistant_host::HostKey { provider: Provider::Opencode, entry: script, model: String::new(), folder: None, file: None, account: 0 };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let turn = |conversation: &str, mode: Option<&str>| {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let sink = text.clone();
            let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| { if event.kind == "text" { sink.lock().unwrap().push_str(&event.text); } Ok(()) });
            let (_stop, receiver) = watch::channel(false);
            hosts.send("window", key.clone(), assistant_host::Turn { conversation: conversation.into(), full: "mode:".into(), next: "mode:".into(), emit, stop: receiver, reply, mode: mode.map(str::to_owned) }).unwrap();
            runtime.block_on(answer).unwrap().unwrap();
            let text = text.lock().unwrap().clone();
            text
        };
        // The first chosen mode must survive opening the spare session. A second turn is a
        // barrier: it cannot run until that background session has finished opening.
        assert_eq!(turn("first", Some("write")), "mode:write");
        assert_eq!(turn("first", None), "mode:write");
        assert_eq!(hosts.modes("window", key.provider).unwrap()["current"], "write");
        assert_eq!(turn("a", None), "mode:read-only");
        let modes = hosts.modes("window", key.provider).unwrap();
        assert_eq!(modes["available"][1], serde_json::json!({ "id": "write", "name": "Write", "description": "Edit files" }));
        assert_eq!(turn("a", Some("write")), "mode:write");
        assert_eq!(hosts.modes("window", key.provider).unwrap()["current"], "write");
        assert_eq!(turn("b", Some("nonsense")), "mode:read-only");
    }

    #[test]
    fn authentication_failure_has_a_recoverable_message() {
        assert!(scenario("auth-error").0.unwrap_err().contains("sign-in"));
    }

    /// The agent a live check starts: `GLADE_LIVE_ENTRY`, else the one Glade finds.
    fn live_entry(provider: Provider) -> Option<PathBuf> {
        std::env::var_os("GLADE_LIVE_ENTRY").map(PathBuf::from).or_else(|| assistant_launch::locate(provider, None))
    }

    /// `GLADE_LIVE_AGENT=opencode GLADE_LIVE_MODEL=opencode/big-pickle cargo test --lib live_agent_smoke -- --ignored`
    #[test]
    #[ignore = "Starts a real installed agent inside the sandbox and makes a live model request"]
    fn live_agent_smoke() {
        let agent = std::env::var("GLADE_LIVE_AGENT").unwrap_or_else(|_| "codex".into());
        let provider = Provider::from_id(&agent).expect("GLADE_LIVE_AGENT names a known agent");
        let model = std::env::var("GLADE_LIVE_MODEL").unwrap_or_default();
        let path = live_entry(provider).unwrap_or_else(|| panic!(
            "No ACP entry for {} was found. Install the agent (and its adapter from Settings → AI, if it needs one), or set GLADE_LIVE_ENTRY.",
            provider.name()
        ));
        let (_stop, receiver) = watch::channel(false);
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let result = runtime.block_on(tokio::task::LocalSet::new().run_until(run_agent(
            provider,
            path,
            &model,
            std::env::var("GLADE_LIVE_PROMPT").unwrap_or_else(|_| "Reply with exactly: ACP is connected. Do not use any tools.".into()),
            receiver,
            {
                let started = std::time::Instant::now();
                move |event: AssistantEvent| {
                    if event.kind != "text" || sink.lock().unwrap().iter().all(|e: &AssistantEvent| e.kind != "text") {
                        println!("{:>6.1}s {} {:?}", started.elapsed().as_secs_f32(), event.kind, event.text);
                    }
                    sink.lock().unwrap().push(event);
                    Ok(())
                }
            },
        )));
        let events = events.lock().unwrap();
        let text: String = events.iter().filter(|e| e.kind == "text").map(|e| e.text.as_str()).collect();
        println!("result: {result:?}\nactivity: {:?}\ntext: {text:?}", events.iter().filter(|e| e.kind == "activity").map(|e| &e.text).collect::<Vec<_>>());
        assert_eq!(result.expect("Live ACP turn should complete").stop_reason, "end_turn");
        if let Ok(path) = std::env::var("GLADE_LIVE_OUTPUT") {
            std::fs::write(path, &text).unwrap();
        }
        if std::env::var_os("GLADE_LIVE_PROMPT").is_none() {
            assert!(text.contains("ACP is connected"), "Unexpected reply: {text:?}");
        }
    }

    /// Installs an agent from the ACP Registry, then runs one prompt through it. Point
    /// GLADE_CONFIG_DIR at a scratch folder so the install stays out of the real app data:
    /// `GLADE_CONFIG_DIR=$(mktemp -d) GLADE_LIVE_AGENT=codex cargo test --lib live_registry_install -- --ignored --nocapture`
    #[test]
    #[ignore = "Downloads an agent and makes a live model request"]
    fn live_registry_install() {
        assert!(std::env::var_os("GLADE_CONFIG_DIR").is_some(), "Set GLADE_CONFIG_DIR to a scratch folder");
        let provider = Provider::from_id(&std::env::var("GLADE_LIVE_AGENT").unwrap_or_else(|_| "codex".into())).unwrap();
        let model = std::env::var("GLADE_LIVE_MODEL").unwrap_or_default();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        println!("registry refresh: {:?}", runtime.block_on(assistant_registry::refresh()));
        println!("plan: {:?}", assistant_registry::plan(provider).map(|(entry, plan)| (entry.version, plan)));
        let (_cancel, receiver) = watch::channel(false);
        let started = std::time::Instant::now();
        let installed = runtime
            .block_on(assistant_registry::install(provider, |p| if p.stage != "downloading" { println!("{} {:?}", p.stage, started.elapsed()) }, receiver))
            .expect("install");
        println!("installed {installed:?} in {:?}", started.elapsed());
        let entry = assistant_launch::locate(provider, None).expect("the install is found");
        assert_eq!(entry, installed.entry, "Glade's install is what runs (no system copy in a scratch config)");
        let (_stop, receiver) = watch::channel(false);
        let text = Arc::new(Mutex::new(String::new()));
        let sink = text.clone();
        let result = runtime.block_on(tokio::task::LocalSet::new().run_until(run_agent(
            provider,
            entry,
            &model,
            "Reply with exactly: ACP is connected. Do not use any tools.".into(),
            receiver,
            move |event| {
                if event.kind == "text" {
                    sink.lock().unwrap().push_str(&event.text);
                }
                Ok(())
            },
        )));
        println!("result: {result:?}\ntext: {:?}", text.lock().unwrap());
        assert_eq!(result.expect("live turn").stop_reason, "end_turn");
    }

    /// Times a warm agent: how long until it is ready, then a first message and a follow-up.
    #[test]
    #[ignore = "Starts a real installed agent and makes live model requests"]
    fn live_warm_agent() {
        let provider = Provider::from_id(&std::env::var("GLADE_LIVE_AGENT").unwrap_or_else(|_| "codex".into())).unwrap();
        let entry = live_entry(provider).expect("installed agent");
        let key = assistant_host::HostKey { provider, entry, model: std::env::var("GLADE_LIVE_MODEL").unwrap_or_default(), folder: None, file: None, account: 0 };
        let hosts = AgentHosts::default();
        let started = std::time::Instant::now();
        while !hosts.warm("live", key.clone()).unwrap() {
            assert!(started.elapsed() < Duration::from_secs(240), "the agent never became ready");
            std::thread::sleep(Duration::from_millis(250));
        }
        println!("ready after {:.1}s", started.elapsed().as_secs_f32());
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let mut stops = Vec::new();
        let messages = if std::env::var_os("GLADE_LIVE_REALISTIC").is_some() {
            [("first", "Give me three short tips for writing better meeting notes."), ("follow-up", "Make the second tip more concrete.")]
        } else {
            [("first", "Reply with exactly: one."), ("follow-up", "Now reply with exactly: two.")]
        };
        for (label, message) in messages {
            let (reply, answer) = tokio::sync::oneshot::channel();
            let text = Arc::new(Mutex::new(String::new()));
            let sink = text.clone();
            let turn_started = std::time::Instant::now();
            let first_text = Arc::new(Mutex::new(None::<f32>));
            let first = first_text.clone();
            let emit: assistant_host::Emit = Arc::new(move |event: AssistantEvent| {
                if event.kind == "title" {
                    println!("  title event: {:?}", event.text);
                }
                if event.kind == "text" {
                    first.lock().unwrap().get_or_insert(turn_started.elapsed().as_secs_f32());
                    sink.lock().unwrap().push_str(&event.text);
                }
                Ok(())
            });
            let (stop, receiver) = watch::channel(false);
            stops.push(stop);
            let full = format!("Do not use any tools. {message}");
            hosts.send("live", key.clone(), assistant_host::Turn { conversation: "live".into(), full: full.clone(), next: full, emit, stop: receiver, reply, mode: None }).unwrap();
            let result = runtime.block_on(answer).unwrap();
            println!("{label}: first text {:?}s, done {:.1}s, {result:?}, {:?}", first_text.lock().unwrap(), turn_started.elapsed().as_secs_f32(), text.lock().unwrap());
        }
        // Titles can arrive just after an answer.
        std::thread::sleep(Duration::from_secs(8));
    }

    #[test]
    #[ignore = "Requires GLADE_CODEX_ACP and a signed-in Codex account; makes a live model request"]
    fn live_codex_acp_smoke() {
        let path = assistant_launch::locate(Provider::Codex, None).expect("Set GLADE_CODEX_ACP to an installed adapter");
        let (_stop, receiver) = watch::channel(false);
        let output = Arc::new(Mutex::new(String::new()));
        let sink = output.clone();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let result = runtime
            .block_on(tokio::task::LocalSet::new().run_until(run_agent(
                Provider::Codex,
                path,
                "",
                "Reply with exactly: ACP is connected. Do not use any tools.".into(),
                receiver,
                move |event| {
                    if event.kind == "text" {
                        sink.lock().unwrap().push_str(&event.text);
                    }
                    Ok(())
                },
            )))
            .expect("Live ACP turn should complete");
        assert_eq!(result.stop_reason, "end_turn");
        let text = output.lock().unwrap();
        assert!(
            text.contains("ACP is connected"),
            "Unexpected response to the fixed connection probe: {text:?}"
        );
    }
}
