//! Linux desktop integration.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};

use ashpd::desktop::settings::{ColorScheme, Settings as PortalSettings};
use futures_util::StreamExt;
use gtk::prelude::{Cast, ContainerExt, GtkSettingsExt, GtkWindowExt, WidgetExt, WidgetExtManual};
use tauri::Manager;
use webkit2gtk::{CacheModel, SettingsExt, WebContextExt, WebViewExt};

use crate::settings::AppState;

pub(crate) const DBUS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// A stalled bus handshake, subscription or write makes the transport unusable.
/// Surface the timeout as an I/O error so callers invalidate that generation.
pub(crate) async fn with_bus_timeout<T>(
    operation: impl Future<Output = zbus::Result<T>>,
) -> zbus::Result<T> {
    tokio::time::timeout(DBUS_TIMEOUT, operation)
        .await
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))?
}

/// A shared session-bus handle paired with a monotonic generation so a stale
/// transport failure can never evict a fresher connection even if a restarted
/// bus reassigns the same unique bus name.
#[derive(Clone)]
pub(crate) struct SessionConnection {
    pub(crate) generation: u64,
    pub(crate) connection: zbus::Connection,
}

static SESSION_BUS: OnceLock<tokio::sync::Mutex<Option<SessionConnection>>> = OnceLock::new();
static NEXT_SESSION_GENERATION: AtomicU64 = AtomicU64::new(1);

fn session_bus_slot() -> &'static tokio::sync::Mutex<Option<SessionConnection>> {
    SESSION_BUS.get_or_init(|| tokio::sync::Mutex::new(None))
}

/// Shared async session-bus connection for Linux notifications and the Unity
/// launcher badge. `internal_executor(false)` avoids spawning a dedicated
/// `zbus::Connection executor` OS thread by ticking the `async-io` executor on
/// Tauri's existing Tokio runtime (without enabling `zbus`'s `tokio` feature,
/// which would make `zbus::blocking::*` in Tauri plugins spawn a hidden
/// unbounded Tokio runtime).
pub(crate) async fn session_connection() -> zbus::Result<SessionConnection> {
    let mut slot = session_bus_slot().lock().await;
    if let Some(session) = slot.as_ref() {
        return Ok(session.clone());
    }
    let connection = with_bus_timeout(connect_session_bus()).await?;
    let generation = NEXT_SESSION_GENERATION.fetch_add(1, Ordering::Relaxed);
    let session = SessionConnection {
        generation,
        connection,
    };
    *slot = Some(session.clone());
    Ok(session)
}

async fn connect_session_bus() -> zbus::Result<zbus::Connection> {
    let connection = zbus::connection::Builder::session()?
        .internal_executor(false)
        .build()
        .await?;
    let executor = connection.executor().clone();
    tauri::async_runtime::spawn(async move {
        while !executor.is_empty() {
            executor.tick().await;
        }
    });
    Ok(connection)
}

/// Drop the cached session-bus connection after a transport error so the next
/// caller reconnects. Matches by monotonic generation so a stale failure
/// cannot evict a fresher connection opened after a bus restart.
pub(crate) async fn reset_session_connection(generation: u64) {
    let mut slot = session_bus_slot().lock().await;
    if slot
        .as_ref()
        .is_some_and(|current| current.generation == generation)
    {
        *slot = None;
    }
}

/// Whether a `zbus::Error` indicates the underlying D-Bus transport failed
/// rather than a peer method error (such as `ServiceUnknown` when no daemon
/// currently owns a well-known name).
pub(crate) fn is_dbus_transport_error(error: &zbus::Error) -> bool {
    match error {
        zbus::Error::InputOutput(_) | zbus::Error::Connection(_, _) | zbus::Error::Handshake(_) => {
            true
        }
        zbus::Error::FDO(fdo) => matches!(
            fdo.as_ref(),
            zbus::fdo::Error::ZBus(inner) if is_dbus_transport_error(inner)
        ),
        _ => false,
    }
}

/// Transfer the compositor-granted activation to GTK before
/// showing the window. GTK 3.24 forwards a real startup ID to
/// xdg-activation-v1 on Wayland and preserves its established X11 behavior.
pub(crate) fn apply_activation_token(window: &tauri::WebviewWindow, token: &str) {
    if token.is_empty() {
        return;
    }
    match window.gtk_window() {
        Ok(window) => window.set_startup_id(token),
        Err(error) => log::warn!("failed to apply window activation token: {error}"),
    }
}

/// GTK runs a menu item's shortcut only while its menu bar is on screen, so a
/// hidden menu bar (crate::title_bar::shows_menu) would take Ctrl+Q and the
/// rest with it. The bar lets them run regardless.
pub(crate) fn keep_menu_shortcuts(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(vbox) = target.default_vbox() else {
            return;
        };
        for bar in vbox
            .children()
            .into_iter()
            .filter_map(|child| child.downcast::<gtk::MenuBar>().ok())
        {
            bar.connect_can_activate_accel(|_, _| true);
        }
    });
}

