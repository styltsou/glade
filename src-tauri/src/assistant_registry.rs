//! Agents from the ACP Registry (https://agentclientprotocol.com/registry), installed into
//! Glade's app data the way Zed installs them: a pinned version, a verified download, no
//! global changes. An agent already on the machine is always preferred over a download.

use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use crate::{assistant_agents::find_executable, assistant_launch::Provider, config};

const INDEX_URL: &str = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
/// Used until the first successful fetch, and whenever the registry cannot be reached.
const SNAPSHOT: &str = include_str!("agent_registry.json");
const MAX_ARCHIVE: u64 = 1 << 30;

pub fn registry_id(provider: Provider) -> &'static str {
    match provider {
        Provider::Codex => "codex-acp",
        Provider::Claude => "claude-acp",
        Provider::Opencode => "opencode",
        Provider::Antigravity => "antigravity-cli",
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Entry {
    pub version: String,
    pub distribution: Distribution,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Distribution {
    #[serde(default)]
    pub binary: HashMap<String, Binary>,
    pub npx: Option<Npx>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Binary {
    pub archive: String,
    pub cmd: String,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Npx {
    pub package: String,
}

#[derive(Deserialize)]
struct Index {
    agents: Vec<serde_json::Value>,
}

fn find_entry(text: &str, id: &str) -> Option<Entry> {
    let index: Index = serde_json::from_str(text).ok()?;
    index
        .agents
        .into_iter()
        .filter(|agent| agent["id"] == id)
        .find_map(|agent| serde_json::from_value(agent).ok())
}

fn cache_path() -> Option<PathBuf> {
    config::get_config_dir().ok().map(|d| d.join("agent-registry.json"))
}

/// The registry entry for an agent: the last fetched index when it has one, else the snapshot.
pub fn entry(provider: Provider) -> Option<Entry> {
    if provider == Provider::Antigravity { return None; }
    let id = registry_id(provider);
    cache_path()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| find_entry(&text, id))
        .or_else(|| find_entry(SNAPSHOT, id))
}

/// A client with the app's TLS set up, for whatever else is left to choose.
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder().connect_timeout(Duration::from_secs(20))
}

fn client() -> Result<reqwest::Client, String> {
    client_builder()
        .user_agent(concat!("Glade/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "Could not prepare a network connection".to_owned())
}

/// Fetches the latest index and keeps the entries Glade supports. Offline, the cache stays.
pub async fn refresh() -> Result<(), String> {
    let text = client()?
        .get(INDEX_URL)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "Could not reach the ACP Registry")?
        .text()
        .await
        .map_err(|_| "Could not read the ACP Registry")?;
    let index: Index = serde_json::from_str(&text).map_err(|_| "The ACP Registry sent an unexpected format")?;
    let supported = [Provider::Codex, Provider::Claude, Provider::Opencode].map(registry_id);
    let agents: Vec<_> = index
        .agents
        .into_iter()
        .filter(|agent| supported.iter().any(|id| agent["id"] == *id))
        .filter(|agent| serde_json::from_value::<Entry>(agent.clone()).is_ok())
        .collect();
    if agents.is_empty() {
        return Err("The ACP Registry listed none of Glade's agents".into());
    }
    let path = cache_path().ok_or("Could not locate Glade's app data")?;
    std::fs::write(path, serde_json::json!({ "agents": agents }).to_string()).map_err(|_| "Could not save the registry".into())
}

/// The registry's name for this machine (`linux-x86_64`, `darwin-aarch64`…).
pub fn platform() -> Option<&'static str> {
    let musl = cfg!(target_os = "linux")
        && std::fs::read_dir("/lib").is_ok_and(|d| d.flatten().any(|e| e.file_name().to_string_lossy().starts_with("ld-musl-")))
        && !Path::new("/lib64/ld-linux-x86-64.so.2").exists();
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") if musl => "linux-x86_64-musl",
        ("linux", "x86_64") => "linux-x86_64",
        ("linux", "aarch64") if musl => "linux-aarch64-musl",
        ("linux", "aarch64") => "linux-aarch64",
        ("macos", "aarch64") => "darwin-aarch64",
        ("macos", "x86_64") => "darwin-x86_64",
        ("windows", "x86_64") => "windows-x86_64",
        ("windows", "aarch64") => "windows-aarch64",
        _ => return None,
    })
}

/// What Glade installed for an agent. Recorded beside the files as `installed.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Installed {
    pub version: String,
    pub entry: PathBuf,
    /// The download carries the agent's own CLI, so no separate install is needed.
    pub bundled: bool,
}

fn agent_directory(provider: Provider) -> Option<PathBuf> {
    config::get_config_dir().ok().map(|d| d.join("agents").join(provider.id()))
}

