//! Native supervision for Messenger's renderer process.
//!
//! A JavaScript timer cannot detect that its own WebView is suspended until it
//! wakes up again. Chatpane therefore pings the injected page from the native
//! process and reloads a Messenger window when its content-free heartbeat stops.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use serde::Deserialize;
use tauri::{Listener, Manager, WebviewWindow, WindowEvent};

use crate::MESSENGER_DNS_TIMEOUT;
use crate::preflight::messenger_dns_preflight;
use crate::render_recovery::{
    RenderAction, RenderHeartbeat, RenderRecovery, RenderRecoveryBudget, RenderSignal,
    RenderWindowState,
};
use crate::renderer_memory::RendererMemory;
use crate::url_rules::{is_messenger_content_url, is_messenger_web_url};
use crate::webview_memory::IdleTrim;

const HEARTBEAT_EVENT: &str = "chatpane:webview-heartbeat";

#[cfg(target_os = "linux")]
static MEMORY_WINDOW_GENERATION: AtomicU64 = AtomicU64::new(0);

fn hold_failures(window: &WebviewWindow) -> bool {
    window
        .app_handle()
        .state::<crate::settings::AppState>()
        .settings
        .lock()
        .unwrap()
        .hold_failures
}
const PING_INTERVAL: Duration = Duration::from_secs(5);
/// A hidden window that is healthy and answered its last ping is pinged this
/// often instead: every native eval wakes its renderer.
const HIDDEN_PING_INTERVAL: Duration = Duration::from_secs(20);
const PING_RESPONSE_GRACE: Duration = Duration::from_millis(250);
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(20);
const RESUME_HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(10);
const PROTECTED_HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const MISSING_CONTENT_TIMEOUT: Duration = Duration::from_secs(60);
const NAVIGATION_TIMEOUT: Duration = Duration::from_secs(60);
const REACHABILITY_RETRY: Duration = Duration::from_secs(10);
/// How long the page must continuously report a bad realtime transport before
/// the native side intervenes for older injections. Current responsive pages
/// report Managed and own their non-navigating transport recovery.
const REALTIME_BAD_TIMEOUT: Duration = Duration::from_secs(120);
/// Native reloads per bad-transport episode before escalating to a rebuild.
const REALTIME_RELOAD_LIMIT: u32 = 2;
/// Webview rebuilds per app session without an intervening healthy transport.
/// Bounds the damage if the page's transport instrumentation goes blind.
const REALTIME_RECREATE_LIMIT: u32 = 1;
/// A heartbeat gap this large means the renderer was suspended; the realtime
/// timer restarts so thresholds require fresh continuous reports.
const REALTIME_HEARTBEAT_GAP_RESET: Duration = Duration::from_secs(30);
/// Facebook's static error document is unambiguous the moment it renders, so
/// it only gets a short confirmation window before recovery acts...
const REALTIME_ERROR_TIMEOUT: Duration = Duration::from_secs(15);
/// ...and a single reload attempt: if a reload already came back to the same
/// error page, rebuilding the webview is the next useful step.
const REALTIME_ERROR_RELOAD_LIMIT: u32 = 1;
/// A healthy worker may briefly answer before the fatal dialog remounts.
const REALTIME_ERROR_CLEAR_TIMEOUT: Duration = Duration::from_secs(60);

// Cooldowns and probe slots are shared even when another renderer is frozen.
// Account keys stay local and are never logged.
static RECOVERY_COORDINATOR: OnceLock<Mutex<RecoveryCoordinator>> = OnceLock::new();
const RECOVERY_PROBE_GAP: Duration = Duration::from_secs(60);

#[derive(Clone, Copy)]
struct RecoveryTime {
    monotonic: Instant,
    wall: SystemTime,
}
impl RecoveryTime {
    fn now() -> Self {
        Self {
            monotonic: Instant::now(),
            wall: SystemTime::now(),
        }
    }
}

#[derive(Default)]
struct RecoveryBudget {
    cooldown_until: Option<SystemTime>,
    lease_until: Option<Instant>,
}
impl RecoveryBudget {
    fn cooling_down(&self, now: RecoveryTime) -> bool {
        self.cooldown_until.is_some_and(|until| now.wall < until)
    }
    fn blocked(&self, now: RecoveryTime) -> bool {
        self.cooling_down(now) || self.lease_until.is_some_and(|until| now.monotonic < until)
    }
}
#[derive(Default)]
struct RecoveryCoordinator {
    accounts: HashMap<String, RecoveryBudget>,
}
impl RecoveryCoordinator {
    fn budget(&mut self, account: &str, now: RecoveryTime) -> Option<&mut RecoveryBudget> {
        self.accounts.retain(|_, budget| budget.blocked(now));
        if self.accounts.len() >= 64 && !self.accounts.contains_key(account) {
            return None;
        }
        Some(self.accounts.entry(account.to_owned()).or_default())
    }
    fn observe(&mut self, account: &str, now: RecoveryTime, remaining_ms: u64) {
        if remaining_ms == 0 {
            return;
        }
        if let Some(budget) = self.budget(account, now) {
            let until = now.wall + Duration::from_millis(remaining_ms.min(86_400_000));
            budget.cooldown_until = Some(budget.cooldown_until.map_or(until, |old| old.max(until)));
        }
    }
    fn blocked(&self, account: &str, now: RecoveryTime) -> bool {
        self.accounts
            .get(account)
            .is_some_and(|budget| budget.blocked(now))
    }
    fn cooling_down(&self, account: &str, now: RecoveryTime) -> bool {
        self.accounts
            .get(account)
            .is_some_and(|budget| budget.cooling_down(now))
    }
    fn claim(&mut self, account: &str, now: RecoveryTime) -> Option<Instant> {
        let budget = self.budget(account, now)?;
        if budget.blocked(now) {
            return None;
        }
        let permit = now.monotonic + RECOVERY_PROBE_GAP;
        budget.lease_until = Some(permit);
        Some(permit)
    }
    fn refund(&mut self, account: &str, permit: Instant) {
        if let Some(budget) = self.accounts.get_mut(account)
            && budget.lease_until == Some(permit)
        {
            budget.lease_until = None;
        }
    }
}
fn recovery_coordinator() -> &'static Mutex<RecoveryCoordinator> {
    RECOVERY_COORDINATOR.get_or_init(|| Mutex::new(RecoveryCoordinator::default()))
}
fn rate_limit_account(value: Option<&str>) -> &str {
    value
        .filter(|value| {
            value
                .strip_prefix("chatpane-rate-limit:")
                .is_some_and(|id| {
                    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_digit())
                })
        })
        .unwrap_or("")
}

static NEXT_WATCHDOG_ID: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "macos")]
static ACTIVE_WAKE_NOTIFIERS: OnceLock<Mutex<HashMap<u64, Arc<tokio::sync::Notify>>>> =
    OnceLock::new();

