//! Block Facebook's pure telemetry sinks inside the engine (Settings → Block
//! Facebook telemetry).
//!
//! The page script (`inject/src/messenger/lib/telemetry.ts`) only sees the
//! page's own `fetch`, XHR and `sendBeacon`. Web workers, service workers,
//! cross-origin frames and `<img>` pixels go around it. Here the engine drops
//! the same requests: a WebKit content rule list on Linux and macOS, and a
//! WebView2 request filter answering 204 on Windows. The sink list mirrors
//! `TELEMETRY_BLOCK_RE` exactly; a test fails if the two drift apart.
//!
//! Never add broad rules: `/api/graphql`, `/ajax/bootloader-endpoint`,
//! `/ajax/bulk-route-definitions`, `/ajax/mercury/*`, `/ajax/dtsg*`, the MQTT
//! websockets and `rupload.facebook.com` carry Messenger itself.

use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(any(target_os = "linux", target_os = "macos"))]
use tauri::Manager;
use tauri::WebviewWindow;

/// The rule list's name in WebKit's filter stores.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) const RULE_LIST_ID: &str = "chatpane-telemetry";

/// What may follow a sink's path for it to match.
#[derive(Clone, Copy)]
enum End {
    /// A whole path segment: `(/|$)`.
    Segment,
    /// The whole path: `$`.
    Exact,
    /// Anything: the path is a prefix.
    Prefix,
}

struct Sink {
    path: &'static str,
    /// An optional `.php` suffix is allowed before the end.
    php: bool,
    end: End,
}

const SINKS: [Sink; 8] = [
    // Banzai batch logging, its short alias and its legacy path.
    sink("/ajax/bz", false, End::Segment),
    sink("/a/bz", false, End::Segment),
    sink("/ajax/bnzai", false, End::Segment),
    // Quick Metrics performance beacons.
    sink("/ajax/qm", true, End::Segment),
    // Legacy Scribe logging sink.
    sink("/common/scribe_endpoint", true, End::Exact),
    sink("/security/hsts-pixel.gif", false, End::Exact),
    // Meta Pixel.
    sink("/tr", false, End::Segment),
    // Browser JS-error reporting.
    sink("/ajax/error/", false, End::Prefix),
];

const fn sink(path: &'static str, php: bool, end: End) -> Sink {
    Sink { path, php, end }
}

/// Sites whose sinks are blocked, with any subdomain.
const SITES: [&str; 2] = ["facebook.com", "messenger.com"];
/// Every request to this host is telemetry.
const PIXEL_HOST: &str = "pixel.facebook.com";

/// Whether the engine blocks the sinks. Read by WebView2's request handler.
static ENABLED: AtomicBool = AtomicBool::new(true);

pub(crate) fn enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

#[cfg(any(target_os = "windows", test))]
impl Sink {
    fn matches(&self, path: &str) -> bool {
        let Some(mut rest) = path.strip_prefix(self.path) else {
            return false;
        };
        if self.php {
            rest = rest.strip_prefix(".php").unwrap_or(rest);
        }
        match self.end {
            End::Segment => rest.is_empty() || rest.starts_with('/'),
            End::Exact => rest.is_empty(),
            End::Prefix => true,
        }
    }
}

