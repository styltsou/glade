//! How each supported agent is found, prepared and started.
//!
//! Every agent runs with a private, throwaway HOME. Only its sign-in data is copied in; the
//! user's own agent settings, MCP servers, hooks and history are never inherited. Agents work in
//! the notes folder with their own tools, under their own safety boundary. The defaults here:
//! edits inside the folder go ahead; shell commands, the web and anything outside the folder ask
//! (see docs/specs/ai-native-agent-tools.md).

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{assistant_agents::find_executable, assistant_registry, config};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    #[default]
    Codex,
    Claude,
    Opencode,
    Gemini,
}

impl Provider {
    pub fn id(self) -> &'static str {
        match self {
            Provider::Codex => "codex",
            Provider::Claude => "claude",
            Provider::Opencode => "opencode",
            Provider::Gemini => "gemini",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Provider::Codex => "Codex",
            Provider::Claude => "Claude Code",
            Provider::Opencode => "OpenCode",
            Provider::Gemini => "Gemini CLI",
        }
    }

    pub fn login(self) -> &'static str {
        match self {
            Provider::Codex => "codex login",
            Provider::Claude => "claude",
            Provider::Opencode => "opencode auth login",
            Provider::Gemini => "gemini",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        [Provider::Codex, Provider::Claude, Provider::Opencode, Provider::Gemini]
            .into_iter()
            .find(|p| p.id() == id)
    }
}

/// ACP adapter packages Nudge installs per project, for agents that do not speak ACP themselves.
fn nudge_package(provider: Provider) -> Option<&'static str> {
    match provider {
        Provider::Codex => Some("codex-acp"),
        Provider::Claude => Some("claude-agent-acp"),
        Provider::Opencode | Provider::Gemini => None,
    }
}

fn nudge_adapter(root: Option<&Path>, provider: Provider) -> Option<PathBuf> {
    crate::assistant_agents::nudge_adapter(root?, provider.id(), nudge_package(provider)?)
}

/// What Glade installed from the ACP Registry.
fn glade_installed(provider: Provider) -> Option<PathBuf> {
    assistant_registry::installed(provider).map(|installed| installed.entry)
}

/// The program or script entry Glade would start for this agent. What is already on the
/// machine comes first; Glade's own install from the ACP Registry is the fallback.
pub fn locate(provider: Provider, root: Option<&Path>, override_path: Option<&str>) -> Option<PathBuf> {
    if let Some(path) = override_path.map(str::trim).filter(|p| !p.is_empty()) {
        return PathBuf::from(path).canonicalize().ok().filter(|p| p.is_file());
    }
    match provider {
        Provider::Codex => std::env::var_os("GLADE_CODEX_ACP")
            .and_then(|p| PathBuf::from(p).canonicalize().ok())
            .filter(|p| p.is_file())
            .or_else(|| find_executable("codex-acp"))
            .or_else(|| remembered(provider, || nudge_adapter(root, provider)))
            .or_else(|| glade_installed(provider)),
        Provider::Claude => find_executable("claude-agent-acp")
            .or_else(|| remembered(provider, || nudge_adapter(root, provider)))
            .or_else(|| glade_installed(provider)),
        Provider::Opencode => find_executable("opencode").or_else(|| glade_installed(provider)),
        Provider::Gemini => find_executable("gemini").or_else(|| glade_installed(provider)),
    }
}

/// A Nudge adapter lives in some project folder. Remember the one found, so opening a
/// different folder later still finds it.
fn remembered(provider: Provider, find: impl FnOnce() -> Option<PathBuf>) -> Option<PathBuf> {
    let name = if provider == Provider::Codex { "assistant-runtime-path".to_owned() } else { format!("assistant-runtime-path-{}", provider.id()) };
    let cache = config::get_config_dir().ok().map(|d| d.join(name));
    if let Some(path) = cache
        .as_ref()
        .and_then(|file| std::fs::read_to_string(file).ok())
        .map(|text| PathBuf::from(text.trim()))
        .filter(|path| path.is_file())
    {
        return path.canonicalize().ok();
    }
    let path = find()?;
    if let Some(cache) = cache {
        let _ = std::fs::write(cache, path.to_string_lossy().as_bytes());
    }
    Some(path)
}

