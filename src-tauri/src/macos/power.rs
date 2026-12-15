//! macOS system-sleep tracking for Messenger sync recovery.
//!
//! JavaScript wall-clock gaps cannot distinguish a user wake from macOS dark
//! wakes. AppKit can: pause recovery when the system sleeps and resume it only
//! after the displays wake again.

use std::collections::{HashMap, hash_map::Entry};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use block2::RcBlock;
use objc2::runtime::{AnyObject, NSObjectProtocol};
use objc2::{msg_send, sel};
use objc2_foundation::{NSError, NSString};
use tauri::Manager;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
struct PowerState {
    sleeping: bool,
    resume_generation: u64,
    last_resume_at_ms: Option<u64>,
}

struct WindowPowerSync {
    /// Monotonic generation allocated per window/document lifecycle so a late
    /// `evaluateJavaScript` completion for an older document or destroyed
    /// window cannot mark a newer one as pushed.
    generation: u64,
    last_pushed: Option<PowerState>,
    document_epoch_ms: Option<u64>,
}

#[derive(Default)]
struct PowerSyncCache {
    next_generation: u64,
    windows: HashMap<String, WindowPowerSync>,
}

fn next_generation(counter: &mut u64) -> u64 {
    *counter = counter.wrapping_add(1);
    *counter
}

impl PowerSyncCache {
    fn needs_push(&self, label: &str, state: PowerState) -> bool {
        state.sleeping
            || self
                .windows
                .get(label)
                .is_none_or(|entry| entry.last_pushed != Some(state))
    }

    fn check_push(&mut self, label: &str, state: PowerState) -> Option<u64> {
        let counter = &mut self.next_generation;
        let entry = self
            .windows
            .entry(label.to_string())
            .or_insert_with(|| WindowPowerSync {
                generation: next_generation(counter),
                last_pushed: None,
                document_epoch_ms: None,
            });
        if state.sleeping || entry.last_pushed != Some(state) {
            Some(entry.generation)
        } else {
            None
        }
    }

    fn record_pushed(
        &mut self,
        label: &str,
        pushed: PowerState,
        generation: u64,
        current: PowerState,
    ) {
        if pushed != current {
            return;
        }
        if let Some(entry) = self.windows.get_mut(label)
            && entry.generation == generation
        {
            entry.last_pushed = Some(pushed);
        }
    }

    fn forget_window(&mut self, label: &str) {
        self.windows.remove(label);
    }

    /// A newly loaded or reloaded document starts with `systemSleeping = true`
    /// on macOS (`auto-refresh.ts`), so invalidate only this window's cached
    /// push whenever its heartbeat reports a fresh `document_epoch_ms`.
    fn observe_document(&mut self, label: &str, document_epoch_ms: u64) -> bool {
        let counter = &mut self.next_generation;
        match self.windows.entry(label.to_string()) {
            Entry::Occupied(mut occupied) => {
                let entry = occupied.get_mut();
                if entry.document_epoch_ms == Some(document_epoch_ms) {
                    return false;
                }
                entry.generation = next_generation(counter);
                entry.last_pushed = None;
                entry.document_epoch_ms = Some(document_epoch_ms);
                true
            }
            Entry::Vacant(vacant) => {
                vacant.insert(WindowPowerSync {
                    generation: next_generation(counter),
                    last_pushed: None,
                    document_epoch_ms: Some(document_epoch_ms),
                });
                true
            }
        }
    }
}

fn sync_cache() -> &'static Mutex<PowerSyncCache> {
    static SYNC_CACHE: OnceLock<Mutex<PowerSyncCache>> = OnceLock::new();
    SYNC_CACHE.get_or_init(Default::default)
}

static POWER_STATE: Mutex<PowerState> = Mutex::new(PowerState {
    sleeping: false,
    resume_generation: 0,
    last_resume_at_ms: None,
});

struct PowerObserverIvars {
    app: tauri::AppHandle,
}

