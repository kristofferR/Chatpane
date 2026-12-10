//! Let a hidden Messenger window give memory back without unloading it.
//!
//! The page keeps running: sync, notifications and calls are untouched. Only
//! what the engine can rebuild on demand goes: WebKit's in-memory cache of
//! decoded images, styles and scripts on Linux and macOS, and on Windows
//! WebView2's low memory target while the window stays hidden. The disk
//! cache, cookies and site storage are never cleared.

use std::time::Duration;

#[cfg(any(target_os = "linux", target_os = "macos"))]
use tauri::WebviewWindow;

/// Hidden this long before the memory cache is dropped.
#[cfg(any(target_os = "linux", target_os = "macos", test))]
const TRIM_AFTER_HIDDEN: Duration = Duration::from_secs(5 * 60);
/// At most one trim per window this often.
#[cfg(any(target_os = "linux", target_os = "macos", test))]
const TRIM_INTERVAL: Duration = Duration::from_secs(15 * 60);
/// Hidden this long before WebView2 aims for a low footprint.
#[cfg(any(target_os = "windows", test))]
const LOW_TARGET_AFTER_HIDDEN: Duration = Duration::from_secs(60);

/// When a Messenger window's caches may go, from its watchdog's view.
#[derive(Debug, Default)]
pub(crate) struct IdleTrim {
    /// Latest heartbeat: realtime healthy, content shown, no draft or call,
    /// no rate limit.
    healthy: bool,
    hidden_since: Option<Duration>,
    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    last_trim_at: Option<Duration>,
    #[cfg(any(target_os = "windows", test))]
    low_target: bool,
}

impl IdleTrim {
    pub(crate) fn heartbeat(&mut self, healthy: bool) {
        self.healthy = healthy;
    }

    pub(crate) fn healthy(&self) -> bool {
        self.healthy
    }

    /// Navigation, recovery or a resume: wait for a healthy heartbeat.
    pub(crate) fn pause(&mut self) {
        self.healthy = false;
    }

    pub(crate) fn window(&mut self, now: Duration, visible: bool) {
        if visible {
            self.hidden_since = None;
        } else {
            self.hidden_since.get_or_insert(now);
        }
    }

    pub(crate) fn focused(&mut self) {
        self.hidden_since = None;
    }

    fn hidden_for(&self, now: Duration, length: Duration) -> bool {
        self.hidden_since
            .is_some_and(|since| now.saturating_sub(since) >= length)
    }

    /// Whether the window has been hidden and healthy long enough to trim.
    /// Does not consume the cooldown; call [`Self::trim_due`] when the trim
    /// is actually ready to run on the UI thread.
    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    pub(crate) fn wants_trim(&self, now: Duration) -> bool {
        let recent = self
            .last_trim_at
            .is_some_and(|at| now.saturating_sub(at) < TRIM_INTERVAL);
        self.healthy && !recent && self.hidden_for(now, TRIM_AFTER_HIDDEN)
    }

    /// Whether to drop the memory cache now. A true answer counts as the trim.
    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    pub(crate) fn trim_due(&mut self, now: Duration) -> bool {
        let due = self.wants_trim(now);
        if due {
            self.last_trim_at = Some(now);
        }
        due
    }

    /// Whether the window's idle clock currently wants a WebView2 memory
    /// target transition (`Some(true)` for low, `Some(false)` for normal).
    /// When already in `LOW` while a sibling Messenger or popup window exists
    /// (`has_sibling`), returns `Some(false)` so the UI thread reconciles
    /// sibling visibility and restores `NORMAL` if any sibling is showing.
    /// Does not record the transition; [`Self::apply_low_target`] records it
    /// on the UI thread immediately before invoking COM so focus cannot race
    /// ahead of a queued `LOW` request.
    #[cfg(any(target_os = "windows", test))]
    pub(crate) fn wants_low_target(&self, now: Duration, has_sibling: bool) -> Option<bool> {
        let hidden = self.hidden_for(now, LOW_TARGET_AFTER_HIDDEN);
        if self.low_target {
            (!hidden || has_sibling).then_some(false)
        } else {
            hidden.then_some(true)
        }
    }