/// How to start one agent: its program, arguments, extra environment and readable runtime roots.
pub struct Launch {
    pub provider: Provider,
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub env: Vec<(&'static str, OsString)>,
    /// Readable runtime roots, for the Landlock layer if it is kept (an open question).
    #[allow(dead_code)]
    pub reads: Vec<PathBuf>,
    /// A session mode the agent must offer and be switched into before prompting.
    pub mode: Option<&'static str>,
}

/// Directory a runtime needs to read: its package root for JavaScript, else its own folder.
pub fn read_root(path: &Path) -> PathBuf {
    path.ancestors()
        .find(|p| p.file_name().is_some_and(|n| n == "node_modules"))
        .or_else(|| path.parent())
        .unwrap_or(path)
        .to_path_buf()
}

fn is_script(path: &Path) -> bool {
    if path.extension().is_some_and(|e| e == "js" || e == "mjs" || e == "cjs") {
        return true;
    }
    let mut head = [0u8; 128];
    let read = std::fs::File::open(path).and_then(|mut f| std::io::Read::read(&mut f, &mut head)).unwrap_or(0);
    let head = &head[..read];
    head.starts_with(b"#!") && head.split(|b| *b == b'\n').next().is_some_and(|line| line.windows(4).any(|w| w == b"node"))
}

/// Prepares `home` (the run's private HOME) and returns how to start `provider` from `entry`.
/// `user_home` is the real home, read only for sign-in data.
pub fn launch(provider: Provider, entry: PathBuf, home: &Path, user_home: Option<&Path>, model: &str) -> Result<Launch, String> {
    let mut reads = vec![read_root(&entry)];
    let (program, mut args) = if is_script(&entry) {
        // Codex's adapter was validated under Bun; the others are Node programs.
        let runtime = if provider == Provider::Codex {
            find_executable("bun").or_else(|| find_executable("node"))
        } else {
            find_executable("node").or_else(|| find_executable("bun"))
        }
        .ok_or_else(|| format!("{} needs Node or Bun on this machine", provider.name()))?;
        reads.push(read_root(&runtime));
        (runtime, vec![entry.clone().into_os_string()])
    } else {
        (entry.clone(), Vec::new())
    };
    let mut env: Vec<(&'static str, OsString)> = Vec::new();
    let mut mode = None;
    match provider {
        Provider::Codex => {
            let profile = home.join("codex");
            std::fs::create_dir_all(&profile).map_err(|_| "Could not create the assistant profile")?;
            let codex_home = std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| user_home.map(|h| h.join(".codex")));
            if let Some(codex_home) = codex_home {
                copy_private(&codex_home.join("auth.json"), &profile.join("auth.json"))?;
            }
            // The person's Codex first; a full install from the registry brings its own.
            let bundled = entry.ancestors().find(|p| p.ends_with("node_modules")).map(|modules| modules.join(".bin/codex")).filter(|p| p.exists());
            if let Some(codex) = find_executable("codex").or(bundled) {
                reads.push(read_root(&codex));
                env.push(("CODEX_PATH", codex.into_os_string()));
            }
            // Codex's own sandbox: writes only inside the folder, no network; it asks for the rest.
            let mut config = serde_json::json!({"sandbox_mode":"workspace-write","approval_policy":"on-request","web_search":"disabled","mcp_servers":{}});
            if !model.is_empty() {
                config["model"] = model.into();
            }
            env.push(("CODEX_HOME", profile.into_os_string()));
            env.push(("CODEX_CONFIG", config.to_string().into()));
            env.push(("INITIAL_AGENT_MODE", "workspace-write".into()));
            mode = Some("workspace-write");
        }
        Provider::Claude => {
            let profile = home.join(".claude");
            std::fs::create_dir_all(&profile).map_err(|_| "Could not create the assistant profile")?;
            if let Some(user_home) = user_home {
                copy_private(&user_home.join(".claude/.credentials.json"), &profile.join(".credentials.json"))?;
            }
            // Edits inside the folder go ahead; everything else asks through the approval card.
            let settings = serde_json::json!({ "permissions": { "defaultMode": "acceptEdits" } });
            std::fs::write(profile.join("settings.json"), settings.to_string()).map_err(|_| "Could not prepare the assistant profile")?;
            // A self-contained registry build carries its own Claude Code. Otherwise the adapter
            // starts the person's `claude`, and would look for a bundled copy without it.
            let bundled = assistant_registry::installed(Provider::Claude).is_some_and(|i| i.bundled && i.entry == entry);
            if !bundled {
                let claude = find_executable("claude").ok_or("Claude Code needs the claude command installed")?;
                reads.push(read_root(&claude));
                env.push(("CLAUDE_CODE_EXECUTABLE", claude.into_os_string()));
            }
            if !model.is_empty() {
                env.push(("ANTHROPIC_MODEL", model.into()));
            }
            env.push(("DISABLE_AUTOUPDATER", "1".into()));
        }
        Provider::Opencode => {
            // `acp` starts a private `serve --stdio` child, which inherits the sandbox. The private
            // HOME hides any background service's config, so it cannot attach to one outside.
            args.push("acp".into());
            let mut config = serde_json::json!({ "autoupdate": false, "share": "disabled", "permission": { "edit": "allow", "bash": "ask", "webfetch": "ask" } });
            if !model.is_empty() {
                config["model"] = model.into();
            }
            env.push(("OPENCODE_CONFIG_CONTENT", config.to_string().into()));
        }
        Provider::Gemini => {
            // Newer versions prefer `--acp` but still accept this; older ones know only this.
            args.push("--experimental-acp".into());
            if !model.is_empty() {
                args.extend(["--model".into(), model.into()]);
            }
            let profile = home.join(".gemini");
            std::fs::create_dir_all(&profile).map_err(|_| "Could not create the assistant profile")?;
            if let Some(user_home) = user_home {
                let source = user_home.join(".gemini");
                for file in ["oauth_creds.json", "google_accounts.json"] {
                    copy_private(&source.join(file), &profile.join(file))?;
                }
                // Carry over only which sign-in method is chosen, in the shape the user's version uses.
                if let Some(settings) = std::fs::read(source.join("settings.json")).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) {
                    let mut auth = serde_json::json!({});
                    if let Some(kind) = settings.get("selectedAuthType") {
                        auth["selectedAuthType"] = kind.clone();
                    }
                    if let Some(kind) = settings.pointer("/security/auth/selectedType") {
                        auth["security"] = serde_json::json!({ "auth": { "selectedType": kind } });
                    }
                    std::fs::write(profile.join("settings.json"), auth.to_string()).map_err(|_| "Could not prepare the assistant profile")?;
                }
            }
        }
    }
    Ok(Launch { provider, program, args, env, reads, mode })
}

