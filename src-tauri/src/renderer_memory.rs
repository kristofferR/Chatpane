//! Restart an idle Messenger renderer that has grown well past its settled size.
//!
//! Facebook's long-lived SPA keeps growing inside WebKit's web process, and a
//! same-process reload keeps the allocator's high-water mark. A hidden window
//! is rebuilt, which starts Messenger exactly as launch does. A visible window
//! restarts its web process in place instead, so it keeps its place on screen,
//! but WebKit then moves Facebook's SharedWorker into a process of its own.
//! Windows (WebView2) has no equivalent hook here, so it never measures a
//! footprint.

use std::time::Duration;

use tauri::WebviewWindow;

/// A document measures its own baseline once it has loaded and settled.
const SETTLE_AGE: Duration = Duration::from_secs(10 * 60);
/// Hidden or minimized: nobody sees the rebuild.
const HIDDEN_IDLE: Duration = Duration::from_secs(15 * 60);
/// Visible but unfocused, such as a window on another workspace.
const UNFOCUSED_IDLE: Duration = Duration::from_secs(60 * 60);
const SAMPLE_INTERVAL: Duration = Duration::from_secs(60);
/// Growth past the baseline worth an invisible rebuild of a hidden window.
const HIDDEN_GROWTH: u64 = 256 * 1024 * 1024;

/// Whether this growth warrants a fresh renderer. A hidden window is rebuilt
/// invisibly on the same thread, so moderate growth is enough. A visible one
/// reloads in place where it could be seen, so only leak-like growth (twice
/// the settled size, which normal use stays well below) qualifies.
pub(crate) fn warrants_replacement(baseline: u64, footprint: u64, hidden: bool) -> bool {
    footprint
        >= if hidden {
            baseline.saturating_add(HIDDEN_GROWTH)
        } else {
            baseline.saturating_mul(2)
        }
}

#[derive(Debug, Default)]
pub(crate) struct RendererMemory {
    document_epoch_ms: Option<u64>,
    document_seen_at: Option<Duration>,
    baseline: Option<u64>,
    /// Latest heartbeat: realtime healthy, no draft or call, no rate limit.
    healthy: bool,
    hidden_since: Option<Duration>,
    unfocused_since: Option<Duration>,
    last_sample_at: Option<Duration>,
    #[cfg(target_os = "linux")]
    fast_samples_left: u8,
}

impl RendererMemory {
    pub(crate) fn document_epoch(&self) -> Option<u64> {
        self.document_epoch_ms
    }

    /// A child exit can hide a surviving sibling even in an apparently
    /// complete walk. Force a PPid scan at least every fifth accepted sample.
    pub(crate) fn sampling_baseline(&self) -> Option<u64> {
        #[cfg(target_os = "linux")]
        if self.fast_samples_left == 0 {
            return None;
        }
        self.baseline
    }

    pub(crate) fn heartbeat(&mut self, now: Duration, document_epoch_ms: u64, healthy: bool) {
        if self.document_epoch_ms != Some(document_epoch_ms) {
            self.document_epoch_ms = Some(document_epoch_ms);
            self.document_seen_at = Some(now);
            self.baseline = None;
        }
        self.healthy = healthy;
    }

    pub(crate) fn window(&mut self, now: Duration, visible: bool, focused: bool) {
        if visible {
            self.hidden_since = None;
        } else {
            self.hidden_since.get_or_insert(now);
        }
        if focused {
            self.unfocused_since = None;
        } else {
            self.unfocused_since.get_or_insert(now);
        }
    }

    /// Navigation, recovery, or a restart: wait for the next document.
    pub(crate) fn pause(&mut self) {
        self.document_epoch_ms = None;
        self.document_seen_at = None;
        self.baseline = None;
        self.healthy = false;
        self.last_sample_at = None;
    }

    pub(crate) fn focused(&mut self) {
        self.hidden_since = None;
        self.unfocused_since = None;
    }