/// Keep Messenger's HTTP cache while avoiding WebKitGTK's largest in-memory
/// cache policy and its back/forward page snapshots. The WebContext is shared,
/// so configure it as soon as the first Messenger webview is constructed.
pub(crate) fn configure_messenger_webview_memory(window: &tauri::WebviewWindow) {
    if let Err(error) = window.with_webview(|platform_webview| {
        let webview = platform_webview.inner();
        if let Some(context) = webview.context() {
            context.set_cache_model(CacheModel::DocumentBrowser);
        }
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_enable_page_cache(false);
        }
    }) {
        log::warn!("failed to configure Messenger WebKit memory policy: {error}");
    }
}

/// WebKitGTK ships WebRTC and camera/microphone capture switched off, so a
/// Messenger call could never connect.
pub(crate) fn enable_calls(window: &tauri::WebviewWindow) {
    if let Err(error) = window.with_webview(|platform_webview| {
        if let Some(settings) = WebViewExt::settings(&platform_webview.inner()) {
            settings.set_enable_media_stream(true);
            settings.set_enable_webrtc(true);
        }
    }) {
        log::warn!("failed to enable WebRTC for Messenger calls: {error}");
    }
}

const WEBKIT_CAP_60_FEATURE: &str = "PreferPageRenderingUpdatesNear60FPS";

struct WebKitFeatureApi {
    get_all_features: unsafe extern "C" fn() -> *mut std::ffi::c_void,
    list_get_length: unsafe extern "C" fn(*mut std::ffi::c_void) -> usize,
    list_get: unsafe extern "C" fn(*mut std::ffi::c_void, usize) -> *mut std::ffi::c_void,
    list_unref: unsafe extern "C" fn(*mut std::ffi::c_void),
    get_identifier: unsafe extern "C" fn(*mut std::ffi::c_void) -> *const std::ffi::c_char,
    get_feature_enabled: Option<
        unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void) -> std::ffi::c_int,
    >,
    set_feature_enabled:
        unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_void, std::ffi::c_int),
}

fn webkit_feature_api() -> Option<&'static WebKitFeatureApi> {
    static API: OnceLock<Option<WebKitFeatureApi>> = OnceLock::new();
    API.get_or_init(|| {
        unsafe fn sym(name: &std::ffi::CStr) -> *mut std::ffi::c_void {
            // SAFETY: RTLD_DEFAULT searches already-loaded shared objects (libwebkit2gtk).
            unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) }
        }
        // SAFETY: symbol signatures match WebKitGTK 2.42+ public C API (`WebKitFeatureList`
        // and `webkit_settings_set_feature_enabled`). Missing symbols on older WebKitGTK
        // releases simply return `None` and fail soft.
        unsafe {
            let get_all = sym(c"webkit_settings_get_all_features");
            let list_len = sym(c"webkit_feature_list_get_length");
            let list_get = sym(c"webkit_feature_list_get");
            let list_unref = sym(c"webkit_feature_list_unref");
            let get_id = sym(c"webkit_feature_get_identifier");
            let set_enabled = sym(c"webkit_settings_set_feature_enabled");
            if get_all.is_null()
                || list_len.is_null()
                || list_get.is_null()
                || list_unref.is_null()
                || get_id.is_null()
                || set_enabled.is_null()
            {
                log::info!("WebKitGTK feature API unavailable (< 2.42); keeping default frame cap");
                return None;
            }
            let get_enabled = sym(c"webkit_settings_get_feature_enabled");
            Some(WebKitFeatureApi {
                get_all_features: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn() -> *mut std::ffi::c_void,
                >(get_all),
                list_get_length: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn(*mut std::ffi::c_void) -> usize,
                >(list_len),
                list_get: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn(*mut std::ffi::c_void, usize) -> *mut std::ffi::c_void,
                >(list_get),
                list_unref: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn(*mut std::ffi::c_void),
                >(list_unref),
                get_identifier: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn(*mut std::ffi::c_void) -> *const std::ffi::c_char,
                >(get_id),
                get_feature_enabled: (!get_enabled.is_null()).then(|| {
                    std::mem::transmute::<
                        *mut std::ffi::c_void,
                        unsafe extern "C" fn(
                            *mut std::ffi::c_void,
                            *mut std::ffi::c_void,
                        ) -> std::ffi::c_int,
                    >(get_enabled)
                }),
                set_feature_enabled: std::mem::transmute::<
                    *mut std::ffi::c_void,
                    unsafe extern "C" fn(
                        *mut std::ffi::c_void,
                        *mut std::ffi::c_void,
                        std::ffi::c_int,
                    ),
                >(set_enabled),
            })
        }
    })
    .as_ref()
}

