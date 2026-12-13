//! Widget windows: transparent, frameless WebView2 windows owned by the
//! desktop and kept just above the wallpaper (same Win32 code as the egui
//! edition). Positions persist in `config/opal-tauri.json`.

use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent};

use crate::config::{Layout, Placement};
use crate::{AppState, WIDGETS};

pub fn layout_file() -> std::path::PathBuf {
    crate::config::config_file("opal-tauri.json")
}

pub fn load_layout() -> Layout {
    std::fs::read_to_string(layout_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// Widgets that start visible on a fresh install.
pub fn starts_open(id: &str) -> bool {
    matches!(id, "launcher" | "clock" | "notes" | "calendar" | "music")
}

/// Primary work area in logical pixels (x, y, w, h).
fn work_area(app: &AppHandle) -> (f64, f64, f64, f64) {
    let scale = app.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0);
    match crate::win::work_area() {
        Some((x, y, w, h)) => (x as f64 / scale, y as f64 / scale, w as f64 / scale, h as f64 / scale),
        None => (0.0, 0.0, 1600.0, 860.0),
    }
}

pub const DEFAULT_WIDGET_WIDTH: f64 = 376.0;

pub fn default_placement(app: &AppHandle, id: &str) -> Placement {
    let (wx, wy, ww, wh) = work_area(app);
    // All newly added widgets share the same uniform width (template default_width
    // or 376px), so adding widgets keeps columns visually aligned.
    let template_w = {
        let st = app.state::<AppState>();
        let store = st.0.lock().unwrap();
        store.layout.default_width.map(|w| (w as f64).clamp(180.0, 900.0)).unwrap_or(DEFAULT_WIDGET_WIDTH)
    };
    let m = 22.0;
    let h_std = 192.0;
    let (w, h): (f64, f64) = match id {
        "launcher" => (560.0, 150.0),
        _ => (template_w, h_std),
    };
    let step_x = template_w + 12.0;
    let step_y = h_std + 12.0;
    let col = |c: f64| (wx + m + c * step_x).min(wx + ww - w - m).max(wx + m);
    let row = |r: f64| (wy + m + r * step_y).min(wy + wh - h - m).max(wy + m);
    let (x, y) = match id {
        "launcher" => (wx + ww / 2.0 - w / 2.0, wy + wh - h - 4.0),
        "clock" => (col(0.0), row(0.0)),
        "weather" => (col(1.0), row(0.0)),
        "calendar" => (col(0.0), row(1.0)),
        "lunar" => (col(1.0), row(1.0)),
        "music" => (col(0.0), row(2.0)),
        "todo" => (col(1.0), row(2.0)),
        "countdown" => (col(2.0), row(0.0)),
        "pomodoro" => (col(2.0), row(1.0)),
        "notes" => (col(2.0), row(2.0)),
        "system" => (col(3.0), row(0.0)),
        _ => (col(3.0), row(1.0)),
    };
    Placement { open: starts_open(id), x: x as f32, y: y as f32, w: w as f32, h: h as f32 }
}

pub fn placement(app: &AppHandle, id: &str) -> Placement {
    let found = {
        let st = app.state::<AppState>();
        let store = st.0.lock().unwrap();
        store.layout.widgets.get(id).copied()
    };
    found.unwrap_or_else(|| default_placement(app, id))
}

pub fn is_open(app: &AppHandle, id: &str) -> bool {
    placement(app, id).open
}

fn label(id: &str) -> String {
    format!("w-{id}")
}

/// Make a window a desktop widget: tool window owned by the desktop, sitting
/// just above the wallpaper.
fn attach_to_desktop(win: &WebviewWindow) {
    if let Ok(h) = win.hwnd() {
        crate::win::own_by_desktop(h.0 as isize);
        crate::win::pin_to_desktop(h.0 as isize);
    }
}

/// Timestamp when each widget window was created, so spurious initial
/// Moved/Resized events from Windows DPI scaling do not overwrite the saved template.
static OPENED_AT: std::sync::Mutex<Option<std::collections::HashMap<String, std::time::Instant>>> = std::sync::Mutex::new(None);

fn mark_opened(lbl: &str) {
    OPENED_AT.lock().unwrap().get_or_insert_with(Default::default).insert(lbl.to_string(), std::time::Instant::now());
}

fn recently_opened(lbl: &str) -> bool {
    OPENED_AT
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|m| m.get(lbl))
        .is_some_and(|t| t.elapsed() < Duration::from_millis(600))
}

