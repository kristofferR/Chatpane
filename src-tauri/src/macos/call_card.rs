//! Chatpane's incoming-call card (#347): a panel in the corner where macOS
//! shows notifications, up while a call rings. A system notification would
//! leave after a few seconds and keep Answer and Decline behind its Options
//! button.
//!
//! The card is AppKit's own: the system's notification surface, labels and
//! symbols. It is a panel that never activates Chatpane, so it comes up, and
//! its buttons work, while the user stays in the app they are in.

use std::cell::RefCell;
use std::collections::HashMap;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, NSObject, NSObjectProtocol, Sel};
use objc2::{
    AllocAnyThread, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message, class,
    define_class, msg_send, sel,
};
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSApplication, NSBackingStoreType, NSBezierPath, NSBox,
    NSBoxType, NSButton, NSColor, NSFont, NSFontWeightMedium, NSFontWeightRegular,
    NSFontWeightSemibold, NSGlassEffectView, NSImage, NSImageResizingMode, NSImageScaling,
    NSImageSymbolConfiguration, NSImageView, NSLayoutAttribute, NSLayoutConstraint,
    NSLayoutConstraintOrientation, NSLineBreakMode, NSPanel, NSResponder, NSScreen, NSStackView,
    NSStackViewDistribution, NSStatusWindowLevel, NSTextField, NSTitlePosition,
    NSUserInterfaceLayoutOrientation, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
    NSVisualEffectState, NSVisualEffectView, NSWindowCollectionBehavior, NSWindowStyleMask,
    NSWorkspace,
};
use objc2_foundation::{
    NSArray, NSData, NSEdgeInsets, NSNumber, NSPoint, NSRect, NSSize, NSString,
};

use crate::notifications::call::{AlertText, CallAction};

/// A notification banner's width.
const WIDTH: f64 = 344.0;
const HEIGHT: f64 = 76.0;
/// With a third line for the group's name.
const GROUP_HEIGHT: f64 = 92.0;
/// From the screen's top and right edges, where notifications sit.
const MARGIN: f64 = 12.0;
const RADIUS: f64 = 22.0;
const PADDING: f64 = 12.0;
const FACE: f64 = 52.0;
const BADGE: f64 = 22.0;
const BUTTON: f64 = 42.0;
/// The Answer button's ringing: one burst of shaking and the pause after it.
const RING_SECONDS: f64 = 1.4;
/// How much of that is the shaking.
const RING_SHARE: f64 = 0.4;
/// Left and right swings in one burst, and how far each goes.
const RING_SWINGS: usize = 14;
const RING_REACH: f64 = 4.0;
/// How far to the right the card starts before it slides in.
const SLIDE: f64 = 28.0;

pub(crate) struct Card {
    pub(crate) text: AlertText,
    pub(crate) video: bool,
    /// The caller's picture as PNG data.
    pub(crate) picture: Option<Vec<u8>>,
}

thread_local! {
    /// The cards on screen, by alert id. Main thread.
    static CARDS: RefCell<HashMap<u64, Retained<NSPanel>>> = RefCell::new(HashMap::new());
}

/// Show the card for a ringing call.
pub(crate) fn show(app: &tauri::AppHandle, native_id: u64, card: Card) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let height = if card.text.group.is_empty() {
            HEIGHT
        } else {
            GROUP_HEIGHT
        };
        let Some(frame) = corner_frame(mtm, height) else {
            log::warn!("no screen to show the call card on");
            return;
        };
        let panel = panel(mtm, frame);
        let content = content(mtm, &handle, native_id, &card);
        panel.setContentView(Some(&surface(mtm, &content)));

        // In from the right, as a notification comes.
        let mut start = frame;
        start.origin.x += SLIDE;
        panel.setFrame_display(start, false);
        panel.setAlphaValue(0.0);
        panel.orderFrontRegardless();
        let animated = panel.animator();
        animated.setFrame_display(frame, true);
        animated.setAlphaValue(1.0);

        if let Some(replaced) = CARDS.with_borrow_mut(|cards| cards.insert(native_id, panel)) {
            replaced.orderOut(None);
        }
    });
}

/// Take an alert's card off the screen.
pub(crate) fn close(app: &tauri::AppHandle, native_id: u64) {
    let _ = app.run_on_main_thread(move || {
        if let Some(panel) = CARDS.with_borrow_mut(|cards| cards.remove(&native_id)) {
            panel.orderOut(None);
        }
    });
}