#[derive(Debug, Default)]
struct PowerSupplySnapshot {
    kind: String,
    scope: Option<String>,
    online: Option<bool>,
    status: Option<String>,
}

/// Determine whether the machine is on AC power from `/sys/class/power_supply`
/// entries. Peripheral device batteries (`scope == "Device"`, such as wireless
/// mice and keyboards) are ignored so desktops are not misclassified as running
/// on battery.
fn is_ac_power_from_supplies(supplies: &[PowerSupplySnapshot]) -> bool {
    let mut has_system_battery = false;
    let mut has_charging_battery = false;
    let mut has_discharging_battery = false;
    let mut has_idle_battery = false;

    for supply in supplies {
        if supply
            .scope
            .as_deref()
            .is_some_and(|scope| scope.eq_ignore_ascii_case("Device"))
        {
            continue;
        }
        if (supply.kind.eq_ignore_ascii_case("Mains") || supply.kind.eq_ignore_ascii_case("USB"))
            && supply.online == Some(true)
        {
            return true;
        }
        if supply.kind.eq_ignore_ascii_case("Battery") {
            has_system_battery = true;
            if let Some(status) = supply.status.as_deref() {
                if status.eq_ignore_ascii_case("Charging") {
                    has_charging_battery = true;
                } else if status.eq_ignore_ascii_case("Discharging") {
                    has_discharging_battery = true;
                } else if status.eq_ignore_ascii_case("Full")
                    || status.eq_ignore_ascii_case("Not charging")
                {
                    has_idle_battery = true;
                }
            }
        }
    }

    !has_system_battery || has_charging_battery || (!has_discharging_battery && has_idle_battery)
}

fn read_sysfs_ac_power() -> bool {
    let Ok(entries) = std::fs::read_dir("/sys/class/power_supply") else {
        return true;
    };
    let mut supplies = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let read_trimmed = |file: &str| {
            std::fs::read_to_string(path.join(file))
                .ok()
                .map(|raw| raw.trim().to_string())
                .filter(|s| !s.is_empty())
        };
        let Some(kind) = read_trimmed("type") else {
            continue;
        };
        let scope = read_trimmed("scope");
        let online = read_trimmed("online").and_then(|value| match value.as_str() {
            "1" => Some(true),
            "0" => Some(false),
            _ => None,
        });
        let status = read_trimmed("status");
        supplies.push(PowerSupplySnapshot {
            kind,
            scope,
            online,
            status,
        });
    }
    is_ac_power_from_supplies(&supplies)
}

/// Cached live UPower `OnBattery` state (true = on AC power).
static UPOWER_ON_AC: CachedPreference = CachedPreference::new();
/// 0 = unknown, 1 = capped at 60 Hz, 2 = high refresh enabled.
static LAST_LOGGED_REFRESH_MODE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

fn prefer_high_refresh_rate() -> bool {
    UPOWER_ON_AC.get_or_read(read_sysfs_ac_power)
}

fn log_refresh_mode_if_changed(high_refresh: bool) {
    let encoded = if high_refresh { 2 } else { 1 };
    if LAST_LOGGED_REFRESH_MODE.swap(encoded, Ordering::Relaxed) != encoded {
        if high_refresh {
            log::info!("WebKitGTK high-refresh rendering enabled (AC power)");
        } else {
            log::info!("WebKitGTK 60 Hz rendering cap enabled (battery)");
        }
    }
}

/// WebKitGTK caps page rendering updates near 60 FPS by default
/// (`PreferPageRenderingUpdatesNear60FPS = true`). Disable that cap while on
/// AC power so scrolling and animations run at the display's native refresh
/// rate (120–240 Hz+); re-enable it on battery.
pub(crate) fn apply_refresh_rate(window: &tauri::WebviewWindow) {
    apply_refresh_rate_mode(window, prefer_high_refresh_rate());
}

fn apply_refresh_rate_mode(window: &tauri::WebviewWindow, high_refresh: bool) {
    let Some(api) = webkit_feature_api() else {
        return;
    };
    let cap_60 = !high_refresh;
    let label = window.label().to_owned();
    if let Err(error) = window.with_webview(move |platform_webview| {
        use gtk::glib::translate::ToGlibPtr;
        let Some(settings) = WebViewExt::settings(&platform_webview.inner()) else {
            return;
        };
        let settings_ptr =
            ToGlibPtr::<*mut webkit2gtk::ffi::WebKitSettings>::to_glib_none(&settings)
                .0
                .cast::<std::ffi::c_void>();
        if settings_ptr.is_null() {
            return;
        }
        // SAFETY: runs on the GTK main thread with a live WebKitSettings pointer
        // and validated WebKitGTK 2.42+ feature-list C entry points.
        unsafe {
            let list = (api.get_all_features)();
            if list.is_null() {
                return;
            }
            let len = (api.list_get_length)(list);
            for idx in 0..len {
                let feature = (api.list_get)(list, idx);
                if feature.is_null() {
                    continue;
                }
                let id_ptr = (api.get_identifier)(feature);
                if id_ptr.is_null() {
                    continue;
                }
                let Ok(id) = std::ffi::CStr::from_ptr(id_ptr).to_str() else {
                    continue;
                };
                if id != WEBKIT_CAP_60_FEATURE {
                    continue;
                }
                let want = std::ffi::c_int::from(cap_60);
                if let Some(get_enabled) = api.get_feature_enabled
                    && get_enabled(settings_ptr, feature) == want
                {
                    log_refresh_mode_if_changed(high_refresh);
                    break;
                }
                (api.set_feature_enabled)(settings_ptr, feature, want);
                log_refresh_mode_if_changed(high_refresh);
                break;
            }
            (api.list_unref)(list);
        }
    }) {
        log::debug!("failed to update WebKitGTK refresh-rate policy for {label}: {error}");
    }
}