    fn hidden_idle(&self, now: Duration) -> bool {
        self.hidden_since
            .is_some_and(|start| now.saturating_sub(start) >= HIDDEN_IDLE)
    }

    fn idle(&self, now: Duration) -> bool {
        self.hidden_idle(now)
            || self
                .unfocused_since
                .is_some_and(|start| now.saturating_sub(start) >= UNFOCUSED_IDLE)
    }

    pub(crate) fn ready(&self, now: Duration) -> bool {
        self.healthy && self.idle(now)
    }

    /// A sample either records the settled baseline or tests an idle renderer.
    pub(crate) fn wants_sample(&self, now: Duration) -> bool {
        let settled = self
            .document_seen_at
            .is_some_and(|seen| now.saturating_sub(seen) >= SETTLE_AGE);
        let recent = self
            .last_sample_at
            .is_some_and(|at| now.saturating_sub(at) < SAMPLE_INTERVAL);
        settled && !recent && self.healthy && (self.baseline.is_none() || self.idle(now))
    }

    /// Returns the baseline when this footprint warrants a fresh renderer.
    pub(crate) fn sampled(
        &mut self,
        now: Duration,
        document_epoch_ms: u64,
        footprint: u64,
    ) -> Option<u64> {
        if self.document_epoch_ms != Some(document_epoch_ms) || !self.wants_sample(now) {
            return None;
        }
        self.last_sample_at = Some(now);
        #[cfg(target_os = "linux")]
        {
            self.fast_samples_left = if self.sampling_baseline().is_none() {
                4
            } else {
                self.fast_samples_left - 1
            };
        }
        // A later sample can be smaller than the first, after a cache trim or
        // once the page has released its startup work: follow it down.
        let baseline = *self.baseline.insert(
            self.baseline
                .map_or(footprint, |baseline| baseline.min(footprint)),
        );
        (self.ready(now) && warrants_replacement(baseline, footprint, self.hidden_idle(now)))
            .then_some(baseline)
    }
}

/// Bytes the Messenger renderer holds in RAM and swap or compression.
/// On Linux, `baseline` tells the sampler when a candidate measurement would
/// set or lower the baseline and therefore must be verified against a full
/// `/proc` `PPid` scan.
pub(crate) async fn footprint(window: &WebviewWindow, baseline: Option<u64>) -> Option<u64> {
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        tauri::async_runtime::spawn_blocking(move || linux::web_processes_footprint(baseline))
            .await
            .ok()
            .flatten()
    }
    #[cfg(target_os = "macos")]
    {
        let _ = baseline;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |webview| {
                let _ = sender.send(macos::web_process_identifier(webview.inner().cast()));
            })
            .ok()?;
        macos::physical_footprint(receiver.await.ok()??)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = (window, baseline);
        None
    }
}

/// Replace the web process, then load the same Messenger URL in a fresh one.
pub(crate) fn restart_in_place(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    let result = window.with_webview(|webview| {
        use webkit2gtk::WebViewExt;
        let view = webview.inner();
        view.terminate_web_process();
        view.reload();
    });
    #[cfg(target_os = "macos")]
    let result = window
        .with_webview(|webview| macos::kill_web_process(webview.inner().cast()))
        .and_then(|()| window.reload());
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let result = window.reload();
    if let Err(error) = result {
        log::warn!(
            "failed to restart Messenger renderer {}: {error}",
            window.label()
        );
    }
}

#[cfg(any(target_os = "linux", test))]
mod linux {
    use std::collections::HashSet;

    /// How far below Chatpane a web process may sit: bubblewrap puts up to
    /// three processes in between.
    const MAX_DEPTH: usize = 4;

