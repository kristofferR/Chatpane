//! Whether the OS shows times on a 12- or a 24-hour clock. The webviews can't
//! tell: their `Intl` follows the language's region ("en-US" is 12-hour), not
//! `LC_TIME` on Linux, the 24-hour switch on macOS or Windows' short time
//! format. The page shows message times to themes on this clock
//! (`--chatpane-time`).

use std::sync::OnceLock;

/// `"h12"` or `"h23"`, as `Intl.DateTimeFormat` takes `hourCycle`, read once
/// per launch. None when the OS doesn't say, so the language's clock applies.
pub(crate) fn hour_cycle() -> Option<&'static str> {
    static CYCLE: OnceLock<Option<&'static str>> = OnceLock::new();
    *CYCLE.get_or_init(|| twelve_hour().map(|twelve| if twelve { "h12" } else { "h23" }))
}

/// Whether a `strftime` time format is 12-hour (`%I`, `%l`, `%r`) or 24-hour
/// (`%H`, `%k`, `%R`, `%T`), from its first hour field.
#[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
fn strftime_is_twelve_hour(format: &str) -> Option<bool> {
    let mut chars = format.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            continue;
        }
        // Flags, a width and the E/O modifiers come before the conversion.
        let conversion = chars
            .by_ref()
            .find(|c| !matches!(c, '-' | '_' | '0' | '^' | '#' | 'E' | 'O' | '1'..='9'));
        match conversion {
            Some('I' | 'l' | 'r') => return Some(true),
            Some('H' | 'k' | 'R' | 'T') => return Some(false),
            _ => {}
        }
    }
    None
}

/// Whether a CLDR or Windows time pattern is 12-hour (`h`, `K`) or 24-hour
/// (`H`, `k`), from its first hour field outside quoted text.
#[cfg_attr(
    not(any(target_os = "macos", target_os = "windows", test)),
    allow(dead_code)
)]
fn pattern_is_twelve_hour(pattern: &str) -> Option<bool> {
    let mut quoted = false;
    for c in pattern.chars() {
        match c {
            '\'' => quoted = !quoted,
            'h' | 'K' if !quoted => return Some(true),
            'H' | 'k' if !quoted => return Some(false),
            _ => {}
        }
    }
    None
}

/// `LC_TIME`'s clock: the locale `LC_ALL`, `LC_TIME` or `LANG` names, as
/// `date` and other programs read it. None for the C locale, which says
/// nothing about the user's choice.
#[cfg(target_os = "linux")]
fn twelve_hour() -> Option<bool> {
    let name = ["LC_ALL", "LC_TIME", "LANG"]
        .into_iter()
        .find_map(|key| std::env::var(key).ok().filter(|value| !value.is_empty()))?;
    if name == "C" || name == "POSIX" || name.starts_with("C.") {
        return None;
    }
    // SAFETY: newlocale with an empty name reads the environment into a new
    // locale object (null when the locale isn't installed); nl_langinfo_l
    // returns a NUL-terminated string owned by that object, copied out before
    // freelocale releases it. Nothing touches the process's global locale.
    unsafe {
        let locale = libc::newlocale(libc::LC_TIME_MASK, c"".as_ptr(), std::ptr::null_mut());
        if locale.is_null() {
            return None;
        }
        let format = libc::nl_langinfo_l(libc::T_FMT, locale);
        let format = (!format.is_null()).then(|| {
            std::ffi::CStr::from_ptr(format)
                .to_string_lossy()
                .into_owned()
        });
        libc::freelocale(locale);
        strftime_is_twelve_hour(&format?)
    }
}

/// The current locale's hour pattern, which carries System Settings' 24-hour
/// switch: "h a" on a 12-hour clock, "HH" on a 24-hour one.
#[cfg(target_os = "macos")]
fn twelve_hour() -> Option<bool> {
    use objc2_foundation::{NSDateFormatter, NSLocale, ns_string};
    let locale = NSLocale::currentLocale();
    let pattern =
        NSDateFormatter::dateFormatFromTemplate_options_locale(ns_string!("j"), 0, Some(&locale))?;
    pattern_is_twelve_hour(&pattern.to_string())
}

/// Windows' short time format (Settings → Time & language → Region), such as
/// "HH:mm" or "h:mm tt".
#[cfg(target_os = "windows")]
fn twelve_hour() -> Option<bool> {
    pattern_is_twelve_hour(&crate::windows::short_time_format()?)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn twelve_hour() -> Option<bool> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strftime_formats_tell_the_clock_by_their_hour_field() {
        // glibc's en_US, nb_NO, en_GB and a padded 12-hour one.
        assert_eq!(strftime_is_twelve_hour("%r"), Some(true));
        assert_eq!(strftime_is_twelve_hour("%H:%M:%S"), Some(false));
        assert_eq!(strftime_is_twelve_hour("%T"), Some(false));
        assert_eq!(strftime_is_twelve_hour("%-I.%M %p"), Some(true));
        assert_eq!(strftime_is_twelve_hour("%OH:%M"), Some(false));
        assert_eq!(strftime_is_twelve_hour("%%H %M"), None);
        assert_eq!(strftime_is_twelve_hour(""), None);
    }

    #[test]
    fn patterns_tell_the_clock_by_their_hour_field() {
        // CLDR's "j" skeleton as macOS resolves it, and Windows' short times.
        assert_eq!(pattern_is_twelve_hour("h a"), Some(true));
        assert_eq!(pattern_is_twelve_hour("a h"), Some(true));
        assert_eq!(pattern_is_twelve_hour("HH"), Some(false));
        assert_eq!(pattern_is_twelve_hour("h:mm tt"), Some(true));
        assert_eq!(pattern_is_twelve_hour("H.mm"), Some(false));
        assert_eq!(pattern_is_twelve_hour("'h' HH:mm"), Some(false));
        assert_eq!(pattern_is_twelve_hour("mm"), None);
    }
}