/// Copies a small private file (sign-in data) if it exists.
fn copy_private(source: &Path, target: &Path) -> Result<(), String> {
    if !source.is_file() {
        return Ok(());
    }
    let size = std::fs::metadata(source).map_err(|_| "Could not read the agent's sign-in state")?.len();
    if size > 256_000 {
        return Err("The agent's sign-in state is unexpectedly large".into());
    }
    std::fs::copy(source, target).map_err(|_| "Could not pass the agent's sign-in to the assistant")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(target, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env<'a>(launch: &'a Launch, key: &str) -> Option<&'a str> {
        launch.env.iter().find(|(k, _)| *k == key).and_then(|(_, v)| v.to_str())
    }

    #[test]
    fn opencode_edits_and_asks_before_commands_and_the_web() {
        let home = tempfile::tempdir().unwrap();
        let launch = launch(Provider::Opencode, PathBuf::from("/usr/bin/true"), home.path(), None, "opencode/big-pickle").unwrap();
        assert_eq!(launch.args, [OsString::from("acp")]);
        let config: serde_json::Value = serde_json::from_str(env(&launch, "OPENCODE_CONFIG_CONTENT").unwrap()).unwrap();
        assert_eq!(config["permission"], serde_json::json!({ "edit": "allow", "bash": "ask", "webfetch": "ask" }));
        assert_eq!(config["model"], "opencode/big-pickle");
        assert_eq!(launch.mode, None);
    }

    #[test]
    fn claude_gets_only_its_credentials_and_accepts_edits() {
        let user = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(user.path().join(".claude/projects")).unwrap();
        std::fs::write(user.path().join(".claude/.credentials.json"), "{}").unwrap();
        std::fs::write(user.path().join(".claude/settings.json"), r#"{"hooks":{}}"#).unwrap();
        let home = tempfile::tempdir().unwrap();
        let result = launch(Provider::Claude, PathBuf::from("/usr/bin/true"), home.path(), Some(user.path()), "");
        // Without Claude Code installed there is nothing to start, and the launch says so.
        assert_eq!(result.is_ok(), find_executable("claude").is_some());
        assert!(home.path().join(".claude/.credentials.json").is_file());
        assert!(!home.path().join(".claude/projects").exists());
        let settings = std::fs::read_to_string(home.path().join(".claude/settings.json")).unwrap();
        assert!(settings.contains("\"acceptEdits\"") && !settings.contains("deny") && !settings.contains("hooks"));
    }

    #[test]
    fn gemini_keeps_the_sign_in_method_but_not_other_settings() {
        let user = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(user.path().join(".gemini")).unwrap();
        std::fs::write(user.path().join(".gemini/oauth_creds.json"), "{}").unwrap();
        std::fs::write(user.path().join(".gemini/settings.json"), r#"{"security":{"auth":{"selectedType":"oauth-personal"}},"mcpServers":{"x":{}}}"#).unwrap();
        let home = tempfile::tempdir().unwrap();
        let launch = launch(Provider::Gemini, PathBuf::from("/usr/bin/true"), home.path(), Some(user.path()), "gemini-2.5-pro").unwrap();
        assert!(launch.args.contains(&OsString::from("--experimental-acp")));
        assert!(launch.args.contains(&OsString::from("gemini-2.5-pro")));
        let settings = std::fs::read_to_string(home.path().join(".gemini/settings.json")).unwrap();
        assert!(settings.contains("oauth-personal") && !settings.contains("mcpServers"));
    }

    #[test]
    fn codex_works_in_its_workspace_mode_and_asks_for_the_rest() {
        let home = tempfile::tempdir().unwrap();
        let launch = launch(Provider::Codex, PathBuf::from("/usr/bin/true"), home.path(), None, "").unwrap();
        assert_eq!(launch.mode, Some("workspace-write"));
        let config = env(&launch, "CODEX_CONFIG").unwrap();
        assert!(config.contains("\"sandbox_mode\":\"workspace-write\"") && config.contains("\"approval_policy\":\"on-request\""));
    }
}
