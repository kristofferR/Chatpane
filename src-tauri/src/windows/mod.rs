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

/// Call `changed` once the watch is on, and after each change in
/// `HKCU\...\Themes\Personalize`, from a thread of its own. A switch writes
/// several values, so `changed` should read the state it needs rather than
/// count calls.
#[cfg(target_os = "windows")]
pub(crate) fn watch_personalize(thread: &str, changed: impl Fn() + Send + 'static) {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_NOTIFY, REG_NOTIFY_CHANGE_LAST_SET, RegCloseKey,
        RegNotifyChangeKeyValue, RegOpenKeyExW,
    };
    use windows_sys::Win32::System::Threading::{CreateEventW, INFINITE, WaitForSingleObject};
    let name = thread.to_string();
    let spawned = std::thread::Builder::new()
        .name(thread.into())
        .spawn(move || {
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
                // one-shot, so every round arms it before `changed` reads: the
                // first round rereads what the caller read before the watch
                // was on, and a write from then on signals another round.
                let armed = || unsafe {
                    RegNotifyChangeKeyValue(key, 0, REG_NOTIFY_CHANGE_LAST_SET, event, 1)
                };
                let mut status = armed();
                while status == 0 {
                    changed();
                    // SAFETY: a blocking wait on the event created above.
                    if unsafe { WaitForSingleObject(event, INFINITE) } != WAIT_OBJECT_0 {
                        break;
                    }
                    status = armed();
                }
                log::warn!("{name}: stopped ({status})");
            } else {
                log::warn!("{name}: could not watch the Personalize key ({status})");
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
        log::warn!("could not start {thread}: {error}");
    }
}

#[cfg(target_os = "windows")]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}
