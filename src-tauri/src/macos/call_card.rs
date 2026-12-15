//! Chatpane's incoming-call card (#347): a small window in the corner where
//! macOS shows notifications, up while a call rings and Chatpane is not in
//! front. A system notification would leave after a few seconds and keep
//! Answer and Decline behind its Options button.
//!
//! The card never takes focus: it is ordered in without activating Chatpane.
//! A click on it does activate Chatpane, as a click on any app's window does,
//! so Decline hands the user back to the app they were in.
//!
//! Each call's card is its own window, labelled with the alert's id: a card
//! on its way out never stands in the next one's way, and its buttons act on
//! its own call only.

use std::sync::Once;
use std::sync::atomic::{AtomicI32, AtomicU64, Ordering};
use std::time::Duration;

use block2::RcBlock;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::notifications::call::AlertText;
use crate::settings::AppState;
use crate::window::CALL_CARD_LABEL_PREFIX;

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

/// The app Decline sends the user back to: the one in front when the card
/// came up, or the last one they switched to since. 0 when that was Chatpane.
static FRONT_APP: AtomicI32 = AtomicI32::new(0);
/// The alert whose card has been shown, 0 for none.
static REVEALED: AtomicU64 = AtomicU64::new(0);
/// A hidden window's page may be slow to say it has drawn; the call rings now.
const REVEAL_WAIT: Duration = Duration::from_millis(600);
/// AppKit shapes the shadow from what is drawn when it is asked.
const SHADOW_SETTLE: Duration = Duration::from_millis(200);

/// The alert a card window belongs to.
pub(crate) fn alert_id(label: &str) -> Option<u64> {
    label.strip_prefix(CALL_CARD_LABEL_PREFIX)?.parse().ok()
}

fn label(native_id: u64) -> String {
    format!("{CALL_CARD_LABEL_PREFIX}{native_id}")
}

/// Open the card for a ringing call.
pub(crate) fn show(app: &tauri::AppHandle, native_id: u64, card: &Card<'_>) {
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
    let label = label(native_id);
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let built = WebviewWindowBuilder::new(&main, &label, WebviewUrl::App("call.html".into()))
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
            // Without a handler, wry grants every capture request on macOS.
            .on_permission_request(crate::media_permissions::capture_request)
            .theme(theme)
            .initialization_script(format!("window.__CHATPANE_CALL__ = {page}; {app_icon}"))
            .build();
        match built {
            Ok(window) => {
                place(&window, height);
                note_front_app();
                tauri::async_runtime::spawn(attend(main.clone(), label));
            }
            Err(error) => log::warn!("failed to open the call card: {error}"),
        }
    });
}

/// Show the card `label` once its page has had its time, then shape its
/// shadow from what the page has drawn by then.
async fn attend(app: tauri::AppHandle, label: String) {
    let on_card = |then: fn(&WebviewWindow)| {
        let main = app.clone();
        let label = label.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = main.get_webview_window(&label) {
                then(&window);
            }
        });
    };
    tokio::time::sleep(REVEAL_WAIT).await;
    on_card(reveal);
    tokio::time::sleep(SHADOW_SETTLE).await;
    on_card(reshape_shadow);
}

/// Remember the app in front as a card comes up, and from then on every app
/// the user switches to. Main thread.
fn note_front_app() {
    // SAFETY: AppKit objects read on the main thread.
    let pid: i32 = unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        let front: *mut AnyObject = msg_send![workspace, frontmostApplication];
        if front.is_null() {
            0
        } else {
            msg_send![front, processIdentifier]
        }
    };
    let own = std::process::id() as i32;
    FRONT_APP.store(if pid == own { 0 } else { pid }, Ordering::Relaxed);

    static FOLLOWING: Once = Once::new();
    FOLLOWING.call_once(|| {
        let activated = RcBlock::new(move |notification: *mut AnyObject| {
            // SAFETY: AppKit hands the block its live notification; the app
            // that came to the front is in its user info.
            let pid: i32 = unsafe {
                let info: *mut AnyObject = msg_send![notification, userInfo];
                let app: *mut AnyObject = if info.is_null() {
                    std::ptr::null_mut()
                } else {
                    msg_send![info, objectForKey: objc2_app_kit::NSWorkspaceApplicationKey]
                };
                if app.is_null() {
                    0
                } else {
                    msg_send![app, processIdentifier]
                }
            };
            // A click on the card brings Chatpane itself to the front.
            if pid != 0 && pid != own {
                FRONT_APP.store(pid, Ordering::Relaxed);
            }
        });
        // SAFETY: the workspace's notification center copies the block and
        // keeps the observer it returns, for the life of the process.
        unsafe {
            let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
            let center: *mut AnyObject = msg_send![workspace, notificationCenter];
            let _: *mut AnyObject = msg_send![
                center,
                addObserverForName: objc2_app_kit::NSWorkspaceDidActivateApplicationNotification,
                object: std::ptr::null::<AnyObject>(),
                queue: std::ptr::null::<AnyObject>(),
                usingBlock: &*activated
            ];
        }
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
    let Some(id) = alert_id(window.label()) else {
        return;
    };
    if REVEALED.swap(id, Ordering::Relaxed) == id {
        return;
    }
    let Ok(ns_window) = window.ns_window() else {
        return;
    };
    // SAFETY: this window's live NSWindow, on the main thread.
    unsafe {
        let _: () = msg_send![ns_window.cast::<AnyObject>(), orderFrontRegardless];
    }
    reshape_shadow(window);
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

/// Close an alert's card. `return_focus` after Decline: a click on the card
/// made Chatpane the active app, and the user was somewhere else.
pub(crate) fn close(app: &tauri::AppHandle, native_id: u64, return_focus: bool) {
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(card) = main.get_webview_window(&label(native_id)) else {
            return;
        };
        let pid = FRONT_APP.load(Ordering::Relaxed);
        // Before the card goes, so no other Chatpane window takes its place
        // as the key window of an active Chatpane.
        if return_focus && pid != 0 {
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
        let _ = card.destroy();
    });
}