/// Where notifications sit on the screen with the menu bar.
fn corner_frame(mtm: MainThreadMarker, height: f64) -> Option<NSRect> {
    let area = NSScreen::screens(mtm).firstObject()?.visibleFrame();
    Some(NSRect::new(
        NSPoint::new(
            area.origin.x + area.size.width - WIDTH - MARGIN,
            area.origin.y + area.size.height - height - MARGIN,
        ),
        NSSize::new(WIDTH, height),
    ))
}

/// A see-through panel over every Space and full-screen app. Clicks reach
/// its buttons without making Chatpane the active app.
fn panel(mtm: MainThreadMarker, frame: NSRect) -> Retained<NSPanel> {
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
        mtm.alloc(),
        frame,
        NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
        NSBackingStoreType::Buffered,
        false,
    );
    // SAFETY: the panel is kept in `CARDS` and released from there.
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setFloatingPanel(true);
    panel.setLevel(NSStatusWindowLevel);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(true);
    panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    panel
}

/// The system's own surface under the card: Liquid Glass where macOS has it,
/// a notification's vibrancy before that.
fn surface(mtm: MainThreadMarker, content: &NSView) -> Retained<NSView> {
    if AnyClass::get(c"NSGlassEffectView").is_some() {
        let glass = NSGlassEffectView::new(mtm);
        glass.setCornerRadius(RADIUS);
        glass.setContentView(Some(content));
        fill(content, &glass);
        return Retained::into_super(glass);
    }
    let vibrancy = NSVisualEffectView::new(mtm);
    vibrancy.setMaterial(NSVisualEffectMaterial::Popover);
    vibrancy.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    vibrancy.setState(NSVisualEffectState::Active);
    // The mask rounds the surface, and the window's shadow with it.
    let draw = RcBlock::new(|rect: NSRect| {
        NSColor::blackColor().set();
        NSBezierPath::bezierPathWithRoundedRect_xRadius_yRadius(rect, RADIUS, RADIUS).fill();
        Bool::YES
    });
    let edge = RADIUS * 2.0 + 1.0;
    let mask = NSImage::imageWithSize_flipped_drawingHandler(NSSize::new(edge, edge), false, &draw);
    mask.setCapInsets(NSEdgeInsets {
        top: RADIUS,
        left: RADIUS,
        bottom: RADIUS,
        right: RADIUS,
    });
    mask.setResizingMode(NSImageResizingMode::Stretch);
    vibrancy.setMaskImage(Some(&mask));
    vibrancy.addSubview(content);
    fill(content, &vibrancy);
    Retained::into_super(vibrancy)
}

struct Alert {
    app: tauri::AppHandle,
    native_id: u64,
}

define_class!(
    // SAFETY: NSView allows subclassing, and nothing here breaks what it
    // expects of a view. The class has no `Drop`.
    #[unsafe(super(NSView, NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "ChatpaneCallCardView"]
    #[ivars = Alert]
    struct CardView;

    impl CardView {
        /// The whole card is one click target, apart from its buttons.
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, point: NSPoint) -> Option<Retained<NSView>> {
            // SAFETY: NSView's own hit test, with the point it was given.
            let hit: Option<Retained<NSView>> = unsafe { msg_send![super(self), hitTest: point] };
            match hit {
                Some(hit) if hit.isKindOfClass(NSButton::class()) => Some(hit),
                Some(_) => Some(Retained::into_super(self.retain())),
                None => None,
            }
        }

        /// The panel never becomes the key window, so every click is a first one.
        #[unsafe(method(acceptsFirstMouse:))]
        fn accepts_first_mouse(&self, _event: Option<&AnyObject>) -> bool {
            true
        }

        /// A click on the card opens Chatpane on Messenger's own dialog.
        #[unsafe(method(mouseUp:))]
        fn mouse_up(&self, _event: &AnyObject) {
            self.act(None);
        }

        #[unsafe(method(chatpaneAnswer:))]
        fn answer(&self, _sender: Option<&AnyObject>) {
            self.act(Some(CallAction::Answer));
        }

        #[unsafe(method(chatpaneDecline:))]
        fn decline(&self, _sender: Option<&AnyObject>) {
            self.act(Some(CallAction::Decline));
        }
    }
);