    /// Decide and record a WebView2 memory target transition on the UI thread
    /// immediately before invoking COM. Entering `LOW` also requires
    /// `may_lower` (no Messenger window is visible or focused and the watchdog
    /// is idle), discarding stale `LOW` requests from earlier worker ticks.
    #[cfg(any(target_os = "windows", test))]
    pub(crate) fn apply_low_target(&mut self, now: Duration, may_lower: bool) -> Option<bool> {
        let target = self.hidden_for(now, LOW_TARGET_AFTER_HIDDEN) && may_lower;
        (target != self.low_target).then(|| {
            self.low_target = target;
            target
        })
    }
}

/// Linux: let WebKit's network process watch its own memory and release
/// caches under pressure; WebKit leaves that off unless an app sets limits.
/// It applies to network processes started afterwards, so this runs before
/// the first webview is built. Safe to call from any thread.
pub(crate) fn configure_network_process(app: &tauri::AppHandle) {
    #[cfg(target_os = "linux")]
    {
        static CONFIGURED: std::sync::Once = std::sync::Once::new();
        CONFIGURED.call_once(|| {
            // Runs at once on the main thread; elsewhere it is queued ahead
            // of the window the caller builds next.
            let _ = app.run_on_main_thread(|| {
                // webkit2gtk panics unless GTK runs on this thread: skip, never crash.
                if !gtk::is_initialized_main_thread() {
                    log::warn!("GTK not ready: WebKit's network process keeps its defaults");
                    return;
                }
                let mut settings = webkit2gtk::MemoryPressureSettings::new();
                settings.set_memory_limit(192);
                // Strict first: conservative must stay below it.
                settings.set_strict_threshold(0.75);
                settings.set_conservative_threshold(0.5);
                // 0 never kills the process (WebKit's default too).
                settings.set_kill_threshold(0.0);
                settings.set_poll_interval(30.0);
                webkit2gtk::WebsiteDataManager::set_memory_pressure_settings(&mut settings);
            });
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

/// Drop the in-memory cache of a hidden window's engine. Everything in it
/// reloads from the disk cache when needed. WebView2 has no such call; its
/// windows get the low memory target instead.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn trim(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    let result = window.with_webview(|webview| {
        use webkit2gtk::{WebViewExt, WebsiteDataManagerExtManual, WebsiteDataTypes, glib};
        let Some(manager) = webview.inner().website_data_manager() else {
            return;
        };
        manager.clear(
            WebsiteDataTypes::MEMORY_CACHE,
            glib::TimeSpan::from_seconds(0),
            None::<&webkit2gtk::gio::Cancellable>,
            |result| {
                if let Err(error) = result {
                    log::warn!("could not drop WebKit's memory cache: {error}");
                }
            },
        );
    });
    #[cfg(target_os = "macos")]
    let result = window.with_webview(|webview| macos::remove_memory_cache(webview.inner().cast()));
    match result {
        Ok(()) => log::debug!("dropped the memory cache of hidden {}", window.label()),
        Err(error) => log::warn!(
            "could not reach {} to drop its cache: {error}",
            window.label()
        ),
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    #[link(name = "WebKit", kind = "framework")]
    unsafe extern "C" {
        static WKWebsiteDataTypeMemoryCache: &'static NSString;
    }

    /// `-[WKWebsiteDataStore removeDataOfTypes:modifiedSince:completionHandler:]`
    /// on the webview's own store, for the memory cache only.
    pub(super) fn remove_memory_cache(webview: *mut AnyObject) {
        if webview.is_null() {
            return;
        }
        // SAFETY: with_webview supplies the live WKWebView on the main thread.
        // Each message matches its documented signature; WebKit calls the
        // completion handler, so it must not be nil.
        unsafe {
            let configuration: Option<Retained<AnyObject>> = msg_send![webview, configuration];
            let Some(configuration) = configuration else {
                return;
            };
            let store: Option<Retained<AnyObject>> = msg_send![&*configuration, websiteDataStore];
            let Some(store) = store else {
                return;
            };
            let types: Retained<AnyObject> =
                msg_send![class!(NSSet), setWithObject: WKWebsiteDataTypeMemoryCache];
            let since: Retained<AnyObject> = msg_send![class!(NSDate), distantPast];
            let done = block2::RcBlock::new(|| {});
            let _: () = msg_send![
                &*store,
                removeDataOfTypes: &*types,
                modifiedSince: &*since,
                completionHandler: &*done
            ];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(seconds: u64) -> Duration {
        Duration::from_secs(seconds)
    }

    #[test]
    fn trims_a_healthy_window_hidden_for_five_minutes_then_every_fifteen() {
        let mut trim = IdleTrim::default();
        trim.heartbeat(true);
        trim.window(at(0), false);
        assert!(!trim.wants_trim(at(299)));
        assert!(!trim.trim_due(at(299)));
        assert!(trim.wants_trim(at(300)));
        // Checking wants_trim does not consume the cooldown until trim_due runs.
        assert!(trim.wants_trim(at(300)));
        assert!(trim.trim_due(at(300)));
        assert!(!trim.wants_trim(at(301)));
        assert!(!trim.trim_due(at(301)));
        assert!(!trim.trim_due(at(300 + 899)));
        assert!(trim.trim_due(at(300 + 900)));
    }

    #[test]
    fn never_trims_a_visible_or_unhealthy_window() {
        let mut trim = IdleTrim::default();
        trim.heartbeat(true);
        trim.window(at(0), true);
        assert!(!trim.trim_due(at(3600)));

        trim.window(at(3600), false);
        trim.pause();
        assert!(!trim.trim_due(at(7200)));
        trim.heartbeat(true);
        assert!(trim.trim_due(at(7200)));
    }

    #[test]
    fn showing_or_focusing_restarts_the_hidden_clock() {
        let mut trim = IdleTrim::default();
        trim.heartbeat(true);
        trim.window(at(0), false);
        trim.focused();
        trim.window(at(200), false);
        assert!(!trim.trim_due(at(300)));
        assert!(trim.trim_due(at(500)));
    }

    #[test]
    fn low_memory_target_follows_a_minute_hidden_and_restores_on_show() {
        let mut trim = IdleTrim::default();
        trim.window(at(0), false);
        assert_eq!(trim.wants_low_target(at(59), false), None);
        assert_eq!(trim.wants_low_target(at(60), false), Some(true));
        // Worker peek does not record LOW before the UI thread applies it.
        assert_eq!(trim.wants_low_target(at(60), false), Some(true));
        assert_eq!(trim.apply_low_target(at(60), true), Some(true));
        assert_eq!(trim.wants_low_target(at(65), false), None);
        assert_eq!(trim.apply_low_target(at(65), true), None);

        trim.window(at(70), true);
        assert_eq!(trim.wants_low_target(at(70), false), Some(false));
        assert_eq!(trim.apply_low_target(at(70), false), Some(false));
        assert_eq!(trim.wants_low_target(at(75), false), None);
    }

    #[test]
    fn stale_low_target_request_is_discarded_after_focus_or_visible_sibling() {
        let mut trim = IdleTrim::default();
        trim.window(at(0), false);
        // Background tick sees LOW is due and queues a UI-thread transition.
        assert_eq!(trim.wants_low_target(at(60), false), Some(true));

        // Focus arrives on the UI thread first: target is still NORMAL, so
        // focus has nothing to restore and resets the hidden clock.
        trim.focused();
        assert_eq!(trim.wants_low_target(at(60), false), None);

        // Even if the window is re-hidden before the queued callback runs,
        // the fresh hidden clock discards the stale LOW request.
        trim.window(at(60), false);
        assert_eq!(trim.apply_low_target(at(60), true), None);

        // Another Messenger window visible on the UI thread (may_lower=false)
        // also discards a queued LOW request without sticking low_target=true.
        assert_eq!(trim.wants_low_target(at(120), true), Some(true));
        assert_eq!(trim.apply_low_target(at(120), false), None);
        assert_eq!(trim.wants_low_target(at(120), true), Some(true));
        assert_eq!(trim.apply_low_target(at(120), true), Some(true));
    }

    #[test]
    fn opening_a_sibling_or_popup_reconciles_a_low_view_back_to_normal() {
        let mut trim = IdleTrim::default();
        trim.window(at(0), false);
        assert_eq!(trim.apply_low_target(at(60), true), Some(true));
        // Alone and still hidden: no reconcile needed on idle ticks.
        assert_eq!(trim.wants_low_target(at(65), false), None);

        // A sibling Messenger window or call popup opens while this view stays
        // hidden: watchdog tick schedules a reconcile, and UI-thread visibility
        // (may_lower = false) restores NORMAL.
        assert_eq!(trim.wants_low_target(at(65), true), Some(false));
        assert_eq!(trim.apply_low_target(at(65), false), Some(false));
        // While the sibling remains visible, repeated reconciles stay NORMAL.
        assert_eq!(trim.apply_low_target(at(70), false), None);
        // Once every sibling hides again, this already-hidden view can re-enter LOW.
        assert_eq!(trim.apply_low_target(at(75), true), Some(true));
    }
}