fn apply_refresh_rate_to_all(app: &tauri::AppHandle, high_refresh: bool) {
    for (label, window) in app.webview_windows() {
        if crate::window::is_messenger_window_label(&label) || label == "settings" {
            apply_refresh_rate_mode(&window, high_refresh);
        }
    }
}

fn apply_upower_ac_state(app: &tauri::AppHandle, on_ac: bool) {
    UPOWER_ON_AC.store(on_ac);
    apply_refresh_rate_to_all(app, on_ac);
}

async fn watch_upower_battery_state(app: tauri::AppHandle) {
    let mut last_error = None;
    loop {
        let result = async {
            let connection = with_bus_timeout(async {
                let connection = zbus::connection::Builder::system()?
                    .internal_executor(false)
                    .build()
                    .await?;
                let executor = connection.executor().clone();
                tauri::async_runtime::spawn(async move {
                    while !executor.is_empty() {
                        executor.tick().await;
                    }
                });
                Ok(connection)
            })
            .await?;

            let proxy = with_bus_timeout(zbus::Proxy::new(
                &connection,
                "org.freedesktop.UPower",
                "/org/freedesktop/UPower",
                "org.freedesktop.UPower",
            ))
            .await?;

            let mut owners = with_bus_timeout(proxy.receive_owner_changed()).await?;
            let mut changes = proxy
                .receive_property_changed::<bool>("OnBattery")
                .await
                .take_until(owners.next());

            let on_battery: bool = with_bus_timeout(proxy.get_property("OnBattery")).await?;
            apply_upower_ac_state(&app, !on_battery);

            while let Some(change) = changes.next().await {
                if let Ok(on_battery) = change.get().await {
                    apply_upower_ac_state(&app, !on_battery);
                }
            }
            let owner_changed = changes.take_result().flatten().is_some();
            Ok::<_, zbus::Error>(owner_changed)
        }
        .await;

        UPOWER_ON_AC.clear();
        match result {
            Ok(true) => continue,
            Ok(false) => {
                last_error = None;
                log::warn!("UPower battery watcher stream ended; reconnecting");
                apply_refresh_rate_to_all(&app, read_sysfs_ac_power());
            }
            Err(error) => {
                let message = error.to_string();
                if should_log_portal_error(last_error.as_deref(), &message) {
                    log::debug!("UPower battery watcher unavailable: {message}");
                    last_error = Some(message);
                }
                // Keep open windows in sync with sysfs AC state while UPower is unavailable.
                apply_refresh_rate_to_all(&app, read_sysfs_ac_power());
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
    }
}

/// Follow UPower's `OnBattery` property so high-refresh rendering toggles live
/// when plugging or unplugging AC power on laptops.
pub(crate) fn observe_power_changes(app: &tauri::AppHandle) {
    tauri::async_runtime::spawn(watch_upower_battery_state(app.clone()));
}

/// A page's `window.close()` makes wry destroy only the WebKitGTK view, which
/// leaves an empty window behind. Close the window when its view goes, as
/// when a call window's call ends. (wry's `close` handler disconnects any
/// later `close` handler as it destroys the view, so listen for `destroy`.)
pub(crate) fn close_on_page_request(window: &tauri::WebviewWindow) {
    let target = window.clone();
    if let Err(error) = window.with_webview(move |platform_webview| {
        platform_webview.inner().connect_destroy(move |_| {
            let _ = target.close();
        });
    }) {
        log::warn!("failed to let a page close its window: {error}");
    }
}

/// Native evidence for a live DOM with stalled frame delivery. No pixels,
/// page content, URLs, error messages, or account identifiers are logged.
pub(crate) fn log_messenger_webview_state(window: &tauri::WebviewWindow) {
    let label = window.label().to_owned();
    if let Err(error) = window.with_webview(move |platform_webview| {
        let view = platform_webview.inner();
        log::warn!(
            "webview {label} GTK state: mapped={} visible={} drawable={} realized={} size={}x{} scale={} frame_counter={:?} responsive={} loading={} progress={:.2} acceleration={:?}",
            view.is_mapped(),
            view.is_visible(),
            view.is_drawable(),
            view.is_realized(),
            view.allocated_width(),
            view.allocated_height(),
            view.scale_factor(),
            view.frame_clock().map(|clock| clock.frame_counter()),
            view.is_web_process_responsive(),
            view.is_loading(),
            view.estimated_load_progress(),
            WebViewExt::settings(&view).map(|settings| settings.hardware_acceleration_policy()),
        );
    }) {
        log::warn!("failed to capture native webview state: {error}");
    }
}

pub(crate) fn install_webview_diagnostics(window: &tauri::WebviewWindow) {
    let label = window.label().to_owned();
    if let Err(error) = window.with_webview(move |platform_webview| {
        let view = platform_webview.inner();
        let failed_label = label.clone();
        view.connect_load_failed(move |_, phase, _, error| {
            // GLib error messages can contain full URLs. Record only the
            // domain and known error enums, and preserve WebKit's handler.
            log::warn!(
                "webview {failed_label} load failed: phase={phase:?} domain={} network={:?} policy={:?}",
                error.domain().as_str(),
                error.kind::<webkit2gtk::NetworkError>(),
                error.kind::<webkit2gtk::PolicyError>(),
            );
            false
        });
        let tls_label = label.clone();
        view.connect_load_failed_with_tls_errors(move |_, _, _, errors| {
            log::warn!("webview {tls_label} TLS load failed: flags={errors:?}");
            false
        });
        let terminated_label = label.clone();
        view.connect_web_process_terminated(move |_, reason| {
            // Chatpane ends a process itself before a rebuild or a close.
            let level = if reason == webkit2gtk::WebProcessTerminationReason::TerminatedByApi {
                log::Level::Info
            } else {
                log::Level::Warn
            };
            log::log!(level, "webview {terminated_label} web process terminated: reason={reason:?}");
        });
        let responsive_label = label.clone();
        view.connect_is_web_process_responsive_notify(move |view| {
            log::warn!(
                "webview {responsive_label} process responsiveness changed: responsive={}",
                view.is_web_process_responsive()
            );
        });
        if cfg!(debug_assertions) {
            log::info!(
                "webview {label} renderer configuration: dmabuf_disabled={} compositing_disabled={}",
                std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").as_deref() == Ok("1"),
                std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").as_deref() == Ok("1"),
            );
            let mapped_label = label.clone();
            view.connect_map(move |_| {
                log::info!("webview {mapped_label} GTK mapped");
            });
            let unmapped_label = label.clone();
            view.connect_unmap(move |_| {
                log::info!("webview {unmapped_label} GTK unmapped");
            });
            view.connect_load_changed(move |view, phase| {
                log::info!(
                    "webview {label} load phase={phase:?} loading={} progress={:.2}",
                    view.is_loading(),
                    view.estimated_load_progress(),
                );
            });
        }
    }) {
        log::warn!("failed to install native webview diagnostics: {error}");
    }
}

/// Best-effort "is this session a tiling window manager?". Nothing in X11 or
/// Wayland lets a client ask, so match the session's advertised desktop
/// identifiers against the well-known tilers. Under one, a window counts as
/// tiled until the compositor says otherwise (crate::linux_tiling).
pub(crate) fn is_tiling_wm() -> bool {
    static TILING: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *TILING.get_or_init(|| {
        [
            "XDG_CURRENT_DESKTOP",
            "XDG_SESSION_DESKTOP",
            "DESKTOP_SESSION",
        ]
        .iter()
        .filter_map(|var| std::env::var(var).ok())
        .any(|value| is_tiling_desktop(&value))
    })
}

/// True when a desktop identifier (possibly colon-separated, as in
/// XDG_CURRENT_DESKTOP) names a window manager that tiles by default.
fn is_tiling_desktop(value: &str) -> bool {
    const TILERS: &[&str] = &[
        "hyprland",
        "sway",
        "swayfx",
        "i3",
        "i3wm",
        "river",
        "niri",
        "bspwm",
        "dwm",
        "dwl",
        "qtile",
        "awesome",
        "xmonad",
        "herbstluftwm",
        "leftwm",
        "spectrwm",
        "wmii",
        "ratpoison",
        "stumpwm",
    ];
    value
        .split(':')
        .map(|segment| segment.trim().to_ascii_lowercase())
        .any(|segment| TILERS.contains(&segment.as_str()))
}

fn theme_for_color_scheme(scheme: ColorScheme) -> Option<tauri::Theme> {
    match scheme {
        ColorScheme::PreferDark => Some(tauri::Theme::Dark),
        ColorScheme::PreferLight => Some(tauri::Theme::Light),
        ColorScheme::NoPreference => None,
    }
}

fn background_for_color_scheme(scheme: ColorScheme) -> Option<tauri::webview::Color> {
    match scheme {
        ColorScheme::PreferDark => Some(tauri::webview::Color(24, 25, 26, 255)),
        ColorScheme::PreferLight => Some(tauri::webview::Color(255, 255, 255, 255)),
        ColorScheme::NoPreference => None,
    }
}

fn should_log_portal_error(last_error: Option<&str>, message: &str) -> bool {
    last_error != Some(message)
}

fn apply_portal_color_scheme(app: &tauri::AppHandle, scheme: ColorScheme) {
    let state = app.state::<AppState>();
    let dark_panel = matches!(scheme, ColorScheme::PreferDark);
    // Before anything below reads `window::is_dark`.
    SYSTEM_DARK.store(dark_panel);
    state
        .linux_panel_dark
        .store(dark_panel, std::sync::atomic::Ordering::Release);
    if let Some(tray) = state.tray.lock().unwrap().as_ref() {
        let _ = tray.set_symbolic_dark(dark_panel);
    }

    let follows_system =
        state.settings.lock().unwrap().theme == crate::settings::ThemeChoice::System;
    if !follows_system {
        return;
    }

    let theme = theme_for_color_scheme(scheme);
    let background = background_for_color_scheme(scheme);
    for (label, window) in app.webview_windows() {
        // Re-applying an explicit resolved theme makes WebKitGTK update both
        // native chrome and `prefers-color-scheme` in the page immediately.
        let _ = window.set_theme(theme);
        // `NoPreference` means the desktop has not forced light or dark. Clear
        // any previously forced backdrop and let Tauri/WebKitGTK follow the
        // system along with `set_theme(None)`. A translucent window stays clear.
        if !crate::backdrop::is_active(&label) {
            let _ = window.set_background_color(background);
        }
        // The base under a translucent page follows the mode even when the
        // effect itself stays the same, which `backdrop::sync` leaves alone.
        if crate::window::is_messenger_window_label(&label) {
            crate::backdrop::set_tint(&window, dark_panel);
        }
    }
    crate::app_icon::apply_app_icon_from_state(app);
    // A theme limited to light or dark is translucent only in its mode.
    crate::backdrop::sync(app);
}

async fn watch_portal_color_scheme(app: tauri::AppHandle) {
    let mut last_error = None;
    loop {
        let result = async {
            let portal = PortalSettings::new().await?;
            // Subscribe before reading the initial value so a desktop change
            // during startup cannot slip between the read and the stream.
            // zbus follows a replacement portal without ending the signal
            // stream. Its new owner need not announce the current scheme.
            let mut owners = portal.receive_owner_changed().await?;
            let mut changes = portal
                .receive_color_scheme_changed()
                .await?
                .take_until(owners.next());
            let current = portal.color_scheme().await?;
            apply_portal_color_scheme(&app, current);

            while let Some(scheme) = changes.next().await {
                apply_portal_color_scheme(&app, scheme);
            }
            let owner_changed = changes.take_result().flatten().is_some();
            Ok::<_, ashpd::Error>(owner_changed)
        }
        .await;

        SYSTEM_DARK.clear();
        match result {
            Ok(true) => continue, // Subscribe and read the replacement immediately.
            Ok(false) => {
                last_error = None;
                log::warn!("desktop color-scheme portal stream ended; reconnecting");
            }
            Err(error) => {
                // Some minimal Linux sessions have no portal. Keep Chatpane
                // running and retry in case the desktop service starts later,
                // but do not write the same warning to disk every 30 seconds.
                let message = error.to_string();
                if should_log_portal_error(last_error.as_deref(), &message) {
                    log::warn!("desktop color-scheme portal unavailable: {message}");
                    last_error = Some(message);
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
    }
}

/// Follow `org.freedesktop.appearance color-scheme` while Theme = System.
pub(crate) fn observe_system_theme_changes(app: &tauri::AppHandle) {
    tauri::async_runtime::spawn(watch_portal_color_scheme(app.clone()));
}

/// Return freed heap memory to the system. glibc keeps what large one-off
/// jobs (a font scan, an export) freed, so it would count against Chatpane's
/// memory for the rest of the session.
pub(crate) fn trim_heap() {
    // SAFETY: malloc_trim only releases memory malloc no longer uses.
    #[cfg(target_env = "gnu")]
    unsafe {
        libc::malloc_trim(0);
    }
}

/// Only the subscribed portal watcher can keep the preference current.
struct CachedPreference(std::sync::atomic::AtomicU8);

impl CachedPreference {
    const UNKNOWN: u8 = 0;
    const LIGHT: u8 = 1;
    const DARK: u8 = 2;

    const fn new() -> Self {
        Self(std::sync::atomic::AtomicU8::new(Self::UNKNOWN))
    }

    fn encode(dark: bool) -> u8 {
        if dark { Self::DARK } else { Self::LIGHT }
    }

    fn get(&self) -> Option<bool> {
        match self.0.load(std::sync::atomic::Ordering::Acquire) {
            Self::UNKNOWN => None,
            value => Some(value == Self::DARK),
        }
    }

    /// A change reported by the portal watcher always wins.
    fn store(&self, dark: bool) {
        self.0
            .store(Self::encode(dark), std::sync::atomic::Ordering::Release);
    }

    fn clear(&self) {
        self.0
            .store(Self::UNKNOWN, std::sync::atomic::Ordering::Release);
    }

    fn get_or_read(&self, read: impl FnOnce() -> bool) -> bool {
        if let Some(dark) = self.get() {
            return dark;
        }
        // A watcher update during the read wins. Never cache a one-off
        // result, including the light fallback after a portal error.
        let dark = read();
        self.get().unwrap_or(dark)
    }
}

static SYSTEM_DARK: CachedPreference = CachedPreference::new();

/// `org.freedesktop.appearance color-scheme`, used by `window::is_dark` while
/// Theme = System. This is what `dark-light` did on Linux, minus the wrapper
/// (and its second ashpd version). While the watcher is connected, window
/// creation and `apply_settings` no longer block the main thread on D-Bus.
pub(crate) fn system_prefers_dark() -> bool {
    SYSTEM_DARK.get_or_read(read_system_preference)
}

/// Before the watcher starts or while it reconnects, ask the portal directly.
/// Fall back to light on error or timeout.
fn read_system_preference() -> bool {
    use futures_util::future::{Either, select};

    let read = std::pin::pin!(async { PortalSettings::new().await?.color_scheme().await });
    let timeout = std::pin::pin!(async_io::Timer::after(std::time::Duration::from_secs(2)));
    async_io::block_on(async {
        match select(read, timeout).await {
            Either::Left((Ok(scheme), _)) => matches!(scheme, ColorScheme::PreferDark),
            _ => false,
        }
    })
}

/// The light variant of a GTK theme name: "Adwaita-dark" is "Adwaita".
fn light_theme_name(name: &str) -> Option<&str> {
    let cut = name.len().checked_sub("-dark".len())?;
    name.get(cut..)
        .filter(|suffix| suffix.eq_ignore_ascii_case("-dark"))
        .and_then(|_| name.get(..cut))
        .filter(|base| !base.is_empty())
}

thread_local! {
    /// The desktop's GTK theme name while Chatpane has swapped it for its
    /// light variant; `None` when the desktop's own name is in place.
    static SWAPPED_GTK_THEME: std::cell::RefCell<Option<String>> =
        const { std::cell::RefCell::new(None) };
}

/// WebKitGTK reports `prefers-color-scheme: dark` whenever the GTK theme name
/// ends in "-dark" (as `Adwaita-dark` from a dark desktop does), whatever
/// `gtk-application-prefer-dark-theme` says, so Theme = Light left Messenger
/// dark (Ref #406). Use the theme's light variant while Light is forced, and
/// otherwise hand the name back to the desktop.
pub(crate) fn apply_gtk_theme_name(app: &tauri::AppHandle, theme: Option<tauri::Theme>) {
    let _ = app.run_on_main_thread(move || {
        let Some(settings) = gtk::Settings::default() else {
            return;
        };
        let current: Option<String> = settings.gtk_theme_name().map(|name| name.to_string());
        SWAPPED_GTK_THEME.with(|swapped| {
            let mut swapped = swapped.borrow_mut();
            if theme == Some(tauri::Theme::Light) {
                let desktop = swapped.clone().or_else(|| current.clone());
                if let Some(light) = desktop.as_deref().and_then(light_theme_name) {
                    if current.as_deref() != Some(light) {
                        settings.set_gtk_theme_name(Some(light));
                    }
                    *swapped = desktop;
                }
            } else if swapped.take().is_some() {
                // Drop Chatpane's override rather than setting the old name
                // again, which would be a new override: the desktop's value,
                // and its later changes, apply once more.
                settings.reset_property("gtk-theme-name");
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preference_is_cached_only_while_the_watcher_is_connected() {
        let cache = CachedPreference::new();
        assert!(!cache.get_or_read(|| false));
        assert!(cache.get_or_read(|| true));

        // The watcher reports a change; a late one-off read must not undo it.
        assert!(cache.get_or_read(|| {
            cache.store(true);
            false
        }));
        assert!(cache.get_or_read(|| panic!("watcher is connected")));

        cache.clear();
        assert!(!cache.get_or_read(|| false));
        assert!(cache.get_or_read(|| true));
        cache.store(false);
        assert!(!cache.get_or_read(|| panic!("watcher reconnected")));
    }

    #[test]
    fn portal_color_schemes_map_to_tauri_themes_and_backgrounds() {
        assert_eq!(
            theme_for_color_scheme(ColorScheme::PreferDark),
            Some(tauri::Theme::Dark)
        );
        assert_eq!(
            theme_for_color_scheme(ColorScheme::PreferLight),
            Some(tauri::Theme::Light)
        );
        assert_eq!(theme_for_color_scheme(ColorScheme::NoPreference), None);
        assert_eq!(
            background_for_color_scheme(ColorScheme::PreferDark),
            Some(tauri::webview::Color(24, 25, 26, 255))
        );
        assert_eq!(
            background_for_color_scheme(ColorScheme::PreferLight),
            Some(tauri::webview::Color(255, 255, 255, 255))
        );
        assert_eq!(background_for_color_scheme(ColorScheme::NoPreference), None);
    }

    #[test]
    fn tiling_desktops_are_recognized_per_segment_case_insensitively() {
        assert!(is_tiling_desktop("Hyprland"));
        assert!(is_tiling_desktop("sway"));
        assert!(is_tiling_desktop("niri"));
        assert!(is_tiling_desktop("i3"));
        assert!(is_tiling_desktop("wlroots:Sway"));
        assert!(!is_tiling_desktop("GNOME"));
        assert!(!is_tiling_desktop("KDE"));
        assert!(!is_tiling_desktop("ubuntu:GNOME"));
        assert!(!is_tiling_desktop("XFCE"));
        assert!(!is_tiling_desktop(""));
        // Substrings must not match — only whole identifiers.
        assert!(!is_tiling_desktop("swayed"));
    }

    #[test]
    fn repeated_portal_errors_are_not_logged_again() {
        assert!(should_log_portal_error(None, "portal unavailable"));
        assert!(!should_log_portal_error(
            Some("portal unavailable"),
            "portal unavailable"
        ));
        assert!(should_log_portal_error(
            Some("portal unavailable"),
            "portal restarted"
        ));
    }

    #[test]
    fn light_theme_names_drop_only_a_dark_suffix() {
        assert_eq!(light_theme_name("Adwaita-dark"), Some("Adwaita"));
        assert_eq!(light_theme_name("Breeze-Dark"), Some("Breeze"));
        assert_eq!(light_theme_name("Adwaita"), None);
        assert_eq!(light_theme_name("-dark"), None);
        assert_eq!(light_theme_name("darkly"), None);
    }

    #[test]
    fn sysfs_ac_detection_ignores_peripheral_device_batteries() {
        // Desktop with discharging wireless mouse/keyboard batteries stays on AC.
        let desktop_with_peripherals = vec![
            PowerSupplySnapshot {
                kind: "Battery".into(),
                scope: Some("Device".into()),
                online: Some(true),
                status: Some("Discharging".into()),
            },
            PowerSupplySnapshot {
                kind: "Battery".into(),
                scope: Some("Device".into()),
                online: Some(false),
                status: Some("Unknown".into()),
            },
        ];
        assert!(is_ac_power_from_supplies(&desktop_with_peripherals));
        assert!(is_ac_power_from_supplies(&[]));

        // Laptop discharging on battery (AC offline).
        let laptop_battery = vec![
            PowerSupplySnapshot {
                kind: "Mains".into(),
                scope: None,
                online: Some(false),
                status: None,
            },
            PowerSupplySnapshot {
                kind: "Battery".into(),
                scope: Some("System".into()),
                online: None,
                status: Some("Discharging".into()),
            },
        ];
        assert!(!is_ac_power_from_supplies(&laptop_battery));

        // Laptop plugged into AC mains.
        let laptop_ac = vec![
            PowerSupplySnapshot {
                kind: "Mains".into(),
                scope: None,
                online: Some(true),
                status: None,
            },
            PowerSupplySnapshot {
                kind: "Battery".into(),
                scope: None,
                online: None,
                status: Some("Discharging".into()),
            },
        ];
        assert!(is_ac_power_from_supplies(&laptop_ac));

        // Laptop battery full / charging with no separate Mains entry.
        let laptop_full = vec![PowerSupplySnapshot {
            kind: "Battery".into(),
            scope: None,
            online: None,
            status: Some("Full".into()),
        }];
        assert!(is_ac_power_from_supplies(&laptop_full));

        // Dual-battery laptop on battery: one battery Full / Not charging while
        // the other is Discharging and Mains is offline must stay on battery.
        for idle_status in ["Full", "Not charging"] {
            let dual_battery = vec![
                PowerSupplySnapshot {
                    kind: "Mains".into(),
                    scope: None,
                    online: Some(false),
                    status: None,
                },
                PowerSupplySnapshot {
                    kind: "Battery".into(),
                    scope: Some("System".into()),
                    online: None,
                    status: Some(idle_status.into()),
                },
                PowerSupplySnapshot {
                    kind: "Battery".into(),
                    scope: Some("System".into()),
                    online: None,
                    status: Some("Discharging".into()),
                },
            ];
            assert!(!is_ac_power_from_supplies(&dual_battery));
        }
    }
}