#[cfg(target_os = "macos")]
fn wake_notifiers() -> &'static Mutex<HashMap<u64, Arc<tokio::sync::Notify>>> {
    ACTIVE_WAKE_NOTIFIERS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Wake every installed watchdog loop immediately (for example on macOS
/// sleep/wake transitions while a hidden window's loop is sleeping longer).
#[cfg(target_os = "macos")]
pub(crate) fn wake_all() {
    let notifiers: Vec<Arc<tokio::sync::Notify>> =
        wake_notifiers().lock().unwrap().values().cloned().collect();
    for notify in notifiers {
        notify.notify_one();
    }
}

/// Messenger windows whose latest heartbeat reported a draft, a send in
/// flight, or a call, by watchdog id.
#[cfg(target_os = "macos")]
static PROTECTED_WINDOWS: Mutex<std::collections::BTreeSet<u64>> =
    Mutex::new(std::collections::BTreeSet::new());

/// Whether reloading any Messenger window now would interrupt the user.
#[cfg(target_os = "macos")]
pub(crate) fn any_messenger_window_protected() -> bool {
    !PROTECTED_WINDOWS.lock().unwrap().is_empty()
}

#[cfg(target_os = "macos")]
fn set_window_protected(watchdog_id: u64, protected: bool) {
    let mut windows = PROTECTED_WINDOWS.lock().unwrap();
    if protected {
        windows.insert(watchdog_id);
    } else {
        windows.remove(&watchdog_id);
    }
}

// Survives window recreation (which builds a fresh watchdog). A new document
// must stay healthy before it can replenish the rebuild budget.
static REALTIME_RECREATE_BUDGET: Mutex<RealtimeRecreateBudget> =
    Mutex::new(RealtimeRecreateBudget {
        attempts: 0,
        rebuilding: None,
        replacement_id: None,
        replacement_being_recreated: None,
        replacement_exhausted: false,
        healthy_since: None,
        last_healthy_at: None,
    });

#[derive(Default)]
struct RealtimeRecreateBudget {
    attempts: u32,
    rebuilding: Option<(String, u64)>,
    replacement_id: Option<u64>,
    // Destroying this generation is part of an automatic replacement, not a close.
    replacement_being_recreated: Option<u64>,
    replacement_exhausted: bool,
    healthy_since: Option<(u64, Instant)>,
    last_healthy_at: Option<Instant>,
}

#[derive(Debug, PartialEq, Eq)]
enum RealtimeRecreateClaim {
    Granted,
    WaitingForOtherWindow,
    WaitingForRecovery,
    Exhausted,
}

impl RealtimeRecreateBudget {
    fn claim(&mut self, label: &str, id: u64) -> RealtimeRecreateClaim {
        if self.attempts >= REALTIME_RECREATE_LIMIT {
            if self
                .rebuilding
                .as_ref()
                .is_some_and(|(rebuilt_label, _)| rebuilt_label == label)
                && self.replacement_id == Some(id)
            {
                self.replacement_exhausted = true;
            }
            return if self
                .rebuilding
                .as_ref()
                .is_some_and(|(rebuilt_label, _)| rebuilt_label != label)
            {
                if self.replacement_exhausted {
                    RealtimeRecreateClaim::WaitingForRecovery
                } else {
                    RealtimeRecreateClaim::WaitingForOtherWindow
                }
            } else {
                RealtimeRecreateClaim::Exhausted
            };
        }
        self.attempts += 1;
        self.rebuilding = Some((label.to_owned(), id));
        self.replacement_id = None;
        self.replacement_being_recreated = None;
        self.replacement_exhausted = false;
        self.healthy_since = None;
        self.last_healthy_at = None;
        RealtimeRecreateClaim::Granted
    }

    fn refund(&mut self) {
        self.attempts = self.attempts.saturating_sub(1);
        self.rebuilding = None;
        self.replacement_id = None;
        self.replacement_being_recreated = None;
        self.replacement_exhausted = false;
        self.healthy_since = None;
        self.last_healthy_at = None;
    }

    fn window_installed(&mut self, label: &str, id: u64) {
        if self
            .rebuilding
            .as_ref()
            .is_some_and(|(rebuilt_label, old_id)| rebuilt_label == label && id != *old_id)
        {
            self.replacement_id = Some(id);
        }
    }

    fn window_replacing(&mut self, label: &str) {
        if self
            .rebuilding
            .as_ref()
            .is_some_and(|(rebuilt_label, _)| rebuilt_label == label)
        {
            self.replacement_being_recreated = self.replacement_id;
        }
    }

    fn replacement_failed(&mut self, label: &str) {
        if self
            .rebuilding
            .as_ref()
            .is_some_and(|(rebuilt_label, _)| rebuilt_label == label)
        {
            self.replacement_being_recreated = None;
        }
    }

    fn rebuild_failed(&mut self, label: &str) {
        if self
            .rebuilding
            .as_ref()
            .is_some_and(|(rebuilt_label, _)| rebuilt_label == label)
        {
            self.refund();
        }
    }

    fn window_destroyed(&mut self, label: &str, id: u64) {
        if self.replacement_being_recreated == Some(id) {
            self.replacement_being_recreated = None;
            if self.replacement_id == Some(id) {
                self.replacement_id = None;
            }
            return;
        }
        if self.rebuilding.as_ref().is_some_and(|(rebuilt_label, _)| {
            rebuilt_label == label && self.replacement_id == Some(id)
        }) {
            self.refund();
        }
    }

    #[cfg(any(test, target_os = "macos"))]
    fn pause_confirmation(&mut self) {
        self.healthy_since = None;
        self.last_healthy_at = None;
    }

    /// Only the replacement of the rebuilt window can confirm that rebuild.
    /// Other windows may keep reporting healthy throughout the failed episode.
    fn observe(&mut self, label: &str, id: u64, now: Instant, healthy: bool) -> bool {
        if self.attempts == 0 {
            return true;
        }
        if !self
            .rebuilding
            .as_ref()
            .is_some_and(|(rebuilt_label, old_id)| rebuilt_label == label && id != *old_id)
        {
            return false;
        }
        if !healthy {
            self.healthy_since = None;
            self.last_healthy_at = None;
            return false;
        }
        if self
            .healthy_since
            .is_none_or(|(healthy_id, _)| healthy_id != id)
            || self.last_healthy_at.is_none_or(|last| {
                now.saturating_duration_since(last) >= REALTIME_HEARTBEAT_GAP_RESET
            })
        {
            self.healthy_since = Some((id, now));
        }
        self.last_healthy_at = Some(now);
        let since = self.healthy_since.map_or(now, |(_, since)| since);
        if now.duration_since(since) >= REALTIME_ERROR_CLEAR_TIMEOUT {
            self.attempts = 0;
            self.rebuilding = None;
            self.replacement_id = None;
            self.replacement_being_recreated = None;
            self.replacement_exhausted = false;
            self.healthy_since = None;
            self.last_healthy_at = None;
            return true;
        }
        false
    }
}

/// Refund a claimed realtime rebuild that never actually happened.
fn refund_realtime_recreate() {
    REALTIME_RECREATE_BUDGET.lock().unwrap().refund();
}

pub(crate) fn realtime_window_replacing(label: &str) {
    REALTIME_RECREATE_BUDGET
        .lock()
        .unwrap()
        .window_replacing(label);
}

pub(crate) fn realtime_window_replacement_failed(label: &str) {
    REALTIME_RECREATE_BUDGET
        .lock()
        .unwrap()
        .replacement_failed(label);
}

pub(crate) fn realtime_window_rebuild_failed(label: &str) {
    REALTIME_RECREATE_BUDGET
        .lock()
        .unwrap()
        .rebuild_failed(label);
}

#[derive(Debug, Deserialize)]
struct HeartbeatPayload {
    // This routes heartbeats to the right window generation; it is not a
    // security credential. The remote page already has event-plugin access.
    id: u64,
    /// Only replies to a native probe carry its sequence number.
    ping_id: Option<u32>,
    protected: bool,
    /// Whether a `/messages` document still has visible page controls. Older
    /// payloads omit this and retain the renderer-only watchdog behaviour.
    content_present: Option<bool>,
    /// Realtime transport status as observed by the page. Older payloads omit
    /// it; unknown future strings deserialize as `Unknown` rather than
    /// invalidating the whole heartbeat.
    realtime: Option<RealtimeSignal>,
    /// Content-free remaining server/backoff delay. Kept natively even when
    /// the renderer stops answering; navigation must not erase a cooldown.
    rate_limit_ms: Option<u64>,
    rate_limit_account: Option<String>,
    rate_limit_retry: Option<bool>,
    /// Frame delivery feeds bounded recovery, with a longer grace for
    /// unfocused windows that may be covered despite reporting visible.
    render: Option<RenderHeartbeat>,
}

#[derive(Default)]
struct RenderDiagnostics {
    document_epoch_ms: Option<u64>,
    // Retain the episode across hidden/pending samples. Log again only when
    // frames resume, the document changes, or a stalled window gains focus.
    stalled_focus: Option<bool>,
}

impl RenderDiagnostics {
    fn observe(&mut self, sample: &RenderHeartbeat) -> (bool, Option<RenderSignal>) {
        let new_document = self.document_epoch_ms != Some(sample.document_epoch_ms);
        if new_document {
            self.document_epoch_ms = Some(sample.document_epoch_ms);
            self.stalled_focus = None;
        }
        let transition = match sample.state {
            RenderSignal::Stalled if sample.visible => {
                let report = self.stalled_focus.is_none()
                    || (self.stalled_focus == Some(false) && sample.focused);
                if report {
                    self.stalled_focus = Some(sample.focused);
                    Some(RenderSignal::Stalled)
                } else {
                    None
                }
            }
            RenderSignal::Ok if self.stalled_focus.take().is_some() => Some(RenderSignal::Ok),
            _ => None,
        };
        (new_document, transition)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum RealtimeSignal {
    Ok,
    Pending,
    /// Responsive page owns worker recovery and any user-requested reload.
    /// This is not proof of health and must not refund recovery budgets.
    Managed,
    Stale,
    Never,
    Error,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, PartialEq, Eq)]
enum WatchdogAction {
    None,
    Protected,
    Reload,
    RecreateUnresponsive,
    ReloadBlank,
    RecreateBlank,
    ReloadRealtime,
    RecreateRealtime,
    ReloadRender,
    RecreateRender,
    RenderExhausted,
}

#[derive(Debug, Default)]
struct WatchdogState {
    rate_limit_account: String,
    last_heartbeat_at: Option<Duration>,
    system_resumed_at: Option<Duration>,
    navigation_started_at: Option<Duration>,
    unresponsive_reload_attempted: bool,
    missing_content_since: Option<Duration>,
    blank_reload_attempted: bool,
    protected: bool,
    realtime_bad_since: Option<Duration>,
    realtime_error_page: bool,
    realtime_reloads: u32,
    realtime_exhausted: bool,
    error_reload_pending: bool,
    error_clear_since: Option<Duration>,
    render: RenderRecovery,
    memory: RendererMemory,
    idle_trim: IdleTrim,
    last_ping_at: Option<Duration>,
    ping_id: u32,
    ping_reply_at: Option<Duration>,
    /// Extra time the heartbeat deadline allows while pings are relaxed, so a
    /// slower cadence never reads as a stall. Cleared on reply or visibility.
    ping_slack: Duration,
    #[cfg(target_os = "linux")]
    memory_window_generation: u64,
}

impl WatchdogState {
    fn heartbeat(
        &mut self,
        now: Duration,
        protected: bool,
        content_present: Option<bool>,
        realtime: Option<RealtimeSignal>,
    ) {
        // A large gap means the renderer was suspended, not that the transport
        // was continuously bad; restart the accounting from fresh heartbeats.
        if self
            .last_heartbeat_at
            .is_some_and(|last| now.saturating_sub(last) >= REALTIME_HEARTBEAT_GAP_RESET)
        {
            self.realtime_bad_since = None;
            self.error_clear_since = None;
        }
        self.last_heartbeat_at = Some(now);
        self.ping_slack = Duration::ZERO;
        self.unresponsive_reload_attempted = false;
        self.system_resumed_at = None;
        self.navigation_started_at = None;
        self.protected = protected;
        match content_present {
            Some(true) => {
                self.missing_content_since = None;
                self.blank_reload_attempted = false;
            }
            Some(false) => {
                self.missing_content_since.get_or_insert(now);
            }
            None => {}
        }
        self.realtime_error_page = matches!(realtime, Some(RealtimeSignal::Error));
        match realtime {
            // A proven-healthy transport ends the episode: the reload budget
            // and the give-up latch re-arm once a reloaded fatal dialog has
            // stayed away long enough to establish recovery.
            Some(RealtimeSignal::Ok) => {
                self.realtime_bad_since = None;
                let recovered = !self.error_reload_pending
                    || now.saturating_sub(*self.error_clear_since.get_or_insert(now))
                        >= REALTIME_ERROR_CLEAR_TIMEOUT;
                if recovered {
                    self.realtime_reloads = 0;
                    self.realtime_exhausted = false;
                    self.error_reload_pending = false;
                    self.error_clear_since = None;
                }
            }
            Some(RealtimeSignal::Stale | RealtimeSignal::Never | RealtimeSignal::Error) => {
                self.error_clear_since = None;
                self.realtime_bad_since.get_or_insert(now);
            }
            // "pending" pauses the timer without refunding the reload budget —
            // a reload into a still-broken page must not reset escalation.
            Some(RealtimeSignal::Pending | RealtimeSignal::Managed | RealtimeSignal::Unknown)
            | None => {
                self.error_clear_since = None;
                self.realtime_bad_since = None;
            }
        }
    }

    fn action(&self, now: Duration) -> WatchdogAction {
        if let Some(action) = self.render.action(now, self.protected) {
            return match action {
                RenderAction::Wait => WatchdogAction::None,
                RenderAction::Protected => WatchdogAction::Protected,
                RenderAction::Reload => WatchdogAction::ReloadRender,
                RenderAction::Rebuild => WatchdogAction::RecreateRender,
                RenderAction::Exhausted => WatchdogAction::RenderExhausted,
            };
        }
        // Navigation gets its full loading window, while retaining the
        // underlying resume deadline in case the reload request fails.
        if let Some(navigation_started_at) = self.navigation_started_at {
            return if now.saturating_sub(navigation_started_at) < NAVIGATION_TIMEOUT {
                WatchdogAction::None
            } else {
                self.unresponsive_action()
            };
        }
        if let Some(system_resumed_at) = self.system_resumed_at {
            let stalled_for = now.saturating_sub(system_resumed_at);
            return if stalled_for < RESUME_HEARTBEAT_TIMEOUT {
                WatchdogAction::None
            } else if self.protected && stalled_for < PROTECTED_HEARTBEAT_TIMEOUT {
                WatchdogAction::Protected
            } else {
                self.unresponsive_action()
            };
        }
        if self
            .missing_content_since
            .is_some_and(|since| now.saturating_sub(since) >= MISSING_CONTENT_TIMEOUT)
        {
            if self.protected {
                return WatchdogAction::Protected;
            }
            return if self.blank_reload_attempted {
                WatchdogAction::RecreateBlank
            } else {
                WatchdogAction::ReloadBlank
            };
        }
        let Some(last_heartbeat_at) = self.last_heartbeat_at else {
            return WatchdogAction::None;
        };
        let stalled_for = now.saturating_sub(last_heartbeat_at);
        if stalled_for >= HEARTBEAT_TIMEOUT + self.ping_slack {
            return if self.protected && stalled_for < PROTECTED_HEARTBEAT_TIMEOUT {
                WatchdogAction::Protected
            } else {
                self.unresponsive_action()
            };
        }
        // Facebook's fatal error UI is a certainty, not a suspicion: confirm
        // briefly, spend one reload, then go straight to a rebuild.
        let (bad_timeout, reload_limit) = if self.realtime_error_page {
            (REALTIME_ERROR_TIMEOUT, REALTIME_ERROR_RELOAD_LIMIT)
        } else {
            (REALTIME_BAD_TIMEOUT, REALTIME_RELOAD_LIMIT)
        };
        if !self.realtime_exhausted
            && self
                .realtime_bad_since
                .is_some_and(|since| now.saturating_sub(since) >= bad_timeout)
        {
            if self.protected {
                return WatchdogAction::Protected;
            }
            return if self.realtime_reloads < reload_limit {
                WatchdogAction::ReloadRealtime
            } else {
                WatchdogAction::RecreateRealtime
            };
        }
        WatchdogAction::None
    }

    fn navigation_started(&mut self, now: Duration) {
        self.clear_ping();
        self.navigation_started_at = Some(now);
        self.render.pause(now);
        self.memory.pause();
        self.idle_trim.pause();
    }

    fn clear_ping(&mut self) {
        self.last_ping_at = None;
        self.ping_reply_at = None;
        self.ping_slack = Duration::ZERO;
    }

    fn start_ping(&mut self, now: Duration) {
        self.ping_id = self.ping_id.wrapping_add(1);
        self.last_ping_at = Some(now);
        self.ping_reply_at = None;
    }

    fn note_ping_reply(&mut self, id: Option<u32>, now: Duration) {
        // A periodic page heartbeat or a delayed reply to an older ping
        // cannot confirm that this particular eval ran.
        if self.last_ping_at.is_some() && id == Some(self.ping_id) {
            self.ping_reply_at.get_or_insert(now);
        }
    }

    /// How often to ping: relaxed only while the window is hidden, its page
    /// healthy and settled, and its last ping answered. Anything else, a
    /// missed answer included, goes straight back to the normal cadence.
    fn ping_interval(&self, now: Duration, visible: bool) -> Duration {
        let settled = !visible
            && self.ping_reply_at.is_some()
            && self.idle_trim.healthy()
            && self.system_resumed_at.is_none()
            && self.missing_content_since.is_none()
            && self.realtime_bad_since.is_none()
            && !self.error_reload_pending
            && self.action(now) == WatchdogAction::None;
        if settled {
            HIDDEN_PING_INTERVAL
        } else {
            PING_INTERVAL
        }
    }

    /// Whether this tick pings the page. A ping counts as sent.
    fn ping_due(&mut self, now: Duration, visible: bool) -> bool {
        if visible && !self.ping_slack.is_zero() {
            // Ping immediately on return. The caller waits PING_RESPONSE_GRACE
            // before enforcing the normal visible deadline again.
            self.ping_slack = Duration::ZERO;
            self.start_ping(now);
            return true;
        }
        let interval = self.ping_interval(now, visible);
        // A relaxed cadence, skipped tick or not, stretches the heartbeat
        // deadline by the pings it leaves out, until the page answers.
        self.ping_slack = self.ping_slack.max(interval.saturating_sub(PING_INTERVAL));
        // Ticks drift by the response grace; half a tick absorbs that.
        let due = self
            .last_ping_at
            .is_none_or(|at| now.saturating_sub(at) >= interval.saturating_sub(PING_INTERVAL / 2));
        if due {
            self.start_ping(now);
        }
        due
    }

    /// How long the watchdog loop can sleep before its next tick. A hidden,
    /// settled window sleeps until its next relaxed ping is due (stretching
    /// `ping_slack` to cover the omitted ticks, just like `ping_due` does) so
    /// the background loop avoids polling the UI thread every 5 seconds while
    /// idle. Focus, visibility, navigation, destruction, and sleep/wake events
    /// interrupt the sleep immediately via `Notify`.
    fn next_poll_delay(&mut self, now: Duration, visible: bool) -> Duration {
        let interval = self.ping_interval(now, visible);
        if interval <= PING_INTERVAL {
            return PING_INTERVAL;
        }
        let elapsed_since_ping = self
            .last_ping_at
            .map_or(Duration::ZERO, |at| now.saturating_sub(at));
        let delay = interval
            .saturating_sub(elapsed_since_ping)
            .clamp(PING_INTERVAL, interval);
        self.ping_slack = self.ping_slack.max(delay.saturating_sub(PING_INTERVAL));
        delay
    }

    fn unresponsive_action(&self) -> WatchdogAction {
        if self.unresponsive_reload_attempted {
            WatchdogAction::RecreateUnresponsive
        } else {
            WatchdogAction::Reload
        }
    }

    fn unresponsive_reload_started(&mut self, now: Duration) {
        self.unresponsive_reload_attempted = true;
        self.navigation_started(now);
    }

    fn navigation_failed(&mut self) {
        self.navigation_started_at = None;
    }

    #[cfg(any(target_os = "macos", test))]
    fn system_resumed(&mut self, now: Duration) {
        self.clear_ping();
        self.render.pause(now);
        self.memory.pause();
        self.idle_trim.pause();
        // Pre-sleep ages say nothing about the newly woken renderer. Give it a
        // fresh heartbeat window, then fall back to a reload if it cannot
        // answer. Recovery attempt budgets remain intact across sleep.
        let was_armed = self.last_heartbeat_at.take().is_some()
            || self.system_resumed_at.is_some()
            || self.navigation_started_at.is_some();
        self.system_resumed_at = was_armed.then_some(now);
        // A document that has not answered yet can still have an in-flight
        // navigation. Restart that deadline rather than dropping supervision.
        self.navigation_started_at = self.navigation_started_at.map(|_| now);
        self.missing_content_since = None;
        self.realtime_bad_since = None;
        self.realtime_error_page = false;
        self.error_clear_since = None;
    }

    fn blank_reload_started(&mut self, now: Duration) {
        self.blank_reload_attempted = true;
        self.missing_content_since = None;
        self.navigation_started(now);
    }

    fn realtime_reload_started(&mut self, now: Duration) {
        self.error_reload_pending |= self.realtime_error_page;
        self.error_clear_since = None;
        self.realtime_reloads += 1;
        self.realtime_bad_since = None;
        self.navigation_started(now);
    }

    fn realtime_recovery_exhausted(&mut self) {
        self.realtime_exhausted = true;
        self.realtime_bad_since = None;
    }

    fn disarm(&mut self) {
        self.memory.pause();
        self.idle_trim.pause();
        self.last_heartbeat_at = None;
        self.clear_ping();
        self.system_resumed_at = None;
        self.navigation_started_at = None;
        self.unresponsive_reload_attempted = false;
        self.missing_content_since = None;
        self.blank_reload_attempted = false;
        self.protected = false;
        self.realtime_bad_since = None;
        self.realtime_error_page = false;
        self.realtime_reloads = 0;
        self.realtime_exhausted = false;
        self.error_reload_pending = false;
        self.error_clear_since = None;
    }
}

#[derive(Clone)]
pub(crate) struct WebviewWatchdog {
    id: u64,
    started_at: Instant,
    state: Arc<Mutex<WatchdogState>>,
    wake: Arc<tokio::sync::Notify>,
}

impl WebviewWatchdog {
    pub(crate) fn new(render_budget: RenderRecoveryBudget) -> Self {
        Self {
            id: NEXT_WATCHDOG_ID.fetch_add(1, Ordering::Relaxed),
            started_at: Instant::now(),
            state: Arc::new(Mutex::new(WatchdogState {
                render: RenderRecovery::new(render_budget),
                ..WatchdogState::default()
            })),
            wake: Arc::new(tokio::sync::Notify::new()),
        }
    }

    pub(crate) fn id(&self) -> u64 {
        self.id
    }

    /// Pause stale checks while a replacement document loads. A new heartbeat
    /// clears this state; a load that never answers becomes recoverable again.
    pub(crate) fn navigation_started(&self) {
        self.state
            .lock()
            .unwrap()
            .navigation_started(self.started_at.elapsed());
        self.wake.notify_one();
    }

    /// Forget the previous document when navigation reaches a page outside the
    /// Messenger injection scope, such as an OAuth or captcha surface.
    pub(crate) fn disarm(&self) {
        let mut state = self.state.lock().unwrap();
        state.render.pause(self.started_at.elapsed());
        state.disarm();
        drop(state);
        #[cfg(target_os = "macos")]
        set_window_protected(self.id, false);
        self.wake.notify_one();
    }

    /// Install one watchdog task for this Messenger window generation.
    ///
    /// The watchdog arms only after the injected page answers once, so Chatpane's
    /// local connectivity screen and a page that has not loaded yet are never put
    /// into a reload loop. A destroyed window stops its task; this matters when a
    /// rebuild replaces a window under the same label.
    pub(crate) fn install(&self, window: &WebviewWindow) {
        #[cfg(target_os = "linux")]
        MEMORY_WINDOW_GENERATION.fetch_add(1, Ordering::Relaxed);
        let watchdog_id = self.id;
        REALTIME_RECREATE_BUDGET
            .lock()
            .unwrap()
            .window_installed(window.label(), watchdog_id);
        let started_at = self.started_at;
        let heartbeat_state = Arc::clone(&self.state);
        let heartbeat_wake = Arc::clone(&self.wake);
        let listener_window = window.clone();
        let render_diagnostics = Mutex::new(RenderDiagnostics::default());
        let listener_id = window.listen(HEARTBEAT_EVENT, move |event| {
            let Ok(payload) = serde_json::from_str::<HeartbeatPayload>(event.payload()) else {
                return;
            };
            if payload.id != watchdog_id {
                return;
            }
            let native_window = render_window_state(&listener_window);
            if let Some(render) = &payload.render {
                let (new_document, transition) = render_diagnostics.lock().unwrap().observe(render);
                let label = listener_window.label();
                #[cfg(target_os = "macos")]
                if new_document {
                    crate::macos::power::observe_document(label, render.document_epoch_ms);
                }
                if new_document && cfg!(debug_assertions) {
                    log::info!(
                        "webview {label} document heartbeat started; document_age_ms={}",
                        render.document_age_ms
                    );
                }
                if let Some(transition) = transition {
                    log::warn!(
                        "webview {label} frame delivery {transition:?}; wait_ms={} document_age_ms={} visible={} focused={} content_present={:?} protected={}",
                        render.wait_ms,
                        render.document_age_ms,
                        render.visible,
                        render.focused,
                        payload.content_present,
                        payload.protected,
                    );
                    #[cfg(target_os = "linux")]
                    crate::linux::log_messenger_webview_state(&listener_window);
                }
            }
            let mut state = heartbeat_state.lock().unwrap();
            let now = started_at.elapsed();
            let had_relaxed_slack = !state.ping_slack.is_zero();
            state.note_ping_reply(payload.ping_id, now);
            state.render.window_changed(now, native_window.unwrap_or_default());
            state.render.observe(now, payload.render.as_ref());
            let account = rate_limit_account(payload.rate_limit_account.as_deref()).to_owned();
            if state.rate_limit_account != account {
                state.rate_limit_account.clone_from(&account);
            }
            let cooling_down = {
                let now = RecoveryTime::now();
                let mut coordinator = recovery_coordinator().lock().unwrap();
                coordinator.observe(&account, now, payload.rate_limit_ms.unwrap_or_default());
                coordinator.cooling_down(&account, now)
            };
            state.heartbeat(
                started_at.elapsed(),
                payload.protected,
                payload.content_present,
                payload.realtime,
            );
            #[cfg(target_os = "macos")]
            set_window_protected(watchdog_id, payload.protected);
            let healthy = payload.realtime == Some(RealtimeSignal::Ok) && !cooling_down;
            memory_sampling_available(&listener_window, &mut state);
            let idle_healthy = match &payload.render {
                Some(render) if render.content_page => {
                    // Settled enough to measure, trim or ping less often.
                    let idle_healthy = healthy
                        && payload.content_present == Some(true)
                        && (render.state == RenderSignal::Ok
                            || (confirmed_hidden(native_window)
                                && !render.visible
                                && render.state == RenderSignal::Pending))
                        && !payload.protected
                        && payload.rate_limit_ms.unwrap_or(0) == 0;
                    state.memory.heartbeat(
                        started_at.elapsed(),
                        render.document_epoch_ms,
                        idle_healthy,
                    );
                    state.idle_trim.heartbeat(idle_healthy);
                    idle_healthy
                }
                _ => {
                    state.memory.pause();
                    state.idle_trim.pause();
                    false
                }
            };
            let reload_recovered = !state.error_reload_pending;
            let should_wake =
                had_relaxed_slack && (!confirmed_hidden(native_window) || !idle_healthy);
            drop(state);
            if should_wake {
                heartbeat_wake.notify_one();
            }
            let rebuild_recovered = REALTIME_RECREATE_BUDGET.lock().unwrap().observe(
                listener_window.label(),
                watchdog_id,
                Instant::now(),
                healthy,
            );
            if healthy && reload_recovered && rebuild_recovered {
                // A healthy sibling cannot announce recovery while this
                // account is cooling down. The gate pairs watchdog notices.
                crate::notifications::show_sync_alert(
                    listener_window.app_handle().clone(),
                    crate::notifications::SyncAlertSource::Watchdog,
                    crate::notifications::SyncAlertKind::Recovered,
                );
            }
            if payload.rate_limit_retry == Some(true)
                && payload.rate_limit_ms == Some(0)
                && !payload.protected
                && !hold_failures(&listener_window)
            {
                let permit = recovery_coordinator()
                    .lock()
                    .unwrap()
                    .claim(&account, RecoveryTime::now());
                let Some(permit) = permit else {
                    return;
                };
                let expires = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis()
                    + 5000;
                if listener_window
                    .eval(format!(
                        "window.__chatpaneRateLimitRetry?.({watchdog_id}, {expires});"
                    ))
                    .is_err()
                {
                    recovery_coordinator()
                        .lock()
                        .unwrap()
                        .refund(&account, permit);
                }
            }
        });

        let alive = Arc::new(AtomicBool::new(true));
        #[cfg(target_os = "windows")]
        {
            register_windows_memory_target(
                watchdog_id,
                window.clone(),
                Arc::clone(&self.state),
                Arc::clone(&alive),
                started_at,
            );
            reconcile_windows_memory_targets_inner(window.app_handle(), None, false);
        }
        let window_alive = Arc::clone(&alive);
        let focus_state = Arc::clone(&self.state);
        let event_wake = Arc::clone(&self.wake);
        #[cfg(target_os = "macos")]
        wake_notifiers()
            .lock()
            .unwrap()
            .insert(watchdog_id, Arc::clone(&self.wake));
        #[cfg(target_os = "windows")]
        let focus_window = window.clone();
        let destroyed_label = window.label().to_owned();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                #[cfg(target_os = "linux")]
                MEMORY_WINDOW_GENERATION.fetch_add(1, Ordering::Relaxed);
                window_alive.store(false, Ordering::Release);
                #[cfg(target_os = "windows")]
                unregister_windows_memory_target(watchdog_id);
                #[cfg(target_os = "macos")]
                {
                    set_window_protected(watchdog_id, false);
                    wake_notifiers().lock().unwrap().remove(&watchdog_id);
                }
                REALTIME_RECREATE_BUDGET
                    .lock()
                    .unwrap()
                    .window_destroyed(&destroyed_label, watchdog_id);
                event_wake.notify_one();
            }
            if matches!(event, WindowEvent::Focused(_)) {
                #[cfg(target_os = "windows")]
                let focused = matches!(event, WindowEvent::Focused(true));
                #[cfg(target_os = "windows")]
                let restore_own = {
                    let mut state = focus_state.lock().unwrap();
                    let now = started_at.elapsed();
                    state.render.pause(now);
                    if focused {
                        state.memory.focused();
                        state.idle_trim.focused();
                        state.idle_trim.wants_low_target(now, false) == Some(false)
                    } else {
                        false
                    }
                };
                #[cfg(not(target_os = "windows"))]
                {
                    let mut state = focus_state.lock().unwrap();
                    state.render.pause(started_at.elapsed());
                    if matches!(event, WindowEvent::Focused(true)) {
                        state.memory.focused();
                        state.idle_trim.focused();
                    }
                }
                event_wake.notify_one();
                // Already on the UI thread: reconcile this window and any
                // hidden sibling views synchronously after dropping the mutex
                // so no queued LOW request can overtake focus and a newly
                // focused sibling restores already-LOW views to NORMAL.
                #[cfg(target_os = "windows")]
                if focused && (restore_own || has_sibling_messenger_or_popup_window(&focus_window))
                {
                    reconcile_windows_memory_targets_inner(
                        focus_window.app_handle(),
                        Some(watchdog_id),
                        true,
                    );
                }
            }
        });

        let state = Arc::clone(&self.state);
        let loop_wake = Arc::clone(&self.wake);
        let watchdog_window = window.clone();
        let label = window.label().to_string();
        tauri::async_runtime::spawn(async move {
            let mut next_recovery_attempt = Duration::ZERO;
            let mut held_reported = false;
            let mut next_sleep = PING_INTERVAL;
            #[cfg(target_os = "macos")]
            let mut resume_generation = crate::macos::power::resume_generation();
            loop {
                let _ = tokio::time::timeout(next_sleep, loop_wake.notified()).await;
                next_sleep = PING_INTERVAL;
                if !alive.load(Ordering::Acquire) {
                    break;
                }

                // A macOS maintenance dark-wake briefly runs app processes
                // without waking the display or restoring useful connectivity.
                // AppKit owns the real sleep boundary. Repeat its snapshot
                // even while asleep so a missed notification cannot leave
                // page-side recovery running during a maintenance dark-wake.
                #[cfg(target_os = "macos")]
                crate::macos::power::sync_power_state(&watchdog_window);
                #[cfg(target_os = "macos")]
                if crate::macos::power::is_system_sleeping() {
                    state.lock().unwrap().render.pause(started_at.elapsed());
                    continue;
                }
                #[cfg(target_os = "macos")]
                {
                    let current_generation = crate::macos::power::resume_generation();
                    if current_generation != resume_generation {
                        resume_generation = current_generation;
                        state.lock().unwrap().system_resumed(started_at.elapsed());
                        REALTIME_RECREATE_BUDGET
                            .lock()
                            .unwrap()
                            .pause_confirmation();
                    }
                }

                // Native eval wakes a throttled renderer. The event response proves
                // the page actually executed it; a successful eval call alone only
                // proves that WebKit accepted the request. Read all three native
                // window flags in one UI-thread hop, and reuse that snapshot when
                // this tick does not sleep for a ping reply.
                let first_window = render_window_state_async(&watchdog_window).await;
                let visible = !confirmed_hidden(first_window);
                let ping_id = {
                    let mut state = state.lock().unwrap();
                    state
                        .ping_due(started_at.elapsed(), visible)
                        .then_some(state.ping_id)
                };
                let native_window = if let Some(ping_id) = ping_id {
                    let _ = watchdog_window.eval(format!(
                        "window.__chatpaneHeartbeat?.({watchdog_id}, {ping_id});"
                    ));
                    tokio::time::sleep(PING_RESPONSE_GRACE).await;
                    #[cfg(target_os = "macos")]
                    if crate::macos::power::is_system_sleeping()
                        || crate::macos::power::resume_generation() != resume_generation
                    {
                        continue;
                    }
                    render_window_state_async(&watchdog_window).await
                } else {
                    first_window
                };
                #[cfg(target_os = "windows")]
                let has_sibling = has_sibling_messenger_or_popup_window(&watchdog_window);
                let (action, wants_trim, sync_memory_target) = {
                    let mut state = state.lock().unwrap();
                    let now = started_at.elapsed();
                    state
                        .render
                        .window_changed(now, native_window.unwrap_or_default());
                    if let Some(window) = native_window {
                        state.memory.window(now, window.visible, window.focused);
                    } else {
                        state.memory.focused();
                    }
                    let window_visible = !confirmed_hidden(native_window);
                    state.idle_trim.window(now, window_visible);
                    let action = state.action(now);
                    #[cfg(any(target_os = "linux", target_os = "macos"))]
                    let wants_trim =
                        action == WatchdogAction::None && state.idle_trim.wants_trim(now);
                    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
                    let wants_trim = false;
                    #[cfg(target_os = "windows")]
                    let sync_memory_target =
                        match state.idle_trim.wants_low_target(now, has_sibling) {
                            Some(false) => true,
                            Some(true) => action == WatchdogAction::None,
                            None => false,
                        };
                    #[cfg(not(target_os = "windows"))]
                    let sync_memory_target = false;
                    if action == WatchdogAction::None && !wants_trim && !sync_memory_target {
                        next_sleep = state.next_poll_delay(now, window_visible);
                    }
                    (action, wants_trim, sync_memory_target)
                };
                #[cfg(target_os = "windows")]
                if sync_memory_target {
                    sync_windows_memory_target(&watchdog_window, &state, &alive, started_at);
                }
                #[cfg(not(target_os = "windows"))]
                let _ = sync_memory_target;
                match action {
                    WatchdogAction::None => {
                        held_reported = false;
                        #[cfg(any(target_os = "linux", target_os = "macos"))]
                        if wants_trim {
                            schedule_idle_trim(&watchdog_window, &state, &alive, started_at);
                        }
                        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
                        let _ = wants_trim;
                        if native_window.is_some() {
                            recycle_idle_renderer(
                                &watchdog_window,
                                &state,
                                started_at,
                                &label,
                                #[cfg(target_os = "macos")]
                                resume_generation,
                            )
                            .await;
                        }
                    }
                    WatchdogAction::Protected => {
                        held_reported = false;
                    }
                    WatchdogAction::RenderExhausted => {
                        state.lock().unwrap().render.exhausted();
                        log::warn!(
                            "Messenger webview {label} frames still stalled after rebuilding; automatic frame recovery stopped until frames stay healthy for a minute"
                        );
                    }
                    WatchdogAction::Reload
                    | WatchdogAction::RecreateUnresponsive
                    | WatchdogAction::ReloadBlank
                    | WatchdogAction::RecreateBlank
                    | WatchdogAction::ReloadRealtime
                    | WatchdogAction::RecreateRealtime
                    | WatchdogAction::ReloadRender
                    | WatchdogAction::RecreateRender => {
                        let now = started_at.elapsed();
                        if now < next_recovery_attempt {
                            continue;
                        }
                        if hold_failures(&watchdog_window) {
                            if !held_reported {
                                log::warn!(
                                    "webview {label} recovery {action:?} held for investigation"
                                );
                                let snapshot = state.lock().unwrap();
                                log::warn!(
                                    "held recovery snapshot: heartbeat_age_ms={:?} protected={} missing_content={} realtime_bad={} render={:?}",
                                    snapshot.last_heartbeat_at.map(|last| started_at
                                        .elapsed()
                                        .saturating_sub(last)
                                        .as_millis()),
                                    snapshot.protected,
                                    snapshot.missing_content_since.is_some(),
                                    snapshot.realtime_bad_since.is_some(),
                                    snapshot.render
                                );
                                drop(snapshot);
                                let _ =
                                    watchdog_window.eval("window.__chatpaneCaptureRecovery?.();");
                                held_reported = true;
                            }
                            continue;
                        }
                        held_reported = false;
                        let account = state.lock().unwrap().rate_limit_account.clone();
                        if recovery_coordinator()
                            .lock()
                            .unwrap()
                            .blocked(&account, RecoveryTime::now())
                        {
                            continue;
                        }
                        let Ok(url) = watchdog_window.url() else {
                            next_recovery_attempt = now + REACHABILITY_RETRY;
                            continue;
                        };
                        // Auth providers and captcha pages intentionally do not run
                        // Chatpane's injection. Forget the Messenger heartbeat rather
                        // than reloading a user out of an in-progress login flow.
                        if !is_messenger_web_url(&url) {
                            state.lock().unwrap().disarm();
                            #[cfg(target_os = "macos")]
                            set_window_protected(watchdog_id, false);
                            continue;
                        }
                        if matches!(
                            action,
                            WatchdogAction::ReloadRender | WatchdogAction::RecreateRender
                        ) && !is_messenger_content_url(&url)
                        {
                            state.lock().unwrap().render.pause(now);
                            continue;
                        }

                        // A native reload can strand WebKit on its network-error
                        // document, where neither injection nor the `online` event
                        // runs. Keep the stale state armed and retry reachability so
                        // recovery happens automatically when the network returns.
                        let reachable = matches!(
                            tokio::time::timeout(
                                MESSENGER_DNS_TIMEOUT,
                                tauri::async_runtime::spawn_blocking(messenger_dns_preflight)
                            )
                            .await,
                            Ok(Ok(Ok(())))
                        );
                        #[cfg(target_os = "macos")]
                        if crate::macos::power::is_system_sleeping()
                            || crate::macos::power::resume_generation() != resume_generation
                        {
                            continue;
                        }
                        if !reachable {
                            next_recovery_attempt = now + REACHABILITY_RETRY;
                            continue;
                        }

                        {
                            let snapshot = state.lock().unwrap();
                            log::warn!(
                                "recovery snapshot: webview={label} action={action:?} uptime_ms={} heartbeat_age_ms={:?} protected={} missing_content={} realtime_bad={} render={:?}",
                                started_at.elapsed().as_millis(),
                                snapshot.last_heartbeat_at.map(|last| started_at
                                    .elapsed()
                                    .saturating_sub(last)
                                    .as_millis()),
                                snapshot.protected,
                                snapshot.missing_content_since.is_some(),
                                snapshot.realtime_bad_since.is_some(),
                                snapshot.render
                            );
                        }
                        #[cfg(target_os = "linux")]
                        crate::linux::log_messenger_webview_state(&watchdog_window);
                        // Give a responsive renderer a bounded chance to persist
                        // its content-free snapshot before destroying evidence.
                        let _ = watchdog_window.eval("window.__chatpaneCaptureRecovery?.();");
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        #[cfg(target_os = "macos")]
                        if crate::macos::power::is_system_sleeping()
                            || crate::macos::power::resume_generation() != resume_generation
                        {
                            continue;
                        }
                        if hold_failures(&watchdog_window) || !alive.load(Ordering::Acquire) {
                            continue;
                        }

                        let now = started_at.elapsed();
                        // Heartbeats and navigation can change the decision
                        // while DNS is pending, for reloads as well as rebuilds.
                        let native_window = render_window_state_async(&watchdog_window)
                            .await
                            .unwrap_or_default();
                        let current_action = {
                            let mut state = state.lock().unwrap();
                            state.render.window_changed(now, native_window);
                            state.action(now)
                        };
                        if current_action != action {
                            next_recovery_attempt = Duration::ZERO;
                            continue;
                        }
                        if matches!(
                            action,
                            WatchdogAction::ReloadRender | WatchdogAction::RecreateRender
                        ) && !watchdog_window
                            .url()
                            .is_ok_and(|url| is_messenger_content_url(&url))
                        {
                            state.lock().unwrap().render.pause(now);
                            continue;
                        }
                        let account = state.lock().unwrap().rate_limit_account.clone();
                        let permit = recovery_coordinator()
                            .lock()
                            .unwrap()
                            .claim(&account, RecoveryTime::now());
                        let Some(permit) = permit else {
                            continue;
                        };
                        match action {
                            WatchdogAction::ReloadRender => {
                                log::warn!(
                                    "Messenger webview {label} frame delivery stayed stalled (native_focused={}); attempting one native reload",
                                    native_window.focused
                                );
                                state.lock().unwrap().render.reload_started(now);
                                if let Err(error) = watchdog_window.reload() {
                                    recovery_coordinator()
                                        .lock()
                                        .unwrap()
                                        .refund(&account, permit);
                                    log::warn!(
                                        "failed to reload stalled renderer {label}: {error}"
                                    );
                                }
                                // Even a rejected reload consumes this episode's
                                // attempt. Escalate after grace instead of looping.
                                next_recovery_attempt = Duration::ZERO;
                            }
                            WatchdogAction::Reload => {
                                log::warn!(
                                    "Messenger webview {label} stopped responding; reloading to restore sync"
                                );
                                state.lock().unwrap().unresponsive_reload_started(now);
                                match watchdog_window.reload() {
                                    Ok(()) => {
                                        next_recovery_attempt = Duration::ZERO;
                                    }
                                    Err(error) => {
                                        recovery_coordinator()
                                            .lock()
                                            .unwrap()
                                            .refund(&account, permit);
                                        {
                                            let mut state = state.lock().unwrap();
                                            state.unresponsive_reload_attempted = false;
                                            state.navigation_failed();
                                        }
                                        log::warn!(
                                            "failed to reload stale Messenger webview {label}: {error}"
                                        );
                                        next_recovery_attempt = now + REACHABILITY_RETRY;
                                    }
                                }
                            }
                            WatchdogAction::ReloadBlank => {
                                log::warn!(
                                    "Messenger webview {label} lost its visible page content; reloading"
                                );
                                state.lock().unwrap().blank_reload_started(now);
                                match watchdog_window.reload() {
                                    Ok(()) => {
                                        next_recovery_attempt = Duration::ZERO;
                                    }
                                    Err(error) => {
                                        recovery_coordinator()
                                            .lock()
                                            .unwrap()
                                            .refund(&account, permit);
                                        state.lock().unwrap().navigation_failed();
                                        log::warn!(
                                            "failed to reload blank Messenger webview {label}: {error}"
                                        );
                                        next_recovery_attempt = now + REACHABILITY_RETRY;
                                    }
                                }
                            }
                            WatchdogAction::ReloadRealtime => {
                                log::warn!(
                                    "Messenger webview {label} reports a dead realtime transport; reloading to restore sync"
                                );
                                state.lock().unwrap().realtime_reload_started(now);
                                match watchdog_window.reload() {
                                    Ok(()) => {
                                        next_recovery_attempt = Duration::ZERO;
                                    }
                                    Err(error) => {
                                        recovery_coordinator()
                                            .lock()
                                            .unwrap()
                                            .refund(&account, permit);
                                        state.lock().unwrap().navigation_failed();
                                        log::warn!(
                                            "failed to reload Messenger webview {label} with dead realtime transport: {error}"
                                        );
                                        next_recovery_attempt = now + REACHABILITY_RETRY;
                                    }
                                }
                            }
                            WatchdogAction::RecreateBlank
                            | WatchdogAction::RecreateUnresponsive
                            | WatchdogAction::RecreateRealtime
                            | WatchdogAction::RecreateRender => {
                                let render_budget = state.lock().unwrap().render.budget();
                                if action == WatchdogAction::RecreateRender
                                    && !render_budget.claim()
                                {
                                    recovery_coordinator()
                                        .lock()
                                        .unwrap()
                                        .refund(&account, permit);
                                    continue;
                                }
                                if action == WatchdogAction::RecreateRealtime {
                                    // One atomic claim of the rebuild budget:
                                    // concurrent window watchdogs must not both
                                    // pass a separate check-then-increment.
                                    let claim = REALTIME_RECREATE_BUDGET
                                        .lock()
                                        .unwrap()
                                        .claim(&label, watchdog_id);
                                    if claim != RealtimeRecreateClaim::Granted {
                                        recovery_coordinator()
                                            .lock()
                                            .unwrap()
                                            .refund(&account, permit);
                                        if matches!(
                                            claim,
                                            RealtimeRecreateClaim::WaitingForOtherWindow
                                                | RealtimeRecreateClaim::WaitingForRecovery
                                        ) {
                                            next_recovery_attempt = now + REACHABILITY_RETRY;
                                            continue;
                                        }
                                        state.lock().unwrap().realtime_recovery_exhausted();
                                        log::warn!(
                                            "Messenger webview {label} realtime transport still dead after rebuilding; giving up automated recovery until it reports healthy"
                                        );
                                        // The one silent spot left: a page with no
                                        // spinners and no requests (Facebook's error
                                        // page) that recovery could not fix. Say so
                                        // natively; the alert gate dedupes.
                                        crate::notifications::show_sync_alert(
                                            watchdog_window.app_handle().clone(),
                                            crate::notifications::SyncAlertSource::Watchdog,
                                            crate::notifications::SyncAlertKind::Degraded,
                                        );
                                        continue;
                                    }
                                    log::warn!(
                                        "Messenger webview {label} realtime transport stayed dead across reloads; rebuilding the webview"
                                    );
                                } else if action == WatchdogAction::RecreateRender {
                                    log::warn!(
                                        "Messenger webview {label} frames did not recover after reload; rebuilding the webview once"
                                    );
                                } else if action == WatchdogAction::RecreateUnresponsive {
                                    log::warn!(
                                        "Messenger webview {label} stayed unresponsive after reload; rebuilding it"
                                    );
                                } else {
                                    log::warn!(
                                        "Messenger webview {label} stayed blank after reload; rebuilding it"
                                    );
                                }
                                // A realtime rebuild that ends up not happening —
                                // declined synchronously, or abandoned because the
                                // destroy call failed — must refund its budget.
                                let refund_account = account.clone();
                                let refund_realtime = action == WatchdogAction::RecreateRealtime;
                                let refund_render = action == WatchdogAction::RecreateRender;
                                let abandoned_render_budget = render_budget.clone();
                                let refund = Some(Box::new(move || {
                                    recovery_coordinator()
                                        .lock()
                                        .unwrap()
                                        .refund(&refund_account, permit);
                                    if refund_realtime {
                                        refund_realtime_recreate();
                                    }
                                    if refund_render {
                                        abandoned_render_budget.refund();
                                    }
                                })
                                    as Box<dyn FnOnce() + Send>);
                                if crate::window::recreate_messenger_window(
                                    watchdog_window.app_handle(),
                                    &label,
                                    render_budget.clone(),
                                    refund,
                                    None,
                                ) {
                                    // Keep supervising until the async rebuild
                                    // actually destroys this window. If destroy
                                    // fails, `alive` stays set and a later pass
                                    // retries instead of leaving the label
                                    // without a watchdog.
                                    next_recovery_attempt = now + REACHABILITY_RETRY;
                                    continue;
                                }
                                recovery_coordinator()
                                    .lock()
                                    .unwrap()
                                    .refund(&account, permit);
                                if action == WatchdogAction::RecreateRealtime {
                                    refund_realtime_recreate();
                                }
                                if refund_render {
                                    render_budget.refund();
                                }
                                next_recovery_attempt = now + REACHABILITY_RETRY;
                            }
                            WatchdogAction::None
                            | WatchdogAction::Protected
                            | WatchdogAction::RenderExhausted => unreachable!(),
                        }
                    }
                }
            }
            watchdog_window.unlisten(listener_id);
        });
    }
}

