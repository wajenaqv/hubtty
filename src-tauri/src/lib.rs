// hubtty: a tray app that talks to the HM Lab HubX directly over USB.
//
// hub.rs     the serial port: pages, GIF and watch face uploads
// status.rs  HID: the time and stats every second (what HM Monitor did)
// look.rs    how the hub's own pages look (fields of its settings)
// protocol.rs  the byte formats

mod hub;
mod audio;
mod look;
mod media;
mod playerlook;
mod ports;
mod protocol;
mod status;
mod updates;

use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;

/// Saved choices (settings.json in the app's config folder).
#[derive(Serialize, Deserialize)]
struct Settings {
    send_cpu: bool,
    send_memory: bool,
    #[serde(default = "yes")]
    send_music: bool,
    /// how the player page is dressed
    #[serde(default)]
    player_look: playerlook::PlayerLook,
    /// the face last put on the hub is the power face (see status::ports_status)
    #[serde(default)]
    ports_face: bool,
    /// look for a new version once a day (updates.rs)
    #[serde(default = "yes")]
    check_updates: bool,
}

fn yes() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Settings { send_cpu: true, send_memory: true, send_music: true, player_look: playerlook::PlayerLook::default(), ports_face: false, check_updates: true }
    }
}

fn settings_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

fn load_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

fn save_settings(app: &AppHandle, s: &Settings) {
    if let Some(p) = settings_path(app) {
        let _ = std::fs::create_dir_all(p.parent().unwrap());
        let _ = std::fs::write(p, serde_json::to_string_pretty(s).unwrap());
    }
}

/// Everything the window shows.
#[derive(Serialize)]
struct AppState {
    hub: hub::HubState,
    status: status::LastSent,
    sending: bool,
    send_cpu: bool,
    send_memory: bool,
    send_music: bool,
    player_look: playerlook::PlayerLook,
    autostart: bool,
    check_updates: bool,
    version: String,
}