objc2::define_class!(
    #[unsafe(super(objc2::runtime::NSObject))]
    #[ivars = PowerObserverIvars]
    struct PowerObserver;

    impl PowerObserver {
        #[unsafe(method(chatpaneWorkspaceWillSleep:))]
        fn workspace_will_sleep(&self, _notification: &objc2_foundation::NSNotification) {
            use objc2::DefinedClass;

            POWER_STATE.lock().unwrap().sleeping = true;
            log::info!("system is sleeping; pausing Messenger recovery");
            dispatch_power_state(&self.ivars().app);
        }

        #[unsafe(method(chatpaneWorkspaceScreensDidWake:))]
        fn workspace_screens_did_wake(&self, _notification: &objc2_foundation::NSNotification) {
            use objc2::DefinedClass;

            // Screen-wake notifications also occur without a preceding system
            // sleep. Only the paired transition represents a lid-open/resume.
            {
                let mut state = POWER_STATE.lock().unwrap();
                if !state.sleeping {
                    return;
                }
                state.resume_generation = state.resume_generation.wrapping_add(1);
                state.last_resume_at_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .ok()
                    .map(|elapsed| elapsed.as_millis() as u64);
                state.sleeping = false;
            }
            log::info!("display woke after system sleep; refreshing Messenger");
            dispatch_power_state(&self.ivars().app);
        }
    }

    unsafe impl NSObjectProtocol for PowerObserver {}
);

fn dispatch_power_state(app: &tauri::AppHandle) {
    for (label, window) in app.webview_windows() {
        if label == "settings" || crate::window::is_call_card_label(&label) {
            continue;
        }
        sync_power_state(&window);
    }
}

/// Push the power snapshot when this window has not yet had WebKit confirm
/// the current state, or while asleep so maintenance dark-wakes cannot leave a
/// newly started document unpaused. Steady awake watchdog pings become a no-op.
pub(crate) fn sync_power_state(window: &tauri::WebviewWindow) {
    let label = window.label();
    let initial = *POWER_STATE.lock().unwrap();
    if !sync_cache().lock().unwrap().needs_push(label, initial) {
        return;
    }
    let label = label.to_string();
    let _ = window.with_webview(move |webview| {
        let wk = webview.inner().cast::<AnyObject>();
        if wk.is_null() {
            return;
        }
        // Re-read on the main thread so power-state delivery is serialized
        // with AppKit's sleep/wake callbacks and cannot enqueue a stale
        // snapshot after display wake.
        let state = *POWER_STATE.lock().unwrap();
        let Some(generation) = sync_cache().lock().unwrap().check_push(&label, state) else {
            return;
        };
        let script = NSString::from_str(&format!(
            "(function(){{if(typeof window.__chatpaneHeartbeat!=='function')return false;window.dispatchEvent(new CustomEvent('chatpane:power-state',{{detail:{}}}));return true;}})()",
            serde_json::to_string(&state).expect("power state serialises")
        ));
        let handler: RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
            RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
                if !error.is_null() || result.is_null() {
                    return;
                }
                // SAFETY: WebKit supplies a live Objective-C object for `result`
                // on the main thread when `error` is null. Check `boolValue`
                // before messaging it so unexpected return types cannot throw.
                let acknowledged = unsafe {
                    let responds: bool = msg_send![result, respondsToSelector: sel!(boolValue)];
                    if responds {
                        let ok: bool = msg_send![result, boolValue];
                        ok
                    } else {
                        false
                    }
                };
                if acknowledged {
                    let current = *POWER_STATE.lock().unwrap();
                    sync_cache()
                        .lock()
                        .unwrap()
                        .record_pushed(&label, state, generation, current);
                }
            });
        // SAFETY: `with_webview` runs on the macOS main thread with a live
        // WKWebView. `-evaluateJavaScript:completionHandler:` copies the block
        // before returning, so dropping `handler` when this closure returns is
        // sound.
        unsafe {
            let _: () = msg_send![
                wk,
                evaluateJavaScript: &*script,
                completionHandler: &*handler
            ];
        }
    });
}

pub(crate) fn observe_document(label: &str, document_epoch_ms: u64) {
    sync_cache()
        .lock()
        .unwrap()
        .observe_document(label, document_epoch_ms);
}

pub(crate) fn forget_window(label: &str) {
    sync_cache().lock().unwrap().forget_window(label);
}

pub(crate) fn is_system_sleeping() -> bool {
    POWER_STATE.lock().unwrap().sleeping
}

pub(crate) fn resume_generation() -> u64 {
    POWER_STATE.lock().unwrap().resume_generation
}