pub fn open_widget(app: &AppHandle, id: &str) -> tauri::Result<()> {
    let lbl = label(id);
    if let Some(w) = app.get_webview_window(&lbl) {
        let _ = w.show();
        return Ok(());
    }
    let p = placement(app, id);
    mark_opened(&lbl);
    let name = WIDGETS.iter().find(|w| w.0 == id).map(|w| w.1).unwrap_or(id);
    let win = WebviewWindowBuilder::new(app, lbl, WebviewUrl::App(format!("index.html?w={id}").into()))
        .title(format!("Opal · {name}"))
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(true)
        .min_inner_size(150.0, 110.0)
        .inner_size(p.w as f64, p.h as f64)
        .position(p.x as f64, p.y as f64)
        .visible(true)
        .build()?;
    attach_to_desktop(&win);
    Ok(())
}

/// Extra log lines while OPAL_RAISE_DEBUG is set (z-order troubleshooting).
pub fn debug(msg: &str) {
    if std::env::var_os("OPAL_RAISE_DEBUG").is_some() {
        log(msg);
    }
}

/// Last time each widget was used (pointer, keys, focus, move, resize).
static LAST_USE: std::sync::Mutex<Option<std::collections::HashMap<String, std::time::Instant>>> = std::sync::Mutex::new(None);

pub fn touch(label: &str) {
    LAST_USE.lock().unwrap().get_or_insert_with(Default::default).insert(label.to_string(), std::time::Instant::now());
}

fn idle_for(label: &str) -> Duration {
    LAST_USE
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|m| m.get(label))
        .map(|t| t.elapsed())
        .unwrap_or(Duration::MAX)
}

/// Settings "Sink back after" (seconds without use), default 10.
fn sink_delay(app: &AppHandle) -> f64 {
    let st = app.state::<AppState>();
    let store = st.0.lock().unwrap();
    store.state.settings.extra.get("sinkDelay").and_then(serde_json::Value::as_f64).unwrap_or(10.0).clamp(0.0, 60.0)
}

/// Append a line to config/opal-tauri.log (why widgets open and close).
pub fn log(msg: &str) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::config::config_file("opal-tauri.log")) {
        let _ = writeln!(f, "{} {msg}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
    }
}

pub fn set_open(app: &AppHandle, id: &str, open: bool) {
    {
        let p = placement(app, id);
        let st = app.state::<AppState>();
        let mut store = st.0.lock().unwrap();
        store.layout.widgets.insert(id.to_string(), Placement { open, ..p });
        if !crate::config::write_json(&layout_file(), &store.layout) {
            store.layout_dirty = true;
        }
    }
    if open {
        let _ = open_widget(app, id);
    } else if let Some(w) = app.get_webview_window(&label(id)) {
        let _ = w.destroy();
    }
    let _ = tauri::Emitter::emit(app, "widgets-changed", ());
}

/// Apply one uniform width to every open widget (except App Dock) and save
/// it as the default width template for newly added widgets.
pub fn sync_widget_widths(app: &AppHandle, width: f64) {
    let w = width.clamp(180.0, 900.0).round();
    let targets: Vec<(String, f64)> = {
        let st = app.state::<AppState>();
        let mut store = st.0.lock().unwrap();
        store.layout.default_width = Some(w as f32);
        let mut out = Vec::new();
        for (id, p) in store.layout.widgets.iter_mut() {
            if id == "launcher" {
                continue;
            }
            p.w = w as f32;
            if p.open {
                out.push((id.clone(), p.h as f64));
            }
        }
        if !crate::config::write_json(&layout_file(), &store.layout) {
            store.layout_dirty = true;
        }
        out
    };
    for (id, h) in targets {
        let lbl = label(&id);
        if let Some(win) = app.get_webview_window(&lbl) {
            mark_opened(&lbl);
            let _ = win.set_size(LogicalSize::new(w, h));
        }
    }
}

