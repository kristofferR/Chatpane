//! A missing Microsoft Edge WebView2 runtime (Ref #365). The installer
//! bootstraps it, but the portable `.zip` cannot, and some LTSC, Server and
//! stripped images ship without it; Chatpane then failed to start with no
//! useful message. Detection follows Microsoft's documented registry check.

/// The runtime's EdgeUpdate client key, relative to `SOFTWARE`.
#[cfg(target_os = "windows")]
const CLIENT_KEY: &str = "Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

/// Where Microsoft offers the Evergreen runtime.
#[cfg(target_os = "windows")]
const DOWNLOAD_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

/// An installed runtime registers a real version; an uninstalled one can
/// leave the key behind with an empty value or "0.0.0.0".
pub(crate) fn version_installed(version: Option<&str>) -> bool {
    version
        .map(str::trim)
        .is_some_and(|version| !version.is_empty() && version != "0.0.0.0")
}

#[cfg(target_os = "windows")]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(target_os = "windows")]
fn registry_version(
    root: windows_sys::Win32::System::Registry::HKEY,
    subkey: &str,
) -> Option<String> {
    use windows_sys::Win32::System::Registry::{RRF_RT_REG_SZ, RegGetValueW};
    let subkey = wide(subkey);
    let value = wide("pv");
    let mut buffer = [0u16; 64];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // SAFETY: RRF_RT_REG_SZ restricts the value type; RegGetValueW writes at most
    // `size` bytes into `buffer` and updates `size` with the byte count written.
    let status = unsafe {
        RegGetValueW(
            root,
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
    let chars = (size as usize / 2).saturating_sub(1);
    Some(String::from_utf16_lossy(&buffer[..chars.min(buffer.len())]))
}

/// Whether WebView2 can load: the Evergreen runtime is registered, or the
/// loader finds another channel (Edge Beta, Dev or Canary), which it falls
/// back to when no runtime is installed.
#[cfg(target_os = "windows")]
pub(crate) fn runtime_available() -> bool {
    runtime_installed() || tauri::webview_version().is_ok()
}

/// Whether the Evergreen runtime is registered for the machine or this user.
#[cfg(target_os = "windows")]
fn runtime_installed() -> bool {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    [
        (
            HKEY_LOCAL_MACHINE,
            format!("SOFTWARE\\WOW6432Node\\{CLIENT_KEY}"),
        ),
        (HKEY_LOCAL_MACHINE, format!("SOFTWARE\\{CLIENT_KEY}")),
        (HKEY_CURRENT_USER, format!("Software\\{CLIENT_KEY}")),
    ]
    .into_iter()
    .any(|(root, subkey)| version_installed(registry_version(root, &subkey).as_deref()))
}

/// Explain the missing runtime and offer Microsoft's download page.
#[cfg(target_os = "windows")]
pub(crate) fn explain_missing_runtime() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IDOK, MB_ICONWARNING, MB_OKCANCEL, MessageBoxW,
    };
    let text = wide(crate::i18n::t("dialog.webview2_missing.message"));
    let title = wide("Chatpane");
    // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call; a
    // null owner window is allowed.
    let choice = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OKCANCEL | MB_ICONWARNING,
        )
    };
    if choice == IDOK {
        let _ = open::that(DOWNLOAD_URL);
    }
}

#[cfg(target_os = "windows")]
/// Let the page mark regions that drag the window, like a title bar
/// (`app-region: drag`): WebView2 then handles them natively, with snapping,
/// double-click to maximize and the system menu. It applies from the next
/// navigation, and every Messenger window starts on Chatpane's local page.
pub(crate) fn enable_app_region(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings9;
    use windows::core::Interface;
    let result = window.with_webview(|webview| {
        // SAFETY: wry hands over the live controller on the main thread.
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let Ok(settings) = core
                .Settings()
                .and_then(|s| s.cast::<ICoreWebView2Settings9>())
            else {
                log::warn!("WebView2 is too old for draggable regions");
                return;
            };
            if let Err(error) = settings.SetIsNonClientRegionSupportEnabled(true) {
                log::warn!("could not enable WebView2 draggable regions: {error}");
            }
        }
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 for draggable regions: {error}");
    }
}