/// Linux's aggregate footprint is attributable only while the Messenger
/// window is the app's only webview: Settings, a call or another window adds
/// a web process of its own to the sum.
fn memory_sampling_available(window: &WebviewWindow, state: &mut WatchdogState) -> bool {
    #[cfg(target_os = "linux")]
    {
        let generation = MEMORY_WINDOW_GENERATION.load(Ordering::Relaxed);
        let windows = window.app_handle().webview_windows();
        state.can_sample_with_windows(generation, windows.len(), windows.contains_key("settings"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, state);
        true
    }
}

impl WatchdogState {
    #[cfg(target_os = "linux")]
    fn can_sample_with_windows(&mut self, generation: u64, count: usize, settings: bool) -> bool {
        // Settings contaminates the aggregate only while it exists. Preserve
        // the baseline unless Messenger or the other webviews changed.
        if self.memory_window_generation != generation || count != 1 + usize::from(settings) {
            self.memory.pause();
            self.memory_window_generation = generation;
        }
        count == 1 && !settings
    }

    // The relaxed stall deadline is grace to answer, not evidence of health.
    // With Hold Failures, only recycle on a fresh reply, never a skipped tick.
    fn memory_ping_ready(&self, now: Duration, holding: bool) -> bool {
        self.ping_reply_at
            .is_some_and(|at| !holding || now.saturating_sub(at) < PING_INTERVAL)
    }

    fn memory_restart_ready(&self, now: Duration, document_epoch_ms: u64, holding: bool) -> bool {
        self.memory_ping_ready(now, holding)
            && self.memory.document_epoch() == Some(document_epoch_ms)
            && self.memory.ready(now)
            && self.missing_content_since.is_none()
            && self.navigation_started_at.is_none()
            && !self.error_reload_pending
            && self.render.action(now, self.protected).is_none()
            && self.action(now) == WatchdogAction::None
    }
}

/// Revalidate on the main thread immediately before changing the webview.
pub(crate) struct RendererRecycle {
    state: Arc<Mutex<WatchdogState>>,
    started_at: Instant,
    document_epoch_ms: u64,
    baseline: u64,
    footprint: u64,
    #[cfg(target_os = "macos")]
    resume_generation: u64,
}

impl RendererRecycle {
    pub(crate) fn run<T>(
        &self,
        window: &WebviewWindow,
        require_hidden: bool,
        operation: impl FnOnce() -> T,
    ) -> Option<T> {
        #[cfg(target_os = "macos")]
        if crate::macos::power::is_system_sleeping()
            || crate::macos::power::resume_generation() != self.resume_generation
        {
            return None;
        }
        window.url().ok().filter(is_messenger_content_url)?;
        let native_window = render_window_state(window)?;
        if native_window.focused || (require_hidden && native_window.visible) {
            return None;
        }
        let holding = hold_failures(window);
        let now = self.started_at.elapsed();
        let mut state = self.state.lock().unwrap();
        state
            .memory
            .window(now, native_window.visible, native_window.focused);
        if !memory_sampling_available(window, &mut state)
            || !state.memory_restart_ready(now, self.document_epoch_ms, holding)
        {
            return None;
        }
        let coordinator = recovery_coordinator().lock().unwrap();
        if coordinator.blocked(&state.rate_limit_account, RecoveryTime::now()) {
            return None;
        }
        state.navigation_started(now);
        log::info!(
            "Messenger renderer {} grew from {} to {} MiB while idle; {} it to release memory",
            window.label(),
            self.baseline / (1024 * 1024),
            self.footprint / (1024 * 1024),
            if require_hidden {
                "rebuilding"
            } else {
                "restarting"
            },
        );
        // This main-thread callback does not yield before the operation. Release
        // the locks so synchronous page-load callbacks can take them again.
        drop(coordinator);
        drop(state);
        Some(operation())
    }
}

/// Unlike failure recovery, recycling is optional: any doubt skips this tick.
async fn recycle_idle_renderer(
    window: &WebviewWindow,
    state: &Arc<Mutex<WatchdogState>>,
    started_at: Instant,
    label: &str,
    #[cfg(target_os = "macos")] resume_generation: u64,
) {
    #[cfg(target_os = "macos")]
    if crate::macos::power::is_system_sleeping()
        || crate::macos::power::resume_generation() != resume_generation
    {
        return;
    }
    let holding = hold_failures(window);
    let (document_epoch_ms, current_baseline) = {
        let mut state = state.lock().unwrap();
        let now = started_at.elapsed();
        if !state.memory_ping_ready(now, holding)
            || !memory_sampling_available(window, &mut state)
            || !state.memory.wants_sample(now)
        {
            return;
        }
        let Some(epoch) = state.memory.document_epoch() else {
            return;
        };
        (epoch, state.memory.sampling_baseline())
    };
    let Some(footprint) = crate::renderer_memory::footprint(window, current_baseline).await else {
        return;
    };
    #[cfg(target_os = "macos")]
    if crate::macos::power::is_system_sleeping()
        || crate::macos::power::resume_generation() != resume_generation
    {
        return;
    }
    let baseline = {
        let mut state = state.lock().unwrap();
        if !state.memory_ping_ready(started_at.elapsed(), holding)
            || !memory_sampling_available(window, &mut state)
        {
            return;
        }
        state
            .memory
            .sampled(started_at.elapsed(), document_epoch_ms, footprint)
    };
    let Some(baseline) = baseline else {
        return;
    };
    // Pending content and frame failures also veto the final restart, even
    // before their confirmation timers would produce a watchdog action.
    let account = state.lock().unwrap().rate_limit_account.clone();
    if recovery_coordinator()
        .lock()
        .unwrap()
        .blocked(&account, RecoveryTime::now())
        || !window.url().is_ok_and(|url| is_messenger_content_url(&url))
    {
        return;
    }
    // A reload while Facebook is unreachable strands WebKit on its error page.
    let reachable = matches!(
        tokio::time::timeout(
            MESSENGER_DNS_TIMEOUT,
            tauri::async_runtime::spawn_blocking(messenger_dns_preflight)
        )
        .await,
        Ok(Ok(Ok(())))
    );
    #[cfg(target_os = "macos")]
    if crate::macos::power::is_system_sleeping()
        || crate::macos::power::resume_generation() != resume_generation
    {
        return;
    }
    if !reachable {
        return;
    }
    let recycle = RendererRecycle {
        state: Arc::clone(state),
        started_at,
        document_epoch_ms,
        baseline,
        footprint,
        #[cfg(target_os = "macos")]
        resume_generation,
    };
    let window = window.clone();
    let label = label.to_owned();
    let app = window.app_handle().clone();
    let _ = app.run_on_main_thread(move || {
        let Some(native_window) = render_window_state(&window) else {
            return;
        };
        if native_window.visible {
            // The sample may predate the window being shown; a visible reload
            // needs leak-level growth.
            if !crate::renderer_memory::warrants_replacement(
                recycle.baseline,
                recycle.footprint,
                false,
            ) {
                return;
            }
            recycle.run(&window, false, || {
                crate::actions::messenger_page_started(&window);
                crate::renderer_memory::restart_in_place(&window);
            });
        } else {
            let render_budget = recycle.state.lock().unwrap().render.budget();
            crate::window::recreate_messenger_window(
                window.app_handle(),
                &label,
                render_budget,
                None,
                Some(recycle),
            );
        }
    });
}

/// Re-check visibility on the UI thread (never holding the watchdog mutex
/// across Tauri window getters) and drop the shared engine memory cache only
/// while every window of the app is still hidden.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn schedule_idle_trim(
    window: &WebviewWindow,
    state: &Arc<Mutex<WatchdogState>>,
    alive: &Arc<AtomicBool>,
    started_at: Instant,
) {
    let window = window.clone();
    let state = Arc::clone(state);
    let alive = Arc::clone(alive);
    let app = window.app_handle().clone();
    let _ = app.run_on_main_thread(move || {
        if !alive.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "macos")]
        if crate::macos::power::is_system_sleeping() {
            return;
        }
        if !confirmed_hidden(render_window_state(&window)) || !all_windows_hidden(&window) {
            return;
        }
        let due = {
            let mut state = state.lock().unwrap();
            let now = started_at.elapsed();
            state.idle_trim.window(now, false);
            state.action(now) == WatchdogAction::None && state.idle_trim.trim_due(now)
        };
        if due {
            let completion = Arc::clone(&state);
            if let Err(error) = crate::webview_memory::trim(&window, move |success| {
                completion
                    .lock()
                    .unwrap()
                    .idle_trim
                    .trim_finished(started_at.elapsed(), success);
            }) {
                state
                    .lock()
                    .unwrap()
                    .idle_trim
                    .trim_finished(started_at.elapsed(), false);
                log::warn!(
                    "could not reach {} to drop its cache: {error}",
                    window.label()
                );
            }
        }
    });
}