#[cfg(any(target_os = "windows", test))]
fn on_site(host: &str, site: &str) -> bool {
    host.strip_suffix(site)
        .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

/// Whether a request is a pure telemetry sink, as `isBlockedTelemetryUrl`
/// decides in the page. Unparsable URLs fail open.
#[cfg(any(target_os = "windows", test))]
pub(crate) fn is_blocked(url: &str) -> bool {
    let Ok(url) = url::Url::parse(url) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    if !SITES.iter().any(|site| on_site(host, site)) {
        return false;
    }
    host == PIXEL_HOST || SINKS.iter().any(|sink| sink.matches(url.path()))
}

/// The sinks as a WebKit content rule list (JSON). WebKit's `url-filter`
/// takes a regex subset without alternation, and `$` only at the very end,
/// so one rule per site, sink and ending.
#[cfg(any(target_os = "linux", target_os = "macos", test))]
pub(crate) fn webkit_rules() -> String {
    let host = |site: &str| {
        format!(
            "^https?://([^/]+\\.)?{}(:[0-9]+)?",
            site.replace('.', "\\.")
        )
    };
    let mut filters = vec![format!(
        "^https?://{}(:[0-9]+)?/",
        PIXEL_HOST.replace('.', "\\.")
    )];
    for site in SITES {
        for sink in &SINKS {
            let base = format!(
                "{}{}{}",
                host(site),
                sink.path.replace('.', "\\."),
                if sink.php { "(\\.php)?" } else { "" }
            );
            match sink.end {
                // Network URLs carry no fragment, but `#` costs nothing.
                End::Segment => {
                    filters.push(format!("{base}[/?#]"));
                    filters.push(format!("{base}$"));
                }
                End::Exact => {
                    filters.push(format!("{base}[?#]"));
                    filters.push(format!("{base}$"));
                }
                End::Prefix => filters.push(base),
            }
        }
    }
    let rules: Vec<_> = filters
        .into_iter()
        .map(|filter| {
            serde_json::json!({
                "trigger": { "url-filter": filter, "url-filter-is-case-sensitive": true },
                "action": { "type": "block" },
            })
        })
        .collect();
    serde_json::Value::Array(rules).to_string()
}

/// WebView2 request filters (wildcards) covering every sink. They are
/// broader than the sinks; the handler checks each request with
/// [`is_blocked`] and lets the rest through.
#[cfg(any(target_os = "windows", test))]
pub(crate) fn webview2_filters() -> Vec<String> {
    let mut filters = vec![format!("*://{PIXEL_HOST}/*")];
    for site in SITES {
        for sink in &SINKS {
            filters.push(format!("*{site}{}*", sink.path));
        }
    }
    filters
}

/// Initialize the process-wide flag from authoritative settings at startup,
/// before any Messenger window attaches.
pub(crate) fn init(enabled: bool) {
    ENABLED.store(enabled, Ordering::Release);
}

/// Hook a new Messenger window's engine up to the blocker, consuming the
/// current process-wide setting without overwriting it from a potentially
/// stale window-build snapshot.
pub(crate) fn attach(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    if CACHE_DIR.get().is_none()
        && let Ok(dir) = window.app_handle().path().app_cache_dir()
    {
        let _ = CACHE_DIR.set(dir.join("content-filters"));
    }
    #[cfg(target_os = "windows")]
    crate::windows::webview2::block_telemetry_requests(window);
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    apply(window);
}

/// Follow the setting in every open Messenger window.
pub(crate) fn set_enabled(app: &tauri::AppHandle, enabled: bool) {
    ENABLED.store(enabled, Ordering::Release);
    // WebView2's handler reads ENABLED on every request.
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    apply_all(app);
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let _ = app;
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn apply_all(app: &tauri::AppHandle) {
    for (label, window) in app.webview_windows() {
        if crate::window::is_messenger_window_label(&label) {
            apply(&window);
        }
    }
}

/// Add or remove the compiled rule list on one window's engine. The first
/// call compiles it; every Messenger window is updated once that finishes.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn apply(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let result = window.with_webview(move |webview| {
        let compiled = move || apply_all(&app);
        #[cfg(target_os = "linux")]
        linux::apply(
            &webview.inner(),
            CACHE_DIR.get().map(|dir| dir.as_path()),
            enabled(),
            compiled,
        );
        #[cfg(target_os = "macos")]
        crate::macos::content_blocker::apply(webview.controller().cast(), enabled(), compiled);
    });
    if let Err(error) = result {
        log::warn!("could not reach the webview to block telemetry: {error}");
    }
}

/// Where WebKitGTK keeps the compiled rule list; set before the first window.
#[cfg(target_os = "linux")]
static CACHE_DIR: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// WebKitGTK's `WebKitUserContentFilterStore`, which the safe bindings omit.
#[cfg(target_os = "linux")]
mod linux {
    use std::cell::RefCell;
    use std::ffi::CString;
    use std::path::Path;
    use std::ptr::NonNull;

    use webkit2gtk::ffi;
    use webkit2gtk::glib::translate::{FromGlibPtrFull, ToGlibPtr};
    use webkit2gtk::glib::{self, gobject_ffi};
    use webkit2gtk::{SettingsExt, UserContentManagerExt, WebViewExt};

    /// One owned reference to a compiled filter.
    struct Filter(NonNull<ffi::WebKitUserContentFilter>);

    impl Drop for Filter {
        fn drop(&mut self) {
            // SAFETY: we own one reference, from save_finish.
            unsafe { ffi::webkit_user_content_filter_unref(self.0.as_ptr()) }
        }
    }

    enum State {
        Idle,
        Compiling(Vec<Box<dyn Fn()>>),
        Ready(Filter),
        Failed,
    }

    thread_local! {
        // GTK's main thread only, like every WebKit call here.
        static STATE: RefCell<State> = const { RefCell::new(State::Idle) };
    }

