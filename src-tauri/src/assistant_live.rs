//! Opt-in real-provider checks. This drives the production ACP host, not the desktop UI.
//! Set GLADE_LIVE_SCENARIO to a JSON file containing `agent`, `root`, `report` and `turns`.
//! Each turn has a prompt and optional mode, permission (allow/reject/stop), undo and redo.
//! Only disposable notes belong in root: agents may change them and Undo uses the real trash.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{oneshot, watch};

use crate::assistant::AssistantEvent;
use crate::assistant_host::{self, AgentHosts, HostKey, Turn};
use crate::assistant_launch::{self, Provider};
use crate::checkpoint;

fn folder_state(root: &Path) -> Value {
    let scan = crate::vault::scan_root(root).unwrap();
    let files: std::collections::BTreeMap<_, _> = scan
        .files
        .iter()
        .map(|path| {
            (
                path.to_string_lossy().replace('\\', "/"),
                std::fs::read_to_string(root.join(path)).unwrap(),
            )
        })
        .collect();
    json!({ "files": files, "dirs": scan.dirs })
}

#[test]
#[ignore = "Runs real agents against disposable notes; requires GLADE_LIVE_SCENARIO"]
fn live_zed_route() {
    let scenario = std::env::var("GLADE_LIVE_SCENARIO").expect("Set GLADE_LIVE_SCENARIO");
    let scenario: Value = serde_json::from_slice(&std::fs::read(scenario).unwrap()).unwrap();
    let provider = Provider::from_id(scenario["agent"].as_str().unwrap()).unwrap();
    let root = Path::new(scenario["root"].as_str().unwrap())
        .canonicalize()
        .unwrap();
    // The caller must explicitly mark a scratch folder, never the repo or a real notes folder.
    assert!(
        root.join(".glade-live-scratch").is_file(),
        "Root must be marked as disposable"
    );
    let report = Path::new(scenario["report"].as_str().unwrap());
    std::fs::create_dir_all(report).unwrap();
    let store = report.join("checkpoints");
    let single_file = scenario["singleFile"].as_str().map(|path| root.join(path));
    let key = HostKey {
        provider,
        entry: assistant_launch::locate(provider, None).expect("Installed ACP agent"),
        model: scenario["model"].as_str().unwrap_or_default().into(),
        folder: single_file.is_none().then(|| root.clone()),
        file: single_file.clone(),
        account: 0,
    };
    let hosts = AgentHosts::default();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    for (index, turn) in scenario["turns"].as_array().unwrap().iter().enumerate() {
        let label = turn["label"].as_str().unwrap();
        let before = folder_state(&root);
        let id = single_file
            .is_none()
            .then(|| checkpoint::create_at(&store, &root).unwrap());
        let events = Arc::new(Mutex::new(Vec::<AssistantEvent>::new()));
        let sink = events.clone();
        let (stop, receiver) = watch::channel(false);
        let cancel = stop.clone();
        let permission = turn["permission"].as_str().unwrap_or("reject").to_owned();
        let user_save = turn["userSave"].as_str().map(str::to_owned);
        let user_path = user_save.as_ref().map(|path| root.join(path));
        let mut_save = user_path.clone();
        let saved = Arc::new(Mutex::new(false));
        let did_save = saved.clone();
        let emit = Arc::new(move |event: AssistantEvent| {
            if event.kind == "tool" {
                if let Some(path) = &mut_save {
                    let mut saved = did_save.lock().unwrap();
                    if !*saved {
                        let text = std::fs::read_to_string(path).unwrap();
                        std::fs::write(path, format!("{text}\nUser typing during live turn.\n"))
                            .unwrap();
                        *saved = true;
                    }
                }
            }
            if event.kind == "permission" {
                let card: Value = serde_json::from_str(&event.text).unwrap();
                let id = card["id"].as_str().unwrap();
                if permission == "stop" {
                    stop.send(true).unwrap();
                } else {
                    let kind = if permission == "allow" {
                        "allow_once"
                    } else {
                        "reject_once"
                    };
                    let option = card["options"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .find(|o| o["kind"] == kind)
                        .and_then(|o| o["id"].as_str())
                        .map(str::to_owned);
                    assistant_host::answer_permission(id, option);
                }
            } else if event.kind == "fs_read" {
                let request: Value = serde_json::from_str(&event.text).unwrap();
                assistant_host::answer_permission(request["id"].as_str().unwrap(), None);
            }
            sink.lock().unwrap().push(event);
            Ok(())
        });
        let scope = single_file.as_ref().map_or_else(
            || format!("disposable Markdown notes in {}", root.display()),
            |file| {
                format!(
                    "only the open file {}. Do not change any other file",
                    file.display()
                )
            },
        );
        let prompt = format!(
            "You are checking Glade with {scope}. Use your native tools. \
             Prefer file tools over shell. Do only the requested change. If a permission is \
             declined, do not try an alternative. {}",
            turn["prompt"].as_str().unwrap()
        );
        let (reply, answer) = oneshot::channel();
        hosts
            .send(
                "live-zed",
                key.clone(),
                Turn {
                    conversation: format!("live-{index}"),
                    full: prompt.clone(),
                    next: prompt,
                    emit,
                    stop: receiver,
                    reply,
                    mode: turn["mode"].as_str().map(str::to_owned),
                },
            )
            .unwrap();
        let result = runtime
            .block_on(async { tokio::time::timeout(Duration::from_secs(240), answer).await });
        if result.is_err() {
            let _ = cancel.send(true);
            hosts.stop_window("live-zed");
            std::fs::write(
                report.join(format!("{index:02}-{label}-timeout.json")),
                serde_json::to_vec_pretty(&*events.lock().unwrap()).unwrap(),
            )
            .unwrap();
            panic!("Live turn timed out; events saved, no checkpoint finalized");
        }
        let summary = id.as_ref().map(|id| {
            checkpoint::finish_at(&store, id, &root, |path| {
                *saved.lock().unwrap() && user_path.as_deref() == Some(path)
            })
            .unwrap()
        });
        let after = folder_state(&root);
        let undo = turn["undo"].as_bool().unwrap_or(false).then(|| {
            checkpoint::restore_at(&store, id.as_ref().expect("Folder checkpoint"), &root, true)
                .unwrap()
        });
        let after_undo = undo.as_ref().map(|_| folder_state(&root));
        let redo = turn["redo"].as_bool().unwrap_or(false).then(|| {
            checkpoint::restore_at(
                &store,
                id.as_ref().expect("Folder checkpoint"),
                &root,
                false,
            )
            .unwrap()
        });
        let after_redo = redo.as_ref().map(|_| folder_state(&root));
        let output = json!({
            "label": label, "result": format!("{result:?}"), "summary": summary,
            "undo": undo, "redo": redo, "modes": hosts.modes("live-zed", provider),
            "events": *events.lock().unwrap(),
            "before": before, "after": after, "afterUndo": after_undo, "afterRedo": after_redo,
        });
        std::fs::write(
            report.join(format!("{index:02}-{label}.json")),
            serde_json::to_vec_pretty(&output).unwrap(),
        )
        .unwrap();
        println!("{label}: {result:?}; summary={}", output["summary"]);
        assert!(
            matches!(result, Ok(Ok(Ok(_)))),
            "Live transport failed; report saved"
        );
        hosts.forget("live-zed", format!("live-{index}"));
    }
    hosts.stop_window("live-zed");
}