#[cfg(target_os = "windows")]
#[derive(Clone)]
struct WindowsMemoryTargetEntry {
    watchdog_id: u64,
    window: WebviewWindow,
    state: Arc<Mutex<WatchdogState>>,
    alive: Arc<AtomicBool>,
    started_at: Instant,
}

#[cfg(target_os = "windows")]
fn windows_memory_targets() -> &'static Mutex<Vec<WindowsMemoryTargetEntry>> {
    static TARGETS: OnceLock<Mutex<Vec<WindowsMemoryTargetEntry>>> = OnceLock::new();
    TARGETS.get_or_init(Default::default)
}

#[cfg(target_os = "windows")]
fn register_windows_memory_target(
    watchdog_id: u64,
    window: WebviewWindow,
    state: Arc<Mutex<WatchdogState>>,
    alive: Arc<AtomicBool>,
    started_at: Instant,
) {
    let mut targets = windows_memory_targets().lock().unwrap();
    targets.retain(|entry| entry.alive.load(Ordering::Acquire));
    targets.push(WindowsMemoryTargetEntry {
        watchdog_id,
        window,
        state,
        alive,
        started_at,
    });
}

#[cfg(target_os = "windows")]
fn unregister_windows_memory_target(watchdog_id: u64) {
    windows_memory_targets()
        .lock()
        .unwrap()
        .retain(|entry| entry.watchdog_id != watchdog_id);
}