/// Reset one widget (when `id` is Some) or all widgets + default width template
/// back to their default uniform-width layout, preserving open/closed state.
pub fn reset_layout(app: &AppHandle, id: Option<&str>) {
    let ids: Vec<&str> = match id {
        Some(one) => vec![one],
        None => WIDGETS.iter().map(|(w, _)| *w).filter(|w| *w != "launcher").collect(),
    };
    if id.is_none() {
        let st = app.state::<AppState>();
        st.0.lock().unwrap().layout.default_width = None;
    }
    let mut updates: Vec<(String, Placement)> = Vec::new();
    for wid in ids {
        let was_open = is_open(app, wid);
        let mut p = default_placement(app, wid);
        p.open = was_open;
        updates.push((wid.to_string(), p));
    }
    {
        let st = app.state::<AppState>();
        let mut store = st.0.lock().unwrap();
        for (wid, p) in &updates {
            store.layout.widgets.insert(wid.clone(), *p);
        }
        if !crate::config::write_json(&layout_file(), &store.layout) {
            store.layout_dirty = true;
        }
    }
    for (wid, p) in updates {
        if !p.open {
            continue;
        }
        let lbl = label(&wid);
        if let Some(win) = app.get_webview_window(&lbl) {
            mark_opened(&lbl);
            let _ = win.set_size(LogicalSize::new(p.w as f64, p.h as f64));
            let _ = win.set_position(LogicalPosition::new(p.x as f64, p.y as f64));
        }
    }
}

/// A panel window (widget settings / widgets manager): normal focusable
/// glass window near the widget, not pinned to the desktop.
pub fn open_panel(app: &AppHandle, key: &str, query: &str, size: (f64, f64), near: Option<&str>) -> tauri::Result<()> {
    let lbl = format!("p-{key}");
    if let Some(w) = app.get_webview_window(&lbl) {
        bring_forward(&w);
        return Ok(());
    }
    let (wx, wy, ww, wh) = work_area(app);
    let mut x = wx + ww / 2.0 - size.0 / 2.0;
    let mut y = wy + wh / 2.0 - size.1 / 2.0;
    if let Some(id) = near {
        let p = placement(app, id);
        x = p.x as f64 + p.w as f64 + 14.0;
        if x + size.0 > wx + ww {
            x = (p.x as f64 - size.0 - 14.0).max(wx);
        }
        y = (p.y as f64).min(wy + wh - size.1).max(wy);
    }
    let h = size.1.min(wh - 16.0);
    let win = WebviewWindowBuilder::new(app, lbl, WebviewUrl::App(format!("index.html?{query}").into()))
        .title("Opal")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(true)
        .inner_size(size.0, h)
        .position(x, y)
        .always_on_top(panels_on_top(app))
        .focused(true)
        .build()?;
    // An ordinary window (not owned by the desktop like the widgets, which
    // made it drop behind everything right after opening from the tray): it
    // comes up in front and stays until another window is clicked.
    bring_forward(&win);
    Ok(())
}

fn bring_forward(w: &WebviewWindow) {
    let _ = w.unminimize();
    let _ = w.show();
    if let Ok(h) = w.hwnd() {
        crate::win::raise(h.0 as isize);
    }
    let _ = w.set_focus();
}

/// Settings option "Panels float on top": the Widgets / Settings panels
/// stay above app windows instead of sitting with the widgets.
pub fn panels_on_top(app: &AppHandle) -> bool {
    let st = app.state::<AppState>();
    let store = st.0.lock().unwrap();
    store.state.settings.extra.get("panelsOnTop").and_then(serde_json::Value::as_bool).unwrap_or(false)
}

