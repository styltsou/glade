//! Finds the coding-agent CLIs a person already has, the way Nudge does: by name on PATH,
//! with a version and sign-in probe. A desktop launch rarely inherits the shell's PATH, so the
//! login shell's PATH and the usual per-user install folders are searched as well.

use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::{assistant_launch::Provider, assistant_registry};

const PROBE_TIMEOUT: Duration = Duration::from_secs(4);
const PROBE_OUTPUT: usize = 64 * 1024;

/// Every directory an executable may be found in, most specific first.
pub fn search_path() -> &'static [PathBuf] {
    static DIRECTORIES: OnceLock<Vec<PathBuf>> = OnceLock::new();
    DIRECTORIES.get_or_init(|| {
        let mut directories: Vec<PathBuf> =
            std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
        directories.extend(login_shell_path());
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            for folder in [
                ".local/bin",
                ".bun/bin",
                ".npm-global/bin",
                ".cargo/bin",
                ".opencode/bin",
                ".volta/bin",
                ".deno/bin",
                ".claude/local",
                "bin",
            ] {
                directories.push(home.join(folder));
            }
            // nvm keeps each Node version apart; newest first.
            if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
                let mut bins: Vec<_> = versions.flatten().map(|v| v.path().join("bin")).collect();
                bins.sort();
                directories.extend(bins.into_iter().rev());
            }
        }
        directories.extend(["/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
        let mut seen = HashSet::new();
        directories.retain(|d| d.is_absolute() && seen.insert(d.clone()));
        directories
    })
}

/// Start resolving the search path off the main thread, so the first lookup does not wait on a shell.
pub fn warm_up() {
    std::thread::spawn(|| {
        search_path();
    });
}

pub fn find_executable(name: &str) -> Option<PathBuf> {
    search_path()
        .iter()
        .map(|directory| directory.join(name))
        .find(|path| path.is_file())
        .and_then(|path| path.canonicalize().ok())
}

/// The PATH an interactive login shell sets up (nvm, npm prefixes, Homebrew…).
#[cfg(unix)]
fn login_shell_path() -> Vec<PathBuf> {
    const MARK: &str = "__GLADE_PATH__";
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let script = format!("printf '\\n{MARK}%s{MARK}\\n' \"$PATH\"");
    let Some((_, output)) = run(Path::new(&shell), &["-ilc", &script]) else {
        return Vec::new();
    };
    output
        .split(MARK)
        .nth(1)
        .map(|path| std::env::split_paths(path).collect())
        .unwrap_or_default()
}

#[cfg(not(unix))]
fn login_shell_path() -> Vec<PathBuf> {
    Vec::new()
}

/// Runs a probe with no input, a deadline and bounded output. Returns (succeeded, stdout + stderr).
fn run(program: &Path, args: &[&str]) -> Option<(bool, String)> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("NO_COLOR", "1")
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    // Drain both pipes on their own threads so a chatty program cannot block on a full pipe.
    let out = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = (&mut stdout).take(PROBE_OUTPUT as u64).read_to_end(&mut buffer);
        buffer
    });
    let err = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = (&mut stderr).take(PROBE_OUTPUT as u64).read_to_end(&mut buffer);
        buffer
    });
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    let mut text = String::from_utf8_lossy(&out.join().unwrap_or_default()).into_owned();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&err.join().unwrap_or_default()));
    Some((status?.success(), text))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Auth {
    SignedIn,
    LoginRequired,
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    id: &'static str,
    name: &'static str,
    /// Command to sign in, shown when sign-in is needed.
    login: &'static str,
    installed: bool,
    version: Option<String>,
    auth: Auth,
    /// How the CLI is signed in ("ChatGPT", "API key"…), when it says.
    account: Option<&'static str>,
    /// The email of that account, for the agents that keep it where it can be read.
    email: Option<String>,
    /// Whether Glade can run this agent today.
    supported: bool,
    /// The ACP entry Glade would start for it.
    runtime: Option<String>,
    /// Glade can install it from the ACP Registry.
    installable: bool,
    /// Where it comes from: "system" (already on this machine) or "glade" (installed by Glade).
    source: Option<&'static str>,
    /// The ACP Registry's current version, when it is newer than Glade's install.
    update: Option<String>,
}

struct Spec {
    id: &'static str,
    name: &'static str,
    binary: &'static str,
    login: &'static str,
    auth_args: &'static [&'static str],
}