impl CardView {
    fn act(&self, action: Option<CallAction>) {
        let alert = self.ivars();
        crate::notifications::call::on_action(alert.app.clone(), alert.native_id, action, None);
    }
}

/// The caller, the call and the two buttons, in a row.
fn content(
    mtm: MainThreadMarker,
    app: &tauri::AppHandle,
    native_id: u64,
    card: &Card,
) -> Retained<CardView> {
    let view = mtm.alloc::<CardView>().set_ivars(Alert {
        app: app.clone(),
        native_id,
    });
    // SAFETY: NSView's initializer, on the main thread.
    let view: Retained<CardView> = unsafe { msg_send![super(view), init] };

    let face = face(mtm, card.picture.as_deref());
    let text = text(mtm, &card.text, card.video);
    let decline = round_button(
        mtm,
        &view,
        sel!(chatpaneDecline:),
        ("phone.down.fill", "✕"),
        &NSColor::systemRedColor(),
        CallAction::Decline.title(),
    );
    let answer = round_button(
        mtm,
        &view,
        sel!(chatpaneAnswer:),
        (
            if card.video {
                "video.fill"
            } else {
                "phone.fill"
            },
            "✓",
        ),
        &NSColor::systemGreenColor(),
        CallAction::Answer.title(),
    );
    ring(&answer);

    let row = NSStackView::stackViewWithViews(
        &NSArray::from_slice(&[&*face, &*text, &*decline, &*answer]),
        mtm,
    );
    row.setOrientation(NSUserInterfaceLayoutOrientation::Horizontal);
    // The text takes the room the picture and the buttons leave.
    row.setDistribution(NSStackViewDistribution::Fill);
    row.setAlignment(NSLayoutAttribute::CenterY);
    row.setSpacing(PADDING);
    row.setCustomSpacing_afterView(8.0, &decline);
    row.setEdgeInsets(NSEdgeInsets {
        top: 0.0,
        left: PADDING,
        bottom: 0.0,
        right: PADDING,
    });
    view.addSubview(&row);
    fill(&row, &view);
    view
}

/// The caller's picture with Chatpane's icon on its corner, as a message
/// notification shows a sender. Without a picture, Chatpane's icon alone.
fn face(mtm: MainThreadMarker, picture: Option<&[u8]>) -> Retained<NSView> {
    let holder = NSView::new(mtm);
    size(&holder, FACE, FACE);
    let app_icon = NSApplication::sharedApplication(mtm).applicationIconImage();
    let portrait =
        picture.and_then(|png| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(png)));
    let Some(portrait) = portrait else {
        if let Some(app_icon) = app_icon {
            let icon = image_view(mtm, &app_icon);
            holder.addSubview(&icon);
            fill(&icon, &holder);
        }
        return holder;
    };
    let portrait = image_view(mtm, &portrait);
    portrait.setWantsLayer(true);
    // SAFETY: a layer-backed view's layer, on the main thread; nil is checked.
    unsafe {
        let layer: *mut AnyObject = msg_send![&*portrait, layer];
        if !layer.is_null() {
            let _: () = msg_send![layer, setCornerRadius: FACE / 2.0];
            let _: () = msg_send![layer, setMasksToBounds: true];
        }
    }
    holder.addSubview(&portrait);
    fill(&portrait, &holder);
    if let Some(app_icon) = app_icon {
        let badge = image_view(mtm, &app_icon);
        size(&badge, BADGE, BADGE);
        holder.addSubview(&badge);
        NSLayoutConstraint::activateConstraints(&NSArray::from_retained_slice(&[
            badge
                .trailingAnchor()
                .constraintEqualToAnchor(&holder.trailingAnchor()),
            badge
                .bottomAnchor()
                .constraintEqualToAnchor(&holder.bottomAnchor()),
        ]));
    }
    holder
}

fn image_view(mtm: MainThreadMarker, image: &NSImage) -> Retained<NSImageView> {
    let view = NSImageView::imageViewWithImage(image, mtm);
    view.setImageScaling(NSImageScaling::ScaleProportionallyUpOrDown);
    view
}