/// Apply the option to panels that are already open.
pub fn apply_panels_on_top(app: &AppHandle) {
    let on = panels_on_top(app);
    for (label, w) in app.webview_windows() {
        if label.starts_with("p-") {
            let _ = w.set_always_on_top(on);
        }
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let lbl = window.label().to_string();
    if lbl == crate::ytm::LABEL {
        match event {
            // Closing the player only hides it, so the music keeps playing
            // (reopen from the music widget or the tray; "Stop YouTube
            // Music" in the tray really closes it).
            WindowEvent::CloseRequested { api, .. } if !QUITTING.load(std::sync::atomic::Ordering::SeqCst) => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Destroyed => crate::ytm::closed(window.app_handle()),
            _ => {}
        }
        return;
    }
    let Some(id) = lbl.strip_prefix("w-") else { return };
    let app = window.app_handle();
    if matches!(event, WindowEvent::Focused(_) | WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
        touch(&lbl);
    }
    if let WindowEvent::Focused(f) = event {
        if *f {
            if let Ok(h) = window.hwnd() {
                let ok = crate::win::raise(h.0 as isize);
                debug(&format!("{lbl}: focused -> raise {ok}"));
            }
        } else {
            debug(&format!("{lbl}: lost focus"));
        }
    }
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if recently_opened(&lbl) {
                return;
            }
            let scale = window.scale_factor().unwrap_or(1.0);
            let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
            if size.width < 50 {
                return;
            }
            let pos: LogicalPosition<f64> = pos.to_logical(scale);
            let size: LogicalSize<f64> = size.to_logical(scale);
            let st = app.state::<AppState>();
            let mut store = st.0.lock().unwrap();
            let next = Placement {
                open: true,
                x: pos.x.round() as f32,
                y: pos.y.round() as f32,
                w: size.width.round() as f32,
                h: size.height.round() as f32,
            };
            let changed = store.layout.widgets.get(id).copied() != Some(next);
            if changed {
                store.layout.widgets.insert(id.to_string(), next);
                store.layout_dirty = true;
            }
        }
        WindowEvent::CloseRequested { .. } => {
            // Alt+F4 on a focused widget hides it. Closes the user did not
            // ask for (quitting, sign-out, shutdown, Explorer restarts) leave
            // the widget marked open so it comes back next start.
            let focused = window.is_focused().unwrap_or(false);
            if QUITTING.load(std::sync::atomic::Ordering::SeqCst) || !focused {
                log(&format!("{id}: closed by the system, kept open for next start"));
                return;
            }
            log(&format!("{id}: hidden with Alt+F4"));
            let st = app.state::<AppState>();
            let mut store = st.0.lock().unwrap();
            if let Some(p) = store.layout.widgets.get_mut(id) {
                p.open = false;
            }
            store.layout_dirty = true;
        }
        _ => {}
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    // Positions of this edition live beside the shared data files.
    {
        let st = app.state::<AppState>();
        st.0.lock().unwrap().layout = load_layout();
    }
    // Program catalogue for search (Start menu + Store apps).
    {
        let app2 = app.clone();
        std::thread::spawn(move || {
            let rx = crate::programs::load_async();
            while let Ok(list) = rx.recv() {
                let st = app2.state::<AppState>();
                st.0.lock().unwrap().programs = list;
            }
        });
    }
    for (id, _) in WIDGETS {
        if is_open(app, id) {
            open_widget(app, id)?;
        }
    }
    tray(app)?;

    // Same switches as the egui edition: --widgets, --settings,
    // --widget-settings <id>.
    let args: Vec<String> = std::env::args().collect();
    for (i, a) in args.iter().enumerate() {
        match a.as_str() {
            "--youtube-music" => {
                let app2 = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::ytm::ytm_open(app2).await;
                });
            }
            "--widgets" => {
                let _ = open_panel(app, "widgets", "panel=widgets", (420.0, 700.0), None);
            }
            "--settings" => {
                let _ = open_panel(app, "settings", "panel=settings&w=launcher", (440.0, 620.0), Some("launcher"));
            }
            "--widget-settings" => {
                if let Some(id) = args.get(i + 1).filter(|id| WIDGETS.iter().any(|(w, _)| w == id)) {
                    let _ = open_panel(app, "settings", &format!("panel=settings&w={id}"), (440.0, 620.0), Some(id));
                }
            }
            _ => {}
        }
    }

    // Keep widgets just above the wallpaper, and save positions. A widget
    // in use stays where Windows put it (in front) until it has been left
    // alone for the "sink back" delay.
    let app2 = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        let delay = Duration::from_secs_f64(sink_delay(&app2));
        for (id, _) in WIDGETS {
            let lbl = label(id);
            if let Some(w) = app2.get_webview_window(&lbl) {
                let idle = idle_for(&lbl);
                if idle < Duration::from_secs(30) {
                    debug(&format!("{lbl}: idle {:.1}s, delay {:.1}s -> {}", idle.as_secs_f32(), delay.as_secs_f32(), if idle >= delay { "sink" } else { "stay" }));
                }
                if idle >= delay {
                    if let Ok(h) = w.hwnd() {
                        crate::win::pin_to_desktop(h.0 as isize);
                    }
                }
            }
        }
        let st = app2.state::<AppState>();
        let mut store = st.0.lock().unwrap();
        if store.layout_dirty {
            if crate::config::write_json(&layout_file(), &store.layout) {
                store.layout_dirty = false;
            }
        }
    });
    // Global watcher for the Dock:
    // 1) Drag-to-edge snapping (top / bottom / left / right) only AFTER the
    //    left mouse button is released, so dragging is never interrupted mid-flight.
    // 2) Auto-hide: hides the Dock window when idle and raises + reveals it
    //    when the cursor reaches its screen edge (even over other windows).
    let app3 = app.clone();
    std::thread::spawn(move || {
        let mut was_enabled = false;
        let mut shown = true;
        let mut left_at: Option<std::time::Instant> = None;
        let mut hide_at: Option<std::time::Instant> = None;
        let mut drag_start_pos: Option<(i32, i32)> = None;
        let mut dragged = false;
        let mut last_pos_name = String::new();
        loop {
            let (is_grid, auto_hide, pos_name) = {
                let st = app3.state::<AppState>();
                let store = st.0.lock().unwrap();
                let ex = &store.state.settings.extra;
                let grid = ex.get("dockLayout").and_then(serde_json::Value::as_str) == Some("grid");
                let ah = !grid && ex.get("dockAutoHide").and_then(serde_json::Value::as_bool).unwrap_or(false);
                let pos = ex.get("dockPosition").and_then(serde_json::Value::as_str).unwrap_or("bottom").to_string();
                (grid, ah, pos)
            };
            if !last_pos_name.is_empty() && last_pos_name != pos_name {
                // Edge changed: keep Dock visible so fitDock runs cleanly and user sees it land.
                shown = true;
                left_at = None;
                hide_at = None;
                if let Some(win) = app3.get_webview_window("w-launcher") {
                    let _ = win.show();
                    if let Ok(h) = win.hwnd() {
                        crate::win::raise(h.0 as isize);
                    }
                    let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", true);
                }
            }
            last_pos_name = pos_name.clone();
            if !auto_hide && was_enabled {
                was_enabled = false;
                shown = true;
                left_at = None;
                hide_at = None;
                if let Some(win) = app3.get_webview_window("w-launcher") {
                    let _ = win.show();
                    let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", true);
                }
            }
            if is_grid {
                drag_start_pos = None;
                dragged = false;
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }
            let Some(win) = app3.get_webview_window("w-launcher") else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };

            let lmb = crate::win::left_mouse_down();
            if let (Ok(wpos), Ok(wsize), Some((wx, wy, ww, wh))) = (win.outer_position(), win.outer_size(), crate::win::work_area()) {
                if lmb {
                    match drag_start_pos {
                        None => drag_start_pos = Some((wpos.x, wpos.y)),
                        Some((sx, sy)) if (wpos.x - sx).abs() > 12 || (wpos.y - sy).abs() > 12 => {
                            dragged = true;
                            left_at = None;
                            hide_at = None;
                        }
                        _ => {}
                    }
                } else {
                    if dragged {
                        dragged = false;
                        // Snap cleanly to whichever of the 4 screen edges the cursor dropped nearest to.
                        let (cx, cy) = crate::win::cursor_pos().unwrap_or((
                            wpos.x + wsize.width as i32 / 2,
                            wpos.y + wsize.height as i32 / 2,
                        ));
                        let dt = ((cy - wy).max(0) as f64) / (wh.max(1) as f64);
                        let db = ((wy + wh - cy).max(0) as f64) / (wh.max(1) as f64);
                        let dl = ((cx - wx).max(0) as f64) / (ww.max(1) as f64);
                        let dr = ((wx + ww - cx).max(0) as f64) / (ww.max(1) as f64);
                        let mut edges = [("top", dt), ("bottom", db), ("left", dl), ("right", dr)];
                        edges.sort_by(|a, b| a.1.total_cmp(&b.1));
                        let nearest = edges[0].0;
                        if nearest != pos_name {
                            let updated = {
                                let st = app3.state::<AppState>();
                                let mut store = st.0.lock().unwrap();
                                store.state.settings.extra.insert("dockPosition".into(), serde_json::Value::String(nearest.into()));
                                store.state.save();
                                store.state.settings.clone()
                            };
                            let _ = tauri::Emitter::emit(&app3, "settings-changed", &updated);
                        } else {
                            // Same edge: snap flush back against the edge so it never stays floating or clipped.
                            let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-snap", nearest);
                        }
                    }
                    drag_start_pos = None;
                }

                let docked_at_edge = match pos_name.as_str() {
                    "top" => wpos.y <= wy + 28,
                    "left" => wpos.x <= wx + 28,
                    "right" => wpos.x + wsize.width as i32 >= wx + ww - 28,
                    _ => wpos.y + wsize.height as i32 >= wy + wh - 28,
                };
                if auto_hide && !docked_at_edge {
                    // Never auto-hide while the Dock is floating freely away from screen edges.
                    left_at = None;
                    hide_at = None;
                    if !shown {
                        shown = true;
                        let _ = win.show();
                        let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", true);
                    }
                } else if auto_hide {
                    if !was_enabled {
                        was_enabled = true;
                        shown = false;
                        left_at = None;
                        let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", false);
                        hide_at = Some(std::time::Instant::now() + Duration::from_millis(240));
                    }
                    if let Some(t) = hide_at {
                        if std::time::Instant::now() >= t {
                            hide_at = None;
                            if !shown && !dragged {
                                let _ = win.hide();
                            }
                        }
                    }
                    if let Some((cx, cy)) = crate::win::cursor_pos() {
                        let (w_left, w_top, w_right, w_bottom) = (
                            wpos.x,
                            wpos.y,
                            wpos.x + wsize.width as i32,
                            wpos.y + wsize.height as i32,
                        );
                        let at_edge = match pos_name.as_str() {
                            "top" => cy <= wy + 8 && cx >= wx + 60 && cx <= wx + ww - 60,
                            "left" => cx <= wx + 8 && cy >= wy + 60 && cy <= wy + wh - 60,
                            "right" => cx >= wx + ww - 8 && cy >= wy + 60 && cy <= wy + wh - 60,
                            _ => cy >= wy + wh - 10 && cy <= wy + wh + 6 && cx >= wx + 60 && cx <= wx + ww - 60,
                        };
                        let inside = cx >= w_left && cx <= w_right && cy >= w_top && cy <= w_bottom;
                        if dragged || at_edge || (shown && inside) {
                            left_at = None;
                            hide_at = None;
                            if !shown {
                                shown = true;
                                touch("w-launcher");
                                let _ = win.show();
                                if let Ok(h) = win.hwnd() {
                                    crate::win::raise(h.0 as isize);
                                }
                                let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", true);
                            }
                        } else if shown {
                            let since = *left_at.get_or_insert_with(std::time::Instant::now);
                            if since.elapsed() >= Duration::from_millis(420) {
                                shown = false;
                                left_at = None;
                                let _ = tauri::Emitter::emit_to(&app3, "w-launcher", "dock-peek", false);
                                hide_at = Some(std::time::Instant::now() + Duration::from_millis(240));
                            }
                        }
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(65));
        }
    });

    // Global media hotkeys: hardware Fn + media keys (VK_MEDIA_*) plus
    // Ctrl+Alt+Space / Left / Right. Routes to Opal's YouTube Music window
    // when open, or Windows media sessions otherwise.
    let app4 = app.clone();
    std::thread::spawn(move || {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey,
            VK_LEFT, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK, VK_RIGHT, VK_SPACE,
        };
        use windows::Win32::UI::WindowsAndMessaging::{MSG, PM_REMOVE, PeekMessageW, WM_HOTKEY};

        let bindings: [(i32, HOT_KEY_MODIFIERS, u32); 6] = [
            (1, MOD_NOREPEAT, VK_MEDIA_PLAY_PAUSE.0 as u32),
            (2, MOD_NOREPEAT, VK_MEDIA_NEXT_TRACK.0 as u32),
            (3, MOD_NOREPEAT, VK_MEDIA_PREV_TRACK.0 as u32),
            (4, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_SPACE.0 as u32),
            (5, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_RIGHT.0 as u32),
            (6, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_LEFT.0 as u32),
        ];

        let mut registered = false;
        let mut msg = MSG::default();
        loop {
            let enabled = {
                let st = app4.state::<AppState>();
                let store = st.0.lock().unwrap();
                store.state.settings.extra.get("musicHotkeys").and_then(serde_json::Value::as_bool).unwrap_or(true)
            };
            if enabled && !registered {
                unsafe {
                    for (id, mods, vk) in bindings {
                        let _ = RegisterHotKey(HWND::default(), id, mods, vk);
                    }
                }
                registered = true;
            } else if !enabled && registered {
                unsafe {
                    for (id, _, _) in bindings {
                        let _ = UnregisterHotKey(HWND::default(), id);
                    }
                }
                registered = false;
            }
            if registered {
                unsafe {
                    while PeekMessageW(&mut msg, HWND::default(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE).as_bool() {
                        let id = msg.wParam.0 as i32;
                        let (ytm_act, media_cmd) = match id {
                            1 | 4 => ("play", crate::media::Command::PlayPause),
                            2 | 5 => ("next", crate::media::Command::Next),
                            3 | 6 => ("prev", crate::media::Command::Previous),
                            _ => continue,
                        };
                        if app4.get_webview_window(crate::ytm::LABEL).is_some() {
                            let _ = crate::ytm::ytm_control(app4.clone(), ytm_act.into(), None);
                        } else {
                            app4.state::<crate::media::Media>().send(media_cmd);
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(35));
            } else {
                std::thread::sleep(Duration::from_millis(350));
            }
        }
    });
    Ok(())
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let widgets = MenuItem::with_id(app, "widgets", "Widgets…", true, None::<&str>)?;
    let folder = MenuItem::with_id(app, "folder", "Open config folder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Opal", true, None::<&str>)?;
    let ytm_show = MenuItem::with_id(app, "ytm-show", "YouTube Music", true, None::<&str>)?;
    let ytm_stop = MenuItem::with_id(app, "ytm-stop", "Stop YouTube Music", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&widgets, &ytm_show, &ytm_stop, &sep, &folder, &sep2, &quit])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))?;
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Opal (Tauri)")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "widgets" => {
                let _ = open_panel(app, "widgets", "panel=widgets", (420.0, 700.0), None);
            }
            "folder" => crate::win::open_folder(&crate::config::config_dir()),
            "ytm-show" => {
                let app2 = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::ytm::ytm_open(app2).await;
                });
            }
            "ytm-stop" => {
                if let Some(w) = app.get_webview_window(crate::ytm::LABEL) {
                    let _ = w.destroy();
                }
            }
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let _ = open_panel(tray.app_handle(), "widgets", "panel=widgets", (420.0, 700.0), None);
            }
        })
        .build(app)?;
    Ok(())
}

/// Set while Opal is exiting, so closing every window does not record
/// each widget as hidden.
static QUITTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn quit_app(app: &AppHandle) {
    QUITTING.store(true, std::sync::atomic::Ordering::SeqCst);
    {
        let st = app.state::<AppState>();
        let mut store = st.0.lock().unwrap();
        let _ = crate::config::write_json(&layout_file(), &store.layout);
        store.layout_dirty = false;
    }
    app.exit(0);
}