/// Ask WebView2 to keep a hidden window's memory low, or back to normal when
/// it shows. Scripts keep running at the low target, unlike a suspended
/// webview, so Messenger still syncs and notifies.
#[cfg(target_os = "windows")]
pub(crate) fn set_low_memory_target(
    window: &tauri::WebviewWindow,
    low: bool,
    applied: impl FnOnce(crate::webview_memory::MemoryTarget) + Send + 'static,
) {
    use crate::webview_memory::MemoryTarget;
    let result = window.with_webview(move |webview| {
        let controller = webview.controller();
        // SAFETY: wry hands over the live controller on the main thread.
        match unsafe { memory_target(&controller, low) } {
            Ok(()) if low => {
                // SAFETY: as above.
                unsafe { collect_garbage(&controller) };
                applied(MemoryTarget::Low);
            }
            Ok(()) => applied(MemoryTarget::Normal),
            Err(error) if error.code() == windows::Win32::Foundation::E_NOINTERFACE => {
                applied(MemoryTarget::Unsupported);
            }
            Err(error) => log::warn!("could not set WebView2's memory target: {error}"),
        }
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 to set its memory target: {error}");
    }
}

/// One full V8 collection as the window goes idle (no call, no draft). A
/// hidden page can sit on garbage for a long time, since V8 mostly collects
/// while scripts allocate. In Chromium it freed 40–70 MB of a churned test
/// page in about 20 ms, with timers, sync and notifications left running.
/// Never `Memory.forciblyPurgeJavaScriptMemory`: it destroys the page's
/// JavaScript context.
///
/// # Safety
/// Call on the main thread that owns `controller`.
#[cfg(target_os = "windows")]
unsafe fn collect_garbage(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
) {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;
    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|status, _| {
        if let Err(error) = status {
            log::warn!("WebView2 did not collect garbage: {error}");
        }
        Ok(())
    }));
    // SAFETY: the caller is on the controller's main thread.
    let sent = unsafe {
        controller.CoreWebView2().and_then(|core| {
            core.CallDevToolsProtocolMethod(
                &HSTRING::from("HeapProfiler.collectGarbage"),
                &HSTRING::from("{}"),
                &handler,
            )
        })
    };
    if let Err(error) = sent {
        log::warn!("could not ask WebView2 to collect garbage: {error}");
    }
}

/// Answer Facebook's telemetry sinks with an empty 204 from inside WebView2
/// while the setting is on (crate::telemetry_blocker), for every request
/// source: the page, its frames, workers and service workers. Everything
/// else, and every request while the setting is off, passes untouched.
#[cfg(target_os = "windows")]
pub(crate) fn block_telemetry_requests(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        ICoreWebView2_22,
    };
    use webview2_com::{WebResourceRequestedEventHandler, take_pwstr};
    use windows::core::{HSTRING, Interface, PWSTR, w};
    let result = window.with_webview(|webview| {
        let environment = webview.environment();
        // SAFETY: wry hands over the live controller on the main thread,
        // where WebView2 also raises WebResourceRequested.
        let installed = unsafe {
            webview.controller().CoreWebView2().and_then(|core| {
                // Source kinds (workers, service workers) need 1.0.2478+.
                let all_sources = core.cast::<ICoreWebView2_22>().ok();
                for filter in crate::telemetry_blocker::webview2_filters() {
                    let filter = HSTRING::from(filter);
                    match &all_sources {
                        Some(core) => core.AddWebResourceRequestedFilterWithRequestSourceKinds(
                            &filter,
                            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                        )?,
                        None => core.AddWebResourceRequestedFilter(
                            &filter,
                            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                        )?,
                    }
                }
                let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    if !crate::telemetry_blocker::enabled() {
                        return Ok(());
                    }
                    let mut uri = PWSTR::null();
                    args.Request()?.Uri(&mut uri)?;
                    if !crate::telemetry_blocker::is_blocked(&take_pwstr(uri)) {
                        return Ok(());
                    }
                    let response = environment.CreateWebResourceResponse(
                        None,
                        204,
                        w!("No Content"),
                        w!(""),
                    )?;
                    args.SetResponse(&response)
                }));
                let mut token = 0;
                core.add_WebResourceRequested(&handler, &mut token)
            })
        };
        if let Err(error) = installed {
            log::warn!("could not block telemetry inside WebView2: {error}");
        }
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 to block telemetry: {error}");
    }
}