    pub(super) fn apply(
        webview: &webkit2gtk::WebView,
        cache_dir: Option<&Path>,
        enabled: bool,
        compiled: impl Fn() + 'static,
    ) {
        // `<a ping>` reports clicks to Facebook; WebKit sends them by default.
        if let Some(settings) = WebViewExt::settings(webview) {
            settings.set_enable_hyperlink_auditing(!enabled);
        }
        let Some(manager) = webview.user_content_manager() else {
            return;
        };
        if !enabled {
            manager.remove_filter_by_id(super::RULE_LIST_ID);
            return;
        }
        let start = STATE.with_borrow_mut(|state| match state {
            State::Ready(filter) => {
                let manager: *mut ffi::WebKitUserContentManager = manager.to_glib_none().0;
                // SAFETY: both are live; WebKit takes its own reference, and
                // adding a filter with the same identifier replaces it.
                unsafe { ffi::webkit_user_content_manager_add_filter(manager, filter.0.as_ptr()) }
                false
            }
            State::Compiling(waiting) => {
                waiting.push(Box::new(compiled));
                false
            }
            State::Failed => false,
            State::Idle => {
                *state = State::Compiling(vec![Box::new(compiled)]);
                true
            }
        });
        // Outside the borrow: `saved` takes it again.
        if start && !cache_dir.is_some_and(compile) {
            STATE.set(State::Failed);
        }
    }

    /// Compile the rule list into the filter store, replacing any older copy.
    fn compile(dir: &Path) -> bool {
        let (Some(dir), Ok(id)) = (
            dir.to_str().and_then(|dir| CString::new(dir).ok()),
            CString::new(super::RULE_LIST_ID),
        ) else {
            return false;
        };
        let source = glib::Bytes::from_owned(super::webkit_rules().into_bytes());
        // SAFETY: the store is a new GObject; the task keeps it alive until
        // `saved` runs, which drops our reference. WebKit copies the source
        // and identifier before returning.
        unsafe {
            let store = ffi::webkit_user_content_filter_store_new(dir.as_ptr());
            if store.is_null() {
                return false;
            }
            ffi::webkit_user_content_filter_store_save(
                store,
                id.as_ptr(),
                source.to_glib_none().0,
                std::ptr::null_mut(),
                Some(saved),
                std::ptr::null_mut(),
            );
        }
        true
    }

