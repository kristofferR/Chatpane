//! Incoming-call alerts (#347).
//!
//! A Messenger window reports when a call starts and stops ringing
//! (`chatpane:incoming-call`, signed by that window; see
//! `inject/src/messenger/features/incoming-call.ts`). While no Messenger
//! window is in front, the ring is shown where each system shows calls:
//! Chatpane's own call card on macOS, a call notification on Windows and
//! Linux. Answer and Decline run Messenger's own accept and decline in the
//! window that reported the ring, and the alert goes when the ring ends.
//!
//! Messenger's ringtone is the only sound. The page silences it under the
//! same rule this module applies to the alert (`CallsWhileMuted`).

use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::Manager;

use crate::i18n::t;
use crate::settings::{AppState, CallsWhileMuted};
use crate::tray::show_main_with_activation_token;

/// Messenger gives up on an unanswered call after a minute. A ring that
/// outlives this lost its page (a reload while ringing), so its alert goes.
const MAX_RING: Duration = Duration::from_secs(90);
const MAX_NAME_CHARS: usize = 80;

/// What a Messenger window says about a ring.
#[derive(Debug, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub(crate) enum CallReport {
    Ringing(Ring),
    Ended { ring: String },
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct Ring {
    /// Messenger's signalling id for the ring.
    ring: String,
    #[serde(default)]
    video: bool,
    #[serde(default)]
    group_call: bool,
    /// The caller, or empty when the page could not name them.
    #[serde(default)]
    name: String,
    /// The group conversation's name, for a group call that has one.
    #[serde(default)]
    group: String,
    /// The caller's picture as a PNG data URL, limited like a message avatar.
    #[serde(default)]
    icon: String,
}

/// The alert's two buttons. Clicking the alert itself is neither: it opens
/// Chatpane on Messenger's own call dialog.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CallAction {
    Answer,
    Decline,
}

impl CallAction {
    /// The action id shared by the call card, Windows toast arguments and
    /// Freedesktop actions.
    pub(crate) const fn id(self) -> &'static str {
        match self {
            Self::Answer => "call-answer",
            Self::Decline => "call-decline",
        }
    }

    pub(crate) fn title(self) -> &'static str {
        match self {
            Self::Answer => t("notification.call.answer"),
            Self::Decline => t("notification.call.decline"),
        }
    }

    pub(crate) fn from_id(id: &str) -> Option<Self> {
        [Self::Answer, Self::Decline]
            .into_iter()
            .find(|action| action.id() == id)
    }

    /// What the page's `__chatpaneCallAction` calls it.
    const fn page_verb(self) -> &'static str {
        match self {
            Self::Answer => "answer",
            Self::Decline => "decline",
        }
    }
}

/// What a ring does on screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Presentation {
    alert: bool,
    /// Bounce the Dock icon or flash the taskbar button while it rings.
    attention: bool,
}

/// A muted or paused Chatpane shows a call as its setting says: not at all,
/// the alert alone, or as any other call.
fn presentation(muted: bool, while_muted: CallsWhileMuted) -> Presentation {
    match (muted, while_muted) {
        (false, _) | (true, CallsWhileMuted::Ring) => Presentation {
            alert: true,
            attention: true,
        },
        (true, CallsWhileMuted::Silent) => Presentation {
            alert: true,
            attention: false,
        },
        (true, CallsWhileMuted::None) => Presentation {
            alert: false,
            attention: false,
        },
    }
}

/// The alert's words: who is calling, in which group, and the kind of call.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct AlertText {
    pub(crate) title: String,
    /// Empty unless it is a named group's call.
    pub(crate) group: String,
    pub(crate) kind: &'static str,
}

/// A name as an alert shows it: one line, no control characters, bounded.
fn one_line(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|character| !character.is_control())
        .take(MAX_NAME_CHARS)
        .collect()
}