/// Settings stays loaded once closed, since rebuilding WebView2 leaks handles
/// (window.rs). Hidden, it does nothing, so suspend it until it reopens.
#[cfg(target_os = "windows")]
pub(crate) fn suspend_closed_settings(window: &tauri::WebviewWindow, closed: u64) {
    try_suspend_settings(window, closed, true);
}

#[cfg(target_os = "windows")]
#[derive(Debug, PartialEq, Eq)]
enum SuspendAction {
    Done,
    Retry,
    ReportFailure,
}

#[cfg(target_os = "windows")]
fn suspend_action(
    closed: u64,
    current: u64,
    can_retry: bool,
    result: &windows::core::Result<bool>,
) -> SuspendAction {
    use windows::Win32::Foundation::{E_NOINTERFACE, E_NOTIMPL};
    if closed != current || matches!(result, Ok(true)) {
        return SuspendAction::Done;
    }
    if let Err(error) = result
        && matches!(error.code(), E_NOINTERFACE | E_NOTIMPL)
    {
        return SuspendAction::Done;
    }
    if can_retry {
        SuspendAction::Retry
    } else {
        SuspendAction::ReportFailure
    }
}

#[cfg(target_os = "windows")]
fn try_suspend_settings(window: &tauri::WebviewWindow, closed: u64, can_retry: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
    use webview2_com::TrySuspendCompletedHandler;
    use windows::core::Interface;
    let target = window.clone();
    let result = window.with_webview(move |webview| {
        if closed != crate::window::settings_generation() || target.is_visible().unwrap_or(true) {
            return;
        }
        let controller = webview.controller();
        // SAFETY: wry hands over the live controller on the main thread.
        // WebView2 suspends only a webview its host has made invisible. Each
        // step stands alone, since an older runtime lacks the later ones.
        unsafe {
            if let Err(error) = controller.SetIsVisible(false) {
                log::warn!("could not hide the closed Settings webview: {error}");
                return;
            }
            let _ = memory_target(&controller, true);
            // TrySuspend can fail immediately or complete later with S_OK and
            // suspended=false. Both paths get the same single retry.
            let finish = move |result| match suspend_action(
                closed,
                crate::window::settings_generation(),
                can_retry,
                &result,
            ) {
                SuspendAction::Done => {}
                SuspendAction::Retry => {
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                        try_suspend_settings(&target, closed, false);
                    });
                }
                SuspendAction::ReportFailure => {
                    log::warn!("WebView2 did not suspend Settings: {result:?}");
                }
            };
            let completed = finish.clone();
            let handler = TrySuspendCompletedHandler::create(Box::new(move |result, suspended| {
                completed(result.map(|()| suspended));
                Ok(())
            }));
            let suspended = controller
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_3>())
                .and_then(|core| core.TrySuspend(&handler));
            if let Err(error) = suspended {
                finish(Err(error));
            }
        }
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 to suspend Settings: {error}");
    }
}

/// Undo [`suspend_closed_settings`], show the Settings window, and focus it
/// inside one UI-thread turn so a `CloseRequested` event cannot interleave
/// between resuming the WebView2 controller and showing the native window.
#[cfg(target_os = "windows")]
pub(crate) fn show_settings(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
    use windows::core::Interface;
    let target = window.clone();
    let result = window.with_webview(move |webview| {
        let controller = webview.controller();
        // SAFETY: wry hands over the live controller on the main thread.
        // Showing the webview resumes it too; Resume covers a runtime where
        // it does not.
        unsafe {
            if let Ok(core) = controller
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_3>())
            {
                let _ = core.Resume();
            }
            let _ = memory_target(&controller, false);
            if let Err(error) = controller.SetIsVisible(true) {
                log::warn!("could not show the Settings webview again: {error}");
                return;
            }
        }
        // Keep the parent hidden if WebView2 failed. The next open retries.
        let _ = target.show();
        let _ = target.set_focus();
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 to resume Settings: {error}");
    }
}

/// Needs WebView2 1.0.2210 or newer; older runtimes keep the normal target.
///
/// # Safety
/// Call on the main thread that owns `controller`.
#[cfg(target_os = "windows")]
unsafe fn memory_target(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    low: bool,
) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        ICoreWebView2_19,
    };
    use windows::core::Interface;
    let level = if low {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    };
    // SAFETY: the caller is on the controller's main thread.
    unsafe {
        controller
            .CoreWebView2()?
            .cast::<ICoreWebView2_19>()?
            .SetMemoryUsageTargetLevel(level)
    }
}