/// Reconcile every Messenger window's WebView2 memory target on the UI thread
/// when a call or Facebook language popup opens or gains focus.
#[cfg(target_os = "windows")]
pub(crate) fn reconcile_windows_memory_targets(app: &tauri::AppHandle) {
    reconcile_windows_memory_targets_inner(app, None, true);
}

#[cfg(target_os = "windows")]
fn reconcile_windows_memory_targets_inner(
    app: &tauri::AppHandle,
    force_visible_watchdog_id: Option<u64>,
    force_any_visible: bool,
) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let entries = {
            let mut targets = windows_memory_targets().lock().unwrap();
            targets.retain(|entry| entry.alive.load(Ordering::Acquire));
            targets.clone()
        };
        let siblings_hidden = !force_any_visible && all_messenger_windows_hidden_in_app(&handle);
        for entry in entries {
            if !entry.alive.load(Ordering::Acquire) {
                continue;
            }
            let force_visible = force_visible_watchdog_id == Some(entry.watchdog_id);
            let own_visible =
                force_visible || !confirmed_hidden(render_window_state(&entry.window));
            apply_windows_memory_target(
                &entry.window,
                entry.state,
                entry.started_at,
                own_visible,
                siblings_hidden,
            );
        }
    });
}

/// Serialize visibility inspection, `IdleTrim::memory_target` updates, and
/// WebView2's `SetMemoryUsageTargetLevel` on the UI thread so a queued `LOW`
/// transition from a worker tick can never overtake a focus or show.
#[cfg(target_os = "windows")]
fn sync_windows_memory_target(
    window: &WebviewWindow,
    state: &Arc<Mutex<WatchdogState>>,
    alive: &Arc<AtomicBool>,
    started_at: Instant,
) {
    let window = window.clone();
    let state = Arc::clone(state);
    let alive = Arc::clone(alive);
    let app = window.app_handle().clone();
    let _ = app.run_on_main_thread(move || {
        if !alive.load(Ordering::Acquire) {
            return;
        }
        let own_visible = !confirmed_hidden(render_window_state(&window));
        let siblings_hidden =
            !own_visible && all_messenger_windows_hidden_in_app(window.app_handle());
        apply_windows_memory_target(&window, state, started_at, own_visible, siblings_hidden);
    });
}

/// On the UI thread, leave the previous target intact on transient errors.
/// Never hold the watchdog lock across a COM call.
#[cfg(target_os = "windows")]
fn apply_windows_memory_target(
    window: &WebviewWindow,
    state: Arc<Mutex<WatchdogState>>,
    started_at: Instant,
    own_visible: bool,
    siblings_hidden: bool,
) {
    let transition = {
        let mut state = state.lock().unwrap();
        let now = started_at.elapsed();
        state.idle_trim.window(now, own_visible);
        let may_lower =
            !own_visible && siblings_hidden && state.action(now) == WatchdogAction::None;
        state.idle_trim.low_target_change(now, may_lower)
    };
    if let Some(low) = transition {
        crate::windows::webview2::set_low_memory_target(window, low, move |target| {
            state.lock().unwrap().idle_trim.memory_target = target;
        });
    }
}

/// Whether every window of the app is hidden or minimized.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn all_windows_hidden(window: &WebviewWindow) -> bool {
    window
        .app_handle()
        .webview_windows()
        .values()
        .all(|w| confirmed_hidden(render_window_state(w)))
}

/// Whether another Messenger or call/language popup window exists alongside
/// `window`.
#[cfg(target_os = "windows")]
fn has_sibling_messenger_or_popup_window(window: &WebviewWindow) -> bool {
    let own = window.label();
    window
        .app_handle()
        .webview_windows()
        .keys()
        .any(|label| label != "settings" && label != own)
}

/// Whether every Messenger (and call/language popup) window is hidden or
/// minimized.
#[cfg(target_os = "windows")]
fn all_messenger_windows_hidden_in_app(app: &tauri::AppHandle) -> bool {
    app.webview_windows()
        .iter()
        .filter(|(label, _)| label.as_str() != "settings")
        .all(|(_, w)| confirmed_hidden(render_window_state(w)))
}