pub fn installed(provider: Provider) -> Option<Installed> {
    let directory = agent_directory(provider)?.canonicalize().ok()?;
    let manifest: Installed = serde_json::from_slice(&std::fs::read(directory.join("installed.json")).ok()?).ok()?;
    let entry = manifest.entry.canonicalize().ok()?;
    (entry.starts_with(&directory) && entry.is_file()).then_some(Installed { entry, ..manifest })
}

/// How an install will happen.
#[derive(Debug, Clone)]
pub enum Plan {
    /// A self-contained build for this platform.
    Binary(Binary),
    /// The npm package; `slim` skips optional packages because the person's own CLI is used.
    Npm { package: String, slim: bool },
}

pub fn plan(provider: Provider) -> Result<(Entry, Plan), String> {
    let entry = entry(provider).ok_or("This agent is not in the ACP Registry")?;
    let binary = platform().and_then(|key| entry.distribution.binary.get(key).cloned());
    let npm = entry.distribution.npx.as_ref().map(|n| n.package.clone());
    let plan = match (provider, binary, npm) {
        // The person's own Claude Code makes the small adapter package enough.
        (Provider::Claude, _, Some(package)) if find_executable("claude").is_some() => Plan::Npm { package, slim: true },
        (Provider::Codex, _, Some(package)) => Plan::Npm { package, slim: find_executable("codex").is_some() },
        (_, Some(binary), _) => Plan::Binary(binary),
        (_, None, Some(package)) => Plan::Npm { package, slim: false },
        (_, None, None) => return Err("The ACP Registry has no download of this agent for this computer".into()),
    };
    Ok((entry, plan))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// "downloading", "verifying", "unpacking" or "installing".
    pub stage: &'static str,
    pub received: u64,
    pub total: Option<u64>,
}

async fn cancelled(cancel: &mut watch::Receiver<bool>) {
    while !*cancel.borrow_and_update() {
        if cancel.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Glade's own copy of an agent, when that is the one it starts and the registry has another version.
/// Only worth asking after `refresh`: the list that came with Glade may be older than the copy.
pub fn outdated(provider: Provider) -> bool {
    let (Some(own), Some(entry)) = (installed(provider), entry(provider)) else { return false };
    own.version != entry.version && crate::assistant_launch::locate(provider, None) == Some(own.entry)
}

/// Removes what earlier versions and unfinished downloads left behind. Only before the first install
/// since Glade started, as an agent may still be running from the version an install replaced.
pub fn tidy(provider: Provider) {
    if let (Some(root), Some(own)) = (agent_directory(provider).and_then(|root| root.canonicalize().ok()), installed(provider)) {
        tidy_in(&root, &own.entry);
    }
}

fn tidy_in(root: &Path, entry: &Path) {
    for item in std::fs::read_dir(root).into_iter().flatten().flatten() {
        if item.path().is_dir() && !entry.starts_with(item.path()) {
            let _ = std::fs::remove_dir_all(item.path());
        }
    }
}

/// Installs the registry's version of an agent beside an older one, which `tidy` removes later.
pub async fn install(provider: Provider, progress: impl Fn(Progress), mut cancel: watch::Receiver<bool>) -> Result<Installed, String> {
    let (entry, plan) = plan(provider)?;
    let root = agent_directory(provider).ok_or("Could not locate Glade's app data")?;
    std::fs::create_dir_all(&root).map_err(|_| "Could not create the agent folder")?;
    let target = root.join(&entry.version);
    let staging = root.join(format!("{}.partial", entry.version));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|_| "Could not create the agent folder")?;
    let result = match &plan {
        Plan::Binary(binary) => install_binary(binary, &staging, &progress, &mut cancel).await,
        Plan::Npm { package, slim } => install_npm(package, *slim, &staging, &progress, &mut cancel).await,
    };
    let relative = match result {
        Ok(relative) => relative,
        Err(error) => {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(error);
        }
    };
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&staging, &target).map_err(|_| "Could not finish installing the agent")?;
    let manifest = Installed { version: entry.version.clone(), entry: target.join(relative), bundled: !matches!(plan, Plan::Npm { slim: true, .. }) };
    std::fs::write(root.join("installed.json"), serde_json::to_vec_pretty(&manifest).unwrap_or_default())
        .map_err(|_| "Could not record the installed agent")?;
    installed(provider).ok_or_else(|| "The agent installed, but its program is missing".into())
}