/// Observe the system sleep boundary and the first display wake that follows.
///
/// `NSWorkspaceDidWakeNotification` also fires for maintenance dark-wakes, so
/// it is intentionally not used. `NSWorkspaceScreensDidWakeNotification` is
/// the user-visible wake boundary Chatpane needs.
pub(crate) fn observe_system_sleep(app: &tauri::AppHandle) {
    use objc2::AllocAnyThread;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSWorkspace, NSWorkspaceScreensDidWakeNotification, NSWorkspaceWillSleepNotification,
    };

    let observer = PowerObserver::alloc().set_ivars(PowerObserverIvars { app: app.clone() });
    let observer: Retained<PowerObserver> = unsafe { msg_send![super(observer), init] };
    let center = NSWorkspace::sharedWorkspace().notificationCenter();

    // SAFETY: both selectors are implemented above with the standard one-
    // notification argument, and the observer is kept alive for the process.
    unsafe {
        center.addObserver_selector_name_object(
            &observer,
            sel!(chatpaneWorkspaceWillSleep:),
            Some(NSWorkspaceWillSleepNotification),
            None,
        );
        center.addObserver_selector_name_object(
            &observer,
            sel!(chatpaneWorkspaceScreensDidWake:),
            Some(NSWorkspaceScreensDidWakeNotification),
            None,
        );
    }
    std::mem::forget(observer);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn awake(resume_generation: u64, last_resume_at_ms: Option<u64>) -> PowerState {
        PowerState {
            sleeping: false,
            resume_generation,
            last_resume_at_ms,
        }
    }

    #[test]
    fn awake_state_deduplicates_per_window_until_power_or_document_changes() {
        let mut cache = PowerSyncCache::default();
        let initial = awake(0, None);

        // Unacknowledged eval does not suppress retries.
        let generation = cache.check_push("main", initial).unwrap();
        assert!(cache.needs_push("main", initial));
        assert!(cache.check_push("main", initial).is_some());

        // Once WebKit confirms execution, steady awake pings become no-ops.
        cache.record_pushed("main", initial, generation, initial);
        assert!(!cache.needs_push("main", initial));
        assert_eq!(cache.check_push("main", initial), None);

        // Sibling window tracks its own state independently.
        let sibling_gen = cache.check_push("win-2", initial).unwrap();
        cache.record_pushed("win-2", initial, sibling_gen, initial);
        assert!(!cache.needs_push("win-2", initial));

        // Sleep always pushes so dark-wakes cannot leave a page unpaused.
        let sleeping = PowerState {
            sleeping: true,
            ..initial
        };
        let generation = cache.check_push("main", sleeping).unwrap();
        cache.record_pushed("main", sleeping, generation, sleeping);
        assert!(cache.needs_push("main", sleeping));
        assert!(cache.check_push("main", sleeping).is_some());

        // Wake increments resume_generation and pushes once.
        let woke = awake(1, Some(5_000));
        let generation = cache.check_push("main", woke).unwrap();
        cache.record_pushed("main", woke, generation, woke);
        assert!(!cache.needs_push("main", woke));
        let sibling_gen = cache.check_push("win-2", woke).unwrap();
        cache.record_pushed("win-2", woke, sibling_gen, woke);

        // Observing a document epoch invalidates ONLY that window, not siblings.
        assert!(cache.observe_document("main", 1_000));
        assert!(cache.needs_push("main", woke));
        assert!(!cache.needs_push("win-2", woke));

        let generation = cache.check_push("main", woke).unwrap();
        cache.record_pushed("main", woke, generation, woke);
        assert!(!cache.observe_document("main", 1_000));
        assert!(!cache.needs_push("main", woke));

        // Reload changes the document epoch for `main` only.
        assert!(cache.observe_document("main", 2_000));
        assert!(cache.needs_push("main", woke));
        assert!(!cache.needs_push("win-2", woke));
    }

    #[test]
    fn late_completions_cannot_mark_newer_documents_power_states_or_rebuilt_windows() {
        let mut cache = PowerSyncCache::default();
        let initial = awake(0, None);
        let woke = awake(1, Some(9_000));

        // Destroy + recreate with the same label allocates a fresh generation.
        let old_gen = cache.check_push("main", initial).unwrap();
        cache.forget_window("main");
        let rebuilt_gen = cache.check_push("main", initial).unwrap();
        assert_ne!(old_gen, rebuilt_gen);
        cache.record_pushed("main", initial, old_gen, initial);
        assert!(cache.needs_push("main", initial));

        // Reload invalidates an in-flight completion for the prior document.
        assert!(cache.observe_document("main", 1_234));
        cache.record_pushed("main", initial, rebuilt_gen, initial);
        assert!(cache.needs_push("main", initial));

        // A late completion for an older power state cannot mark the current
        // state pushed.
        let current_gen = cache.check_push("main", initial).unwrap();
        cache.record_pushed("main", initial, current_gen, woke);
        assert!(cache.needs_push("main", woke));
    }
}