/// Who is calling, the group it is in, and what kind of call it is.
fn text(mtm: MainThreadMarker, text: &AlertText, video: bool) -> Retained<NSView> {
    // SAFETY: AppKit's font weight constants.
    let (semibold, regular) = unsafe { (NSFontWeightSemibold, NSFontWeightRegular) };
    let secondary = NSColor::secondaryLabelColor();
    let small = NSFont::systemFontOfSize_weight(13.0, regular);
    let name = label(
        mtm,
        &text.title,
        &NSFont::systemFontOfSize_weight(15.0, semibold),
        &NSColor::labelColor(),
    );
    let mut lines: Vec<Retained<NSView>> = vec![Retained::into_super(Retained::into_super(name))];
    if !text.group.is_empty() {
        let group = label(mtm, &text.group, &small, &secondary);
        lines.push(Retained::into_super(Retained::into_super(group)));
    }
    let kind = label(mtm, text.kind, &small, &secondary);
    lines.push(
        match symbol(if video { "video.fill" } else { "phone.fill" }, 11.0) {
            Some(image) => {
                let glyph = NSImageView::imageViewWithImage(&image, mtm);
                glyph.setContentTintColor(Some(&secondary));
                let row = NSStackView::stackViewWithViews(
                    &NSArray::from_slice(&[&***glyph, &***kind]),
                    mtm,
                );
                row.setSpacing(4.0);
                row.setAlignment(NSLayoutAttribute::CenterY);
                Retained::into_super(row)
            }
            None => Retained::into_super(Retained::into_super(kind)),
        },
    );
    let column = NSStackView::stackViewWithViews(&NSArray::from_retained_slice(&lines), mtm);
    column.setOrientation(NSUserInterfaceLayoutOrientation::Vertical);
    column.setAlignment(NSLayoutAttribute::Leading);
    column.setSpacing(1.0);
    column.setContentHuggingPriority_forOrientation(1.0, NSLayoutConstraintOrientation::Horizontal);
    Retained::into_super(column)
}

/// One line of text that ends in an ellipsis when it does not fit.
fn label(
    mtm: MainThreadMarker,
    text: &str,
    font: &NSFont,
    color: &NSColor,
) -> Retained<NSTextField> {
    let label = NSTextField::labelWithString(&NSString::from_str(text), mtm);
    label.setFont(Some(font));
    label.setTextColor(Some(color));
    label.setLineBreakMode(NSLineBreakMode::ByTruncatingTail);
    label.setContentCompressionResistancePriority_forOrientation(
        250.0,
        NSLayoutConstraintOrientation::Horizontal,
    );
    label
}

/// An SF Symbol, where macOS has them (11 and later).
fn symbol(name: &str, point_size: f64) -> Option<Retained<NSImage>> {
    if !objc2::available!(macos = 11.0) {
        return None;
    }
    let image = NSImage::imageWithSystemSymbolName_accessibilityDescription(
        &NSString::from_str(name),
        None,
    )?;
    // SAFETY: AppKit's font weight constant.
    let weight = unsafe { NSFontWeightMedium };
    image.imageWithSymbolConfiguration(
        &NSImageSymbolConfiguration::configurationWithPointSize_weight(point_size, weight),
    )
}

/// A round, filled button as a call's Answer and Decline are drawn: the disc,
/// a white symbol, and over both a button that draws nothing and takes the
/// click. `glyph` is the symbol's name and what stands in for it before
/// macOS 11.
fn round_button(
    mtm: MainThreadMarker,
    target: &CardView,
    action: Sel,
    glyph: (&str, &str),
    color: &NSColor,
    title: &str,
) -> Retained<NSView> {
    let holder = NSView::new(mtm);
    size(&holder, BUTTON, BUTTON);

    let disc = NSBox::new(mtm);
    disc.setBoxType(NSBoxType::Custom);
    disc.setTitlePosition(NSTitlePosition::NoTitle);
    disc.setBorderWidth(0.0);
    disc.setCornerRadius(BUTTON / 2.0);
    disc.setFillColor(color);
    holder.addSubview(&disc);
    fill(&disc, &holder);

    let white = NSColor::whiteColor();
    let drawn: Retained<NSView> = match symbol(glyph.0, 18.0) {
        Some(image) => {
            let view = NSImageView::imageViewWithImage(&image, mtm);
            view.setContentTintColor(Some(&white));
            Retained::into_super(Retained::into_super(view))
        }
        None => {
            // SAFETY: AppKit's font weight constant.
            let weight = unsafe { NSFontWeightSemibold };
            let font = NSFont::systemFontOfSize_weight(18.0, weight);
            Retained::into_super(Retained::into_super(label(mtm, glyph.1, &font, &white)))
        }
    };
    holder.addSubview(&drawn);
    drawn.setTranslatesAutoresizingMaskIntoConstraints(false);
    NSLayoutConstraint::activateConstraints(&NSArray::from_retained_slice(&[
        drawn
            .centerXAnchor()
            .constraintEqualToAnchor(&holder.centerXAnchor()),
        drawn
            .centerYAnchor()
            .constraintEqualToAnchor(&holder.centerYAnchor()),
    ]));

    let title = NSString::from_str(title);
    let target: &AnyObject = target.as_ref();
    // SAFETY: `action` is a method of `target` that takes the sender, and the
    // card's view holds this button, so the target outlives it.
    let button = unsafe {
        NSButton::buttonWithTitle_target_action(&NSString::new(), Some(target), Some(action), mtm)
    };
    button.setBordered(false);
    button.setTransparent(true);
    button.setToolTip(Some(&title));
    // SAFETY: NSAccessibility's setter, with a string.
    unsafe {
        let _: () = msg_send![&*button, setAccessibilityLabel: &*title];
    }
    holder.addSubview(&button);
    fill(&button, &holder);

    holder
}

