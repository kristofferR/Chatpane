//! The global summon hotkey: registration/unregistration to match the Global
//! Hotkey setting, and the startup reconcile.
//!
//! `global-hotkey`'s manager is constructed lazily so the default disabled
//! state (and Wayland sessions served by the portal) never spawn its X11
//! polling thread or allocate native hotkey handles.

use crate::i18n::tf;
use crate::settings::{Settings, save_settings};
use crate::tray::toggle_main;
use global_hotkey::hotkey::{CMD_OR_CTRL, Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
#[cfg(target_os = "linux")]
use std::sync::Mutex;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "linux")]
use tauri::Manager;

/// The fixed global summon shortcut ("CmdOrCtrl" resolves to Cmd on macOS and
/// Ctrl on Windows/Linux). No recorder UI yet, so the combination isn't
/// configurable — see issue #52.
const SUMMON_SHORTCUT: &str = "CmdOrCtrl+Shift+M";

fn summon_hotkey() -> HotKey {
    HotKey::new(Some(CMD_OR_CTRL | Modifiers::SHIFT), Code::KeyM)
}

/// Whether the direct `global-hotkey` backend currently holds the summon
/// shortcut.
static NATIVE_REGISTERED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "linux")]
static STARTUP_RECONCILING: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "linux")]
fn sync_lock() -> &'static Mutex<()> {
    static SYNC_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    SYNC_LOCK.get_or_init(|| Mutex::new(()))
}

fn enable_error(error: impl std::fmt::Display) -> String {
    tf(
        "hotkey.error.enable",
        &[("shortcut", &SUMMON_SHORTCUT), ("error", &error)],
    )
}

fn disable_error(error: impl std::fmt::Display) -> String {
    tf(
        "hotkey.error.disable",
        &[("shortcut", &SUMMON_SHORTCUT), ("error", &error)],
    )
}

fn install_event_handler(app: &tauri::AppHandle, shortcut_id: u32) {
    static INSTALLED: OnceLock<()> = OnceLock::new();
    INSTALLED.get_or_init(|| {
        let app = app.clone();
        GlobalHotKeyEvent::set_event_handler(Some(move |event: GlobalHotKeyEvent| {
            if event.id != shortcut_id
                || event.state != HotKeyState::Pressed
                || !NATIVE_REGISTERED.load(Ordering::Acquire)
            {
                return;
            }
            #[cfg(target_os = "linux")]
            {
                let activation_app = app.clone();
                if let Err(error) = app.run_on_main_thread(move || toggle_main(&activation_app)) {
                    log::warn!("failed to dispatch Global Hotkey activation: {error}");
                }
            }
            #[cfg(not(target_os = "linux"))]
            {
                toggle_main(&app);
            }
        }));
    });
}

#[cfg(target_os = "linux")]
fn native_sync(app: &tauri::AppHandle, want: bool) -> Result<(), String> {
    static MANAGER: OnceLock<Mutex<Option<GlobalHotKeyManager>>> = OnceLock::new();
    let hotkey = summon_hotkey();
    let mut slot = MANAGER.get_or_init(|| Mutex::new(None)).lock().unwrap();
    if want {
        if slot.is_some() {
            return Ok(());
        }
        install_event_handler(app, hotkey.id());
        let manager = GlobalHotKeyManager::new().map_err(enable_error)?;
        // Dropping `manager` on register failure sends DropThread so the X11
        // polling thread exits instead of staying alive unused.
        manager.register(hotkey).map_err(enable_error)?;
        *slot = Some(manager);
        NATIVE_REGISTERED.store(true, Ordering::Release);
    } else if let Some(manager) = slot.as_ref() {
        manager.unregister(hotkey).map_err(disable_error)?;
        NATIVE_REGISTERED.store(false, Ordering::Release);
        // Dropping the manager shuts down its X11 polling thread.
        *slot = None;
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn on_main_thread(
    app: &tauri::AppHandle,
    f: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|error| error.to_string())?;
    rx.recv().map_err(|error| error.to_string())?
}

/// On macOS (Carbon HIToolbox) and Windows (a Win32 message-loop HWND),
/// `GlobalHotKeyManager` must be created, called, and dropped on the app's main
/// thread. Keeping it in a main-thread `thread_local!` guarantees that without
/// cross-thread locks or unsafe `Send`/`Sync` wrappers.
#[cfg(not(target_os = "linux"))]
fn native_sync(app: &tauri::AppHandle, want: bool) -> Result<(), String> {
    use std::cell::RefCell;

    thread_local! {
        static MANAGER: RefCell<Option<GlobalHotKeyManager>> = const { RefCell::new(None) };
    }

    let hotkey = summon_hotkey();
    if want {
        install_event_handler(app, hotkey.id());
    }
    let result = on_main_thread(app, move || {
        MANAGER.with(|slot| {
            let mut slot = slot.borrow_mut();
            if want {
                if slot.is_some() {
                    return Ok(());
                }
                let manager = GlobalHotKeyManager::new().map_err(|error| error.to_string())?;
                manager
                    .register(hotkey)
                    .map_err(|error| error.to_string())?;
                *slot = Some(manager);
                NATIVE_REGISTERED.store(true, Ordering::Release);
                Ok(())
            } else {
                let Some(manager) = slot.as_ref() else {
                    return Ok(());
                };
                manager
                    .unregister(hotkey)
                    .map_err(|error| error.to_string())?;
                NATIVE_REGISTERED.store(false, Ordering::Release);
                *slot = None;
                Ok(())
            }
        })
    });

    if want {
        result.map_err(enable_error)
    } else {
        result.map_err(disable_error)
    }
}

#[cfg(target_os = "linux")]
fn hotkey_is_active() -> bool {
    crate::hotkey_portal::is_active() || NATIVE_REGISTERED.load(Ordering::Acquire)
}

#[cfg(any(test, target_os = "linux"))]
fn combined_enable_error(portal: &str, plugin: &str) -> String {
    format!(
        "{portal}\n{}",
        tf("hotkey.error.fallback", &[("error", &plugin)])
    )
}

/// Register or unregister the global summon hotkey to match the setting.
///
/// On Linux this may block while the desktop shows a portal approval dialog,
/// so it must never run on the main thread.
pub(crate) fn sync_global_hotkey(app: &tauri::AppHandle, want: bool) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _sync_guard = sync_lock().lock().unwrap();
        if want {
            match crate::hotkey_portal::enable(app) {
                Ok(()) => {
                    // A previous portal failure may have left the fallback
                    // registered. Keep exactly one toggle source active.
                    if let Err(error) = native_sync(app, false) {
                        log::warn!("failed to clear fallback hotkey after portal enable: {error}");
                    }
                    Ok(())
                }
                Err(portal_error)
                    if portal_error.allows_fallback(std::env::var("DISPLAY").ok().as_deref()) =>
                {
                    native_sync(app, true).map_err(|native_error| {
                        combined_enable_error(&portal_error.to_string(), &native_error)
                    })
                }
                Err(portal_error) => Err(portal_error.to_string()),
            }
        } else {
            let portal_result = crate::hotkey_portal::disable();
            let plugin_result = native_sync(app, false);
            match (portal_result, plugin_result) {
                (Ok(()), Ok(())) => Ok(()),
                (Err(portal_error), Ok(())) => Err(portal_error),
                (Ok(()), Err(plugin_error)) => Err(plugin_error),
                (Err(portal_error), Err(plugin_error)) => {
                    Err(combined_enable_error(&portal_error, &plugin_error))
                }
            }
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        native_sync(app, want)
    }
}