const AGENTS: [Spec; 4] = [
    Spec { id: "codex", name: "Codex", binary: "codex", login: "codex login", auth_args: &["login", "status"] },
    Spec { id: "claude", name: "Claude Code", binary: "claude", login: "claude", auth_args: &["auth", "status"] },
    Spec { id: "opencode", name: "OpenCode", binary: "opencode", login: "opencode auth login", auth_args: &[] },
    Spec { id: "antigravity", name: "Antigravity CLI", binary: "agy", login: "agy acp --login", auth_args: &[] },
];

/// Probes every known agent concurrently; each probe is bounded by `PROBE_TIMEOUT`.
/// `runtime` finds the ACP entry Glade would start for an agent.
pub fn detect(runtime: &(dyn Fn(Provider) -> Option<PathBuf> + Sync)) -> Vec<AgentInfo> {
    std::thread::scope(|scope| {
        let handles: Vec<_> = AGENTS
            .iter()
            .map(|spec| scope.spawn(move || detect_one(spec, runtime)))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    })
}

fn detect_one(spec: &Spec, runtime: &(dyn Fn(Provider) -> Option<PathBuf> + Sync)) -> AgentInfo {
    let provider = Provider::from_id(spec.id).unwrap_or_default();
    let path = find_executable(spec.binary);
    let glade = assistant_registry::installed(provider);
    let runtime = runtime(provider);
    let from_glade = glade.as_ref().is_some_and(|g| runtime.as_ref() == Some(&g.entry));
    let version = if from_glade {
        glade.as_ref().map(|g| g.version.clone())
    } else {
        path.as_deref().and_then(|p| run(p, &["--version"])).filter(|(ok, _)| *ok).and_then(|(_, output)| parse_version(&output))
    };
    // The CLI says best when it is there; otherwise the agent's own credential files do.
    let answer = path.as_deref().filter(|_| !spec.auth_args.is_empty()).and_then(|p| run(p, spec.auth_args));
    let (auth, account) = answer.as_ref().map_or((Auth::Unknown, None), |(ok, output)| parse_auth(spec.id, *ok, output));
    let (auth, account) = if auth == Auth::Unknown { stored_auth(spec.id) } else { (auth, account) };
    // An API key is no one's account, even where an earlier account is still on disk.
    let email = (auth == Auth::SignedIn && account != Some("API key"))
        .then(|| account_email(spec.id, answer.as_ref().map(|(_, output)| output.as_str())))
        .flatten();
    let registry = assistant_registry::entry(provider);
    AgentInfo {
        id: spec.id,
        name: spec.name,
        login: spec.login,
        installed: path.is_some() || glade.is_some(),
        version,
        auth,
        account,
        email,
        supported: true,
        installable: runtime.is_none() && assistant_registry::plan(provider).is_ok(),
        source: runtime.as_ref().map(|_| if from_glade { "glade" } else { "system" }),
        update: glade.filter(|_| from_glade).zip(registry).filter(|(g, r)| g.version != r.version).map(|(_, r)| r.version),
        runtime: runtime.map(|p| p.to_string_lossy().into_owned()),
    }
}

fn parse_version(output: &str) -> Option<String> {
    regex::Regex::new(r"\bv?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b")
        .ok()?
        .captures(output)
        .map(|c| c[1].to_owned())
}

fn parse_auth(id: &str, ok: bool, output: &str) -> (Auth, Option<&'static str>) {
    let lower = output.to_lowercase();
    match id {
        "codex" => {
            if lower.contains("not logged in") {
                (Auth::LoginRequired, None)
            } else if ok && lower.contains("logged in") {
                let account = if lower.contains("chatgpt") { Some("ChatGPT") } else if lower.contains("api key") { Some("API key") } else { None };
                (Auth::SignedIn, account)
            } else {
                (Auth::Unknown, None)
            }
        }
        "claude" => {
            let Some(data) = json_in(output) else {
                return (Auth::Unknown, None);
            };
            match data["loggedIn"].as_bool() {
                Some(false) => (Auth::LoginRequired, None),
                Some(true) if ok => {
                    let account = match data["authMethod"].as_str() {
                        Some("claude.ai") => Some("Claude account"),
                        Some("api_key" | "api_key_helper" | "third_party") => Some("API key"),
                        _ => None,
                    };
                    (Auth::SignedIn, account)
                }
                _ => (Auth::Unknown, None),
            }
        }
        _ => (Auth::Unknown, None),
    }
}

