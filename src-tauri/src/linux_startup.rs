//! GTK/WebKit environment defaults, applied before either library starts.

use std::ffi::OsString;

fn should_default_to_http1(force_http1: Option<OsString>, allow_http2: Option<OsString>) -> bool {
    force_http1.is_none() && allow_http2.as_deref() != Some(std::ffi::OsStr::new("1"))
}

/// NVIDIA's proprietary driver gained Wayland explicit sync in 555; before
/// that, WebKit's DMA-BUF renderer could paint blank, black or garbled frames.
/// `version` is `/sys/module/nvidia/version`, which only NVIDIA's proprietary
/// driver creates. Only a version that reads as older than 555 counts: other
/// GPU vendors, nouveau, and a version that cannot be read keep DMA-BUF on.
fn nvidia_driver_predates_explicit_sync(version: Option<&str>) -> bool {
    version
        .and_then(|version| version.trim().split('.').next()?.parse::<u32>().ok())
        .is_some_and(|major| major < 555)
}

/// Keep decisions independent of the process environment so tests can cover
/// desktop combinations without racing GTK or other tests' environment reads.
fn environment_defaults(
    env: impl Fn(&str) -> Option<OsString>,
    nvidia_driver_version: Option<&str>,
) -> Vec<(&'static str, &'static str)> {
    let nonempty = |key| env(key).is_some_and(|value| !value.is_empty());
    let wayland = nonempty("WAYLAND_DISPLAY");
    // Safe mode is opt-in on every desktop: it paints on the CPU with
    // compositing off, and no compositor is known to need that.
    let safe_mode =
        env("CHATPANE_LINUX_WEBKIT_SAFE_MODE").as_deref() == Some(std::ffi::OsStr::new("1"));

    let mut defaults = Vec::new();
    if wayland && !nonempty("DISPLAY") && !nonempty("GDK_BACKEND") {
        defaults.push(("GDK_BACKEND", "wayland"));
    }
    // The DMA-BUF renderer hands frames to the compositor on the GPU. Without
    // it WebKit paints on the CPU and copies every frame into shared memory,
    // which made a large window use two to three times the CPU and turned
    // costly effects such as nested blurs into seconds of lag. Keep the
    // fallback only where DMA-BUF is known to break.
    let old_nvidia = nvidia_driver_predates_explicit_sync(nvidia_driver_version);
    if ((wayland && old_nvidia) || safe_mode) && env("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        defaults.push(("WEBKIT_DISABLE_DMABUF_RENDERER", "1"));
    }
    if safe_mode && env("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        defaults.push(("WEBKIT_DISABLE_COMPOSITING_MODE", "1"));
    }
    // JavaScriptCore requests collection once bytes allocated since the last GC
    // reach `JSC_gcMaxHeapSize`. Default to 64 MiB on Linux so switching chats
    // doesn't let the allocation budget balloon with the live heap (live objects
    // may still exceed 64 MiB), without introducing the extra GC pauses observed
    // at 32 MiB on cold chat switches. Preserve any explicit setting, including
    // `0` for JSC's adaptive threshold.
    if env("JSC_gcMaxHeapSize").is_none() {
        defaults.push(("JSC_gcMaxHeapSize", "67108864"));
    }
    defaults
}

/// Demote only codecs with a usable software replacement, including the
/// stateless factory names used before GStreamer 1.24.
fn nvdec_demotion(mut software_decoder_usable: impl FnMut(&str) -> bool) -> String {
    let codecs: &[(&str, &[&str])] = &[
        ("avdec_h264", &["nvh264dec", "nvh264sldec"]),
        ("avdec_h265", &["nvh265dec", "nvh265sldec"]),
        ("avdec_av1", &["nvav1dec"]),
        ("avdec_vp8", &["nvvp8dec", "nvvp8sldec"]),
        ("avdec_vp9", &["nvvp9dec", "nvvp9sldec"]),
        ("avdec_mjpeg", &["nvjpegdec"]),
        ("avdec_mpegvideo", &["nvmpegvideodec"]),
        ("avdec_mpeg2video", &["nvmpeg2videodec"]),
        ("avdec_mpeg4", &["nvmpeg4videodec"]),
    ];
    codecs
        .iter()
        .filter(|(software, _)| software_decoder_usable(software))
        .flat_map(|(_, hardware)| hardware.iter().map(|name| format!("{name}:NONE")))
        .collect::<Vec<_>>()
        .join(",")
}

/// Whether to look for NVDEC decoders to demote: only with NVIDIA's
/// proprietary driver loaded (it creates `/sys/module/nvidia/version`; CUDA,
/// and so NVDEC, needs it) and no explicit `GST_PLUGIN_FEATURE_RANK`.
fn wants_nvdec_demotion(
    nvidia_driver_version: Option<&str>,
    feature_rank: Option<&std::ffi::OsStr>,
) -> bool {
    nvidia_driver_version.is_some() && feature_rank.is_none()
}