/// Resume Facebook's SharedWorkers when an in-place reload restarts them.
///
/// WebView2 keeps its own DevTools client attached to each SharedWorker. A
/// reload (F5, Ctrl+R, the watchdog's) ends the worker with the old page, and
/// the new page starts it again under the same URL and name. Chromium then
/// reuses the old DevTools target, and a target with a client attached starts
/// paused until a client sends `Runtime.runIfWaitingForDebugger`. WebView2
/// never sends it. Messenger's encrypted backend runs in that worker, so
/// encrypted chats stopped syncing after every reload until the watchdog
/// rebuilt the webview.
///
/// Through the page's DevTools session, attach to every SharedWorker and resume
/// it when Chromium reports the restart (`Inspector.targetReloadedAfterCrash`).
#[cfg(target_os = "windows")]
pub(crate) fn resume_restarted_shared_workers(window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let result = window.with_webview(move |webview| {
        // SAFETY: wry hands over the live controller on the main thread, where
        // WebView2 also runs the DevTools callbacks.
        let installed = unsafe { webview.controller().CoreWebView2() }
            .and_then(|core| shared_worker_resume::install(&core));
        if let Err(error) = installed {
            log::warn!("could not watch Messenger's shared workers in {label}: {error}");
        }
    });
    if let Err(error) = result {
        log::warn!("could not reach WebView2 to watch shared workers: {error}");
    }
}

#[cfg(target_os = "windows")]
mod shared_worker_resume {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2_11, ICoreWebView2DevToolsProtocolEventReceivedEventArgs2,
    };
    use webview2_com::{
        CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
        take_pwstr,
    };
    use windows::core::{HSTRING, Interface, PWSTR, Result};

    /// Runs on the main thread that owns the webview, like every call below.
    pub(super) fn install(core: &ICoreWebView2) -> Result<()> {
        // Session calls need WebView2 1.0.1245 or newer.
        core.cast::<ICoreWebView2_11>()?;
        on_event(core, "Target.targetCreated", |core, _, params| {
            if let Some(target) = super::shared_worker_target(&params) {
                attach(core, &target);
            }
        })?;
        on_event(
            core,
            "Inspector.targetReloadedAfterCrash",
            |core, session, _| {
                if let Some(session) = session {
                    log::info!("resuming a restarted shared worker WebView2 left paused");
                    call(
                        core,
                        Some(&session),
                        "Runtime.runIfWaitingForDebugger",
                        "{}",
                        |_| {},
                    );
                }
            },
        )?;
        // Reports the workers already running too, so none is missed.
        call(
            core,
            None,
            "Target.setDiscoverTargets",
            r#"{"discover":true}"#,
            |_| {},
        );
        Ok(())
    }

    fn attach(core: &ICoreWebView2, target: &str) {
        let params = serde_json::json!({ "targetId": target, "flatten": true }).to_string();
        let page = core.clone();
        call(
            core,
            None,
            "Target.attachToTarget",
            &params,
            move |result| {
                let Some(session) = super::attached_session(&result) else {
                    log::warn!("could not attach to a shared worker: {result}");
                    return;
                };
                // Restarts are reported to sessions with the Inspector domain on.
                call(&page, Some(&session), "Inspector.enable", "{}", |_| {});
                call(
                    &page,
                    Some(&session),
                    "Runtime.runIfWaitingForDebugger",
                    "{}",
                    |_| {},
                );
            },
        );
    }

    /// Run a DevTools method on the page, or on a session attached through it.
    fn call(
        core: &ICoreWebView2,
        session: Option<&str>,
        method: &str,
        params: &str,
        done: impl FnOnce(String) + 'static,
    ) {
        let handler =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, result| {
                match status {
                    Ok(()) => done(result),
                    Err(error) => log::warn!("WebView2 DevTools call failed: {error}"),
                }
                Ok(())
            }));
        let (method_name, params) = (HSTRING::from(method), HSTRING::from(params));
        // SAFETY: called on the main thread that owns the webview.
        let sent = unsafe {
            match session {
                Some(session) => core.cast::<ICoreWebView2_11>().and_then(|core| {
                    core.CallDevToolsProtocolMethodForSession(
                        &HSTRING::from(session),
                        &method_name,
                        &params,
                        &handler,
                    )
                }),
                None => core.CallDevToolsProtocolMethod(&method_name, &params, &handler),
            }
        };
        if let Err(error) = sent {
            log::warn!("could not send {method} to WebView2 DevTools: {error}");
        }
    }

    /// Subscribe to a DevTools event from the page or any attached session.
    /// The handler receives the session id (none for the page) and the
    /// event's parameters as JSON.
    fn on_event(
        core: &ICoreWebView2,
        event: &str,
        mut handle: impl FnMut(&ICoreWebView2, Option<String>, String) + 'static,
    ) -> Result<()> {
        let receiver = unsafe { core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event))? };
        // WebView2 releases the handler, and with it the receiver, when the
        // webview closes.
        let keep = receiver.clone();
        let handler =
            DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |sender, args| {
                let _ = &keep;
                let (Some(core), Some(args)) = (sender, args) else {
                    return Ok(());
                };
                let mut params = PWSTR::null();
                // SAFETY: WebView2 allocates both strings; take_pwstr frees them.
                unsafe {
                    args.ParameterObjectAsJson(&mut params)?;
                    let params = take_pwstr(params);
                    let mut session = PWSTR::null();
                    let session = args
                        .cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                        .and_then(|args| args.SessionId(&mut session))
                        .map(|()| take_pwstr(session))
                        .ok()
                        .filter(|session| !session.is_empty());
                    handle(&core, session, params);
                }
                Ok(())
            }));
        let mut token = 0;
        unsafe { receiver.add_DevToolsProtocolEventReceived(&handler, &mut token) }
    }
}