/// Who is signed in: as Claude Code's own status says, or as it or Codex wrote down at sign-in.
/// Only the address is taken from those files.
fn account_email(id: &str, status: Option<&str>) -> Option<String> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let json = |path: PathBuf| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(path).ok()?).ok();
    let found = match id {
        "claude" => status.and_then(json_in).and_then(|data| data["email"].as_str().map(str::to_owned))
            .or_else(|| json(home.join(".claude.json"))?["oauthAccount"]["emailAddress"].as_str().map(str::to_owned)),
        "codex" => {
            let folder = std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".codex"));
            token_email(json(folder.join("auth.json"))?["tokens"]["id_token"].as_str()?)
        }
        _ => None,
    }?;
    let found = found.trim();
    (found.contains('@') && found.len() <= 254 && !found.contains(char::is_whitespace)).then(|| found.to_owned())
}

/// Stands for the account an agent is signed in with, so that a change of it shows. It leaves out the
/// tokens, which are renewed without the account changing. OpenCode and Antigravity don't say: always 0.
pub fn account_mark(id: &str) -> u64 {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else { return 0 };
    let codex = std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".codex"));
    account_mark_in(id, &home, &codex)
}

fn account_mark_in(id: &str, home: &Path, codex: &Path) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let json = |path: PathBuf| std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok()).unwrap_or_default();
    let text = |value: &serde_json::Value| value.as_str().map(str::to_owned);
    let account = match id {
        "claude" => {
            let account = &json(home.join(".claude.json"))["oauthAccount"];
            let signed_in = home.join(".claude/.credentials.json").is_file();
            [signed_in.then(String::new), text(&account["accountUuid"]), text(&account["emailAddress"]), text(&account["organizationUuid"])]
        }
        "codex" => {
            let auth = json(codex.join("auth.json"));
            let tokens = &auth["tokens"];
            [text(&auth["OPENAI_API_KEY"]), text(&tokens["account_id"]), tokens["id_token"].as_str().and_then(token_email), tokens["refresh_token"].is_string().then(String::new)]
        }
        _ => return 0,
    };
    let mut hasher = DefaultHasher::new();
    account.hash(&mut hasher);
    hasher.finish()
}

/// The address in a sign-in token (a JWT), which is only read, never checked or sent.
fn token_email(token: &str) -> Option<String> {
    use base64::Engine;
    let claims = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?.trim_end_matches('=')).ok()?;
    let claims: serde_json::Value = serde_json::from_slice(&claims).ok()?;
    claims["email"].as_str().or_else(|| claims["https://api.openai.com/profile"]["email"].as_str()).map(str::to_owned)
}

/// The JSON a command printed, past anything it said before it and after it.
fn json_in(output: &str) -> Option<serde_json::Value> {
    let start = output.find('{')?;
    serde_json::Deserializer::from_str(&output[start..]).into_iter::<serde_json::Value>().next()?.ok()
}

/// Sign-in an agent keeps on disk or reads from its environment, for when there is no CLI to ask.
fn stored_auth(id: &str) -> (Auth, Option<&'static str>) {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let file = |relative: &str| home.as_ref().is_some_and(|h| h.join(relative).is_file());
    let env = |keys: &[&str]| keys.iter().any(|k| std::env::var_os(k).is_some_and(|v| !v.is_empty()));
    match id {
        "codex" => {
            let codex_home = std::env::var_os("CODEX_HOME").map(PathBuf::from);
            if codex_home.map_or(file(".codex/auth.json"), |h| h.join("auth.json").is_file()) {
                (Auth::SignedIn, None)
            } else if env(&["OPENAI_API_KEY", "CODEX_API_KEY"]) {
                (Auth::SignedIn, Some("API key"))
            } else {
                (Auth::LoginRequired, None)
            }
        }
        "claude" if file(".claude/.credentials.json") => (Auth::SignedIn, None),
        "claude" if env(&["ANTHROPIC_API_KEY"]) => (Auth::SignedIn, Some("API key")),
        "claude" => (Auth::LoginRequired, None),
        "antigravity" if env(&["GEMINI_API_KEY"]) => (Auth::SignedIn, Some("API key")),
        // Credentials are in the system keyring; their presence cannot be inferred from Gemini CLI files.
        "antigravity" => (Auth::Unknown, None),
        // OpenCode works without an account through its free models.
        _ => (Auth::Unknown, None),
    }
}

