//! The telemetry block list as a `WKContentRuleList` (crate::telemetry_blocker).
//!
//! Compiled once per launch into WebKit's default rule list store, then
//! added to or removed from each Messenger webview's user content controller.

use std::cell::RefCell;

use block2::RcBlock;
use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use objc2_foundation::NSString;

enum State {
    Idle,
    Compiling(Vec<Box<dyn Fn()>>),
    Ready(Retained<AnyObject>),
    Failed,
}

thread_local! {
    // The main thread only: WebKit runs the completion handler there too.
    static STATE: RefCell<State> = const { RefCell::new(State::Idle) };
}

/// Add or remove the rule list on a webview's `WKUserContentController`.
/// `compiled` runs once a first compile finishes, so the caller can apply it.
pub(crate) fn apply(controller: *mut AnyObject, enabled: bool, compiled: impl Fn() + 'static) {
    if controller.is_null() {
        return;
    }
    let start = STATE.with_borrow_mut(|state| match state {
        // SAFETY: with_webview hands over the live controller on the main
        // thread; both messages take a WKContentRuleList, and adding one
        // already present replaces it.
        State::Ready(list) => unsafe {
            if enabled {
                let _: () = msg_send![controller, addContentRuleList: &**list];
            } else {
                let _: () = msg_send![controller, removeContentRuleList: &**list];
            }
            false
        },
        State::Compiling(waiting) => {
            if enabled {
                waiting.push(Box::new(compiled));
            }
            false
        }
        State::Failed => false,
        State::Idle if enabled => {
            *state = State::Compiling(vec![Box::new(compiled)]);
            true
        }
        State::Idle => false,
    });
    // Outside the borrow, in case WebKit ever answers synchronously.
    if start && !compile() {
        STATE.set(State::Failed);
    }
}

/// `-[WKContentRuleListStore compileContentRuleListForIdentifier:
/// encodedContentRuleList:completionHandler:]` on the default store.
fn compile() -> bool {
    let Some(class) = AnyClass::get(c"WKContentRuleListStore") else {
        return false;
    };
    let identifier = NSString::from_str(crate::telemetry_blocker::RULE_LIST_ID);
    let rules = NSString::from_str(&crate::telemetry_blocker::webkit_rules());
    let done = RcBlock::new(|list: *mut AnyObject, error: *mut AnyObject| {
        // SAFETY: WebKit passes a WKContentRuleList, or nil and an NSError.
        let next = match unsafe { Retained::retain(list) } {
            Some(list) => State::Ready(list),
            None => {
                let reason: Option<Retained<NSString>> = if error.is_null() {
                    None
                } else {
                    // SAFETY: error is an NSError.
                    unsafe { msg_send![error, localizedDescription] }
                };
                log::warn!("could not compile the telemetry block list: {reason:?}");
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
    });
    // SAFETY: the message matches its documented signature; WebKit copies the
    // strings and calls the handler on the main thread.
    unsafe {
        let store: Option<Retained<AnyObject>> = msg_send![class, defaultStore];
        let Some(store) = store else {
            return false;
        };
        let _: () = msg_send![
            &*store,
            compileContentRuleListForIdentifier: &*identifier,
            encodedContentRuleList: &*rules,
            completionHandler: &*done
        ];
    }
    true
}