/// The id of a SharedWorker from `Target.targetCreated` parameters.
#[cfg(any(target_os = "windows", test))]
fn shared_worker_target(params: &str) -> Option<String> {
    let params: serde_json::Value = serde_json::from_str(params).ok()?;
    let target = params.get("targetInfo")?;
    if target.get("type")?.as_str()? != "shared_worker" {
        return None;
    }
    target.get("targetId")?.as_str().map(str::to_string)
}

/// The session id from a `Target.attachToTarget` result.
#[cfg(any(target_os = "windows", test))]
fn attached_session(result: &str) -> Option<String> {
    let result: serde_json::Value = serde_json::from_str(result).ok()?;
    result.get("sessionId")?.as_str().map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[test]
    fn settings_suspend_retries_only_transient_failures_of_the_current_close_once() {
        use windows::Win32::Foundation::{E_FAIL, E_NOINTERFACE, E_NOTIMPL};
        use windows::core::Error;
        for result in [Ok(false), Err(Error::from_hresult(E_FAIL))] {
            assert_eq!(suspend_action(1, 1, true, &result), SuspendAction::Retry);
            assert_eq!(
                suspend_action(1, 1, false, &result),
                SuspendAction::ReportFailure
            );
            assert_eq!(suspend_action(1, 2, true, &result), SuspendAction::Done);
        }
        for result in [
            Ok(true),
            Err(Error::from_hresult(E_NOINTERFACE)),
            Err(Error::from_hresult(E_NOTIMPL)),
        ] {
            assert_eq!(suspend_action(1, 1, true, &result), SuspendAction::Done);
        }
    }

    #[test]
    fn only_shared_workers_are_attached() {
        let created = |kind: &str| {
            format!(r#"{{"targetInfo":{{"targetId":"8410CF00","type":"{kind}","attached":true}}}}"#)
        };
        assert_eq!(
            shared_worker_target(&created("shared_worker")).as_deref(),
            Some("8410CF00")
        );
        assert_eq!(shared_worker_target(&created("worker")), None);
        assert_eq!(shared_worker_target(&created("page")), None);
        assert_eq!(
            attached_session(r#"{"sessionId":"AC8266AA"}"#).as_deref(),
            Some("AC8266AA")
        );
        assert_eq!(attached_session("{}"), None);
    }

    #[test]
    fn only_a_real_version_counts_as_installed() {
        assert!(version_installed(Some("131.0.2903.70")));
        assert!(!version_installed(Some("0.0.0.0")));
        assert!(!version_installed(Some("  ")));
        assert!(!version_installed(None));
    }
}
