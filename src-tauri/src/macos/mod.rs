//! macOS-only native (objc2) interop: WKWebView transparency, the NSWindow
//! background + appearance observer, the Dock menu, and
//! `UNUserNotificationCenter` delivery.

pub(crate) mod background_render;
pub(crate) mod call_card;
pub(crate) mod clipboard;
pub(crate) mod content_blocker;
pub(crate) mod context_menu;
pub(crate) mod dock;
pub(crate) mod notifications;
pub(crate) mod popup;
pub(crate) mod power;
pub(crate) mod refresh_rate;
pub(crate) mod scrollbars;
pub(crate) mod share;
pub(crate) mod share_intake;
pub(crate) mod theme;
pub(crate) mod title_bar;