/// Best-effort hotkey sync used outside the Settings save path. Store-time
/// changes call [`sync_global_hotkey`] directly so failures can be shown in UI.
pub(crate) fn apply_global_hotkey(app: &tauri::AppHandle, want: bool) {
    #[cfg(target_os = "linux")]
    {
        if STARTUP_RECONCILING.load(Ordering::Acquire) || hotkey_is_active() == want {
            return;
        }
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = sync_global_hotkey(&app, want) {
                log::warn!("{error}");
            }
        });
    }

    #[cfg(not(target_os = "linux"))]
    {
        if NATIVE_REGISTERED.load(Ordering::Acquire) == want {
            return;
        }
        if let Err(error) = sync_global_hotkey(app, want) {
            log::warn!("{error}");
        }
    }
}

/// On startup, a persisted enabled hotkey can become invalid because the
/// desktop session changed or another app claimed the fixed shortcut. Keep the
/// stored setting aligned with the actual registration state.
#[cfg(not(target_os = "linux"))]
pub(crate) fn reconcile_startup_global_hotkey(app: &tauri::AppHandle, s: &mut Settings) {
    if !s.global_hotkey {
        return;
    }
    if let Err(e) = sync_global_hotkey(app, true) {
        log::warn!("{e}");
        s.global_hotkey = false;
        if let Err(save_err) = save_settings(app, s) {
            log::error!("failed to save disabled Global Hotkey setting: {save_err}");
        }
    }
}

/// Linux portal approval can take two minutes. Reconcile it in a worker so
/// startup and window creation never wait on a desktop dialog.
#[cfg(target_os = "linux")]
pub(crate) fn reconcile_startup_global_hotkey(app: &tauri::AppHandle, s: &Settings) {
    if !s.global_hotkey {
        return;
    }
    STARTUP_RECONCILING.store(true, Ordering::Release);
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        struct ReconcileGuard;
        impl Drop for ReconcileGuard {
            fn drop(&mut self) {
                STARTUP_RECONCILING.store(false, Ordering::Release);
            }
        }
        let _guard = ReconcileGuard;
        if let Err(error) = sync_global_hotkey(&app, true) {
            log::warn!("{error}");
            let state = app.state::<crate::settings::AppState>();
            let snapshot = {
                let mut settings = state.settings.lock().unwrap();
                settings.global_hotkey = false;
                settings.clone()
            };
            if let Err(save_error) = save_settings(&app, &snapshot) {
                log::error!("failed to save disabled Global Hotkey setting: {save_error}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portal_and_plugin_errors_are_kept() {
        assert_eq!(
            combined_enable_error("portal unavailable", "shortcut already taken"),
            "portal unavailable\nFallback failed: shortcut already taken"
        );
    }

    #[test]
    fn summon_hotkey_matches_shortcut_string() {
        let parsed: HotKey = SUMMON_SHORTCUT.parse().unwrap();
        assert_eq!(summon_hotkey(), parsed);
    }
}