/// Downloads, checks the registry's SHA-256 and unpacks. Returns the program's path within `staging`.
async fn install_binary(binary: &Binary, staging: &Path, progress: &impl Fn(Progress), cancel: &mut watch::Receiver<bool>) -> Result<PathBuf, String> {
    if !(binary.archive.ends_with(".tar.gz") || binary.archive.ends_with(".tgz")) {
        return Err("This agent's download format is not supported on this computer yet".into());
    }
    let expected = binary
        .sha256
        .clone()
        .ok_or("The ACP Registry gives no checksum for this download, so Glade will not install it")?;
    let mut response = client()?
        .get(&binary.archive)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| download_error(&binary.archive, &error))?;
    let total = response.content_length();
    if total.is_some_and(|size| size > MAX_ARCHIVE) {
        return Err("This download is unexpectedly large".into());
    }
    let archive = staging.join("download.tar.gz");
    let mut file = std::fs::File::create(&archive).map_err(|_| "Could not save the download")?;
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    let mut reported = Instant::now();
    progress(Progress { stage: "downloading", received, total });
    loop {
        let chunk = tokio::select! {
            chunk = response.chunk() => chunk.map_err(|_| "The download was interrupted. Check your connection and try again.")?,
            _ = cancelled(cancel) => return Err("Install cancelled".into()),
        };
        let Some(bytes) = chunk else { break };
        received += bytes.len() as u64;
        if received > MAX_ARCHIVE {
            return Err("This download is unexpectedly large".into());
        }
        hasher.update(&bytes);
        file.write_all(&bytes).map_err(|_| "Could not save the download")?;
        if reported.elapsed() > Duration::from_millis(120) {
            reported = Instant::now();
            progress(Progress { stage: "downloading", received, total });
        }
    }
    file.flush().map_err(|_| "Could not save the download")?;
    drop(file);
    progress(Progress { stage: "verifying", received, total });
    if !format!("{:x}", hasher.finalize()).eq_ignore_ascii_case(expected.trim()) {
        return Err("The download did not match the registry's checksum, so it was discarded".into());
    }
    progress(Progress { stage: "unpacking", received, total });
    let output = staging.join("package");
    let source = archive.clone();
    let destination = output.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let file = std::fs::File::open(&source).map_err(|_| "Could not open the download")?;
        // `unpack` refuses entries that would land outside the destination.
        tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(&destination).map_err(|_| "Could not unpack the download".into())
    })
    .await
    .map_err(|_| "Unpacking stopped unexpectedly")??;
    let _ = std::fs::remove_file(&archive);
    let program = output.join(binary.cmd.trim_start_matches("./"));
    let program = program.canonicalize().map_err(|_| "The download does not contain the agent's program")?;
    if !program.starts_with(output.canonicalize().map_err(|_| "Could not unpack the download")?) {
        return Err("The download's program is outside its folder".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755));
    }
    program.strip_prefix(staging.canonicalize().map_err(|_| "Could not unpack the download")?).map(Path::to_path_buf).map_err(|_| "Could not unpack the download".into())
}

/// Says which server failed and how, without echoing the whole URL.
fn download_error(url: &str, error: &reqwest::Error) -> String {
    let host = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_else(|| "the server".into());
    let reason = if let Some(status) = error.status() {
        format!("it answered {status}")
    } else if error.is_timeout() {
        "the connection timed out".into()
    } else if error.is_connect() {
        "it could not be reached".into()
    } else {
        "the connection failed".into()
    };
    format!("The download from {host} did not start: {reason}. Check your connection and try again.")
}

/// Splits `@scope/name@1.2.3` into its name and version.
fn split_package(spec: &str) -> Option<(&str, &str)> {
    let at = spec.rfind('@').filter(|i| *i > 0)?;
    Some((&spec[..at], &spec[at + 1..]))
}

