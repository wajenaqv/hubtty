// In-app updates (Tauri's updater plugin), the same way AfterGlow does them.
//
// Half a minute after starting, and then once a day, hubtty asks GitHub for
// latest.json (attached to every release by release.yml). A newer version is
// downloaded in the background and its signature checked against the public
// key in tauri.conf.json. Nothing is installed until you click
// "0.1.1 is ready: restart to update" in the tray menu or the settings.
//
// Off when: the setting is off, a development build, or no public key in
// the config.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_updater::{Update, UpdaterExt};

const FIRST_CHECK: Duration = Duration::from_secs(30);
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// The loop looks at the clock this often, so a laptop that slept through a
/// check catches up soon after waking.
const TICK: Duration = Duration::from_secs(60);
pub const MENU_ID: &str = "update";

pub struct Updates {
    /// the daily check (a setting)
    pub on: AtomicBool,
    /// what the window shows
    status: Mutex<Status>,
    /// a checked download, waiting for the click
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// the tray menu, and the update line once it's in it
    menu: Mutex<Option<Menu<Wry>>>,
    line: Mutex<Option<MenuItem<Wry>>>,
    /// a check or download is going on
    busy: AtomicBool,
}

impl Updates {
    pub fn new(on: bool) -> Updates {
        Updates { on: AtomicBool::new(on), status: Mutex::default(), ready: Mutex::default(), menu: Mutex::default(), line: Mutex::default(), busy: AtomicBool::new(false) }
    }
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    /// "", "checking", "downloading", "ready", "latest", "error", "off"
    state: &'static str,
    /// the version that's ready or downloading
    version: String,
    text: String,
}

fn ready_text(version: &str) -> String {
    format!("{version} is ready: restart to update")
}

/// Why updates are off in this copy whatever the setting says, if they are.
fn unavailable(app: &AppHandle) -> Option<&'static str> {
    if cfg!(debug_assertions) {
        return Some("off in development builds");
    }
    let key = app.config().plugins.0.get("updater").and_then(|c| c.get("pubkey")).and_then(|k| k.as_str()).unwrap_or("");
    if key.is_empty() {
        return Some("this build has no update key");
    }
    None
}

fn set_status(app: &AppHandle, state: &'static str, version: &str, text: impl Into<String>) {
    *app.state::<Updates>().status.lock().unwrap() = Status { state, version: version.into(), text: text.into() };
}

/// The tray menu the update line goes into.
pub fn set_menu(app: &AppHandle, menu: Menu<Wry>) {
    *app.state::<Updates>().menu.lock().unwrap() = Some(menu);
}

pub fn start(app: &AppHandle) {
    if let Some(why) = unavailable(app) {
        set_status(app, "off", "", why);
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK);
        let mut last: Option<SystemTime> = None;
        loop {
            // elapsed() is an error when the clock was set back: check then too
            let due = last.is_none_or(|t| t.elapsed().map_or(true, |d| d >= EVERY));
            if due && app.state::<Updates>().on.load(Ordering::Relaxed) {
                last = Some(SystemTime::now());
                check(&app);
            }
            thread::sleep(TICK);
        }
    });
}

/// Ask for a newer version and download it. Blocks: call from a thread.
fn check(app: &AppHandle) {
    let state = app.state::<Updates>();
    if state.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let have = state.ready.lock().unwrap().as_ref().map(|(u, _)| u.version.clone());
    if have.is_none() {
        set_status(app, "checking", "", "checking…");
    }
    match tauri::async_runtime::block_on(fetch(app, have.as_deref())) {
        Ok(Some((update, bytes))) => {
            let version = update.version.clone();
            app.state::<crate::hub::Hub>().log(format!("update {version} downloaded and checked"));
            *state.ready.lock().unwrap() = Some((update, bytes));
            set_status(app, "ready", &version, ready_text(&version));
            show_line(app, &version);
        }
        Ok(None) if have.is_none() => set_status(app, "latest", "", "you have the latest version"),
        Ok(None) => {}
        Err(e) => {
            app.state::<crate::hub::Hub>().log(format!("checking for updates: {e}"));
            // an update that's already waiting is still good
            if have.is_none() {
                set_status(app, "error", "", "couldn't check for updates (it tries again tomorrow)");
            }
        }
    }
    state.busy.store(false, Ordering::SeqCst);
}

/// The newer version and its checked bytes; None when there's none, or when
/// it's the one already waiting (`have`).
async fn fetch(app: &AppHandle, have: Option<&str>) -> Result<Option<(Update, Vec<u8>)>, String> {
    let updater = app.updater_builder().build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else { return Ok(None) };
    if have == Some(update.version.as_str()) {
        return Ok(None);
    }
    if have.is_none() {
        set_status(app, "downloading", &update.version, format!("downloading {}…", update.version));
    }
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    Ok(Some((update, bytes)))
}

/// Put the line at the top of the tray menu (or change its version).
fn show_line(app: &AppHandle, version: &str) {
    let (a, text) = (app.clone(), ready_text(version));
    // menus belong to the main thread
    let _ = app.run_on_main_thread(move || {
        let state = a.state::<Updates>();
        let mut line = state.line.lock().unwrap();
        if let Some(item) = line.as_ref() {
            let _ = item.set_text(&text);
            return;
        }
        let menu = state.menu.lock().unwrap();
        let Some(menu) = menu.as_ref() else { return };
        let added = (|| -> tauri::Result<MenuItem<Wry>> {
            let item = MenuItem::with_id(&a, MENU_ID, &text, true, None::<&str>)?;
            menu.insert(&item, 0)?;
            menu.insert(&PredefinedMenuItem::separator(&a)?, 1)?;
            Ok(item)
        })();
        if let Ok(item) = added {
            *line = Some(item);
        }
    });
}

/// Install what's waiting: the installer runs quietly and starts hubtty again.
pub fn install(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        // taken, so a second click does nothing
        let Some((update, bytes)) = app.state::<Updates>().ready.lock().unwrap().take() else { return };
        match update.install(&bytes) {
            Ok(()) => app.request_restart(),
            Err(e) => {
                app.state::<crate::hub::Hub>().log(format!("installing the update: {e}"));
                set_status(&app, "error", "", "the update couldn't be installed");
                *app.state::<Updates>().ready.lock().unwrap() = Some((update, bytes));
            }
        }
    });
}

#[tauri::command]
pub fn update_state(app: AppHandle) -> Status {
    app.state::<Updates>().status.lock().unwrap().clone()
}

/// "check now" (works with the daily check off, too)
#[tauri::command]
pub fn check_update(app: AppHandle) {
    if unavailable(&app).is_none() {
        thread::spawn(move || check(&app));
    }
}

#[tauri::command]
pub fn install_update(app: AppHandle) {
    install(&app);
}
