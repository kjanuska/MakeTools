mod fsops;
mod logs;

use fsops::{BackupEntry, Backups, FileEntry, LogFileEntry, TextFile};
use std::path::Path;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const SPLASH: &str = "splashscreen";

/// How long the main window may stay hidden if the page never says it's ready.
const SPLASH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// Shows the main window and closes the splash. Safe to call more than once.
fn reveal_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
    if let Some(splash) = app.get_webview_window(SPLASH) {
        let _ = splash.close();
    }
}

/// Called by the page once its data is loaded.
#[tauri::command]
fn app_ready(app: AppHandle) {
    reveal_main(&app);
}

fn open_splash(app: &AppHandle) -> tauri::Result<()> {
    // Match the system theme so the window doesn't flash white before the page draws.
    let dark = app
        .get_webview_window("main")
        .and_then(|w| w.theme().ok())
        .is_some_and(|t| t == tauri::Theme::Dark);
    let bg = if dark { (27, 29, 33, 255) } else { (255, 255, 255, 255) };
    WebviewWindowBuilder::new(app, SPLASH, WebviewUrl::App("splash.html".into()))
        .title("Make Tools")
        .inner_size(360.0, 240.0)
        .center()
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .background_color(bg.into())
        .build()?;
    Ok(())
}

fn backups(app: &AppHandle) -> Result<Backups, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| Backups::new(dir.join("backups")))
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_files(dir: String, extension: String) -> Result<Vec<FileEntry>, String> {
    fsops::list_files(Path::new(&dir), &extension).map_err(|e| e.to_string())
}

/// Read-only: the run logs under make-engine's .jp folder.
#[tauri::command]
async fn list_logs(dir: String) -> Result<Vec<LogFileEntry>, String> {
    fsops::list_logs(Path::new(&dir)).map_err(|e| e.to_string())
}

/// Runs slow, blocking log work off the main and async threads.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&logs::LogCache) -> std::io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<logs::LogCache>()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Read-only: reads a log into an index (again if it changed) and returns its entries.
#[tauri::command]
async fn open_log(app: AppHandle, path: String) -> Result<logs::LogSummary, String> {
    blocking(app, move |c| Ok(c.index(&path)?.summary())).await
}

/// Read-only: an entry's lines oldest first, back-to-back repeats as one group; only those of `site` and matching `query` if given.
#[tauri::command]
async fn log_timeline(
    app: AppHandle,
    path: String,
    kind: logs::EntryKind,
    id: String,
    site: Option<String>,
    query: Option<String>,
) -> Result<Vec<logs::LineGroup>, String> {
    blocking(app, move |c| {
        let idx = c.current(&path)?;
        let re = query.as_deref().and_then(logs::matcher);
        idx.timeline(&mut std::fs::File::open(&path)?, kind, &id, site.as_deref(), re.as_ref())
    })
    .await
}

/// Read-only: lines `start..start + count` of an entry's (matching) lines: an expanded group.
#[tauri::command]
async fn log_lines(
    app: AppHandle,
    path: String,
    kind: logs::EntryKind,
    id: String,
    site: Option<String>,
    query: Option<String>,
    start: u32,
    count: u32,
) -> Result<Vec<logs::LogLine>, String> {
    blocking(app, move |c| {
        let idx = c.current(&path)?;
        let re = query.as_deref().and_then(logs::matcher);
        idx.lines(&mut std::fs::File::open(&path)?, kind, &id, site.as_deref(), re.as_ref(), start, count)
    })
    .await
}

/// Read-only: which entries have lines containing `query`. A newer search cancels this one.
#[tauri::command]
async fn search_log(app: AppHandle, path: String, query: String) -> Result<logs::SearchResult, String> {
    blocking(app, move |c| {
        let generation = c.new_search();
        let idx = c.current(&path)?;
        let Some(re) = logs::matcher(&query) else {
            return Ok(logs::SearchResult { matches: vec![], line_count: 0 });
        };
        idx.search(|| std::fs::File::open(&path), &re, &|| !c.is_current_search(generation))
    })
    .await
}

#[tauri::command]
async fn read_text(path: String) -> Result<TextFile, String> {
    fsops::read_text(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_text(app: AppHandle, path: String, text: String) -> Result<(), String> {
    fsops::save_bytes(&backups(&app)?, Path::new(&path), text.as_bytes(), fsops::now_ms())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_backups(app: AppHandle, path: String) -> Result<Vec<BackupEntry>, String> {
    backups(&app)?.list(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
async fn restore_backup(app: AppHandle, path: String, id: String) -> Result<(), String> {
    fsops::restore_backup(&backups(&app)?, Path::new(&path), &id, fsops::now_ms())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_backup(app: AppHandle, path: String, id: String) -> Result<TextFile, String> {
    fsops::read_backup(&backups(&app)?, Path::new(&path), &id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_file(path: String, text: String) -> Result<(), String> {
    fsops::create_file(Path::new(&path), text.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn rename_file(app: AppHandle, from: String, to: String) -> Result<(), String> {
    fsops::rename_file(&backups(&app)?, Path::new(&from), Path::new(&to), fsops::now_ms())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_file(app: AppHandle, path: String) -> Result<(), String> {
    fsops::delete_file(&backups(&app)?, Path::new(&path), fsops::now_ms()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(logs::LogCache::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        // Reopen at the size (and maximized state) the window had when it was closed.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[SPLASH])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .setup(|app| {
            // Clear week-old backups on start; a failure here must not block the app.
            if let Ok(b) = backups(app.handle()) {
                let _ = b.prune(fsops::now_ms());
            }
            open_splash(app.handle())?;
            // If the page never reports ready, show the app anyway.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(SPLASH_TIMEOUT);
                reveal_main(&handle);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_ready,
            list_files,
            list_logs,
            open_log,
            log_timeline,
            log_lines,
            search_log,
            read_text,
            save_text,
            list_backups,
            restore_backup,
            read_backup,
            create_file,
            rename_file,
            delete_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