/// Installs the pinned npm package with Bun or npm, without install scripts. Returns its program's path within `staging`.
async fn install_npm(spec: &str, slim: bool, staging: &Path, progress: &impl Fn(Progress), cancel: &mut watch::Receiver<bool>) -> Result<PathBuf, String> {
    let (name, version) = split_package(spec).ok_or("The ACP Registry gave an unexpected package")?;
    let manifest = serde_json::json!({ "private": true, "dependencies": { name: version } });
    std::fs::write(staging.join("package.json"), manifest.to_string()).map_err(|_| "Could not prepare the agent folder")?;
    let mut command = if let Some(bun) = find_executable("bun") {
        let mut c = tokio::process::Command::new(bun);
        c.args(["install", "--ignore-scripts"]);
        c
    } else if let Some(npm) = find_executable("npm") {
        let mut c = tokio::process::Command::new(npm);
        c.args(["install", "--ignore-scripts", "--no-audit", "--no-fund"]);
        c
    } else {
        return Err("This agent installs with Node. Install Node or Bun, then try again.".into());
    };
    if slim {
        command.arg("--omit=optional");
    }
    progress(Progress { stage: "installing", received: 0, total: None });
    let mut child = command
        .current_dir(staging)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "Could not start the package installer")?;
    let status = tokio::select! {
        status = tokio::time::timeout(Duration::from_secs(900), child.wait()) => status
            .map_err(|_| "The install timed out. Check your connection and try again.")?
            .map_err(|_| "The package installer stopped unexpectedly")?,
        _ = cancelled(cancel) => return Err("Install cancelled".into()),
    };
    if !status.success() {
        return Err("The install failed. Check your connection and try again.".into());
    }
    let package = staging.join("node_modules").join(name);
    let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(package.join("package.json")).map_err(|_| "The installed package is incomplete")?)
        .map_err(|_| "The installed package is incomplete")?;
    let bin = manifest["bin"]
        .as_str()
        .or_else(|| manifest["bin"].as_object().and_then(|bins| bins.values().find_map(|v| v.as_str())))
        .ok_or("The installed package has no program")?;
    Ok(Path::new("node_modules").join(name).join(bin))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tidying_keeps_only_the_version_in_use() {
        let root = tempfile::tempdir().unwrap();
        for version in ["1.0.0", "1.1.0", "1.2.0.partial"] {
            std::fs::create_dir(root.path().join(version)).unwrap();
            std::fs::write(root.path().join(version).join("agent"), "").unwrap();
        }
        std::fs::write(root.path().join("installed.json"), "{}").unwrap();
        tidy_in(root.path(), &root.path().join("1.1.0/agent"));
        let mut left: Vec<_> = std::fs::read_dir(root.path()).unwrap().flatten().map(|item| item.file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["1.1.0", "installed.json"]);
    }

    #[test]
    fn the_snapshot_has_every_supported_agent() {
        for provider in [Provider::Codex, Provider::Claude, Provider::Opencode] {
            let entry = find_entry(SNAPSHOT, registry_id(provider)).expect("snapshot entry");
            assert!(!entry.version.is_empty());
            assert!(entry.distribution.npx.is_some() || !entry.distribution.binary.is_empty());
        }
        let claude = find_entry(SNAPSHOT, "claude-acp").unwrap();
        assert!(claude.distribution.binary["linux-x86_64"].sha256.is_some());
    }

    #[test]
    fn splits_scoped_package_specs() {
        assert_eq!(split_package("@agentclientprotocol/codex-acp@2.12.1"), Some(("@agentclientprotocol/codex-acp", "2.12.1")));
        assert_eq!(split_package("@scope/unversioned"), None);
    }

    /// Serves `body` once over plain HTTP on a free local port; returns its URL.
    fn serve_once(body: Vec<u8>) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut request = [0u8; 2048];
                let _ = stream.read(&mut request);
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(&body);
            }
        });
        format!("http://127.0.0.1:{port}/agent-linux-x64.tar.gz")
    }

    fn agent_archive() -> Vec<u8> {
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()));
        let script = b"#!/bin/sh\necho agent\n";
        let mut header = tar::Header::new_gnu();
        header.set_size(script.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder.append_data(&mut header, "agent", &script[..]).unwrap();
        builder.into_inner().unwrap().finish().unwrap()
    }

    fn install_from(archive: Vec<u8>, sha256: String) -> (tempfile::TempDir, Result<PathBuf, String>, Vec<&'static str>) {
        let staging = tempfile::tempdir().unwrap();
        let binary = Binary { archive: serve_once(archive), cmd: "./agent".into(), sha256: Some(sha256) };
        let stages = std::sync::Mutex::new(Vec::new());
        let (_cancel, mut receiver) = watch::channel(false);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let result = runtime.block_on(install_binary(&binary, staging.path(), &|p: Progress| stages.lock().unwrap().push(p.stage), &mut receiver));
        let stages = stages.into_inner().unwrap();
        (staging, result, stages)
    }

    #[test]
    fn installs_a_verified_archive_and_makes_its_program_runnable() {
        let archive = agent_archive();
        let sha = format!("{:x}", Sha256::digest(&archive));
        let (staging, result, stages) = install_from(archive, sha);
        let relative = result.unwrap();
        assert_eq!(relative, Path::new("package/agent"));
        assert_eq!(stages, ["downloading", "verifying", "unpacking"]);
        let output = std::process::Command::new(staging.path().join(&relative)).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&output.stdout), "agent\n");
        assert!(!staging.path().join("download.tar.gz").exists(), "the archive is removed after unpacking");
    }

    #[test]
    fn refuses_a_download_that_does_not_match_its_checksum() {
        let (staging, result, _) = install_from(agent_archive(), "0".repeat(64));
        assert!(result.unwrap_err().contains("checksum"));
        assert!(!staging.path().join("package").exists(), "nothing is unpacked");
    }

    #[test]
    fn names_this_platform() {
        if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
            assert!(platform().unwrap().starts_with("linux-x86_64"));
        }
    }
}
