//! Chatpane's incoming-call card (#347): a small window in the corner where
//! macOS shows notifications, up while a call rings and Chatpane is not in
//! front. A system notification would leave after a few seconds and keep
//! Answer and Decline behind its Options button.
//!
//! The card never takes focus: it is ordered in without activating Chatpane.
//! A click on it does activate Chatpane, as a click on any app's window does,
//! so Decline hands the user back to the app they were in.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::time::Duration;

use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::notifications::call::AlertText;
use crate::settings::AppState;

/// The card's window label; `dist/call.html` is its page.
const LABEL: &str = crate::window::CALL_CARD_LABEL;
const WIDTH: f64 = 344.0;
const HEIGHT: f64 = 76.0;
/// With a third line for the group's name.
const GROUP_HEIGHT: f64 = 92.0;
/// From the screen's top and right edges, where notifications sit.
const MARGIN: f64 = 12.0;

pub(crate) struct Card<'a> {
    pub(crate) text: &'a AlertText,
    pub(crate) video: bool,
    /// The caller's picture as a PNG data URL.
    pub(crate) icon: Option<&'a str>,
}

/// The app that was in front when the card came up, 0 for none.
static FRONT_APP: AtomicI32 = AtomicI32::new(0);
/// Whether the card that is open has been shown yet.
static REVEALED: AtomicBool = AtomicBool::new(false);
/// A hidden window's page may be slow to say it has drawn; the call rings now.
const REVEAL_WAIT: Duration = Duration::from_millis(600);
/// AppKit shapes the shadow from what is drawn when it is asked.
const SHADOW_SETTLE: Duration = Duration::from_millis(200);

/// Open the card for a ringing call, replacing one that is still up.
pub(crate) fn show(app: &tauri::AppHandle, card: &Card<'_>) {
    #[derive(serde::Serialize)]
    struct Page<'a> {
        name: &'a str,
        group: &'a str,
        kind: &'a str,
        video: bool,
        icon: &'a str,
        answer: &'a str,
        decline: &'a str,
    }
    let page = serde_json::to_string(&Page {
        name: &card.text.title,
        group: &card.text.group,
        kind: card.text.kind,
        video: card.video,
        icon: card.icon.unwrap_or_default(),
        answer: crate::notifications::call::CallAction::Answer.title(),
        decline: crate::notifications::call::CallAction::Decline.title(),
    })
    .expect("the call card serializes");
    let (theme, app_icon) = {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().unwrap();
        (
            crate::window::theme_for(&settings),
            crate::app_icon::page_script(&settings),
        )
    };
    let height = if card.text.group.is_empty() {
        HEIGHT
    } else {
        GROUP_HEIGHT
    };
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        destroy(&main);
        let built = WebviewWindowBuilder::new(&main, LABEL, WebviewUrl::App("call.html".into()))
            .title("Chatpane")
            .inner_size(WIDTH, height)
            .decorations(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            // Hidden until its page has drawn (`reveal`), and never focused.
            .visible(false)
            .focused(false)
            // The first click on it answers or declines; it is not spent on
            // activating Chatpane.
            .accept_first_mouse(true)
            .theme(theme)
            .initialization_script(format!("window.__CHATPANE_CALL__ = {page}; {app_icon}"))
            .build();
        match built {
            Ok(window) => {
                REVEALED.store(false, Ordering::Relaxed);
                place(&window, height);
                on_main_after(&main, REVEAL_WAIT, reveal);
            }
            Err(error) => log::warn!("failed to open the call card: {error}"),
        }
    });
}

/// Run `then` with the card on the main thread after `wait`, if it is still up.
fn on_main_after(app: &tauri::AppHandle, wait: Duration, then: fn(&WebviewWindow)) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(wait).await;
        let main = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = main.get_webview_window(LABEL) {
                then(&window);
            }
        });
    });
}

/// A see-through window in the screen's top right corner, on every Space and
/// over full-screen apps. Main thread.
fn place(window: &WebviewWindow, height: f64) {
    crate::macos::theme::make_webview_transparent(window);
    if let Ok(ns_window) = window.ns_window() {
        crate::macos::theme::set_macos_window_bg(ns_window, false, true);
        // NSWindowCollectionBehavior: CanJoinAllSpaces | Stationary |
        // IgnoresCycle | FullScreenAuxiliary.
        const BEHAVIOR: usize = (1 << 0) | (1 << 4) | (1 << 6) | (1 << 8);
        // SAFETY: `ns_window` is this window's live NSWindow, on the main thread.
        unsafe {
            let ns_window = ns_window.cast::<AnyObject>();
            let _: () = msg_send![ns_window, setCollectionBehavior: BEHAVIOR];
            let _: () = msg_send![ns_window, setHidesOnDeactivate: false];
        }
    }
    let monitor = window
        .app_handle()
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let x = f64::from(area.position.x) + f64::from(area.size.width) - (WIDTH + MARGIN) * scale;
        let y = f64::from(area.position.y) + MARGIN * scale;
        let _ = window.set_position(tauri::PhysicalPosition::new(x.round(), y.round()));
    }
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH, height));
}

/// The page has drawn (it says so), or has had its time: show the card
/// without activating Chatpane. Main thread.
pub(crate) fn reveal(window: &WebviewWindow) {
    if window.label() != LABEL || REVEALED.swap(true, Ordering::Relaxed) {
        return;
    }
    let Ok(ns_window) = window.ns_window() else {
        return;
    };
    // SAFETY: AppKit objects read and messaged on the main thread; `ns_window`
    // is this window's live NSWindow.
    unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        let front: *mut AnyObject = msg_send![workspace, frontmostApplication];
        let pid: i32 = if front.is_null() {
            0
        } else {
            msg_send![front, processIdentifier]
        };
        FRONT_APP.store(pid, Ordering::Relaxed);
        let ns_window = ns_window.cast::<AnyObject>();
        let _: () = msg_send![ns_window, orderFrontRegardless];
    }
    reshape_shadow(window);
    on_main_after(window.app_handle(), SHADOW_SETTLE, reshape_shadow);
}

/// The shadow follows what the page drew: the rounded card. Main thread.
fn reshape_shadow(window: &WebviewWindow) {
    if let Ok(ns_window) = window.ns_window() {
        // SAFETY: this window's live NSWindow, on the main thread.
        unsafe {
            let _: () = msg_send![ns_window.cast::<AnyObject>(), invalidateShadow];
        }
    }
}

/// Close the card. `return_focus` after Decline: a click on the card made
/// Chatpane the active app, and the user was somewhere else.
pub(crate) fn close(app: &tauri::AppHandle, return_focus: bool) {
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let pid = FRONT_APP.swap(0, Ordering::Relaxed);
        let open = main.get_webview_window(LABEL).is_some();
        // Before the card goes, so no other Chatpane window takes its place
        // as the key window of an active Chatpane.
        if open && return_focus && pid != 0 && pid != std::process::id() as i32 {
            // SAFETY: AppKit class methods on the main thread; a process that
            // has quit gives nil, which is checked.
            unsafe {
                let front: *mut AnyObject = msg_send![
                    class!(NSRunningApplication),
                    runningApplicationWithProcessIdentifier: pid
                ];
                if !front.is_null() {
                    let _: bool = msg_send![front, activateWithOptions: 0usize];
                }
            }
        }
        destroy(&main);
    });
}

fn destroy(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}
