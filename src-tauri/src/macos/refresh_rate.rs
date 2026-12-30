//! macOS high-refresh-rate (ProMotion 120 Hz) control for WKWebView.
//!
//! WebKit caps `requestAnimationFrame` and page rendering updates near 60 FPS
//! by default (`PreferPageRenderingUpdatesNear60FPSEnabled = true`) to save
//! battery. While the Mac is on AC power and Low Power Mode is off, turn that
//! cap off on every Chatpane webview so scrolling and animations run at the
//! display's native refresh rate (e.g. 120 Hz ProMotion); turn the cap back on
//! live when switching to battery power or enabling Low Power Mode.

use std::ffi::c_void;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU8, Ordering};

use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
use objc2::{AllocAnyThread, class, msg_send, rc::Retained, sel};
use objc2_foundation::NSString;
use tauri::{Manager, WebviewWindow};

const FEATURE_KEY: &str = "PreferPageRenderingUpdatesNear60FPSEnabled";

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOPSCopyPowerSourcesInfo() -> *const c_void;
    fn IOPSGetProvidingPowerSourceType(snapshot: *const c_void) -> *const c_void;
    fn IOPSNotificationCreateRunLoopSource(
        callback: extern "C" fn(*mut c_void),
        context: *mut c_void,
    ) -> *const c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: *const c_void);
    fn CFRunLoopGetMain() -> *const c_void;
    fn CFRunLoopAddSource(rl: *const c_void, source: *const c_void, mode: *const c_void);
    static kCFRunLoopCommonModes: *const c_void;
}

/// 0 = unknown, 1 = capped at 60 Hz, 2 = high refresh enabled.
static LAST_LOGGED_MODE: AtomicU8 = AtomicU8::new(0);
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

/// Whether an IOKit power-source type string means the Mac is running on AC
/// power. Desktop Macs without a battery return no power-source type (`None` or
/// empty), which counts as AC power.
pub(crate) fn is_ac_power_source_type(source_type: Option<&str>) -> bool {
    match source_type.map(str::trim) {
        None | Some("") | Some("AC Power") => true,
        Some(_) => false,
    }
}

/// Enable native high-refresh rendering only when plugged into AC power and
/// macOS Low Power Mode is off.
pub(crate) fn should_prefer_high_refresh(on_ac_power: bool, low_power_mode: bool) -> bool {
    on_ac_power && !low_power_mode
}

fn is_on_ac_power() -> bool {
    // SAFETY: IOPSCopyPowerSourcesInfo returns a retained CFTypeRef (or null).
    // IOPSGetProvidingPowerSourceType returns a borrowed CFStringRef (toll-free
    // bridged to NSString) valid while `snapshot` is alive.
    unsafe {
        let snapshot = IOPSCopyPowerSourcesInfo();
        if snapshot.is_null() {
            return true;
        }
        let source_type = IOPSGetProvidingPowerSourceType(snapshot);
        let on_ac = if source_type.is_null() {
            is_ac_power_source_type(None)
        } else {
            let ns = &*(source_type as *const NSString);
            is_ac_power_source_type(Some(&ns.to_string()))
        };
        CFRelease(snapshot);
        on_ac
    }
}

fn is_low_power_mode_enabled() -> bool {
    // SAFETY: NSProcessInfo.processInfo.lowPowerModeEnabled is thread-safe and
    // available on macOS 12+ (Chatpane requires macOS 14+).
    unsafe {
        let info: *mut AnyObject = msg_send![class!(NSProcessInfo), processInfo];
        if info.is_null() {
            return false;
        }
        let responds: bool = msg_send![info, respondsToSelector: sel!(isLowPowerModeEnabled)];
        if !responds {
            return false;
        }
        let enabled: bool = msg_send![info, isLowPowerModeEnabled];
        enabled
    }
}

fn prefer_high_refresh_now() -> bool {
    should_prefer_high_refresh(is_on_ac_power(), is_low_power_mode_enabled())
}

fn log_mode_if_changed(high_refresh: bool) {
    let encoded = if high_refresh { 2 } else { 1 };
    if LAST_LOGGED_MODE.swap(encoded, Ordering::Relaxed) != encoded {
        if high_refresh {
            log::info!("WKWebView high-refresh rendering enabled (AC power)");
        } else {
            log::info!("WKWebView 60 Hz rendering cap enabled (battery or Low Power Mode)");
        }
    }
}

/// Apply the current power-based refresh-rate policy to one webview window.
pub(crate) fn apply(window: &WebviewWindow) {
    let high_refresh = prefer_high_refresh_now();
    apply_mode(window, high_refresh);
}