    unsafe extern "C" fn saved(
        store: *mut gobject_ffi::GObject,
        result: *mut webkit2gtk::gio::ffi::GAsyncResult,
        _: glib::ffi::gpointer,
    ) {
        let mut error = std::ptr::null_mut();
        // SAFETY: WebKit calls back with the store and its own result; the
        // filter comes back with a reference we own.
        let filter = unsafe {
            let filter =
                ffi::webkit_user_content_filter_store_save_finish(store.cast(), result, &mut error);
            gobject_ffi::g_object_unref(store);
            filter
        };
        let next = match NonNull::new(filter) {
            Some(filter) => State::Ready(Filter(filter)),
            None => {
                // SAFETY: save_finish sets the error whenever it returns null.
                let error =
                    (!error.is_null()).then(|| unsafe { glib::Error::from_glib_full(error) });
                log::warn!("could not compile the telemetry block list: {error:?}");
                State::Failed
            }
        };
        let waiting = STATE.with_borrow_mut(|state| match std::mem::replace(state, next) {
            State::Compiling(waiting) => waiting,
            _ => Vec::new(),
        });
        for compiled in waiting {
            compiled();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BLOCKED: &[&str] = &[
        "https://www.facebook.com/ajax/bz",
        "https://www.facebook.com/ajax/bz?__a=1",
        "https://www.facebook.com/ajax/bz/batch",
        "https://www.facebook.com/a/bz?x=1",
        "https://web.facebook.com/ajax/bnzai",
        "https://www.facebook.com/ajax/qm/",
        "https://www.facebook.com/ajax/qm.php?x",
        "https://www.facebook.com/ajax/qm.php/x",
        "https://www.facebook.com/common/scribe_endpoint.php",
        "https://www.facebook.com/common/scribe_endpoint",
        "https://www.facebook.com/security/hsts-pixel.gif?c=3.2",
        "https://www.facebook.com/tr?id=1&ev=PageView",
        "https://www.facebook.com/tr/",
        "https://www.facebook.com/ajax/error/report?x=1",
        "https://facebook.com/ajax/bz",
        "https://www.messenger.com/ajax/bz",
        "https://messenger.com/ajax/qm/",
        "https://pixel.facebook.com/",
        "https://pixel.facebook.com/anything?x=1",
        "http://www.facebook.com/ajax/bz",
        "https://www.facebook.com:8443/ajax/bz",
    ];

    const ALLOWED: &[&str] = &[
        "https://www.facebook.com/api/graphql/",
        "https://www.facebook.com/api/graphql?doc_id=1",
        "https://www.facebook.com/ajax/bootloader-endpoint/?modules=x",
        "https://www.facebook.com/ajax/bulk-route-definitions/",
        "https://www.facebook.com/ajax/mercury/delivery_receipts.php",
        "https://www.facebook.com/ajax/dtsg/?__a=1",
        "https://rupload.facebook.com/messenger_image/1",
        "wss://edge-chat.facebook.com/chat",
        "wss://gateway.facebook.com/ws/realtime",
        "https://www.facebook.com/messages/t/1",
        "https://www.facebook.com/ajax/bzz",
        "https://www.facebook.com/ajax/bz.php",
        "https://www.facebook.com/a/bzip",
        "https://www.facebook.com/ajax/qmx",
        "https://www.facebook.com/ajax/qm.phpx",
        "https://www.facebook.com/common/scribe_endpoint/x",
        "https://www.facebook.com/security/hsts-pixel.gifx",
        "https://www.facebook.com/translations/",
        "https://www.facebook.com/tracking",
        "https://www.facebook.com/ajax/error",
        "https://www.facebook.com/x/ajax/bz",
        "https://www.facebook.com/AJAX/BZ",
        "https://static.xx.fbcdn.net/rsrc.php/v4/bz.js",
        "https://www.fbsbx.com/ajax/bz",
        "https://evilfacebook.com/ajax/bz",
        "https://facebook.com.evil.example/ajax/bz",
        "https://evil.example/?next=https://www.facebook.com/ajax/bz",
        "https://evil.example/ajax/bz#facebook.com/ajax/bz",
        "not a url",
    ];

    #[test]
    fn blocks_only_pure_telemetry_sinks() {
        for url in BLOCKED {
            assert!(is_blocked(url), "should block {url}");
        }
        for url in ALLOWED {
            assert!(!is_blocked(url), "must not block {url}");
        }
    }

    /// The WebKit rules, read as ordinary regexes, decide exactly as the
    /// matcher does. WebKit's dialect is a subset of the regex crate's.
    #[test]
    fn webkit_rules_agree_with_the_matcher() {
        let rules: serde_json::Value = serde_json::from_str(&webkit_rules()).unwrap();
        let filters: Vec<regex::Regex> = rules
            .as_array()
            .unwrap()
            .iter()
            .map(|rule| {
                assert_eq!(rule["action"]["type"], "block");
                assert_eq!(rule["trigger"]["url-filter-is-case-sensitive"], true);
                let filter = rule["trigger"]["url-filter"].as_str().unwrap();
                // Outside WebKit's dialect: alternation, braces, `$` mid-pattern.
                assert!(!filter.contains('|') && !filter.contains('{'), "{filter}");
                assert!(!filter.trim_end_matches('$').contains('$'), "{filter}");
                regex::Regex::new(filter).unwrap()
            })
            .collect();
        for url in BLOCKED.iter().chain(ALLOWED) {
            // WebKit sees canonical URLs; skip what the regex crate can't parse.
            let Ok(parsed) = url::Url::parse(url) else {
                continue;
            };
            let blocked = filters
                .iter()
                .any(|filter| filter.is_match(parsed.as_str()));
            assert_eq!(blocked, is_blocked(url), "{url}");
        }
    }

    #[test]
    fn webview2_filters_cover_every_blocked_url() {
        let wildcard = |pattern: &str| {
            let body = pattern
                .split('*')
                .map(regex::escape)
                .collect::<Vec<_>>()
                .join(".*");
            regex::Regex::new(&format!("^{body}$")).unwrap()
        };
        let filters: Vec<_> = webview2_filters().iter().map(|f| wildcard(f)).collect();
        // Facebook serves on default ports only; the filters skip others.
        for url in BLOCKED.iter().filter(|url| !url.contains(":8443")) {
            let url = url::Url::parse(url).unwrap();
            assert!(
                filters.iter().any(|filter| filter.is_match(url.as_str())),
                "{url}"
            );
        }
    }

    /// The page's list in telemetry.ts and this one name the same sinks.
    #[test]
    fn sinks_match_the_page_list() {
        let page = include_str!("../../inject/src/messenger/lib/telemetry.ts");
        let start = page.find("TELEMETRY_BLOCK_RE").unwrap();
        let list = &page[start..page[start..].find("].join").unwrap() + start];
        let page_sinks: Vec<&str> = list
            .lines()
            .filter_map(|line| line.trim().strip_prefix('"'))
            .filter_map(|line| line.split('"').next())
            .collect();
        let ours: Vec<String> = SINKS
            .iter()
            .map(|sink| {
                let path = sink.path.replace('.', "\\\\.");
                let php = if sink.php { "(\\\\.php)?" } else { "" };
                let end = match sink.end {
                    End::Segment => "(/|$)",
                    End::Exact => "$",
                    End::Prefix => "",
                };
                format!("^{path}{php}{end}")
            })
            .collect();
        assert_eq!(page_sinks, ours);
        assert!(page.contains(&format!("u.hostname === \"{PIXEL_HOST}\"")));
        assert!(page.contains("(facebook\\.com|messenger\\.com)$"));
    }
}
