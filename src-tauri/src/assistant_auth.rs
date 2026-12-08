//! Signing in to an agent through the methods it announces over ACP.
//!
//! Sign-in runs outside the assistant sandbox, with the person's real home, exactly as if they had
//! run the agent's own login command: credentials land where the agent always keeps them, and
//! Codex and Claude runs copy their credentials into a private home; Antigravity uses the user's
//! profile and keyring. No prompt and no note content is sent during sign-in.

use std::ffi::OsString;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;
use serde_json::Value;

use crate::assistant_agents::find_executable;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    /// The agent opens the browser itself after `authenticate`.
    Browser,
    /// The agent's login program runs in a terminal.
    Terminal,
    /// The agent reads a key from its environment; Glade only explains this.
    ApiKey,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthChoice {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub kind: Kind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TerminalCommand {
    pub program: String,
    pub args: Vec<String>,
}

/// Reads the `authMethods` of an initialize response. `base` is how the agent itself is started
/// (program, then any script entry), used by `type: "terminal"` methods that give only arguments.
pub fn parse_methods(methods: &Value, base: &[OsString]) -> Vec<(AuthChoice, Option<TerminalCommand>)> {
    let strings = |value: &Value| -> Vec<String> { value.as_array().into_iter().flatten().filter_map(|v| v.as_str().map(str::to_owned)).collect() };
    methods
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|method| {
            let id = method["id"].as_str()?.to_owned();
            let name = method["name"].as_str().unwrap_or(&id).to_owned();
            let description = method["description"].as_str().map(|d| d.trim().to_owned()).filter(|d| !d.is_empty());
            let lowered = format!("{id} {name}").to_lowercase();
            let (kind, command) = if let Some(terminal) = method.pointer("/_meta/terminal-auth").filter(|t| t["command"].is_string()) {
                let command = TerminalCommand { program: terminal["command"].as_str()?.to_owned(), args: strings(&terminal["args"]) };
                (Kind::Terminal, Some(command))
            } else if method["type"] == "terminal" {
                let mut parts = base.iter().map(|p| p.to_string_lossy().into_owned());
                let program = parts.next()?;
                let mut args: Vec<String> = parts.collect();
                args.extend(strings(&method["args"]));
                (Kind::Terminal, Some(TerminalCommand { program, args }))
            } else if method.pointer("/_meta/api-key").is_some() || lowered.contains("api-key") || lowered.contains("api key") || lowered.contains("api_key") {
                (Kind::ApiKey, None)
            } else {
                (Kind::Browser, None)
            };
            Some((AuthChoice { id, name, description, kind }, command))
        })
        .collect()
}

/// Opens the person's terminal running `command`, and keeps the window open once it finishes.
pub fn open_terminal(command: &TerminalCommand) -> Result<(), String> {
    // A small shell wrapper keeps the window open so the result can be read.
    let mut inner = vec![
        "sh".to_owned(),
        "-c".to_owned(),
        "\"$@\"; status=$?; echo; if [ $status -eq 0 ]; then echo 'Signed in. You can close this window and return to Glade.'; else echo 'Sign-in did not finish.'; fi; read -r _".to_owned(),
        "glade-sign-in".to_owned(),
        command.program.clone(),
    ];
    inner.extend(command.args.iter().cloned());
    let terminals: [(&str, &[&str]); 11] = [
        ("ptyxis", &["--new-window", "--"]),
        ("gnome-terminal", &["--"]),
        ("kgx", &["--"]),
        ("konsole", &["-e"]),
        ("xfce4-terminal", &["-x"]),
        ("kitty", &[]),
        ("alacritty", &["-e"]),
        ("wezterm", &["start", "--"]),
        ("foot", &[]),
        ("x-terminal-emulator", &["-e"]),
        ("xterm", &["-e"]),
    ];
    for (name, prefix) in terminals {
        let Some(program) = find_executable(name) else { continue };
        let spawned = Command::new(program)
            .args(prefix)
            .args(&inner)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if spawned.is_ok() {
            return Ok(());
        }
    }
    Err(format!(
        "Glade could not open a terminal. Run this in one, then come back: {} {}",
        command.program,
        command.args.join(" ")
    ))
}

/// The argument list that starts the agent itself, for `type: "terminal"` methods: its program,
/// and the script entry when it runs on Node or Bun.
pub fn base_command(program: &Path, script_entry: Option<&Path>) -> Vec<OsString> {
    let mut base = vec![program.as_os_str().to_owned()];
    base.extend(script_entry.map(|entry| entry.as_os_str().to_owned()));
    base
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_methods_each_agent_announces() {
        // As announced on 2026-11-28 by codex-acp 2.12.1, claude-agent-acp 0.113.0 and OpenCode 2.3.0.
        let codex = serde_json::json!([
            { "id": "api-key", "name": "API Key", "description": "Use an API key to authenticate", "_meta": { "api-key": { "provider": "openai" } } },
            { "id": "chat-gpt", "name": "ChatGPT", "description": "Use ChatGPT to authenticate" }
        ]);
        let kinds: Vec<_> = parse_methods(&codex, &[]).into_iter().map(|(c, _)| c.kind).collect();
        assert_eq!(kinds, [Kind::ApiKey, Kind::Browser]);

        let claude = serde_json::json!([{
            "id": "claude-ai-login", "name": "Claude Subscription", "description": "Use Claude subscription ", "type": "terminal",
            "args": ["--cli", "auth", "login", "--claudeai"],
            "_meta": { "terminal-auth": { "command": "/usr/bin/bun", "args": ["/x/index.js", "--cli", "auth", "login", "--claudeai"] } }
        }]);
        let (choice, command) = parse_methods(&claude, &[]).remove(0);
        assert_eq!(choice.kind, Kind::Terminal);
        assert_eq!(choice.description.as_deref(), Some("Use Claude subscription"));
        assert_eq!(command.unwrap(), TerminalCommand { program: "/usr/bin/bun".into(), args: ["/x/index.js", "--cli", "auth", "login", "--claudeai"].map(String::from).to_vec() });

        let opencode = serde_json::json!([{ "id": "opencode-login", "name": "Login with opencode", "_meta": { "terminal-auth": { "command": "opencode", "args": ["auth", "login"] } } }]);
        assert_eq!(parse_methods(&opencode, &[]).remove(0).1.unwrap().args, ["auth", "login"]);
    }

    #[test]
    fn plain_terminal_methods_reuse_how_the_agent_starts() {
        let method = serde_json::json!([{ "id": "setup", "name": "Run in terminal", "type": "terminal", "args": ["--setup"] }]);
        let base = [OsString::from("/opt/agent/agent")];
        let command = parse_methods(&method, &base).remove(0).1.unwrap();
        assert_eq!(command, TerminalCommand { program: "/opt/agent/agent".into(), args: vec!["--setup".into()] });
    }
}