/// Ring the Answer button: it shakes hard from side to side in bursts, as a
/// phone buzzes on a table, for as long as the card is up. The render server
/// moves the layer; nothing is redrawn. Still where Reduce Motion is on.
fn ring(button: &NSView) {
    // SAFETY: NSWorkspace's accessibility setting, read on the main thread.
    let still: bool = unsafe {
        msg_send![
            &*NSWorkspace::sharedWorkspace(),
            accessibilityDisplayShouldReduceMotion
        ]
    };
    if still {
        return;
    }
    let mut offsets = vec![0.0];
    let mut times = vec![0.0];
    for swing in 1..=RING_SWINGS {
        let side = if swing % 2 == 0 { 1.0 } else { -1.0 };
        // The last swings die down.
        let reach = RING_REACH * f64::min(1.0, (RING_SWINGS + 1 - swing) as f64 / 3.0);
        offsets.push(side * reach);
        times.push(RING_SHARE * swing as f64 / (RING_SWINGS + 1) as f64);
    }
    offsets.extend([0.0, 0.0]);
    times.extend([RING_SHARE, 1.0]);
    let numbers = |values: &[f64]| {
        let numbers: Vec<_> = values
            .iter()
            .map(|value| NSNumber::new_f64(*value))
            .collect();
        NSArray::from_retained_slice(&numbers)
    };
    button.setWantsLayer(true);
    // SAFETY: Core Animation on the view's own layer, on the main thread,
    // with the argument types the headers declare; nil is checked.
    unsafe {
        let layer: *mut AnyObject = msg_send![button, layer];
        if layer.is_null() {
            return;
        }
        let shake: *mut AnyObject = msg_send![
            class!(CAKeyframeAnimation),
            animationWithKeyPath: &*NSString::from_str("transform.translation.x")
        ];
        let _: () = msg_send![shake, setValues: &*numbers(&offsets)];
        let _: () = msg_send![shake, setKeyTimes: &*numbers(&times)];
        let _: () = msg_send![shake, setDuration: RING_SECONDS];
        let _: () = msg_send![shake, setRepeatCount: f32::INFINITY];
        let _: () = msg_send![layer, addAnimation: shake, forKey: &*NSString::from_str("ring")];
    }
}

fn size(view: &NSView, width: f64, height: f64) {
    view.setTranslatesAutoresizingMaskIntoConstraints(false);
    NSLayoutConstraint::activateConstraints(&NSArray::from_retained_slice(&[
        view.widthAnchor().constraintEqualToConstant(width),
        view.heightAnchor().constraintEqualToConstant(height),
    ]));
}

/// Keep `view` at the edges of `container`.
fn fill(view: &NSView, container: &NSView) {
    view.setTranslatesAutoresizingMaskIntoConstraints(false);
    NSLayoutConstraint::activateConstraints(&NSArray::from_retained_slice(&[
        view.leadingAnchor()
            .constraintEqualToAnchor(&container.leadingAnchor()),
        view.trailingAnchor()
            .constraintEqualToAnchor(&container.trailingAnchor()),
        view.topAnchor()
            .constraintEqualToAnchor(&container.topAnchor()),
        view.bottomAnchor()
            .constraintEqualToAnchor(&container.bottomAnchor()),
    ]));
}
