// hubtty: a tray app that talks to the HM Lab HubX directly over USB.
//
// hub.rs     the serial port: pages, GIF and watch face uploads
// status.rs  HID: the time and stats every second (what HM Monitor did)
// protocol.rs  the byte formats

mod hub;
mod protocol;
mod status;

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
}

impl Default for Settings {
    fn default() -> Self {
        Settings { send_cpu: true, send_memory: true }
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
    autostart: bool,
    hm_monitor: bool,
}

#[tauri::command]
fn state(app: AppHandle, hub: tauri::State<hub::Hub>, sender: tauri::State<status::Sender>) -> AppState {
    AppState {
        hub: hub.snapshot(),
        status: sender.last.lock().unwrap().clone(),
        sending: sender.options.on.load(Ordering::Relaxed),
        send_cpu: sender.options.cpu.load(Ordering::Relaxed),
        send_memory: sender.options.memory.load(Ordering::Relaxed),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        hm_monitor: hm_monitor_running(),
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

/// The body is an HMFACE1 file built by the window.
#[tauri::command]
async fn send_face(hub: tauri::State<'_, hub::Hub>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("expected raw bytes".into()) };
    let face = data.clone();
    let hub = hub.inner().clone();
    // the upload waits on the hub's replies, so it runs off the main thread
    tauri::async_runtime::spawn_blocking(move || hub.send_face(face)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_option(app: AppHandle, sender: tauri::State<status::Sender>, name: String, on: bool) {
    match name.as_str() {
        "sending" => sender.options.on.store(on, Ordering::Relaxed),
        "cpu" => sender.options.cpu.store(on, Ordering::Relaxed),
        "memory" => sender.options.memory.store(on, Ordering::Relaxed),
        _ => return,
    }
    save_settings(&app, &Settings { send_cpu: sender.options.cpu.load(Ordering::Relaxed), send_memory: sender.options.memory.load(Ordering::Relaxed) });
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let a = app.autolaunch();
    if on { a.enable() } else { a.disable() }.map_err(|e| e.to_string())
}

fn hm_monitor_running() -> bool {
    let Ok(mut sys) = sysinfo::System::new() else { return false };
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.processes().values().any(|p| p.name().to_string_lossy().starts_with("HM Monitor"))
}

/// HM Monitor and hubtty would both send status reports; stop theirs.
#[tauri::command]
fn stop_hm_monitor(hub: tauri::State<hub::Hub>) -> usize {
    let Ok(mut sys) = sysinfo::System::new() else { return 0 };
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut stopped = 0;
    for p in sys.processes().values() {
        if p.name().to_string_lossy().starts_with("HM Monitor") && p.kill() {
            stopped += 1;
        }
    }
    hub.log(format!("stopped HM Monitor ({stopped})"));
    stopped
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
        .inner_size(1000.0, 760.0)
        .min_inner_size(760.0, 560.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .build();
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "looking for the hub…", false, None::<&str>)?;
    let show = Submenu::with_items(
        app,
        "Show",
        true,
        &[
            &MenuItem::with_id(app, "page-3", "Watch face", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-4", "GIF", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-2", "Power", true, None::<&str>)?,
            &MenuItem::with_id(app, "page-6", "Answers", true, None::<&str>)?,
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
    let autostart_item = autostart.clone();
    let tray = TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("hubtty")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "open" => show_window(app),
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
        let line = match (hub.connected, sent.connected) {
            (_, true) => "HubX · sending time".to_string(),
            (true, false) => "HubX · not sending time".to_string(),
            (false, false) => "looking for the hub…".to_string(),
        };
        let _ = status.set_text(&line);
        let _ = tray.set_tooltip(Some(format!("hubtty: {line}")));
        std::thread::sleep(std::time::Duration::from_secs(2));
    });
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![state, show_page, send_gif, send_face, set_option, set_autostart, stop_hm_monitor])
        .setup(|app| {
            let settings = load_settings(app.handle());
            app.manage(hub::Hub::start());
            app.manage(status::Sender::start(settings.send_cpu, settings.send_memory));
            build_tray(app.handle())?;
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
