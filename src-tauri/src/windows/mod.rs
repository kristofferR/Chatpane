//! Windows-native integration. Currently the toast-notification path (a raw
//! WinRT implementation that notify-rust's backend cannot cover: text input,
//! toast tag/group, and Action Center history removal). The module compiles on
//! any OS for `cfg(test)` so the pure helpers are unit-testable on CI; the WinRT
//! delivery inside is gated to `target_os = "windows"`.

pub(crate) mod toast;
pub(crate) mod webview2;

// The jump list is pure Win32 COM with no OS-independent helpers to test.
#[cfg(target_os = "windows")]
pub(crate) mod jumplist;
// Compiles for tests on any OS, for the rule that picks a shortcut's icon.
#[cfg(any(target_os = "windows", test))]
pub(crate) mod taskbar_icon;

/// Windows' build number (`HKLM\...\CurrentVersion\CurrentBuildNumber`), or
/// None if it can't be read.
#[cfg(target_os = "windows")]
pub(crate) fn build_number() -> Option<u32> {
    use windows_sys::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW};
    let subkey = wide("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion");
    let value = wide("CurrentBuildNumber");
    let mut buffer = [0u16; 32];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // SAFETY: RRF_RT_REG_SZ restricts the value type; RegGetValueW writes at most
    // `size` bytes into `buffer` and updates `size` with the byte count written.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 {
        return None;
    }
    let chars = (size as usize / 2).saturating_sub(1); // drop the trailing NUL
    String::from_utf16_lossy(&buffer[..chars.min(buffer.len())])
        .trim()
        .parse()
        .ok()
}

/// The user's short time format (`HKCU\Control Panel\International`,
/// `sShortTime`), such as "HH:mm" or "h:mm tt", or None if it can't be read.
#[cfg(target_os = "windows")]
pub(crate) fn short_time_format() -> Option<String> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_SZ, RegGetValueW};
    let subkey = wide("Control Panel\\International");
    let value = wide("sShortTime");
    let mut buffer = [0u16; 80];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // SAFETY: RRF_RT_REG_SZ restricts the value type; RegGetValueW writes at most
    // `size` bytes into `buffer` and updates `size` with the byte count written.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 {
        return None;
    }
    let chars = (size as usize / 2).saturating_sub(1); // drop the trailing NUL
    Some(String::from_utf16_lossy(&buffer[..chars.min(buffer.len())]))
}

/// The personalization key: light or dark, and transparency effects.
#[cfg(target_os = "windows")]
const PERSONALIZE: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

/// A DWORD from `HKCU\...\Themes\Personalize`, or None if it isn't there.
#[cfg(target_os = "windows")]
pub(crate) fn personalize_dword(name: &str) -> Option<u32> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
    let subkey = wide(PERSONALIZE);
    let value = wide(name);
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    // SAFETY: a fixed-size DWORD read into a stack u32; RRF_RT_REG_DWORD makes
    // RegGetValueW reject any other value type, and it writes at most `size`
    // bytes, updating `size` with what it wrote.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut data as *mut u32).cast(),
            &mut size,
        )
    };
    (status == 0).then_some(data) // ERROR_SUCCESS
}

#[cfg(any(target_os = "windows", test))]
type PersonalizeCallback = std::sync::Arc<dyn Fn() + Send + Sync>;

#[cfg(any(target_os = "windows", test))]
struct PersonalizeSubscribers {
    callbacks: Vec<PersonalizeCallback>,
    started: bool,
    armed: bool,
}

#[cfg(any(target_os = "windows", test))]
impl PersonalizeSubscribers {
    const fn new() -> Self {
        Self {
            callbacks: Vec::new(),
            started: false,
            armed: false,
        }
    }

    fn register(&mut self, callback: PersonalizeCallback) -> (bool, bool) {
        self.callbacks.push(callback);
        let should_start = !self.started;
        self.started = true;
        (should_start, self.armed)
    }

    fn snapshot_and_arm(&mut self) -> Vec<PersonalizeCallback> {
        self.armed = true;
        self.callbacks.clone()
    }

    /// Mark the watcher as gone, so the next subscriber starts a new one. The
    /// callbacks stay registered and the new watcher's first round calls them.
    fn reset(&mut self) {
        self.started = false;
        self.armed = false;
    }
}

#[cfg(target_os = "windows")]
static PERSONALIZE_SUBSCRIBERS: std::sync::Mutex<PersonalizeSubscribers> =
    std::sync::Mutex::new(PersonalizeSubscribers::new());