    fn parse_field<'a>(status: &'a str, key: &str) -> Option<&'a str> {
        status.lines().find_map(|line| {
            line.strip_prefix(key)
                .and_then(|rest| rest.strip_prefix(':'))
                .map(str::trim)
        })
    }

    fn parse_ppid(status: &str) -> Option<u32> {
        parse_field(status, "PPid")?.parse().ok()
    }

    /// Name, parent PID, and the private bytes in RAM and swap, from
    /// `/proc/<pid>/status`. `RssAnon` leaves out the shared libraries every
    /// process maps, which would otherwise blur growth against the baseline;
    /// kernels before 4.5 only report `VmRSS`.
    pub(super) fn parse_status(status: &str) -> Option<(&str, u32, u64)> {
        let kib = |key: &str| {
            parse_field(status, key)
                .and_then(|value| value.strip_suffix("kB"))
                .and_then(|value| value.trim().parse::<u64>().ok())
        };
        let resident = kib("RssAnon").or_else(|| kib("VmRSS"))?;
        Some((
            parse_field(status, "Name")?,
            parse_ppid(status)?,
            (resident + kib("VmSwap").unwrap_or(0)) * 1024,
        ))
    }

    /// The PIDs in a `/proc/<pid>/task/<tid>/children` file.
    pub(super) fn parse_children(children: &str) -> impl Iterator<Item = u32> + '_ {
        children
            .split_ascii_whitespace()
            .filter_map(|pid| pid.parse().ok())
    }

    /// Outcome of walking `/proc/<pid>/task/*/children`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(super) enum ChildrenWalk {
        /// Every task's `children` file and every visited child's `status`
        /// were read cleanly.
        Complete(Option<u64>),
        /// A `children` file or child `status` could not be read (e.g. a
        /// kernel without `CONFIG_PROC_CHILDREN`, sandbox permissions, or a
        /// concurrent process exit). Fall back to the full `/proc` `PPid` scan.
        Incomplete,
    }

    /// Walk Chatpane's process tree via `task/*/children` up to [`MAX_DEPTH`].
    pub(super) fn walk_children(
        root: u32,
        mut read_children: impl FnMut(u32) -> Result<Vec<u32>, ()>,
        mut read_status: impl FnMut(u32) -> Option<String>,
    ) -> ChildrenWalk {
        let Ok(mut level) = read_children(root) else {
            return ChildrenWalk::Incomplete;
        };
        let mut seen = HashSet::from([root]);
        let mut total = None;
        for depth in 0..MAX_DEPTH {
            let mut next = Vec::new();
            for pid in level {
                if !seen.insert(pid) {
                    continue;
                }
                let Some(status) = read_status(pid) else {
                    return ChildrenWalk::Incomplete;
                };
                match parse_status(&status) {
                    Some(("WebKitWebProces", _, bytes)) => {
                        *total.get_or_insert(0) += bytes;
                    }
                    _ if depth + 1 < MAX_DEPTH => {
                        let Ok(children) = read_children(pid) else {
                            return ChildrenWalk::Incomplete;
                        };
                        next.extend(children);
                    }
                    _ => {}
                }
            }
            if next.is_empty() {
                break;
            }
            level = next;
        }
        ChildrenWalk::Complete(total)
    }

    fn descends_from_root(
        root: u32,
        mut parent: u32,
        read_status: &mut impl FnMut(u32) -> Option<String>,
    ) -> bool {
        for _ in 0..MAX_DEPTH {
            if parent == root {
                return true;
            }
            if parent == 0 {
                return false;
            }
            let Some(next) = read_status(parent).as_deref().and_then(parse_ppid) else {
                return false;
            };
            parent = next;
        }
        false
    }

    /// Fallback and verification walk over all `/proc` PIDs using `PPid`.
    pub(super) fn footprint_from_proc_scan(
        root: u32,
        pids: &[u32],
        mut read_status: impl FnMut(u32) -> Option<String>,
    ) -> Option<u64> {
        let mut total = None;
        for &pid in pids {
            let Some(status) = read_status(pid) else {
                continue;
            };
            let Some((name, parent, bytes)) = parse_status(&status) else {
                continue;
            };
            if name == "WebKitWebProces" && descends_from_root(root, parent, &mut read_status) {
                *total.get_or_insert(0) += bytes;
            }
        }
        total
    }

    /// Use the fast `children` walk on steady/growing samples, falling back to
    /// the full `/proc` `PPid` scan when `children` fails or finds nothing,
    /// when establishing an initial baseline, or before accepting a smaller
    /// sample that would ratchet the baseline down (guarding against Linux's
    /// documented concurrent child-exit race in `task/*/children`).
    pub(super) fn resolve_footprint(
        baseline: Option<u64>,
        children_walk: impl FnOnce() -> ChildrenWalk,
        proc_scan: impl FnOnce() -> Option<u64>,
    ) -> Option<u64> {
        let Some(current_baseline) = baseline else {
            return proc_scan();
        };
        match children_walk() {
            ChildrenWalk::Complete(Some(bytes)) if bytes >= current_baseline => Some(bytes),
            ChildrenWalk::Complete(Some(_))
            | ChildrenWalk::Complete(None)
            | ChildrenWalk::Incomplete => proc_scan(),
        }
    }

    #[cfg(target_os = "linux")]
    fn read_task_children(pid: u32) -> Result<Vec<u32>, ()> {
        let tasks = std::fs::read_dir(format!("/proc/{pid}/task")).map_err(|_| ())?;
        let mut found = Vec::new();
        let mut saw_task = false;
        for entry in tasks {
            let task = entry.map_err(|_| ())?;
            saw_task = true;
            let list = std::fs::read_to_string(task.path().join("children")).map_err(|_| ())?;
            found.extend(parse_children(&list));
        }
        if !saw_task {
            return Err(());
        }
        Ok(found)
    }

    #[cfg(target_os = "linux")]
    fn web_processes_footprint_via_proc(chatpane: u32) -> Option<u64> {
        let pids: Vec<u32> = std::fs::read_dir("/proc")
            .ok()?
            .flatten()
            .filter_map(|entry| entry.file_name().to_str()?.parse::<u32>().ok())
            .collect();
        footprint_from_proc_scan(chatpane, &pids, |pid| {
            std::fs::read_to_string(format!("/proc/{pid}/status")).ok()
        })
    }

    /// WebKitGTK exposes no web-process ID, so count every WebKit web process
    /// under Chatpane, including a split-out SharedWorker. Walks Chatpane's
    /// own process tree instead of every process on the system, with `/proc`
    /// `PPid` fallback and lower-baseline verification. The caller samples
    /// only while one Messenger window exists.
    #[cfg(target_os = "linux")]
    pub(super) fn web_processes_footprint(baseline: Option<u64>) -> Option<u64> {
        let chatpane = std::process::id();
        resolve_footprint(
            baseline,
            || {
                walk_children(chatpane, read_task_children, |pid| {
                    std::fs::read_to_string(format!("/proc/{pid}/status")).ok()
                })
            },
            || web_processes_footprint_via_proc(chatpane),
        )
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::mem::MaybeUninit;

    use objc2::{msg_send, runtime::AnyObject, sel};

    fn responds(webview: *mut AnyObject, selector: objc2::runtime::Sel) -> bool {
        // SAFETY: `webview` is the live WKWebView Tauri passes to a main-thread
        // `with_webview` callback.
        !webview.is_null() && unsafe { msg_send![webview, respondsToSelector: selector] }
    }

    /// `_webProcessIdentifier` is WebKit SPI. Without the matching kill SPI a
    /// reload keeps the old process, so report nothing and never restart.
    pub(super) fn web_process_identifier(webview: *mut AnyObject) -> Option<libc::pid_t> {
        if !responds(webview, sel!(_webProcessIdentifier))
            || !responds(webview, sel!(_killWebContentProcessAndResetState))
        {
            return None;
        }
        // SAFETY: checked above on the live main-thread WKWebView.
        let pid: libc::pid_t = unsafe { msg_send![webview, _webProcessIdentifier] };
        (pid > 0).then_some(pid)
    }

    /// The footprint Activity Monitor shows, including compressed memory.
    pub(super) fn physical_footprint(pid: libc::pid_t) -> Option<u64> {
        let mut usage = MaybeUninit::<libc::rusage_info_v4>::zeroed();
        // SAFETY: proc_pid_rusage writes an rusage_info_v4 into this correctly
        // sized buffer. The PID came from Chatpane's own WKWebView.
        let result = unsafe {
            libc::proc_pid_rusage(
                pid,
                libc::RUSAGE_INFO_V4,
                usage.as_mut_ptr().cast::<libc::rusage_info_t>(),
            )
        };
        // SAFETY: a successful call initialized the whole buffer.
        (result == 0).then(|| unsafe { usage.assume_init() }.ri_phys_footprint)
    }

    pub(super) fn kill_web_process(webview: *mut AnyObject) {
        if responds(webview, sel!(_killWebContentProcessAndResetState)) {
            // SAFETY: checked above on the live main-thread WKWebView.
            unsafe {
                let _: () = msg_send![webview, _killWebContentProcessAndResetState];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIB: u64 = 1024 * 1024;

    fn at(minutes: u64) -> Duration {
        Duration::from_secs(minutes * 60)
    }

    fn settled_hidden_renderer(baseline: u64) -> RendererMemory {
        let mut memory = RendererMemory::default();
        memory.heartbeat(at(0), 1, true);
        memory.window(at(0), false, false);
        assert!(memory.wants_sample(at(10)));
        assert_eq!(memory.sampled(at(10), 1, baseline), None);
        memory
    }

    #[test]
    fn hidden_windows_restart_after_moderate_growth() {
        let mut memory = RendererMemory::default();
        memory.heartbeat(at(0), 1, true);
        assert!(!memory.wants_sample(at(9)));

        let mut memory = settled_hidden_renderer(900 * MIB);
        assert!(!memory.wants_sample(at(10)));
        assert!(memory.wants_sample(at(16)));
        assert_eq!(memory.sampled(at(16), 1, 1155 * MIB), None);
        assert!(!memory.wants_sample(at(16)));
        assert_eq!(memory.sampled(at(17), 1, 1156 * MIB), Some(900 * MIB));
    }

    #[test]
    fn visible_windows_restart_only_after_doubling() {
        let mut memory = RendererMemory::default();
        memory.heartbeat(at(0), 1, true);
        memory.window(at(0), true, false);
        assert_eq!(memory.sampled(at(10), 1, 900 * MIB), None);
        assert_eq!(memory.sampled(at(60), 1, 1799 * MIB), None);
        assert_eq!(memory.sampled(at(61), 1, 1800 * MIB), Some(900 * MIB));
    }

    #[test]
    fn visible_windows_wait_for_an_hour_unfocused_and_focus_resets_the_clock() {
        let mut memory = settled_hidden_renderer(900 * MIB);
        memory.window(at(11), true, false);
        assert!(!memory.ready(at(59)));
        memory.window(at(30), true, true);
        memory.window(at(31), true, false);
        assert!(!memory.ready(at(90)));
        assert!(memory.ready(at(91)));
    }

    #[test]
    fn an_unhealthy_page_or_new_document_is_never_restarted() {
        let mut memory = settled_hidden_renderer(900 * MIB);
        memory.heartbeat(at(20), 1, false);
        assert!(!memory.wants_sample(at(20)));
        assert_eq!(memory.sampled(at(20), 1, 2048 * MIB), None);

        memory.heartbeat(at(21), 2, true);
        assert!(!memory.wants_sample(at(30)));
        assert!(memory.wants_sample(at(31)));
        assert_eq!(memory.sampled(at(31), 2, 2048 * MIB), None);

        memory.pause();
        assert!(!memory.wants_sample(at(60)));
    }

    #[test]
    fn stale_samples_cannot_set_a_replacement_documents_baseline() {
        let mut memory = settled_hidden_renderer(900 * MIB);
        memory.heartbeat(at(20), 2, true);
        assert_eq!(memory.sampled(at(20), 1, 1400 * MIB), None);
        assert_eq!(memory.baseline, None);
        assert_eq!(memory.sampled(at(20), 2, 1400 * MIB), None);
        assert_eq!(memory.baseline, None);
        assert_eq!(memory.sampled(at(30), 2, 900 * MIB), None);
        assert_eq!(memory.sampled(at(31), 2, 1156 * MIB), Some(900 * MIB));

        // A Linux window-set change pauses even an unchanged document epoch.
        memory.pause();
        memory.heartbeat(at(32), 2, true);
        assert_eq!(memory.sampled(at(32), 2, 1500 * MIB), None);
        assert_eq!(memory.baseline, None);
    }

    #[test]
    fn brief_native_focus_resets_both_idle_clocks() {
        let mut memory = settled_hidden_renderer(900 * MIB);
        assert!(memory.ready(at(60)));
        memory.focused();
        memory.window(at(60), false, false);
        assert!(!memory.ready(at(60)));
        assert!(!memory.ready(at(74)));
        assert!(memory.ready(at(75)));
    }

    #[test]
    fn later_smaller_samples_lower_the_baseline() {
        let mut memory = settled_hidden_renderer(900 * MIB);
        assert_eq!(memory.sampled(at(16), 1, 700 * MIB), None);
        assert_eq!(memory.baseline, Some(700 * MIB));
        assert_eq!(memory.sampled(at(17), 1, 800 * MIB), None);
        assert_eq!(memory.baseline, Some(700 * MIB));
        assert_eq!(memory.sampled(at(18), 1, 956 * MIB), Some(700 * MIB));
    }

    #[test]
    fn linux_status_counts_private_and_swapped_memory() {
        let status = "Name:\tWebKitWebProces\nPPid:\t42\nVmRSS:\t  937712 kB\n\
                      RssAnon:\t  612000 kB\nRssFile:\t  300000 kB\nVmSwap:\t  490208 kB\n";
        assert_eq!(
            linux::parse_status(status),
            Some(("WebKitWebProces", 42, (612_000 + 490_208) * 1024))
        );
        // Kernels without RssAnon fall back to the whole resident size.
        let old = "Name:\tWebKitWebProces\nPPid:\t42\nVmRSS:\t  937712 kB\nVmSwap:\t  490208 kB\n";
        assert_eq!(
            linux::parse_status(old),
            Some(("WebKitWebProces", 42, (937_712 + 490_208) * 1024))
        );
        assert_eq!(linux::parse_status("Name:\tkthreadd\nPPid:\t2\n"), None);
    }

    #[test]
    fn linux_children_lists_parse_pids() {
        assert_eq!(
            linux::parse_children("4021 4022 \n").collect::<Vec<_>>(),
            [4021, 4022]
        );
        assert_eq!(linux::parse_children("").count(), 0);
    }

    #[test]
    fn linux_children_walk_sums_descendants_and_falls_back_on_missing_children() {
        let status_for = |pid: u32| -> Option<String> {
            match pid {
                10 => Some("Name:\tchatpane\nPPid:\t1\nRssAnon:\t50000 kB\n".into()),
                20 => Some("Name:\tbwrap\nPPid:\t10\nRssAnon:\t1024 kB\n".into()),
                30 => Some(
                    "Name:\tWebKitWebProces\nPPid:\t20\nRssAnon:\t600000 kB\nVmSwap:\t100000 kB\n"
                        .into(),
                ),
                31 => Some("Name:\tWebKitWebProces\nPPid:\t10\nRssAnon:\t200000 kB\n".into()),
                99 => Some("Name:\tWebKitWebProces\nPPid:\t1\nRssAnon:\t999000 kB\n".into()),
                _ => None,
            }
        };
        let expected = (600_000 + 100_000 + 200_000) * 1024;

        // Happy path through bubblewrap plus a direct SharedWorker sibling.
        let walk = linux::walk_children(
            10,
            |pid| match pid {
                10 => Ok(vec![20, 31]),
                20 => Ok(vec![30]),
                _ => Ok(vec![]),
            },
            status_for,
        );
        assert_eq!(walk, linux::ChildrenWalk::Complete(Some(expected)));

        // Kernels without CONFIG_PROC_CHILDREN return Err from reading `children`:
        // walk reports Incomplete and resolve_footprint falls back to /proc PPid scan.
        let pids = [10, 20, 30, 31, 99];
        let fallback = linux::resolve_footprint(
            Some(800 * MIB),
            || linux::walk_children(10, |_| Err(()), status_for),
            || linux::footprint_from_proc_scan(10, &pids, status_for),
        );
        assert_eq!(fallback, Some(expected));

        // A child that exits mid-walk also triggers the PPid fallback instead
        // of silently dropping its branch.
        let vanished = linux::walk_children(
            10,
            |pid| match pid {
                10 => Ok(vec![20, 404]),
                20 => Ok(vec![30]),
                _ => Ok(vec![]),
            },
            status_for,
        );
        assert_eq!(vanished, linux::ChildrenWalk::Incomplete);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn linux_periodically_checks_for_workers_missing_from_growing_samples() {
        let mut memory = settled_hidden_renderer(800 * MIB);
        for minute in 15..=19 {
            let sample = linux::resolve_footprint(
                memory.sampling_baseline(),
                || linux::ChildrenWalk::Complete(Some(900 * MIB)),
                || Some(1100 * MIB),
            )
            .unwrap();
            assert_eq!(
                memory.sampled(at(minute), 1, sample),
                (minute == 19).then_some(800 * MIB)
            );
        }
        assert_eq!(memory.sampling_baseline(), Some(800 * MIB));
    }

    #[test]
    fn linux_lower_baseline_is_verified_against_proc_scan() {
        // Steady or growing sample above baseline uses children directly without
        // scanning /proc.
        let mut scanned = false;
        let steady = linux::resolve_footprint(
            Some(800 * MIB),
            || linux::ChildrenWalk::Complete(Some(850 * MIB)),
            || {
                scanned = true;
                Some(850 * MIB)
            },
        );
        assert_eq!(steady, Some(850 * MIB));
        assert!(!scanned);

        // A transient `children` race omitting a sibling returns a lower sum:
        // verify with the full /proc PPid scan so the baseline cannot drop.
        let mut verified = false;
        let raced = linux::resolve_footprint(
            Some(800 * MIB),
            || linux::ChildrenWalk::Complete(Some(600 * MIB)),
            || {
                verified = true;
                Some(800 * MIB)
            },
        );
        assert!(verified);
        assert_eq!(raced, Some(800 * MIB));

        // A genuine memory drop confirmed by /proc scan is accepted and lowers
        // the baseline.
        let mut memory = settled_hidden_renderer(800 * MIB);
        let dropped = linux::resolve_footprint(
            memory.sampling_baseline(),
            || linux::ChildrenWalk::Complete(Some(600 * MIB)),
            || Some(600 * MIB),
        );
        assert_eq!(dropped, Some(600 * MIB));
        assert_eq!(memory.sampled(at(16), 1, dropped.unwrap()), None);
        assert_eq!(memory.baseline, Some(600 * MIB));

        // Initial baseline (None) always uses the authoritative /proc scan.
        let mut initial_scanned = false;
        let initial = linux::resolve_footprint(
            None,
            || panic!("initial baseline should not rely on unverified children walk"),
            || {
                initial_scanned = true;
                Some(800 * MIB)
            },
        );
        assert!(initial_scanned);
        assert_eq!(initial, Some(800 * MIB));
    }
}