/// Nudge installs adapters per project. Look in this project, its ancestors and siblings,
/// checking only the exact entry point.
pub fn nudge_adapter(root: &Path, provider: &str, package: &str) -> Option<PathBuf> {
    let entry = format!(".nudge/agents/{provider}/node_modules/@agentclientprotocol/{package}/dist/index.js");
    for ancestor in root.ancestors().take(3) {
        let path = ancestor.join(&entry);
        if path.is_file() {
            return path.canonicalize().ok();
        }
    }
    let parent = root.parent()?;
    std::fs::read_dir(parent)
        .ok()?
        .take(100)
        .flatten()
        .map(|item| item.path().join(&entry))
        .find(|path| path.is_file())
        .and_then(|path| path.canonicalize().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_versions_from_cli_banners() {
        assert_eq!(parse_version("codex-cli 0.63.0\n").as_deref(), Some("0.63.0"));
        assert_eq!(parse_version("2.0.14 (Claude Code)").as_deref(), Some("2.0.14"));
        assert_eq!(parse_version("opencode v2.3.0").as_deref(), Some("2.3.0"));
        assert_eq!(parse_version("no version here"), None);
    }

    #[test]
    fn reads_codex_sign_in() {
        assert_eq!(parse_auth("codex", true, "Logged in using ChatGPT"), (Auth::SignedIn, Some("ChatGPT")));
        assert_eq!(parse_auth("codex", true, "Logged in using an API key - sk-…"), (Auth::SignedIn, Some("API key")));
        assert_eq!(parse_auth("codex", false, "Not logged in"), (Auth::LoginRequired, None));
        assert_eq!(parse_auth("codex", false, "error: unknown command"), (Auth::Unknown, None));
    }

    #[test]
    fn reads_claude_sign_in() {
        assert_eq!(parse_auth("claude", true, r#"{"loggedIn":true,"authMethod":"claude.ai"}"#), (Auth::SignedIn, Some("Claude account")));
        assert_eq!(parse_auth("claude", false, r#"{"loggedIn":false}"#), (Auth::LoginRequired, None));
        assert_eq!(parse_auth("claude", true, "Usage: claude [options]"), (Auth::Unknown, None));
    }

    #[test]
    fn reads_the_email_of_an_account() {
        assert_eq!(account_email("claude", Some("{\"loggedIn\":true,\"email\":\"me@example.com\"}\na warning")).as_deref(), Some("me@example.com"));
        use base64::Engine;
        let token = |claims: &str| format!("header.{}.signature", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims));
        assert_eq!(token_email(&token(r#"{"email":"me@example.com"}"#)).as_deref(), Some("me@example.com"));
        assert_eq!(token_email(&token(r#"{"https://api.openai.com/profile":{"email":"me@example.com"}}"#)).as_deref(), Some("me@example.com"));
        assert_eq!(token_email(&token(r#"{"sub":"1"}"#)), None);
        assert_eq!(token_email("not a token"), None);
        assert_eq!(account_email("opencode", None), None);
    }

    #[test]
    fn notices_another_account_but_not_a_renewed_token() {
        let home = tempfile::tempdir().unwrap();
        let (home, codex) = (home.path(), home.path().join(".codex"));
        std::fs::create_dir_all(&codex).unwrap();
        std::fs::create_dir_all(home.join(".claude")).unwrap();
        let signed_in = |account: &str, token: &str| {
            std::fs::write(codex.join("auth.json"), format!(r#"{{"tokens":{{"account_id":"{account}","access_token":"{token}","refresh_token":"{token}"}}}}"#)).unwrap();
            std::fs::write(home.join(".claude/.credentials.json"), token).unwrap();
            std::fs::write(home.join(".claude.json"), format!(r#"{{"numStartups":{},"oauthAccount":{{"accountUuid":"{account}"}}}}"#, token.len())).unwrap();
            ["codex", "claude"].map(|id| account_mark_in(id, home, &codex))
        };
        let first = signed_in("one", "token");
        assert_eq!(signed_in("one", "renewed token"), first);
        let second = signed_in("two", "token");
        assert!(second[0] != first[0] && second[1] != first[1]);
        std::fs::remove_file(codex.join("auth.json")).unwrap();
        std::fs::remove_file(home.join(".claude/.credentials.json")).unwrap();
        assert!(account_mark_in("codex", home, &codex) != second[0] && account_mark_in("claude", home, &codex) != second[1]);
        assert_eq!(account_mark_in("opencode", home, &codex), 0);
    }

    /// `cargo test --lib live_detect -- --ignored --nocapture` lists what this machine has.
    #[test]
    #[ignore]
    fn live_detect() {
        let started = Instant::now();
        for agent in detect(&|provider| crate::assistant_launch::locate(provider, None)) {
            // Without the address itself: this output gets pasted around.
            let email = agent.email.is_some();
            println!("email found: {email}, {:?}", AgentInfo { email: None, ..agent });
        }
        println!("took {:?}", started.elapsed());
    }

    #[cfg(unix)]
    #[test]
    fn probes_time_out_and_capture_both_streams() {
        let (ok, output) = run(Path::new("/bin/sh"), &["-c", "echo out; echo err >&2"]).unwrap();
        assert!(ok);
        assert!(output.contains("out") && output.contains("err"));
    }
}