fn confirmed_hidden(state: Option<RenderWindowState>) -> bool {
    state.is_some_and(|window| !window.visible && !window.focused)
}

// An unknown window cannot authorize either hidden or visible idle work.
fn render_window_state(window: &WebviewWindow) -> Option<RenderWindowState> {
    Some(RenderWindowState {
        visible: window.is_visible().ok()? && !window.is_minimized().ok()?,
        focused: window.is_focused().ok()?,
    })
}

/// Off-main-thread callers (the async watchdog loop) read all three window
/// flags in one UI-thread dispatch instead of three separate blocking `mpmc`
/// round-trips. Inside the main-thread closure, `is_visible`/`is_minimized`/
/// `is_focused` run inline without queueing through the event loop.
async fn render_window_state_async(window: &WebviewWindow) -> Option<RenderWindowState> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let target = window.clone();
    if window
        .run_on_main_thread(move || {
            let _ = tx.send(render_window_state(&target));
        })
        .is_err()
    {
        return None;
    }
    rx.await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_idle_work_requires_every_window_to_be_known_and_inactive() {
        let hidden = RenderWindowState::default();
        assert!(confirmed_hidden(Some(hidden)));
        for sibling in [
            None,
            Some(RenderWindowState {
                visible: true,
                ..hidden
            }),
            Some(RenderWindowState {
                focused: true,
                ..hidden
            }),
        ] {
            assert!(![Some(hidden), sibling].into_iter().all(confirmed_hidden));
        }
    }

    #[test]
    fn unanswered_hidden_ping_vetoes_memory_work_during_stall_grace() {
        let mut state = WatchdogState::default();
        state.memory.heartbeat(Duration::ZERO, 1, true);
        state.memory.window(Duration::ZERO, false, false);
        state.idle_trim.heartbeat(true);
        let start = Duration::from_secs(3600);
        assert!(state.ping_due(start, false));
        state.note_ping_reply(Some(state.ping_id), start);
        state.heartbeat(start, false, Some(true), Some(RealtimeSignal::Ok));
        let skipped = start + PING_INTERVAL;
        assert!(!state.ping_due(skipped, false));
        assert!(state.memory_restart_ready(skipped, 1, false));
        assert!(!state.memory_restart_ready(skipped, 1, true));

        let previous_id = state.ping_id;
        let ping = start + HIDDEN_PING_INTERVAL;
        assert!(state.ping_due(ping, false));
        let now = ping + PING_RESPONSE_GRACE;
        assert_eq!(state.action(now), WatchdogAction::None);
        assert!(state.memory.wants_sample(now));
        for holding in [false, true] {
            assert!(!state.memory_ping_ready(now, holding));
            assert!(!state.memory_restart_ready(now, 1, holding));
        }
        state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Ok));
        state.note_ping_reply(None, now);
        assert!(!state.memory_ping_ready(now, false));
        state.note_ping_reply(Some(previous_id), now);
        assert!(!state.memory_ping_ready(now, true));
        state.note_ping_reply(Some(state.ping_id), now);
        assert!(state.memory_restart_ready(now, 1, true));
    }

    #[test]
    fn settled_hidden_window_stretches_poll_delay_without_false_reload() {
        let mut state = WatchdogState::default();
        state.idle_trim.heartbeat(true);
        let start = Duration::from_secs(100);
        assert!(state.ping_due(start, false));
        state.note_ping_reply(Some(state.ping_id), start + Duration::from_millis(50));
        state.heartbeat(
            start + Duration::from_millis(50),
            false,
            Some(true),
            Some(RealtimeSignal::Ok),
        );
        // After PING_RESPONSE_GRACE, the window is hidden and healthy, so the
        // watchdog loop stretches its sleep to the next relaxed ping.
        let after_grace = start + PING_RESPONSE_GRACE;
        let delay = state.next_poll_delay(after_grace, false);
        assert_eq!(delay, HIDDEN_PING_INTERVAL - PING_RESPONSE_GRACE);

        // When the sleep finishes, ping_slack prevents a false reload and the
        // next hidden ping fires right on schedule.
        let wake = after_grace + delay;
        assert_eq!(state.action(wake), WatchdogAction::None);
        assert!(state.ping_due(wake, false));

        // If that ping is NOT answered, the loop immediately drops back to the
        // normal 5-second cadence.
        let unanswered = wake + PING_RESPONSE_GRACE;
        assert_eq!(state.next_poll_delay(unanswered, false), PING_INTERVAL);

        // If the window becomes visible mid-sleep, ping_due fires immediately
        // and clears ping_slack.
        state.note_ping_reply(Some(state.ping_id), unanswered);
        state.heartbeat(unanswered, false, Some(true), Some(RealtimeSignal::Ok));
        let hidden_sleep = state.next_poll_delay(unanswered, false);
        assert!(hidden_sleep > PING_INTERVAL);
        let shown_early = unanswered + Duration::from_secs(3);
        assert!(state.ping_due(shown_early, true));
        assert_eq!(state.ping_slack, Duration::ZERO);
        assert_eq!(state.next_poll_delay(shown_early, true), PING_INTERVAL);
    }

    #[test]
    fn memory_restart_waits_for_fresh_health_after_resume() {
        let mut state = WatchdogState::default();
        state.memory.heartbeat(Duration::ZERO, 1, true);
        state.memory.window(Duration::ZERO, false, false);
        let resumed_at = Duration::from_secs(3600);
        assert!(state.ping_due(resumed_at, false));
        state.note_ping_reply(Some(state.ping_id), resumed_at);
        state.heartbeat(resumed_at, false, Some(true), Some(RealtimeSignal::Ok));
        assert!(state.memory.wants_sample(resumed_at));
        assert!(state.memory_restart_ready(resumed_at, 1, false));

        let before_sleep = state.ping_id;
        state.system_resumed(resumed_at);
        state.note_ping_reply(Some(before_sleep), resumed_at);
        assert!(!state.memory_ping_ready(resumed_at, false));
        let now = resumed_at + PING_INTERVAL;
        assert_eq!(state.action(now), WatchdogAction::None);
        assert!(!state.memory.wants_sample(now));
        assert!(!state.memory_restart_ready(now, 1, false));

        state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Pending));
        state.memory.heartbeat(now, 1, false);
        assert!(!state.memory_restart_ready(now, 1, false));

        state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Ok));
        state.memory.heartbeat(now, 1, true);
        assert!(!state.memory_restart_ready(now, 1, false));
        assert!(state.ping_due(now, false));
        state.note_ping_reply(Some(state.ping_id), now);
        assert!(state.memory_restart_ready(now, 1, false));
        // Resume starts a fresh settling interval before measuring again.
        assert!(!state.memory.wants_sample(now));
        assert!(state.memory.wants_sample(now + Duration::from_secs(600)));
    }

    #[test]
    fn hidden_healthy_windows_are_pinged_less_often_without_false_stalls() {
        let secs = Duration::from_secs;
        let mut state = WatchdogState::default();
        assert!(state.ping_due(secs(0), false));
        state.note_ping_reply(Some(state.ping_id), secs(0));
        state.heartbeat(secs(0), false, Some(true), Some(RealtimeSignal::Ok));
        state.idle_trim.heartbeat(true);
        // Visible: every tick.
        assert!(state.ping_due(secs(5), true));
        state.note_ping_reply(Some(state.ping_id), secs(5));
        state.heartbeat(secs(5), false, Some(true), Some(RealtimeSignal::Ok));
        // Hidden and settled: one ping in four ticks.
        assert!(!state.ping_due(secs(10), false));
        assert!(!state.ping_due(secs(15), false));
        assert!(!state.ping_due(secs(20), false));
        assert!(state.ping_due(secs(25), false));
        assert_eq!(state.action(secs(25)), WatchdogAction::None);

        // A relaxed ping goes unanswered: the deadline counts from where a
        // normal cadence would have started missing, and pings speed up.
        assert!(state.ping_due(secs(30), false));
        assert!(state.ping_due(secs(35), false));
        assert_eq!(state.action(secs(39)), WatchdogAction::None);
        assert_eq!(state.action(secs(40)), WatchdogAction::Reload);

        // An answer restores the normal deadline.
        state.heartbeat(secs(40), false, Some(true), Some(RealtimeSignal::Ok));
        assert_eq!(state.action(secs(59)), WatchdogAction::None);
        assert_eq!(state.action(secs(60)), WatchdogAction::Reload);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn settings_only_blocks_sampling_until_closed() {
        let mut state = WatchdogState::default();
        let secs = Duration::from_secs;
        state.memory.heartbeat(secs(0), 1, true);
        state.memory.window(secs(0), false, false);
        state.memory.sampled(secs(600), 1, 800 << 20);
        assert!(!state.can_sample_with_windows(0, 2, true));
        state.memory.heartbeat(secs(900), 1, true);
        assert!(state.can_sample_with_windows(0, 1, false));
        assert_eq!(
            state.memory.sampled(secs(960), 1, 1100 << 20),
            Some(800 << 20)
        );
        assert!(!state.can_sample_with_windows(1, 2, false));
        assert_eq!(state.memory.document_epoch(), None);
    }

    #[test]
    fn returning_to_a_visible_window_ends_the_hidden_stall_extension() {
        let secs = Duration::from_secs;
        let mut state = WatchdogState::default();
        assert!(state.ping_due(secs(0), false));
        state.note_ping_reply(Some(state.ping_id), secs(0));
        state.heartbeat(secs(0), false, Some(true), Some(RealtimeSignal::Ok));
        state.idle_trim.heartbeat(true);
        assert!(!state.ping_due(secs(5), false));
        assert_eq!(state.action(secs(20)), WatchdogAction::None);
        assert!(state.ping_due(secs(20), true));
        assert_eq!(
            state.action(secs(20) + PING_RESPONSE_GRACE),
            WatchdogAction::Reload
        );
        state.heartbeat(secs(20), false, Some(true), Some(RealtimeSignal::Ok));
        assert_eq!(
            state.action(secs(20) + PING_RESPONSE_GRACE),
            WatchdogAction::None
        );
    }

    #[test]
    fn unhealthy_or_protected_hidden_windows_keep_the_normal_cadence() {
        let secs = Duration::from_secs;
        let mut state = WatchdogState::default();
        assert!(state.ping_due(secs(0), false));
        state.note_ping_reply(Some(state.ping_id), secs(0));
        state.heartbeat(secs(0), false, Some(true), Some(RealtimeSignal::Stale));
        state.idle_trim.heartbeat(false);
        assert!(state.ping_due(secs(5), false));
        state.note_ping_reply(Some(state.ping_id), secs(5));
        state.heartbeat(secs(5), true, Some(true), Some(RealtimeSignal::Ok));
        state.idle_trim.heartbeat(true);
        state.navigation_started(secs(5));
        assert!(state.ping_due(secs(10), false));
    }

    #[test]
    fn memory_restart_preserves_pending_blank_and_render_failures() {
        let now = Duration::from_secs(3600);
        let mut state = WatchdogState::default();
        state.memory.heartbeat(Duration::ZERO, 1, true);
        state.memory.window(Duration::ZERO, false, false);
        assert!(state.ping_due(now, false));
        state.note_ping_reply(Some(state.ping_id), now);
        state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Ok));
        assert!(state.memory_restart_ready(now, 1, false));
        assert!(!state.memory_restart_ready(now, 2, false));

        state.missing_content_since = Some(now);
        assert_eq!(state.action(now), WatchdogAction::None);
        assert!(!state.memory_restart_ready(now, 1, false));

        state.missing_content_since = None;
        state.render.reload_started(now);
        assert_eq!(state.render.action(now, false), Some(RenderAction::Wait));
        assert_eq!(state.action(now), WatchdogAction::None);
        assert!(!state.memory_restart_ready(now, 1, false));
    }

    #[test]
    fn responsive_heartbeats_cannot_reset_or_bypass_frame_recovery() {
        let mut state = WatchdogState::default();
        state.render.window_changed(
            Duration::ZERO,
            RenderWindowState {
                visible: true,
                focused: true,
            },
        );
        let sample = RenderHeartbeat {
            state: RenderSignal::Stalled,
            wait_ms: 15_000,
            document_epoch_ms: 1,
            document_age_ms: 20_000,
            visible: true,
            focused: true,
            content_page: true,
        };
        for seconds in (0..=30).step_by(5) {
            let now = Duration::from_secs(seconds);
            state.render.observe(now, Some(&sample));
            state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Ok));
        }
        assert_eq!(
            state.action(Duration::from_secs(30)),
            WatchdogAction::ReloadRender
        );
        state.render.reload_started(Duration::from_secs(30));
        for seconds in (35..=90).step_by(5) {
            let now = Duration::from_secs(seconds);
            state.render.observe(now, Some(&sample));
            state.heartbeat(now, false, Some(true), Some(RealtimeSignal::Ok));
        }
        state.protected = true;
        assert_eq!(
            state.action(Duration::from_secs(90)),
            WatchdogAction::Protected
        );
        state.protected = false;
        assert_eq!(
            state.action(Duration::from_secs(90)),
            WatchdogAction::RecreateRender
        );

        let budget = state.render.budget();
        assert!(budget.claim());
        let mut replacement = WatchdogState {
            render: RenderRecovery::new(budget),
            ..WatchdogState::default()
        };
        replacement.render.window_changed(
            Duration::ZERO,
            RenderWindowState {
                visible: true,
                focused: true,
            },
        );
        replacement.heartbeat(
            Duration::ZERO,
            false,
            Some(false),
            Some(RealtimeSignal::Error),
        );
        assert_eq!(
            replacement.action(Duration::from_secs(60)),
            WatchdogAction::RenderExhausted
        );
        replacement.render.exhausted();
        // Blank DOM, dead transport and missing heartbeats cannot bypass the cap.
        assert_eq!(
            replacement.action(Duration::from_secs(3600)),
            WatchdogAction::None
        );
    }

    #[test]
    fn frame_diagnostics_deduplicate_stalls_but_capture_focus_and_recovery() {
        let mut diagnostics = RenderDiagnostics::default();
        let mut sample = RenderHeartbeat {
            state: RenderSignal::Stalled,
            wait_ms: 15_000,
            document_epoch_ms: 1,
            document_age_ms: 20_000,
            visible: true,
            focused: false,
            content_page: true,
        };
        assert_eq!(
            diagnostics.observe(&sample),
            (true, Some(RenderSignal::Stalled))
        );
        assert_eq!(diagnostics.observe(&sample), (false, None));
        sample.state = RenderSignal::Pending;
        sample.visible = false;
        assert_eq!(diagnostics.observe(&sample), (false, None));
        sample.state = RenderSignal::Stalled;
        sample.visible = true;
        assert_eq!(diagnostics.observe(&sample), (false, None));
        sample.focused = true;
        assert_eq!(
            diagnostics.observe(&sample),
            (false, Some(RenderSignal::Stalled))
        );
        assert_eq!(diagnostics.observe(&sample), (false, None));
        sample.state = RenderSignal::Ok;
        assert_eq!(
            diagnostics.observe(&sample),
            (false, Some(RenderSignal::Ok))
        );
        assert_eq!(diagnostics.observe(&sample), (false, None));
        sample.document_epoch_ms = 2;
        assert_eq!(diagnostics.observe(&sample), (true, None));
        sample.state = RenderSignal::Stalled;
        assert_eq!(
            diagnostics.observe(&sample),
            (false, Some(RenderSignal::Stalled))
        );
    }

    fn advance(now: RecoveryTime, elapsed: Duration) -> RecoveryTime {
        RecoveryTime {
            monotonic: now.monotonic + elapsed,
            wall: now.wall + elapsed,
        }
    }

    #[test]
    fn cooldown_blocks_other_watchdogs_for_the_same_account() {
        let now = RecoveryTime::now();
        let mut coordinator = RecoveryCoordinator::default();
        coordinator.observe("a", now, 900_000);
        coordinator.observe("a", advance(now, Duration::from_secs(20)), 0);
        assert!(coordinator.cooling_down("a", advance(now, Duration::from_secs(20))));
        assert!(!coordinator.cooling_down("b", advance(now, Duration::from_secs(20))));
        assert!(coordinator.blocked("a", advance(now, Duration::from_secs(20))));
        assert!(
            coordinator
                .claim("a", advance(now, Duration::from_secs(20)))
                .is_none()
        );
        assert!(
            coordinator
                .claim("b", advance(now, Duration::from_secs(20)))
                .is_some()
        );
        assert!(
            coordinator
                .claim("a", advance(now, Duration::from_secs(900)))
                .is_some()
        );
        // A probe lease limits reloads, but must not hide genuine recovery.
        assert!(!coordinator.cooling_down("a", advance(now, Duration::from_secs(900))));
    }

    #[test]
    fn server_cooldown_expires_during_system_sleep() {
        let now = RecoveryTime::now();
        let mut coordinator = RecoveryCoordinator::default();
        coordinator.observe("a", now, 900_000);
        // Monotonic time can stop during suspend on Linux and macOS.
        let awake = RecoveryTime {
            wall: now.wall + Duration::from_secs(1800),
            ..now
        };
        assert!(coordinator.claim("a", awake).is_some());
    }

    #[test]
    fn unanswered_reload_rebuilds_the_webview_instead_of_reloading_forever() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, Some(true), Some(RealtimeSignal::Ok));
        assert_eq!(state.action(HEARTBEAT_TIMEOUT), WatchdogAction::Reload);
        state.unresponsive_reload_started(HEARTBEAT_TIMEOUT);
        assert_eq!(
            state.action(HEARTBEAT_TIMEOUT + NAVIGATION_TIMEOUT - Duration::from_secs(1)),
            WatchdogAction::None
        );
        assert_eq!(
            state.action(HEARTBEAT_TIMEOUT + NAVIGATION_TIMEOUT),
            WatchdogAction::RecreateUnresponsive
        );
        let answered_at = HEARTBEAT_TIMEOUT + NAVIGATION_TIMEOUT;
        state.heartbeat(answered_at, false, Some(true), Some(RealtimeSignal::Ok));
        assert_eq!(state.action(answered_at), WatchdogAction::None);
        assert_eq!(
            state.action(answered_at + HEARTBEAT_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn sleep_preserves_escalation_after_an_unanswered_reload() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, Some(true), None);
        state.unresponsive_reload_started(HEARTBEAT_TIMEOUT);
        let resumed_at = HEARTBEAT_TIMEOUT + Duration::from_secs(5);
        state.system_resumed(resumed_at);
        assert_eq!(state.action(resumed_at), WatchdogAction::None);
        assert_eq!(
            state.action(resumed_at + NAVIGATION_TIMEOUT),
            WatchdogAction::RecreateUnresponsive
        );
    }

    #[test]
    fn failed_recovery_refunds_only_its_own_lease() {
        let now = RecoveryTime::now();
        let mut coordinator = RecoveryCoordinator::default();
        let first = coordinator.claim("a", now).unwrap();
        coordinator.refund("a", first);
        let retry = advance(now, REACHABILITY_RETRY);
        let second = coordinator.claim("a", retry).unwrap();
        coordinator.refund("a", first);
        assert!(coordinator.claim("a", retry).is_none());
        coordinator.refund("a", second);
        assert!(coordinator.claim("a", retry).is_some());
    }

    #[test]
    fn recovery_probe_is_shared_and_expires_when_the_owner_disappears() {
        let now = RecoveryTime::now();
        let mut coordinator = RecoveryCoordinator::default();
        assert!(coordinator.claim("a", now).is_some());
        assert!(coordinator.claim("a", now).is_none());
        assert!(
            coordinator
                .claim("a", advance(now, Duration::from_secs(59)))
                .is_none()
        );
        assert!(
            coordinator
                .claim("a", advance(now, Duration::from_secs(60)))
                .is_some()
        );
    }

    #[test]
    fn stays_disarmed_until_the_page_responds() {
        let state = WatchdogState::default();

        assert_eq!(state.action(HEARTBEAT_TIMEOUT * 10), WatchdogAction::None);
    }

    #[test]
    fn reloads_immediately_after_the_heartbeat_deadline() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);

        assert_eq!(
            state.action(HEARTBEAT_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );
        assert_eq!(state.action(HEARTBEAT_TIMEOUT), WatchdogAction::Reload);
    }

    #[test]
    fn failed_resume_reload_retains_stall_recovery() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        let resumed_at = Duration::from_secs(1);
        state.system_resumed(resumed_at);
        let reload_at = resumed_at + RESUME_HEARTBEAT_TIMEOUT;
        assert_eq!(state.action(reload_at), WatchdogAction::Reload);
        state.navigation_started(reload_at);
        state.navigation_failed();
        assert_eq!(
            state.action(resumed_at + HEARTBEAT_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn resume_preserves_full_navigation_grace_after_an_earlier_heartbeat() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        state.navigation_started(Duration::from_secs(1));
        let resumed_at = NAVIGATION_TIMEOUT * 2;
        state.system_resumed(resumed_at);
        assert_eq!(
            state.action(resumed_at + NAVIGATION_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );
        assert_eq!(
            state.action(resumed_at + NAVIGATION_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn resume_reload_gives_the_replacement_document_time_to_load() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        state.system_resumed(Duration::from_secs(1));
        let reload_at = Duration::from_secs(1) + RESUME_HEARTBEAT_TIMEOUT;
        assert_eq!(state.action(reload_at), WatchdogAction::Reload);
        state.navigation_started(reload_at);
        assert_eq!(
            state.action(reload_at + PING_INTERVAL),
            WatchdogAction::None
        );
        assert_eq!(
            state.action(reload_at + NAVIGATION_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn system_resume_does_not_arm_a_never_loaded_window() {
        let mut state = WatchdogState::default();
        state.system_resumed(NAVIGATION_TIMEOUT);
        state.system_resumed(NAVIGATION_TIMEOUT * 2);
        assert_eq!(state.system_resumed_at, None);
        assert_eq!(state.navigation_started_at, None);
        assert_eq!(state.action(NAVIGATION_TIMEOUT * 3), WatchdogAction::None);
    }

    #[test]
    fn system_resume_restarts_an_unanswered_navigation_deadline() {
        let mut state = WatchdogState::default();
        state.navigation_started(Duration::ZERO);
        let resumed_at = NAVIGATION_TIMEOUT * 2;
        state.system_resumed(resumed_at);
        assert_eq!(state.action(resumed_at), WatchdogAction::None);
        assert_eq!(
            state.action(resumed_at + NAVIGATION_TIMEOUT),
            WatchdogAction::Reload
        );
        let reload_at = resumed_at + NAVIGATION_TIMEOUT;
        state.navigation_started(reload_at);
        state.navigation_failed();
        assert_eq!(
            state.action(reload_at + REACHABILITY_RETRY),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn repeated_sleep_preserves_an_unanswered_resume() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        state.system_resumed(Duration::from_secs(1));
        state.system_resumed(Duration::from_secs(2));
        assert_eq!(
            state.action(Duration::from_secs(2) + RESUME_HEARTBEAT_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn system_resume_discards_pre_sleep_ages_and_waits_for_a_fresh_heartbeat() {
        let mut state = WatchdogState::default();
        state.heartbeat(
            Duration::ZERO,
            false,
            Some(false),
            Some(RealtimeSignal::Stale),
        );
        let resumed_at = MISSING_CONTENT_TIMEOUT + REALTIME_BAD_TIMEOUT;
        state.system_resumed(resumed_at);

        assert_eq!(state.action(resumed_at), WatchdogAction::None);
        assert_eq!(
            state.action(resumed_at + RESUME_HEARTBEAT_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );
        assert_eq!(
            state.action(resumed_at + RESUME_HEARTBEAT_TIMEOUT),
            WatchdogAction::Reload
        );

        state.heartbeat(
            resumed_at + Duration::from_secs(1),
            false,
            Some(true),
            Some(RealtimeSignal::Ok),
        );
        assert_eq!(
            state.action(resumed_at + RESUME_HEARTBEAT_TIMEOUT),
            WatchdogAction::None
        );
    }

    #[test]
    fn protects_a_draft_or_call_during_a_renderer_stall() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, true, None, None);

        assert_eq!(state.action(HEARTBEAT_TIMEOUT), WatchdogAction::Protected);
        assert_eq!(
            state.action(PROTECTED_HEARTBEAT_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::Protected
        );
        assert_eq!(
            state.action(PROTECTED_HEARTBEAT_TIMEOUT),
            WatchdogAction::Reload
        );
    }

    #[test]
    fn a_reload_disarms_until_the_new_page_responds() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        state.disarm();

        assert_eq!(state.action(HEARTBEAT_TIMEOUT * 2), WatchdogAction::None);
    }

    #[test]
    fn navigation_waits_for_a_new_page_then_recovers_if_it_never_answers() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, None, None);
        state.navigation_started(Duration::from_secs(1));

        assert_eq!(
            state.action(Duration::from_secs(1) + NAVIGATION_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );
        assert_eq!(
            state.action(Duration::from_secs(1) + NAVIGATION_TIMEOUT),
            WatchdogAction::Reload
        );

        state.heartbeat(Duration::from_secs(2), false, None, None);
        assert_eq!(
            state.action(Duration::from_secs(2) + HEARTBEAT_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );
    }

    #[test]
    fn blank_content_reloads_once_then_recreates_the_webview() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, Some(false), None);
        state.heartbeat(
            MISSING_CONTENT_TIMEOUT - Duration::from_millis(1),
            false,
            Some(false),
            None,
        );
        assert_eq!(
            state.action(MISSING_CONTENT_TIMEOUT - Duration::from_millis(1)),
            WatchdogAction::None
        );

        state.heartbeat(MISSING_CONTENT_TIMEOUT, false, Some(false), None);
        assert_eq!(
            state.action(MISSING_CONTENT_TIMEOUT),
            WatchdogAction::ReloadBlank
        );
        state.blank_reload_started(MISSING_CONTENT_TIMEOUT);
        assert_eq!(
            state.action(MISSING_CONTENT_TIMEOUT + Duration::from_millis(500)),
            WatchdogAction::None
        );

        let next_document = MISSING_CONTENT_TIMEOUT + Duration::from_secs(1);
        state.heartbeat(next_document, false, Some(false), None);
        state.heartbeat(
            next_document + MISSING_CONTENT_TIMEOUT,
            false,
            Some(false),
            None,
        );
        assert_eq!(
            state.action(next_document + MISSING_CONTENT_TIMEOUT),
            WatchdogAction::RecreateBlank
        );
    }

    #[test]
    fn visible_content_cancels_blank_recovery_escalation() {
        let mut state = WatchdogState::default();
        state.heartbeat(Duration::ZERO, false, Some(false), None);
        state.blank_reload_started(MISSING_CONTENT_TIMEOUT);
        state.heartbeat(
            MISSING_CONTENT_TIMEOUT + Duration::from_secs(1),
            false,
            Some(true),
            None,
        );

        assert_eq!(
            state.action(
                MISSING_CONTENT_TIMEOUT + Duration::from_secs(1) + HEARTBEAT_TIMEOUT
                    - Duration::from_millis(1)
            ),
            WatchdogAction::None
        );
        assert!(!state.blank_reload_attempted);
        assert!(state.missing_content_since.is_none());
    }

    #[test]
    fn heartbeat_payload_without_content_signal_stays_compatible() {
        let payload: HeartbeatPayload =
            serde_json::from_str(r#"{"id":7,"protected":false}"#).unwrap();

        assert_eq!(payload.id, 7);
        assert_eq!(payload.content_present, None);
        assert_eq!(payload.realtime, None);
    }

    /// Feed a heartbeat every 5s (the page's real cadence) from `from` to `to`
    /// seconds inclusive, reporting the given realtime signal.
    fn feed_realtime(state: &mut WatchdogState, from: u64, to: u64, signal: RealtimeSignal) {
        let mut t = from;
        while t <= to {
            state.heartbeat(Duration::from_secs(t), false, Some(true), Some(signal));
            t += 5;
        }
    }

    #[test]
    fn page_managed_transport_recovery_preserves_document_and_native_failure_detection() {
        let mut state = WatchdogState::default();
        state.realtime_reload_started(Duration::ZERO);
        feed_realtime(&mut state, 0, 300, RealtimeSignal::Managed);
        assert_eq!(state.action(Duration::from_secs(300)), WatchdogAction::None);
        assert_eq!(state.realtime_reloads, 1);
        // Managed is neither health nor an exemption from renderer supervision.
        assert_eq!(
            state.action(Duration::from_secs(330)),
            WatchdogAction::Reload
        );
        feed_realtime(&mut state, 335, 350, RealtimeSignal::Error);
        assert_ne!(state.action(Duration::from_secs(350)), WatchdogAction::None);
    }

    #[test]
    fn persistent_bad_realtime_reloads_after_the_threshold() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 115, RealtimeSignal::Stale);
        assert_eq!(state.action(Duration::from_secs(115)), WatchdogAction::None);

        feed_realtime(&mut state, 120, 120, RealtimeSignal::Never);
        assert_eq!(
            state.action(Duration::from_secs(120)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn realtime_ok_resets_the_bad_timer_and_attempts() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 120, RealtimeSignal::Stale);
        state.realtime_reload_started(Duration::from_secs(120));

        state.heartbeat(
            Duration::from_secs(125),
            false,
            Some(true),
            Some(RealtimeSignal::Ok),
        );
        assert_eq!(state.action(Duration::from_secs(125)), WatchdogAction::None);

        feed_realtime(&mut state, 130, 250, RealtimeSignal::Stale);
        assert_eq!(
            state.action(Duration::from_secs(250)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn pending_clears_the_timer_but_preserves_escalation() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 120, RealtimeSignal::Stale);
        assert_eq!(
            state.action(Duration::from_secs(120)),
            WatchdogAction::ReloadRealtime
        );
        state.realtime_reload_started(Duration::from_secs(120));

        // The reloaded page reports "pending" while it boots: no action, but
        // the reload budget is not refunded.
        feed_realtime(&mut state, 125, 125, RealtimeSignal::Pending);
        assert_eq!(state.action(Duration::from_secs(125)), WatchdogAction::None);

        feed_realtime(&mut state, 130, 250, RealtimeSignal::Never);
        assert_eq!(
            state.action(Duration::from_secs(250)),
            WatchdogAction::ReloadRealtime
        );
        state.realtime_reload_started(Duration::from_secs(250));

        feed_realtime(&mut state, 255, 255, RealtimeSignal::Pending);
        feed_realtime(&mut state, 260, 380, RealtimeSignal::Never);
        assert_eq!(
            state.action(Duration::from_secs(380)),
            WatchdogAction::RecreateRealtime
        );
    }

    #[test]
    fn a_heartbeat_gap_restarts_realtime_bad_accounting() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 5, RealtimeSignal::Stale);

        // A suspended renderer resumes 60s later still reporting stale; the
        // bad timer must restart rather than count the suspended time.
        feed_realtime(&mut state, 65, 180, RealtimeSignal::Stale);
        assert_eq!(state.action(Duration::from_secs(180)), WatchdogAction::None);

        feed_realtime(&mut state, 185, 185, RealtimeSignal::Stale);
        assert_eq!(
            state.action(Duration::from_secs(185)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn protected_page_defers_realtime_recovery() {
        let mut state = WatchdogState::default();
        let mut t = 0;
        while t <= 120 {
            state.heartbeat(
                Duration::from_secs(t),
                true,
                Some(true),
                Some(RealtimeSignal::Stale),
            );
            t += 5;
        }

        assert_eq!(
            state.action(Duration::from_secs(120)),
            WatchdogAction::Protected
        );
    }

    #[test]
    fn exhausted_realtime_recovery_waits_for_ok() {
        let mut state = WatchdogState {
            realtime_reloads: REALTIME_RELOAD_LIMIT,
            ..WatchdogState::default()
        };
        feed_realtime(&mut state, 0, 120, RealtimeSignal::Never);
        assert_eq!(
            state.action(Duration::from_secs(120)),
            WatchdogAction::RecreateRealtime
        );

        state.realtime_recovery_exhausted();
        feed_realtime(&mut state, 125, 250, RealtimeSignal::Never);
        assert_eq!(state.action(Duration::from_secs(250)), WatchdogAction::None);

        feed_realtime(&mut state, 255, 255, RealtimeSignal::Ok);
        feed_realtime(&mut state, 260, 380, RealtimeSignal::Stale);
        assert_eq!(
            state.action(Duration::from_secs(380)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn navigation_pauses_realtime_recovery() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 115, RealtimeSignal::Stale);
        state.navigation_started(Duration::from_secs(116));

        assert_eq!(state.action(Duration::from_secs(125)), WatchdogAction::None);
    }

    #[test]
    fn an_error_page_reloads_after_a_short_confirmation() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 10, RealtimeSignal::Error);
        assert_eq!(state.action(Duration::from_secs(10)), WatchdogAction::None);

        feed_realtime(&mut state, 15, 15, RealtimeSignal::Error);
        assert_eq!(
            state.action(Duration::from_secs(15)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn an_error_page_seen_again_after_a_reload_recreates_quickly() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 15, RealtimeSignal::Error);
        assert_eq!(
            state.action(Duration::from_secs(15)),
            WatchdogAction::ReloadRealtime
        );
        state.realtime_reload_started(Duration::from_secs(15));

        // The reload lands on the same error document: one reload was enough
        // to prove reloading does not help, so rebuild after confirmation.
        feed_realtime(&mut state, 20, 20, RealtimeSignal::Pending);
        feed_realtime(&mut state, 25, 40, RealtimeSignal::Error);
        assert_eq!(
            state.action(Duration::from_secs(40)),
            WatchdogAction::RecreateRealtime
        );
    }

    #[test]
    fn transient_health_before_fatal_dialog_remount_preserves_escalation() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 15, RealtimeSignal::Error);
        state.realtime_reload_started(Duration::from_secs(15));

        feed_realtime(&mut state, 20, 30, RealtimeSignal::Ok);
        assert_eq!(state.realtime_reloads, 1);
        assert!(state.error_reload_pending);
        feed_realtime(&mut state, 35, 50, RealtimeSignal::Error);
        assert_eq!(
            state.action(Duration::from_secs(50)),
            WatchdogAction::RecreateRealtime
        );

        feed_realtime(&mut state, 55, 110, RealtimeSignal::Ok);
        assert_eq!(state.realtime_reloads, 1);
        feed_realtime(&mut state, 115, 115, RealtimeSignal::Ok);
        assert_eq!(state.realtime_reloads, 0);
        assert!(!state.error_reload_pending);
        feed_realtime(&mut state, 120, 135, RealtimeSignal::Error);
        assert_eq!(
            state.action(Duration::from_secs(135)),
            WatchdogAction::ReloadRealtime
        );
    }

    #[test]
    fn transient_health_after_rebuild_does_not_refund_global_budget() {
        let mut budget = RealtimeRecreateBudget::default();
        let start = Instant::now();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);

        assert!(!budget.observe("main", 2, start + Duration::from_secs(5), true));
        assert!(!budget.observe("main", 2, start + Duration::from_secs(15), true));
        assert!(!budget.observe("main", 2, start + Duration::from_secs(20), false));
        assert_eq!(
            budget.claim("other", 3),
            RealtimeRecreateClaim::WaitingForOtherWindow
        );

        for second in (25..=80).step_by(5) {
            assert!(!budget.observe("main", 2, start + Duration::from_secs(second), true));
            assert!(!budget.observe("other", 3, start + Duration::from_secs(second), true));
        }
        assert!(budget.observe("main", 2, start + Duration::from_secs(85), true));
        assert_eq!(budget.claim("other", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn rebuild_confirmation_requires_active_heartbeats_from_replacement() {
        let mut budget = RealtimeRecreateBudget::default();
        let start = Instant::now();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);

        assert!(!budget.observe("main", 1, start, true));
        assert!(!budget.observe("other", 3, start + Duration::from_secs(60), true));
        assert!(!budget.observe("main", 2, start + Duration::from_secs(65), true));
        // Sleep cannot turn the first response into a confirmed recovery.
        assert!(!budget.observe("main", 2, start + Duration::from_secs(130), true));
        for second in (135..190).step_by(5) {
            assert!(!budget.observe("main", 2, start + Duration::from_secs(second), true));
        }
        assert!(budget.observe("main", 2, start + Duration::from_secs(190), true));
    }

    #[test]
    fn closing_replacement_refunds_only_its_rebuild_claim() {
        let mut budget = RealtimeRecreateBudget::default();
        assert_eq!(budget.claim("win-1", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("win-1", 2);
        budget.window_destroyed("win-1", 1);
        budget.window_destroyed("win-2", 2);
        assert_eq!(budget.attempts, 1);

        budget.window_destroyed("win-1", 2);
        assert_eq!(budget.claim("win-2", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn automatic_replacement_keeps_rebuild_claim_until_successor_is_healthy() {
        let mut budget = RealtimeRecreateBudget::default();
        let start = Instant::now();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("main", 2);
        budget.window_replacing("main");
        budget.window_destroyed("main", 2);
        budget.window_installed("main", 3);
        assert_eq!(budget.claim("main", 3), RealtimeRecreateClaim::Exhausted);
        budget.window_replacing("main");
        budget.window_destroyed("main", 3);
        budget.window_installed("main", 4);
        assert_eq!(budget.claim("main", 4), RealtimeRecreateClaim::Exhausted);

        for second in (0..60).step_by(5) {
            assert!(!budget.observe("main", 4, start + Duration::from_secs(second), true));
        }
        assert!(budget.observe("main", 4, start + Duration::from_secs(60), true));
        assert_eq!(budget.claim("main", 4), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn failed_automatic_replacement_still_refunds_on_close() {
        let mut budget = RealtimeRecreateBudget::default();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("main", 2);
        budget.window_replacing("main");
        budget.replacement_failed("main");
        assert_eq!(budget.claim("main", 2), RealtimeRecreateClaim::Exhausted);
        budget.window_destroyed("main", 2);
        assert_eq!(budget.claim("main", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn failed_rebuild_refunds_only_its_window_claim() {
        let mut budget = RealtimeRecreateBudget::default();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("main", 2);
        budget.window_replacing("main");
        budget.window_destroyed("main", 2);
        budget.rebuild_failed("other");
        assert_eq!(
            budget.claim("other", 3),
            RealtimeRecreateClaim::WaitingForOtherWindow
        );
        budget.rebuild_failed("main");
        assert_eq!(budget.claim("other", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn late_old_destroy_does_not_discard_new_replacement() {
        let mut budget = RealtimeRecreateBudget::default();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("main", 2);
        budget.window_replacing("main");
        budget.window_installed("main", 3);
        budget.window_destroyed("main", 2);
        budget.window_destroyed("main", 3);
        assert_eq!(budget.claim("main", 4), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn another_window_waits_for_rebuild_confirmation_without_being_exhausted() {
        let mut budget = RealtimeRecreateBudget::default();
        let mut other = WatchdogState {
            realtime_reloads: REALTIME_RELOAD_LIMIT,
            ..WatchdogState::default()
        };
        feed_realtime(&mut other, 0, 120, RealtimeSignal::Never);
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        assert_eq!(
            budget.claim("win-1", 3),
            RealtimeRecreateClaim::WaitingForOtherWindow
        );
        assert_eq!(
            other.action(Duration::from_secs(120)),
            WatchdogAction::RecreateRealtime
        );

        let start = Instant::now();
        for second in (0..=60).step_by(5) {
            budget.observe("main", 2, start + Duration::from_secs(second), true);
        }
        assert_eq!(budget.claim("win-1", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn replacement_exhaustion_releases_waiting_windows_without_losing_health_confirmation() {
        let mut budget = RealtimeRecreateBudget::default();
        let start = Instant::now();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        budget.window_installed("main", 2);
        assert_eq!(
            budget.claim("other", 3),
            RealtimeRecreateClaim::WaitingForOtherWindow
        );
        assert_eq!(budget.claim("main", 2), RealtimeRecreateClaim::Exhausted);
        assert_eq!(
            budget.claim("other", 3),
            RealtimeRecreateClaim::WaitingForRecovery
        );

        for second in (0..60).step_by(5) {
            assert!(!budget.observe("main", 2, start + Duration::from_secs(second), true));
        }
        assert!(budget.observe("main", 2, start + Duration::from_secs(60), true));
        assert_eq!(budget.claim("other", 3), RealtimeRecreateClaim::Granted);
    }

    #[test]
    fn resume_restarts_reload_and_rebuild_health_confirmation() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 15, RealtimeSignal::Error);
        state.realtime_reload_started(Duration::from_secs(15));
        feed_realtime(&mut state, 20, 25, RealtimeSignal::Ok);
        state.system_resumed(Duration::from_secs(80));
        feed_realtime(&mut state, 85, 85, RealtimeSignal::Ok);
        assert_eq!(state.realtime_reloads, 1);
        assert!(state.error_reload_pending);

        let mut budget = RealtimeRecreateBudget::default();
        let start = Instant::now();
        assert_eq!(budget.claim("main", 1), RealtimeRecreateClaim::Granted);
        assert!(!budget.observe("main", 2, start, true));
        budget.pause_confirmation();
        assert!(!budget.observe("main", 2, start + Duration::from_secs(65), true));
    }

    #[test]
    fn an_error_page_resolving_to_messenger_restores_the_slow_ladder() {
        let mut state = WatchdogState::default();
        feed_realtime(&mut state, 0, 15, RealtimeSignal::Error);
        state.realtime_reload_started(Duration::from_secs(15));

        // The reload lands on real Messenger that has not connected yet: the
        // short error deadline no longer applies.
        feed_realtime(&mut state, 20, 140, RealtimeSignal::Never);
        assert_eq!(state.action(Duration::from_secs(139)), WatchdogAction::None);
    }

    #[test]
    fn heartbeat_payload_realtime_deserializes_with_unknown_values() {
        let never: HeartbeatPayload =
            serde_json::from_str(r#"{"id":1,"protected":false,"realtime":"never"}"#).unwrap();
        assert_eq!(never.realtime, Some(RealtimeSignal::Never));

        let error: HeartbeatPayload =
            serde_json::from_str(r#"{"id":1,"protected":false,"realtime":"error"}"#).unwrap();
        assert_eq!(error.realtime, Some(RealtimeSignal::Error));

        let future: HeartbeatPayload =
            serde_json::from_str(r#"{"id":1,"protected":false,"realtime":"weird-future-value"}"#)
                .unwrap();
        assert_eq!(future.realtime, Some(RealtimeSignal::Unknown));
    }
}