/// `short` is the call card's wording, whose buttons already say it is
/// incoming; a notification spells that out.
fn alert_text(ring: &Ring, hide_preview: bool, short: bool) -> AlertText {
    let kind = match (short, ring.group_call, ring.video) {
        (true, false, false) => t("notification.call.voice"),
        (true, false, true) => t("notification.call.video"),
        (true, true, false) => t("notification.call.group_voice"),
        (true, true, true) => t("notification.call.group_video"),
        (false, false, false) => t("notification.call.incoming_voice"),
        (false, false, true) => t("notification.call.incoming_video"),
        (false, true, false) => t("notification.call.incoming_group_voice"),
        (false, true, true) => t("notification.call.incoming_group_video"),
    };
    let name = one_line(&ring.name);
    // Hide Message Preview keeps who is calling off the screen, as it does
    // for who is writing.
    if hide_preview || name.is_empty() {
        return AlertText {
            title: "Messenger".into(),
            group: String::new(),
            kind,
        };
    }
    AlertText {
        title: name,
        group: if ring.group_call {
            one_line(&ring.group)
        } else {
            String::new()
        },
        kind,
    }
}

/// The page's ring ids are Messenger's signalling ids: digits today. Anything
/// else here never reaches a script or a notification.
fn valid_ring_id(ring: &str) -> bool {
    (1..=128).contains(&ring.len())
        && ring
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.:@-".contains(&byte))
}

/// The ring an alert is up for.
struct ActiveCall {
    ring: String,
    /// The Messenger window it rang in: where Answer and Decline run.
    window: String,
    native_id: u64,
    /// The notification server's id, once it is showing.
    #[cfg(target_os = "linux")]
    server_id: Option<u32>,
}

static ACTIVE: Mutex<Option<ActiveCall>> = Mutex::new(None);

fn take_active(matches: impl Fn(&ActiveCall) -> bool) -> Option<ActiveCall> {
    let mut active = ACTIVE.lock().unwrap();
    if active.as_ref().is_some_and(matches) {
        active.take()
    } else {
        None
    }
}

fn messenger_window_focused(app: &tauri::AppHandle) -> bool {
    app.webview_windows().iter().any(|(label, window)| {
        crate::window::is_messenger_window_label(label) && window.is_focused().unwrap_or(false)
    })
}

/// A signed report from the Messenger window `window`.
pub(crate) fn on_report(app: &tauri::AppHandle, window: &str, report: CallReport) {
    match report {
        CallReport::Ringing(ring) => start(app, window, &ring),
        CallReport::Ended { ring } => {
            if let Some(call) = take_active(|call| call.ring == ring) {
                log::info!("incoming call ended (id {})", call.native_id);
                withdraw(app, &call, false);
            }
        }
    }
}

fn start(app: &tauri::AppHandle, window: &str, ring: &Ring) {
    if !valid_ring_id(&ring.ring) {
        log::warn!("chatpane:incoming-call had an invalid ring id");
        return;
    }
    let (muted, while_muted, hide_preview, hide_avatars) = {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().unwrap();
        (
            crate::pause::pause_state(&settings, crate::pause::now_ms())
                != crate::pause::PauseState::Active,
            settings.calls_while_muted,
            settings.hide_notification_preview,
            settings.hides_avatars(),
        )
    };
    let presentation = presentation(muted, while_muted);
    if !presentation.alert {
        log::info!("incoming call not alerted: notifications muted or paused");
        return;
    }
    // Messenger's own dialog is in front of the user already.
    if messenger_window_focused(app) {
        log::info!("incoming call not alerted: a Messenger window is in front");
        return;
    }
    let native_id = super::next_native_notification_id();
    let replaced = {
        let mut active = ACTIVE.lock().unwrap();
        // A second window reporting the ring another already announced.
        if active.as_ref().is_some_and(|call| call.ring == ring.ring) {
            return;
        }
        active.replace(ActiveCall {
            ring: ring.ring.clone(),
            window: window.to_string(),
            native_id,
            #[cfg(target_os = "linux")]
            server_id: None,
        })
    };
    if let Some(replaced) = replaced {
        withdraw(app, &replaced, false);
    }
    log::info!(
        "incoming call alert shown (id {native_id}, video {}, group {}, attention {})",
        ring.video,
        ring.group_call,
        presentation.attention
    );
    let icon = if hide_preview || hide_avatars {
        ""
    } else {
        &ring.icon
    };
    present(app, native_id, ring, hide_preview, icon);
    if presentation.attention {
        set_attention(app, true);
    }
    let expiring = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(MAX_RING).await;
        if let Some(call) = take_active(|call| call.native_id == native_id) {
            log::info!("incoming call alert expired (id {native_id})");
            withdraw(&expiring, &call, false);
        }
    });
}