#[tauri::command]
fn state(app: AppHandle, hub: tauri::State<hub::Hub>, sender: tauri::State<status::Sender>) -> AppState {
    AppState {
        hub: hub.snapshot(),
        status: sender.last.lock().unwrap().clone(),
        sending: sender.options.on.load(Ordering::Relaxed),
        send_cpu: sender.options.cpu.load(Ordering::Relaxed),
        send_memory: sender.options.memory.load(Ordering::Relaxed),
        send_music: sender.options.music.load(Ordering::Relaxed),
        player_look: *sender.look.lock().unwrap(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        check_updates: app.state::<updates::Updates>().on.load(Ordering::Relaxed),
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
fn show_page(hub: tauri::State<hub::Hub>, page: u8) -> Result<(), String> {
    hub.switch_page(page)
}

/// The body is raw RGB565 frames; `frames` and `interval` come as headers.
#[tauri::command]
async fn send_gif(hub: tauri::State<'_, hub::Hub>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected raw bytes".into()) };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u16>().ok());
    let frames = header("frames").ok_or("missing frames")?;
    let interval = header("interval").ok_or("missing interval")?;
    hub.send_gif(data.clone(), frames, interval)
}

/// The body is an HMFACE1 file built by the window; the header "ports" is
/// "1" for the power face, whose CPU, memory and date slots show the ports.
#[tauri::command]
async fn send_face(app: AppHandle, hub: tauri::State<'_, hub::Hub>, sender: tauri::State<'_, status::Sender>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected raw bytes".into()) };
    let ports = request.headers().get("ports").and_then(|v| v.to_str().ok()) == Some("1");
    let face = data.clone();
    let hub = hub.inner().clone();
    // the upload waits on the hub's replies, so it runs off the main thread
    tauri::async_runtime::spawn_blocking(move || hub.send_face(face)).await.map_err(|e| e.to_string())??;
    sender.options.ports_face.store(ports, Ordering::Relaxed);
    save(&app, &sender);
    Ok(())
}

#[tauri::command]
fn set_option(app: AppHandle, sender: tauri::State<status::Sender>, name: String, on: bool) {
    match name.as_str() {
        "sending" => sender.options.on.store(on, Ordering::Relaxed),
        "cpu" => sender.options.cpu.store(on, Ordering::Relaxed),
        "memory" => sender.options.memory.store(on, Ordering::Relaxed),
        "music" => sender.options.music.store(on, Ordering::Relaxed),
        "updates" => app.state::<updates::Updates>().on.store(on, Ordering::Relaxed),
        _ => return,
    }
    save(&app, &sender);
}

/// Saves the choices the sender holds.
fn save(app: &AppHandle, sender: &status::Sender) {
    save_settings(app, &Settings {
        send_cpu: sender.options.cpu.load(Ordering::Relaxed),
        send_memory: sender.options.memory.load(Ordering::Relaxed),
        send_music: sender.options.music.load(Ordering::Relaxed),
        player_look: *sender.look.lock().unwrap(),
        ports_face: sender.options.ports_face.load(Ordering::Relaxed),
        check_updates: app.state::<updates::Updates>().on.load(Ordering::Relaxed),
    });
}

/// How the player page is dressed; the hub gets it within a second.
#[tauri::command]
fn set_player_look(app: AppHandle, sender: tauri::State<status::Sender>, look: playerlook::PlayerLook) {
    *sender.look.lock().unwrap() = look;
    save(&app, &sender);
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let a = app.autolaunch();
    if on { a.enable() } else { a.disable() }.map_err(|e| e.to_string())
}

/// How the hub's own pages look: pages, backgrounds, styles, effects, screen.
#[tauri::command]
fn set_hub_look(hub: tauri::State<hub::Hub>, look: look::Look) -> Result<(), String> {
    hub.set_look(&look)
}

/// The window is made when it's opened and destroyed when it's closed
/// (a hidden webview still costs memory).
fn show_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("hubtty")
        .inner_size(1320.0, 900.0)
        .min_inner_size(1000.0, 700.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .build();
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "looking for the hub…", false, None::<&str>)?;
    let show = Submenu::with_items(
        app,
        "Show on the hub",
        true,
        &[
            &MenuItem::with_id(app, "page-3", "Clock", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-4", "Animation", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-2", "Power", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-5", "Spectrum", true, None::<&str>)?,
        ],
    )?;
    let autostart = CheckMenuItem::with_id(app, "autostart", "Start at login", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &show,
            &MenuItem::with_id(app, "open", "Open hubtty…", true, None::<&str>)?,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )?;
    updates::set_menu(app, menu.clone());
    let autostart_item = autostart.clone();
    let tray = TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("hubtty")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "open" => show_window(app),
            updates::MENU_ID => updates::install(app),
            "quit" => app.exit(0),
            "autostart" => {
                let a = app.autolaunch();
                let on = !a.is_enabled().unwrap_or(false);
                let _ = if on { a.enable() } else { a.disable() };
                let _ = autostart_item.set_checked(on);
            }
            id if id.starts_with("page-") => {
                if let Ok(p) = id[5..].parse::<u8>() {
                    let _ = app.state::<hub::Hub>().switch_page(p);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let tauri::tray::TrayIconEvent::DoubleClick { .. } = e {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;

    // keep the status line and tooltip current
    let app2 = app.clone();
    std::thread::spawn(move || loop {
        let hub = app2.state::<hub::Hub>().snapshot();
        let sent = app2.state::<status::Sender>().last.lock().unwrap().clone();
        let line = match (hub.connected, sent.connected, hub.problem.is_some()) {
            (_, true, _) => "HubX connected · sending the time".to_string(),
            (true, false, _) => "HubX connected · not sending the time".to_string(),
            (false, false, true) if hub.problem.as_deref().unwrap_or("").starts_with("another") => "the hub is busy: another program has it".to_string(),
            (false, false, true) => "the hub isn't plugged in".to_string(),
            (false, false, false) => "looking for the hub…".to_string(),
        };
        let _ = status.set_text(&line);
        let _ = tray.set_tooltip(Some(format!("hubtty: {line}")));
        std::thread::sleep(std::time::Duration::from_secs(2));
    });
    Ok(())
}

/// With hubtty's power face in place of the hub's own Power page, the hub
/// has no face to show until hubtty is sending again (after a restart, or
/// the hub being plugged in): so each time it connects, show the face.
fn show_own_power(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut was = false;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let hub = app.state::<hub::Hub>();
            let snap = hub.snapshot();
            let now = snap.connected && snap.look.is_some();
            if now && !was {
                let ours = app.state::<status::Sender>().options.ports_face.load(Ordering::Relaxed);
                let stock_off = snap.look.is_some_and(|l| l.pages & (1 << protocol::PAGE_POWER) == 0);
                if ours && stock_off {
                    // the hub shows faces only once the status reports are coming
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    let _ = hub.switch_page(protocol::PAGE_FACE);
                }
            }
            was = now;
        }
    });
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![state, show_page, send_gif, send_face, set_option, set_autostart, set_hub_look, set_player_look, updates::update_state, updates::check_update, updates::install_update])
        .setup(|app| {
            let settings = load_settings(app.handle());
            app.manage(hub::Hub::start());
            app.manage(status::Sender::start(settings.send_cpu, settings.send_memory, settings.send_music, settings.ports_face, settings.player_look));
            app.manage(updates::Updates::new(settings.check_updates));
            build_tray(app.handle())?;
            updates::start(app.handle());
            show_own_power(app.handle());
            // development builds open the window straight away
            #[cfg(debug_assertions)]
            show_window(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building hubtty");

    app.run(|_app, event| {
        // closing the window doesn't quit; only Quit does
        if let RunEvent::ExitRequested { code: None, api, .. } = event {
            api.prevent_exit();
        }
    });
}
