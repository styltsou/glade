mod app_icon;
mod cli;
mod commands;
mod assistant;
#[cfg(test)]
mod assistant_live;
mod assistant_agents;
mod assistant_auth;
mod assistant_chats;
mod assistant_host;
mod assistant_launch;
mod assistant_registry;
mod assistant_sandbox;
mod frontmatter;
mod launch;
#[cfg(test)]
mod integration_tests;
mod links;
mod graph;
mod checkpoint;
mod migration;
mod naming;
mod pdf_captions;
mod pdf_ink;
mod pdf_markdown;
mod relocate;
mod sync;
mod config;
mod error;
mod types;
mod updates;
mod vault;
mod watch;
mod workspace;
mod workspace_state;

use tauri::Manager;
use commands::{
    record_file_opened, get_home_data, pin_folder,
    unpin_folder, remove_from_glade, locate_folder,
    create_folder, create_note, create_note_with, delete_entry, restore_entry, remove_empty_folder, paths_exist, duplicate_note,
    get_pinned_notes, get_recent_notes, write_file,
    get_sidebar_state, initialize_app, list_tags, list_vault, pin_note, read_note,
    read_note_raw, record_note_opened, rename_folder, set_note_title, name_untitled_note, discard_empty_note, rename_note_file, title_file_name, save_sidebar_state, set_property, rename_property, remove_property, set_frontmatter_text,
    search_notes, unpin_note, update_tags, rename_tag, write_note,
    move_entry, follow_external_move, get_notes_in_folder, };

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(status) = cli::run() {
        std::process::exit(status);
    }
    #[cfg(target_os = "linux")]
    launch::resolve_appimage_args();
    tauri::Builder::default()
        .manage(workspace::Workspaces::default())
        .manage(watch::Watchers::default())
        .manage(graph::GraphIndexes::default())
        .manage(assistant::AssistantRuns::default())
        .manage(assistant::AgentInstalls::default())
        .manage(assistant_host::AgentHosts::default())
        .manage(sync::manager::SyncManager::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Remember each window's size, position and maximized state between runs.
        .plugin(
            // Not VISIBLE or DECORATIONS: the frontend shows the window itself, and it is frameless.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths: Vec<String> = args.into_iter().skip(1).collect();
            let opened = launch::handle_args(app, &paths, std::path::Path::new(&cwd));
            if opened == 0 {
                if let Some((_, w)) = app.webview_windows().into_iter().next() {
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
        }))
        .register_asynchronous_uri_scheme_protocol("glade-img", |ctx, request, responder| {
            // Serves local images only (never other file types), so notes can
            // show images from anywhere on disk without broad file access.
            let root = ctx.app_handle().state::<workspace::Workspaces>().root(ctx.webview_label());
            // Off the main thread, as one known by its name is looked for in the whole folder.
            tauri::async_runtime::spawn_blocking(move || {
                let uri = request.uri();
                responder.respond(match links::read_image(uri.path(), uri.query(), root.as_deref()) {
                    Some((mime, bytes)) => tauri::http::Response::builder()
                        .header("Content-Type", mime)
                        .header("Cache-Control", "no-store")
                        .body(bytes)
                        .unwrap(),
                    None => tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(),
                });
            });
        })
        .setup(|app| {
            launch::startup(app.handle());
            app_icon::start(app.handle());
            assistant_agents::warm_up();
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                sync::manager::window_focused(window.app_handle(), window.label());
            }
            if let tauri::WindowEvent::Destroyed = event {
                let app = window.app_handle();
                app.state::<workspace::Workspaces>().clear(window.label());
                watch::stop(app, window.label());
                app.state::<graph::GraphIndexes>().clear(window.label());
                app.state::<assistant::AssistantRuns>().stop_window(window.label());
                app.state::<assistant_host::AgentHosts>().stop_window(window.label());
                // Keep the previous session when the last window goes away, so
                // quitting by closing windows still restores them next time.
                let others = app.webview_windows().keys().any(|l| l != window.label());
                if others {
                    launch::persist_session(app);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            graph::get_note_graph,
            checkpoint::checkpoint_create,
            checkpoint::checkpoint_finish,
            checkpoint::checkpoint_review,
            checkpoint::checkpoint_restore,
            checkpoint::checkpoint_restore_note,
            assistant::assistant_status,
            assistant::assistant_agents,
            assistant::assistant_install_agent,
            assistant::assistant_running_installs,
            assistant::assistant_cancel_install,
            assistant::assistant_refresh_registry,
            assistant::assistant_auth_methods,
            assistant::assistant_sign_in,
            assistant::assistant_warm,
            assistant::assistant_forget,
            assistant_chats::assistant_chats_list,
            assistant_chats::assistant_chat_load,
            assistant_chats::assistant_chat_save,
            assistant_chats::assistant_chat_delete,
            assistant_chats::assistant_chats_clear,
            assistant::assistant_get_config,
            assistant::assistant_set_default_agent,
            assistant::assistant_pick_files,
            assistant::assistant_prompt,
            assistant::assistant_stop,
            assistant::assistant_permission,
            assistant::assistant_fs_reply,
            assistant::assistant_modes,
            assistant::assistant_session_options,
            assistant::assistant_agent_options,
            assistant::assistant_set_session_option,
            initialize_app,
            list_vault,
            read_note,
            commands::read_pdf,
            commands::pdf_cover,
            commands::save_pdf_cover,
            commands::convert_pdf,
            commands::create_pdf_note,
            write_note,
            create_note,
            delete_entry,
            restore_entry,
            remove_empty_folder,
            create_note_with,
            paths_exist,
            create_folder,
            search_notes,
            list_tags,
            update_tags,
            rename_tag,
            rename_folder,
            set_note_title,
            name_untitled_note,
            discard_empty_note,
            commands::get_daily_notes,
            commands::set_daily_notes,
            commands::set_daily_folder_hidden,
            commands::set_calendar_notes,
            commands::create_daily_note,
            commands::discard_untouched_note,
            commands::change_note_date,
            commands::undo_note_date,
            rename_note_file,
            title_file_name,
            duplicate_note,
            get_pinned_notes,
            get_recent_notes,
            pin_note,
            unpin_note,
            get_notes_in_folder,
            record_note_opened,
            get_sidebar_state,
            save_sidebar_state,
            read_note_raw,
            write_file,
            move_entry,
            follow_external_move,
            set_property,
            rename_property,
            watch::check_external,
            commands::classify_links,
            commands::import_image_file,
            commands::save_pasted_image,
            commands::fetch_web_page,
            commands::plan_web_notes,
            commands::save_web_images,
            commands::create_linked_note,
            commands::list_dir_markdown,
            commands::get_backlinks,
            commands::get_outgoing_links,
            commands::preview_link_updates,
            commands::apply_link_updates,
            set_frontmatter_text,
            remove_property,
            launch::open_path_cmd,
            launch::get_window_target,
            launch::close_target,
            commands::repo_root_of,
            commands::get_workspace_ui,
            commands::save_workspace_ui,
            commands::cleanup_legacy,
            commands::legacy_cleanup_pending,
            commands::dismiss_legacy_cleanup,
            record_file_opened,
            get_home_data,
            pin_folder,
            unpin_folder,
            remove_from_glade,
            locate_folder,
            updates::claim_update_check,
            app_icon::app_icon_status,
            app_icon::set_app_icon,
            sync::commands::sync_overview,
            sync::commands::sync_connect,
            sync::commands::sync_cancel_connect,
            sync::commands::sync_disconnect,
            sync::commands::sync_set_keys,
            sync::commands::sync_remove_keys,
            sync::commands::sync_remote_folders,
            sync::commands::sync_preview,
            sync::commands::sync_enable,
            sync::commands::sync_disable,
            sync::commands::sync_now,
            sync::commands::sync_pause,
            sync::commands::sync_review,
            sync::commands::sync_download,
            sync::commands::sync_fill,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // macOS delivers file-association opens as an event, not as args.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        let _ = launch::open_path(_app, &path, None);
                    }
                }
            }
        });
}