#[cfg(target_os = "macos")]
fn present(app: &tauri::AppHandle, _native_id: u64, ring: &Ring, hide_preview: bool, icon: &str) {
    let text = alert_text(ring, hide_preview, true);
    crate::macos::call_card::show(
        app,
        &crate::macos::call_card::Card {
            text: &text,
            video: ring.video,
            // Only a picture the page drew within the avatar limits is shown.
            icon: super::decode_png_data_url(icon).map(|_| icon),
        },
    );
}

#[cfg(target_os = "windows")]
fn present(app: &tauri::AppHandle, native_id: u64, ring: &Ring, hide_preview: bool, icon: &str) {
    let text = alert_text(ring, hide_preview, false);
    crate::windows::toast::deliver_call_toast(
        app,
        native_id,
        &text,
        super::avatar_to_temp_png(icon).map(|path| path.to_string_lossy().into_owned()),
    );
}

#[cfg(target_os = "linux")]
fn present(app: &tauri::AppHandle, native_id: u64, ring: &Ring, hide_preview: bool, icon: &str) {
    let text = alert_text(ring, hide_preview, false);
    let body = if text.group.is_empty() {
        text.kind.to_string()
    } else {
        format!("{}\n{}", text.group, text.kind)
    };
    let response_app = app.clone();
    super::enqueue_linux_notification(
        app.clone(),
        super::LinuxNotificationRequest {
            title: text.title,
            body,
            image: super::decode_png_data_url(icon),
            sound: crate::sound::Sound::Silent,
            message: None,
            call: Some(Box::new(move |server_id| {
                shown_on_linux(native_id, server_id)
            })),
            on_response: Box::new(move |(response, activation_token)| match response {
                super::LinuxNotificationResponse::Call(action) => {
                    on_action(response_app, native_id, Some(action), activation_token);
                }
                // Dismissed, or withdrawn by us: Messenger keeps ringing in
                // its window, and the server's id is spent.
                super::LinuxNotificationResponse::Closed => {
                    if let Some(call) = ACTIVE.lock().unwrap().as_mut()
                        && call.native_id == native_id
                    {
                        call.server_id = None;
                    }
                }
                _ => on_action(response_app, native_id, None, activation_token),
            }),
        },
    );
}

/// How long the notification server keeps the alert by itself: as long as a
/// ring can last, so one that outlives a crashed Chatpane still goes away.
#[cfg(target_os = "linux")]
pub(super) const LINUX_EXPIRE_MS: i32 = MAX_RING.as_millis() as i32;

/// Critical, so the server keeps it on screen, and marked as a call.
#[cfg(target_os = "linux")]
pub(super) fn linux_call_hints(
    hints: &mut std::collections::HashMap<&'static str, zbus::zvariant::Value<'static>>,
) {
    hints.insert("urgency", zbus::zvariant::Value::from(2_u8));
    hints.insert("category", zbus::zvariant::Value::from("call.incoming"));
}

#[cfg(target_os = "linux")]
pub(super) fn linux_call_actions(actions: &mut Vec<String>) {
    for action in [CallAction::Answer, CallAction::Decline] {
        actions.push(action.id().into());
        actions.push(action.title().into());
    }
}

/// The server showed the alert under `server_id`: keep it to close the alert
/// with, or close it now when the ring ended while it was on its way.
#[cfg(target_os = "linux")]
fn shown_on_linux(native_id: u64, server_id: u32) {
    let mut active = ACTIVE.lock().unwrap();
    match active.as_mut() {
        Some(call) if call.native_id == native_id => call.server_id = Some(server_id),
        _ => {
            drop(active);
            close_linux_notification(server_id);
        }
    }
}

#[cfg(target_os = "linux")]
fn close_linux_notification(server_id: u32) {
    tauri::async_runtime::spawn(close_on_linux(server_id));
}

#[cfg(target_os = "linux")]
async fn close_on_linux(server_id: u32) {
    let Ok(session) = crate::linux::session_connection().await else {
        return;
    };
    let closed = crate::linux::with_bus_timeout(session.connection.call_method(
        Some(super::FDO_NOTIFICATIONS_DESTINATION),
        super::FDO_NOTIFICATIONS_PATH,
        Some(super::FDO_NOTIFICATIONS_INTERFACE),
        "CloseNotification",
        &(server_id,),
    ))
    .await;
    if let Err(error) = closed {
        log::warn!("failed to close the incoming call alert: {error}");
    }
}