#[cfg(target_os = "linux")]
pub(crate) fn configure() {
    // Apply GTK/WebKit defaults before GStreamer or worker threads start.
    // SAFETY (every `set_var` here): `run()` calls this before Tauri, GTK, or
    // any worker starts. The only live thread is the debug native-log pump,
    // which never touches the environment.
    let nvidia_driver_version = std::fs::read_to_string("/sys/module/nvidia/version").ok();
    for (key, value) in environment_defaults(
        |key| std::env::var_os(key),
        nvidia_driver_version.as_deref(),
    ) {
        unsafe { std::env::set_var(key, value) };
    }
    // libsoup 3.6.6's HTTP/2 pool stalled on Messenger with all six connections
    // in CLOSE-WAIT, blocking worker startup too. HTTP/1.1 avoids that failure.
    // Keep an opt-out for testing newer system libraries; see docs/sync-recovery.md.
    if should_default_to_http1(
        std::env::var_os("SOUP_FORCE_HTTP1"),
        std::env::var_os("CHATPANE_LINUX_HTTP2"),
    ) {
        unsafe { std::env::set_var("SOUP_FORCE_HTTP1", "1") };
    }
    // Any NVDEC decoder WebKit can autoplug makes the web process load CUDA
    // for Messenger clips, even paused offscreen ones: about 100 MB RAM and
    // 400 MiB VRAM. Only NONE avoids it, which removes NVDEC entirely, so do it
    // only when the corresponding libav decoder can be created instead.
    // GStreamer's registry handles user, system, and AppImage plugin paths.
    // Any explicit GST_PLUGIN_FEATURE_RANK, even empty, opts out. NVDEC needs
    // NVIDIA's proprietary driver, so without it skip loading the registry
    // into this process at all.
    if wants_nvdec_demotion(
        nvidia_driver_version.as_deref(),
        std::env::var_os("GST_PLUGIN_FEATURE_RANK").as_deref(),
    ) && gstreamer::init().is_ok()
    {
        use gstreamer::prelude::*;
        // The registry lists only features of plugins that loaded when scanned.
        // Creating an element would load libav into this process for good
        // (about 35 MB), so a registry lookup is enough.
        let ranks = nvdec_demotion(|name| {
            gstreamer::ElementFactory::find(name)
                .is_some_and(|factory| factory.rank() > gstreamer::Rank::NONE)
        });
        // WebKit's separate web process reads these ranks during its own init.
        if !ranks.is_empty() {
            unsafe { std::env::set_var("GST_PLUGIN_FEATURE_RANK", ranks) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http1_workaround_respects_explicit_environment_and_http2_opt_in() {
        assert!(should_default_to_http1(None, None));
        assert!(should_default_to_http1(None, Some("0".into())));
        assert!(!should_default_to_http1(None, Some("1".into())));
        // libsoup treats presence as enabled, including an empty value or "0".
        for value in ["", "0", "1"] {
            assert!(!should_default_to_http1(Some(value.into()), None));
        }
    }

    #[test]
    fn nvdec_demotion_needs_the_nvidia_driver_and_no_explicit_ranks() {
        assert!(wants_nvdec_demotion(Some("580.95.05\n"), None));
        assert!(!wants_nvdec_demotion(None, None));
        for ranks in ["", "nvh264dec:PRIMARY"] {
            assert!(!wants_nvdec_demotion(
                Some("580.95.05"),
                Some(ranks.as_ref())
            ));
        }
    }

    #[test]
    fn nvdec_ranks_require_a_usable_replacement_for_each_codec() {
        assert!(nvdec_demotion(|_| false).is_empty());
        assert_eq!(
            nvdec_demotion(|name| matches!(name, "avdec_h264" | "avdec_vp9")),
            "nvh264dec:NONE,nvh264sldec:NONE,nvvp9dec:NONE,nvvp9sldec:NONE"
        );
    }

    fn defaults(values: &[(&str, &str)]) -> Vec<(&'static str, &'static str)> {
        defaults_with_nvidia(values, None)
    }

    fn defaults_with_nvidia(
        values: &[(&str, &str)],
        nvidia_driver_version: Option<&str>,
    ) -> Vec<(&'static str, &'static str)> {
        environment_defaults(
            |key| {
                values
                    .iter()
                    .find(|(name, _)| *name == key)
                    .map(|(_, value)| OsString::from(value))
            },
            nvidia_driver_version,
        )
    }

    const DMABUF: (&str, &str) = ("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    const COMPOSITING: (&str, &str) = ("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    const JSC_GC_MAX_HEAP: (&str, &str) = ("JSC_gcMaxHeapSize", "67108864");
    const WAYLAND: (&str, &str) = ("WAYLAND_DISPLAY", "wayland-0");

    #[test]
    fn pure_wayland_selects_gtk_backend_and_keeps_dmabuf() {
        assert_eq!(
            defaults(&[WAYLAND]),
            [("GDK_BACKEND", "wayland"), JSC_GC_MAX_HEAP]
        );
        assert_eq!(
            defaults(&[WAYLAND, ("DISPLAY", ""), ("GDK_BACKEND", "")]),
            [("GDK_BACKEND", "wayland"), JSC_GC_MAX_HEAP]
        );
    }

    #[test]
    fn nvidia_drivers_before_explicit_sync_keep_the_dmabuf_fallback_on_wayland() {
        for old in ["550.144.03", "470.256.02\n"] {
            assert_eq!(
                defaults_with_nvidia(&[WAYLAND], Some(old)),
                [("GDK_BACKEND", "wayland"), DMABUF, JSC_GC_MAX_HEAP],
                "{old:?}"
            );
        }
        // Current drivers, and anything that is not a readable old NVIDIA
        // version (no NVIDIA module: Intel, AMD, nouveau), keep DMA-BUF on.
        for current in ["555.42.02", "615.78.08\n", "", "garbage"] {
            assert_eq!(
                defaults_with_nvidia(&[WAYLAND], Some(current)),
                [("GDK_BACKEND", "wayland"), JSC_GC_MAX_HEAP],
                "{current:?}"
            );
        }
        assert_eq!(
            defaults_with_nvidia(&[("DISPLAY", ":0")], Some("550.144.03")),
            [JSC_GC_MAX_HEAP]
        );
        assert_eq!(
            defaults_with_nvidia(
                &[WAYLAND, ("WEBKIT_DISABLE_DMABUF_RENDERER", "0")],
                Some("550.144.03")
            ),
            [("GDK_BACKEND", "wayland"), JSC_GC_MAX_HEAP]
        );
    }

    #[test]
    fn backend_defaults_leave_x11_xwayland_and_explicit_choices_alone() {
        assert_eq!(defaults(&[]), [JSC_GC_MAX_HEAP]);
        assert_eq!(defaults(&[("DISPLAY", ":0")]), [JSC_GC_MAX_HEAP]);
        assert_eq!(defaults(&[("WAYLAND_DISPLAY", "")]), [JSC_GC_MAX_HEAP]);
        assert_eq!(defaults(&[WAYLAND, ("DISPLAY", ":0")]), [JSC_GC_MAX_HEAP]);
        for backend in ["x11", "wayland", "wayland,x11,*"] {
            assert_eq!(
                defaults(&[WAYLAND, ("GDK_BACKEND", backend)]),
                [JSC_GC_MAX_HEAP]
            );
        }
    }

    #[test]
    fn only_safe_mode_1_requests_both_fallbacks_independently_of_backend_selection() {
        assert_eq!(
            defaults(&[("DISPLAY", ":0"), ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", "1")]),
            [DMABUF, COMPOSITING, JSC_GC_MAX_HEAP]
        );
        assert_eq!(
            defaults(&[WAYLAND, ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", "1")]),
            [
                ("GDK_BACKEND", "wayland"),
                DMABUF,
                COMPOSITING,
                JSC_GC_MAX_HEAP
            ]
        );
        for value in ["0", "", "auto", "invalid"] {
            assert_eq!(
                defaults(&[WAYLAND, ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", value)]),
                [("GDK_BACKEND", "wayland"), JSC_GC_MAX_HEAP],
                "{value:?}"
            );
        }
    }

    #[test]
    fn explicit_webkit_overrides_win_even_over_forced_safe_mode() {
        for value in ["0", "1", ""] {
            assert!(
                defaults(&[
                    ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", "1"),
                    ("WEBKIT_DISABLE_DMABUF_RENDERER", value),
                    ("WEBKIT_DISABLE_COMPOSITING_MODE", value),
                    ("JSC_gcMaxHeapSize", value),
                ])
                .is_empty()
            );
        }
        assert_eq!(
            defaults(&[
                ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", "1"),
                ("WEBKIT_DISABLE_DMABUF_RENDERER", "0"),
                ("JSC_gcMaxHeapSize", "0"),
            ]),
            [COMPOSITING]
        );
        assert_eq!(
            defaults(&[
                ("CHATPANE_LINUX_WEBKIT_SAFE_MODE", "1"),
                ("WEBKIT_DISABLE_COMPOSITING_MODE", "0"),
                ("JSC_gcMaxHeapSize", "33554432"),
            ]),
            [DMABUF]
        );
    }
}