/// Call `changed` once the shared watch is on, and after each change in
/// `HKCU\...\Themes\Personalize`. All callers share one watcher thread. A
/// switch writes several values, so `changed` should read the state it needs
/// rather than count calls.
#[cfg(target_os = "windows")]
pub(crate) fn watch_personalize(changed: impl Fn() + Send + Sync + 'static) {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_NOTIFY, REG_NOTIFY_CHANGE_LAST_SET, RegCloseKey,
        RegNotifyChangeKeyValue, RegOpenKeyExW,
    };
    use windows_sys::Win32::System::Threading::{CreateEventW, INFINITE, WaitForSingleObject};

    let callback: PersonalizeCallback = std::sync::Arc::new(changed);
    let (should_start, already_armed) = PERSONALIZE_SUBSCRIBERS
        .lock()
        .unwrap()
        .register(std::sync::Arc::clone(&callback));
    if already_armed {
        // The shared watcher already armed its first watch before this
        // subscriber joined; catch up with any write since its initial read.
        callback();
    }
    if !should_start {
        return;
    }

    let spawned = std::thread::Builder::new()
        .name("personalize-watch".into())
        .spawn(move || {
            // Resets the shared state however this thread ends, including a
            // panic in a callback, so a later subscriber can restart it.
            struct ResetOnExit;
            impl Drop for ResetOnExit {
                fn drop(&mut self) {
                    PERSONALIZE_SUBSCRIBERS
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .reset();
                }
            }
            let _reset_on_exit = ResetOnExit;
            let subkey = wide(PERSONALIZE);
            let mut key: HKEY = std::ptr::null_mut();
            // SAFETY: opens a well-known HKCU subkey for notification only, and
            // an unnamed auto-reset event; both are closed on every exit path.
            let (status, event) = unsafe {
                (
                    RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_NOTIFY, &mut key),
                    CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()),
                )
            };
            if status == 0 && !event.is_null() {
                // SAFETY: the key and event opened above. Each notification is
                // one-shot, so every round arms it before subscribers read: the
                // first round rereads what callers read before the watch was
                // on, and a write from then on signals another round.
                let armed = || unsafe {
                    RegNotifyChangeKeyValue(key, 0, REG_NOTIFY_CHANGE_LAST_SET, event, 1)
                };
                let mut status = armed();
                while status == 0 {
                    let callbacks = PERSONALIZE_SUBSCRIBERS.lock().unwrap().snapshot_and_arm();
                    for callback in callbacks {
                        callback();
                    }
                    // SAFETY: a blocking wait on the event created above.
                    if unsafe { WaitForSingleObject(event, INFINITE) } != WAIT_OBJECT_0 {
                        break;
                    }
                    status = armed();
                }
                log::warn!("personalize-watch: stopped ({status})");
            } else {
                log::warn!("personalize-watch: could not watch the Personalize key ({status})");
            }
            // SAFETY: closes what was opened above; nothing uses them after.
            unsafe {
                if !key.is_null() {
                    RegCloseKey(key);
                }
                if !event.is_null() {
                    CloseHandle(event);
                }
            }
        });
    if let Err(error) = spawned {
        PERSONALIZE_SUBSCRIBERS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .reset();
        log::warn!("could not start personalize-watch: {error}");
    }
}

#[cfg(target_os = "windows")]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn personalize_subscribers_share_one_watcher_and_catch_up_after_arming() {
        let mut subscribers = PersonalizeSubscribers::new();
        let first_hits = Arc::new(AtomicUsize::new(0));
        let second_hits = Arc::new(AtomicUsize::new(0));

        let hits = Arc::clone(&first_hits);
        assert_eq!(
            subscribers.register(Arc::new(move || {
                hits.fetch_add(1, Ordering::Relaxed);
            })),
            (true, false)
        );
        // Second subscriber joining before the first arm shares the same
        // watcher without needing an immediate catch-up call.
        let hits = Arc::clone(&second_hits);
        assert_eq!(
            subscribers.register(Arc::new(move || {
                hits.fetch_add(1, Ordering::Relaxed);
            })),
            (false, false)
        );

        for cb in subscribers.snapshot_and_arm() {
            cb();
        }
        assert_eq!(first_hits.load(Ordering::Relaxed), 1);
        assert_eq!(second_hits.load(Ordering::Relaxed), 1);

        // A subscriber joining after the watcher armed does not start another
        // watcher, and is told to run a catch-up read.
        let third_hits = Arc::new(AtomicUsize::new(0));
        let hits = Arc::clone(&third_hits);
        assert_eq!(
            subscribers.register(Arc::new(move || {
                hits.fetch_add(1, Ordering::Relaxed);
            })),
            (false, true)
        );
        for cb in subscribers.snapshot_and_arm() {
            cb();
        }
        assert_eq!(first_hits.load(Ordering::Relaxed), 2);
        assert_eq!(second_hits.load(Ordering::Relaxed), 2);
        assert_eq!(third_hits.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn personalize_subscribers_restart_the_watcher_after_reset() {
        let mut subscribers = PersonalizeSubscribers::new();
        let first_hits = Arc::new(AtomicUsize::new(0));
        let hits = Arc::clone(&first_hits);
        assert_eq!(
            subscribers.register(Arc::new(move || {
                hits.fetch_add(1, Ordering::Relaxed);
            })),
            (true, false)
        );
        subscribers.snapshot_and_arm();

        // The watcher failed or exited: the next subscriber starts a new one
        // and waits for its first round instead of catching up on its own.
        subscribers.reset();
        let second_hits = Arc::new(AtomicUsize::new(0));
        let hits = Arc::clone(&second_hits);
        assert_eq!(
            subscribers.register(Arc::new(move || {
                hits.fetch_add(1, Ordering::Relaxed);
            })),
            (true, false)
        );

        // The new watcher's first round reaches the earlier subscriber too.
        for cb in subscribers.snapshot_and_arm() {
            cb();
        }
        assert_eq!(first_hits.load(Ordering::Relaxed), 1);
        assert_eq!(second_hits.load(Ordering::Relaxed), 1);
    }
}
