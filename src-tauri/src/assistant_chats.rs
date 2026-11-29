//! Assistant chats, one JSON file each in Glade's app data, with a small index of their
//! titles so the history list loads without reading every chat.
//!
//! The chat itself is opaque here: Glade's frontend owns its shape. This only checks the
//! fields it indexes and keeps the files bounded.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config;

const MAX_CHAT: usize = 16 * 1024 * 1024;
const MAX_TITLE: usize = 200;

/// Serializes index updates between windows.
static INDEX: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    pub id: String,
    /// The folder or file the chat belongs to.
    pub scope: String,
    pub title: String,
    /// Milliseconds since the epoch.
    pub updated: f64,
}

#[derive(Default, Serialize, Deserialize)]
struct Index {
    chats: Vec<ChatSummary>,
}

#[cfg(test)]
thread_local! {
    /// Tests keep their chats in a temporary folder, without touching other tests' settings.
    static TEST_DIRECTORY: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

fn directory() -> Result<PathBuf, String> {
    #[cfg(test)]
    if let Some(directory) = TEST_DIRECTORY.with(|d| d.borrow().clone()) {
        std::fs::create_dir_all(&directory).map_err(|_| "Could not create the chat folder")?;
        return Ok(directory);
    }
    let directory = config::get_config_dir().map_err(|_| "Could not locate Glade's app data")?.join("assistant-chats");
    std::fs::create_dir_all(&directory).map_err(|_| "Could not create the chat folder")?;
    Ok(directory)
}

fn chat_path(id: &str) -> Result<PathBuf, String> {
    uuid::Uuid::parse_str(id).map_err(|_| "Unknown chat")?;
    Ok(directory()?.join(format!("{id}.json")))
}

fn read_index() -> Result<Index, String> {
    let path = directory()?.join("index.json");
    Ok(std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default())
}

/// Writes through a temporary file, so a crash never leaves half a file.
fn write_atomic(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, bytes).map_err(|_| "Could not save the chat")?;
    std::fs::rename(&temporary, path).map_err(|_| "Could not save the chat".into())
}

fn write_index(index: &Index) -> Result<(), String> {
    write_atomic(&directory()?.join("index.json"), &serde_json::to_vec(index).map_err(|_| "Could not save the chat list")?)
}

/// Chats for one folder or file, most recent first.
#[tauri::command]
pub fn assistant_chats_list(scope: String) -> Result<Vec<ChatSummary>, String> {
    let _lock = INDEX.lock().map_err(|_| "Chat state is unavailable")?;
    let mut chats: Vec<_> = read_index()?.chats.into_iter().filter(|c| c.scope == scope).collect();
    chats.sort_by(|a, b| b.updated.total_cmp(&a.updated));
    Ok(chats)
}

#[tauri::command]
pub fn assistant_chat_load(id: String) -> Result<Value, String> {
    let bytes = std::fs::read(chat_path(&id)?).map_err(|_| "This chat no longer exists")?;
    serde_json::from_slice(&bytes).map_err(|_| "This chat could not be read".into())
}

/// Saves a chat (`id`, `scope`, `title`, `updated` and whatever else the frontend keeps).
#[tauri::command]
pub fn assistant_chat_save(chat: Value) -> Result<(), String> {
    let summary = ChatSummary {
        id: chat["id"].as_str().ok_or("A chat needs an id")?.to_owned(),
        scope: chat["scope"].as_str().filter(|s| s.len() <= 4096).ok_or("A chat needs a folder")?.to_owned(),
        title: chat["title"].as_str().unwrap_or("").chars().take(MAX_TITLE).collect(),
        updated: chat["updated"].as_f64().unwrap_or(0.0),
    };
    let bytes = serde_json::to_vec(&chat).map_err(|_| "Could not save the chat")?;
    if bytes.len() > MAX_CHAT {
        return Err("This chat is too large to save. Start a new chat.".into());
    }
    let path = chat_path(&summary.id)?;
    let _lock = INDEX.lock().map_err(|_| "Chat state is unavailable")?;
    write_atomic(&path, &bytes)?;
    let mut index = read_index()?;
    index.chats.retain(|c| c.id != summary.id);
    index.chats.push(summary);
    write_index(&index)
}

#[tauri::command]
pub fn assistant_chat_delete(id: String) -> Result<(), String> {
    let path = chat_path(&id)?;
    let _lock = INDEX.lock().map_err(|_| "Chat state is unavailable")?;
    let _ = std::fs::remove_file(path);
    let mut index = read_index()?;
    index.chats.retain(|c| c.id != id);
    write_index(&index)
}

/// Deletes every chat, in every folder.
#[tauri::command]
pub fn assistant_chats_clear() -> Result<(), String> {
    let _lock = INDEX.lock().map_err(|_| "Chat state is unavailable")?;
    let directory = directory()?;
    for item in std::fs::read_dir(&directory).map_err(|_| "Could not read the chat folder")?.flatten() {
        if item.path().extension().is_some_and(|e| e == "json" || e == "tmp") {
            let _ = std::fs::remove_file(item.path());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_lists_loads_and_deletes_chats() {
        let config = tempfile::tempdir().unwrap();
        TEST_DIRECTORY.with(|d| *d.borrow_mut() = Some(config.path().join("assistant-chats")));
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        let other = uuid::Uuid::new_v4().to_string();
        assistant_chat_save(serde_json::json!({ "id": a, "scope": "folder:/notes", "title": "First", "updated": 1.0, "messages": [{ "text": "hi" }] })).unwrap();
        assistant_chat_save(serde_json::json!({ "id": b, "scope": "folder:/notes", "title": "Second", "updated": 2.0, "messages": [] })).unwrap();
        assistant_chat_save(serde_json::json!({ "id": other, "scope": "folder:/elsewhere", "title": "Other", "updated": 3.0 })).unwrap();
        let titles: Vec<_> = assistant_chats_list("folder:/notes".into()).unwrap().into_iter().map(|c| c.title).collect();
        assert_eq!(titles, ["Second", "First"]);
        assert_eq!(assistant_chat_load(a.clone()).unwrap()["messages"][0]["text"], "hi");

        // Saving again updates the entry instead of adding one.
        assistant_chat_save(serde_json::json!({ "id": a, "scope": "folder:/notes", "title": "First, renamed", "updated": 4.0 })).unwrap();
        assert_eq!(assistant_chats_list("folder:/notes".into()).unwrap()[0].title, "First, renamed");

        assistant_chat_delete(a.clone()).unwrap();
        assert!(assistant_chat_load(a).is_err());
        assert_eq!(assistant_chats_list("folder:/notes".into()).unwrap().len(), 1);

        assert!(assistant_chat_load("../index".into()).is_err(), "ids are UUIDs, never paths");

        assistant_chats_clear().unwrap();
        assert!(assistant_chats_list("folder:/elsewhere".into()).unwrap().is_empty());
    }
}