/// Chatpane is quitting: an alert left up would offer to answer a call that
/// nothing can answer any more.
pub(crate) fn withdraw_at_exit(app: &tauri::AppHandle) {
    let Some(call) = ACTIVE.lock().unwrap().take() else {
        return;
    };
    // The runtime is about to stop: wait a moment for the close to be sent.
    #[cfg(target_os = "linux")]
    if let Some(server_id) = call.server_id {
        let (sent, done) = std::sync::mpsc::sync_channel(1);
        tauri::async_runtime::spawn(async move {
            close_on_linux(server_id).await;
            let _ = sent.send(());
        });
        let _ = done.recv_timeout(Duration::from_secs(1));
        return;
    }
    withdraw(app, &call, false);
}

/// Take the alert off the screen and stop asking for attention. `declined`
/// from the alert itself: the user goes back to what they were doing.
fn withdraw(app: &tauri::AppHandle, call: &ActiveCall, declined: bool) {
    set_attention(app, false);
    #[cfg(target_os = "macos")]
    {
        let _ = call;
        crate::macos::call_card::close(app, declined);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = declined;
    #[cfg(target_os = "windows")]
    crate::windows::toast::hide_toast(app, call.native_id);
    #[cfg(target_os = "linux")]
    if let Some(server_id) = call.server_id {
        close_linux_notification(server_id);
    }
}

/// The Dock icon bounces until Chatpane is opened; the taskbar button flashes.
fn set_attention(app: &tauri::AppHandle, ringing: bool) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.run_on_main_thread(move || crate::macos::dock::set_call_attention(ringing));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let windows = app.webview_windows();
        let window = windows.get("main").or_else(|| {
            windows
                .iter()
                .find(|(label, _)| crate::window::is_messenger_window_label(label))
                .map(|(_, window)| window)
        });
        if let Some(window) = window {
            let _ = window
                .request_user_attention(ringing.then_some(tauri::UserAttentionType::Critical));
        }
    }
}

/// A button on the alert, or (`None`) a click on the alert itself.
pub(crate) fn on_action(
    app: tauri::AppHandle,
    native_id: u64,
    action: Option<CallAction>,
    activation_token: Option<String>,
) {
    let opens = action != Some(CallAction::Decline);
    let Some(call) = take_active(|call| call.native_id == native_id) else {
        // The ring ended first. Opening Chatpane is what is left of Answer.
        if opens {
            let main = app.clone();
            let _ = app.run_on_main_thread(move || {
                show_main_with_activation_token(&main, activation_token.as_deref());
            });
        }
        return;
    };
    log::info!(
        "incoming call alert: {} (id {native_id})",
        action.map_or("opened", CallAction::page_verb)
    );
    withdraw(&app, &call, !opens);
    let script = action.map(|action| {
        format!(
            "window.__chatpaneCallAction?.({}, {});",
            serde_json::Value::from(call.ring.as_str()),
            serde_json::Value::from(action.page_verb()),
        )
    });
    // macOS runs a hidden window's page at background priority; a decline
    // there would reach Messenger long after the click.
    #[cfg(target_os = "macos")]
    if !opens && call.window == "main" {
        std::thread::spawn(move || {
            let foreground = crate::macos::background_render::begin(&app);
            let page = app.clone();
            let _ = app.run_on_main_thread(move || run_in_window(&page, &call.window, script));
            std::thread::sleep(Duration::from_secs(3));
            drop(foreground);
        });
        return;
    }
    let main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if opens {
            reveal(&main, &call.window, activation_token.as_deref());
        }
        run_in_window(&main, &call.window, script);
    });
}