fn apply_mode(window: &WebviewWindow, high_refresh: bool) {
    let cap_60 = !high_refresh;
    let label = window.label().to_owned();
    if let Err(error) = window.with_webview(move |webview| {
        let wk = webview.inner().cast::<AnyObject>();
        if wk.is_null() {
            return;
        }
        // SAFETY: `with_webview` executes on the macOS main thread with a live
        // WKWebView. Private `_WKFeature` selectors are checked with
        // `respondsToSelector:` before invocation so an OS change fails soft.
        unsafe {
            let config: *mut AnyObject = msg_send![wk, configuration];
            if config.is_null() {
                return;
            }
            let prefs: *mut AnyObject = msg_send![config, preferences];
            if prefs.is_null() {
                return;
            }
            let can_set: bool = msg_send![prefs, respondsToSelector: sel!(_setEnabled:forFeature:)];
            if !can_set {
                return;
            }
            let prefs_class: *const AnyClass = msg_send![prefs, class];
            if prefs_class.is_null() {
                return;
            }
            let has_features: bool = msg_send![prefs_class, respondsToSelector: sel!(_features)];
            if !has_features {
                return;
            }
            let features: *mut AnyObject = msg_send![prefs_class, _features];
            if features.is_null() {
                return;
            }
            let count: usize = msg_send![features, count];
            for idx in 0..count {
                let feature: *mut AnyObject = msg_send![features, objectAtIndex: idx];
                if feature.is_null() {
                    continue;
                }
                let has_key: bool = msg_send![feature, respondsToSelector: sel!(key)];
                if !has_key {
                    continue;
                }
                let key: *const NSString = msg_send![feature, key];
                if key.is_null() || (&*key).to_string() != FEATURE_KEY {
                    continue;
                }
                let can_read: bool =
                    msg_send![prefs, respondsToSelector: sel!(_isEnabledForFeature:)];
                if can_read {
                    let current: bool = msg_send![prefs, _isEnabledForFeature: feature];
                    if current == cap_60 {
                        log_mode_if_changed(high_refresh);
                        return;
                    }
                }
                let _: () = msg_send![prefs, _setEnabled: cap_60, forFeature: feature];
                log_mode_if_changed(high_refresh);
                return;
            }
        }
    }) {
        log::debug!("failed to update WKWebView refresh-rate policy for {label}: {error}");
    }
}

fn reconcile_all_windows(app: &tauri::AppHandle) {
    let high_refresh = prefer_high_refresh_now();
    for (label, window) in app.webview_windows() {
        if crate::window::is_messenger_window_label(&label) || label == "settings" {
            apply_mode(&window, high_refresh);
        }
    }
}

extern "C" fn on_power_source_changed(_context: *mut c_void) {
    if let Some(app) = APP_HANDLE.get() {
        reconcile_all_windows(app);
    }
}

struct LowPowerObserverIvars {
    app: tauri::AppHandle,
}

objc2::define_class!(
    #[unsafe(super(objc2::runtime::NSObject))]
    #[ivars = LowPowerObserverIvars]
    struct LowPowerObserver;

    impl LowPowerObserver {
        #[unsafe(method(chatpanePowerStateDidChange:))]
        fn power_state_did_change(&self, _notification: &objc2_foundation::NSNotification) {
            use objc2::DefinedClass;
            reconcile_all_windows(&self.ivars().app);
        }
    }

    unsafe impl NSObjectProtocol for LowPowerObserver {}
);

/// Watch live AC/battery transitions and Low Power Mode toggles and update all
/// Chatpane webviews immediately. Called once on the main thread at startup.
pub(crate) fn observe_power_changes(app: &tauri::AppHandle) {
    if APP_HANDLE.set(app.clone()).is_err() {
        return;
    }

    // SAFETY: registers an IOKit power-source run-loop source on the main run
    // loop. `CFRunLoopAddSource` retains `source`, so we release our initial
    // ownership afterwards.
    unsafe {
        let source =
            IOPSNotificationCreateRunLoopSource(on_power_source_changed, std::ptr::null_mut());
        if !source.is_null() {
            CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
            CFRelease(source);
        } else {
            log::warn!("failed to create IOKit power-source run-loop source");
        }
    }

    let observer = LowPowerObserver::alloc().set_ivars(LowPowerObserverIvars { app: app.clone() });
    let observer: Retained<LowPowerObserver> = unsafe { msg_send![super(observer), init] };
    let name = NSString::from_str("NSProcessInfoPowerStateDidChangeNotification");
    // SAFETY: standard NSNotificationCenter registration; observer is kept
    // alive for the process lifetime.
    unsafe {
        let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
        if !center.is_null() {
            let _: () = msg_send![
                center,
                addObserver: &*observer,
                selector: sel!(chatpanePowerStateDidChange:),
                name: &*name,
                object: std::ptr::null::<AnyObject>()
            ];
        }
    }
    std::mem::forget(observer);

    reconcile_all_windows(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ac_power_source_classification() {
        assert!(is_ac_power_source_type(Some("AC Power")));
        assert!(is_ac_power_source_type(Some(" AC Power ")));
        assert!(is_ac_power_source_type(None));
        assert!(is_ac_power_source_type(Some("")));
        assert!(!is_ac_power_source_type(Some("Battery Power")));
        assert!(!is_ac_power_source_type(Some("UPS Power")));
    }

    #[test]
    fn high_refresh_requires_ac_power_without_low_power_mode() {
        assert!(should_prefer_high_refresh(true, false));
        assert!(!should_prefer_high_refresh(true, true));
        assert!(!should_prefer_high_refresh(false, false));
        assert!(!should_prefer_high_refresh(false, true));
    }
}
