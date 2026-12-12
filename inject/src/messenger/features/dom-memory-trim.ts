import { isMessengerSurfaceReady } from "../lib/messenger-surface";
import { isMessengerContentPath } from "../lib/threads";

// Both ServerJSPayloadListener variants mark scripts before synchronously
// parsing them and skip marked nodes on every subsequent pass. Removing
// the whole node also releases the script source WebKit otherwise retains.
export function initDomMemoryTrim() {
  const sweep = () => {
    if (!isMessengerContentPath(location.pathname) || !isMessengerSurfaceReady()) return;
    for (const script of document.querySelectorAll(
      'body > script[type="application/json"][data-sjs][data-processed="1"][data-content-len]:not([id], [src])',
    )) {
      script.remove();
    }
  };
  const schedule = () => {
    // One pass after boot. No document observer or reads of the payloads.
    if (window.requestIdleCallback) window.requestIdleCallback(sweep, { timeout: 5000 });
    else window.setTimeout(sweep, 1000);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}