/// Bring the window the call rang in forward, or the main window without it.
fn reveal(app: &tauri::AppHandle, label: &str, activation_token: Option<&str>) {
    match app.get_webview_window(label).filter(|_| label != "main") {
        Some(window) => {
            #[cfg(target_os = "linux")]
            if let Some(token) = activation_token {
                crate::linux::apply_activation_token(&window, token);
            }
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        None => show_main_with_activation_token(app, activation_token),
    }
}

fn run_in_window(app: &tauri::AppHandle, label: &str, script: Option<String>) {
    let Some(script) = script else {
        return;
    };
    let window = app
        .get_webview_window(label)
        .or_else(|| app.get_webview_window("main"));
    if let Some(window) = window
        && let Err(error) = window.eval(script)
    {
        log::warn!("incoming call action did not reach the page: {error}");
    }
}

/// The call card's buttons (`dist/call.html`, macOS): `open`, or an action id.
#[tauri::command]
pub(crate) fn call_alert_action(window: tauri::WebviewWindow, action: String) {
    let app = window.app_handle().clone();
    #[cfg(target_os = "macos")]
    if action == "ready" {
        let card = window.clone();
        let _ = window.run_on_main_thread(move || crate::macos::call_card::reveal(&card));
        return;
    }
    let Some(native_id) = ACTIVE.lock().unwrap().as_ref().map(|call| call.native_id) else {
        return;
    };
    match CallAction::from_id(&action) {
        Some(action) => on_action(app, native_id, Some(action), None),
        None if action == "open" => on_action(app, native_id, None, None),
        None => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring(name: &str, group: &str, group_call: bool, video: bool) -> Ring {
        Ring {
            ring: "7411".into(),
            video,
            group_call,
            name: name.into(),
            group: group.into(),
            icon: String::new(),
        }
    }

    #[test]
    fn reports_parse_by_state() {
        let report: CallReport = serde_json::from_str(
            r#"{"state":"ringing","ring":"7411","video":true,"group_call":false,"name":"Jane Doe","group":"","icon":""}"#,
        )
        .unwrap();
        assert!(matches!(report, CallReport::Ringing(ring) if ring.ring == "7411" && ring.video));
        let report: CallReport =
            serde_json::from_str(r#"{"state":"ended","ring":"7411"}"#).unwrap();
        assert!(matches!(report, CallReport::Ended { ring } if ring == "7411"));
        assert!(serde_json::from_str::<CallReport>(r#"{"state":"paused","ring":"1"}"#).is_err());
    }

    #[test]
    fn ring_ids_never_carry_script_or_markup() {
        assert!(valid_ring_id("7411"));
        assert!(valid_ring_id("1234@host.5-6_7:8"));
        for bad in [
            "",
            "7411'); alert(1); ('",
            "a b",
            "\"",
            "<b>",
            &"1".repeat(129),
        ] {
            assert!(!valid_ring_id(bad), "{bad}");
        }
    }

    #[test]
    fn a_muted_chatpane_follows_its_calls_setting() {
        let loud = Presentation {
            alert: true,
            attention: true,
        };
        for setting in [
            CallsWhileMuted::None,
            CallsWhileMuted::Silent,
            CallsWhileMuted::Ring,
        ] {
            assert_eq!(presentation(false, setting), loud);
        }
        assert_eq!(presentation(true, CallsWhileMuted::Ring), loud);
        assert_eq!(
            presentation(true, CallsWhileMuted::Silent),
            Presentation {
                alert: true,
                attention: false
            }
        );
        assert!(!presentation(true, CallsWhileMuted::None).alert);
    }

    #[test]
    fn the_alert_names_the_caller_and_the_group() {
        let text = alert_text(
            &ring("  Jane\n Doe ", "Book club", true, true),
            false,
            false,
        );
        assert_eq!(text.title, "Jane Doe");
        assert_eq!(text.group, "Book club");
        assert_eq!(text.kind, t("notification.call.incoming_group_video"));
        // A one-to-one call has no group, whatever the page sent.
        assert_eq!(
            alert_text(&ring("Jane Doe", "Book club", false, false), false, true).group,
            ""
        );
    }

    #[test]
    fn hidden_previews_and_unknown_callers_stay_anonymous() {
        for text in [
            alert_text(&ring("Jane Doe", "Book club", true, false), true, false),
            alert_text(&ring("", "Book club", true, false), false, false),
        ] {
            assert_eq!(text.title, "Messenger");
            assert_eq!(text.group, "");
            assert_eq!(text.kind, t("notification.call.incoming_group_voice"));
        }
    }

    #[test]
    fn the_card_and_the_notification_word_a_call_differently() {
        let call = ring("Jane Doe", "", false, true);
        assert_eq!(
            alert_text(&call, false, true).kind,
            t("notification.call.video")
        );
        assert_eq!(
            alert_text(&call, false, false).kind,
            t("notification.call.incoming_video")
        );
    }

    #[test]
    fn action_ids_round_trip() {
        for action in [CallAction::Answer, CallAction::Decline] {
            assert_eq!(CallAction::from_id(action.id()), Some(action));
        }
        assert_eq!(CallAction::from_id("open"), None);
    }
}
