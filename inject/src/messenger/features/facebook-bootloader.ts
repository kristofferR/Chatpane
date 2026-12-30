/* --------------------- Facebook preload link cleanup --------------------- */
// Facebook's Bootloader adds a `<link rel=preload>` next to every script and
// stylesheet it loads, and never removes it: a long session keeps a hundred or
// so finished preloads, each holding its resource. Drop them once they finish.
// Load and error events do not bubble, but a capture listener on the document
// sees them, so no DOM observer is needed. The component map pruning half of
// the Bootloader work lives in the module interceptor (facebook-modules.ts).
import { isReleasablePreload } from "../lib/facebook-bootloader";

export function initFacebookBootloader() {
  const release = (event: Event) => {
    const link = event.target;
    if (!event.isTrusted || !(link instanceof HTMLLinkElement)) return;
    if (
      isReleasablePreload({
        as: link.getAttribute("as") ?? "",
        hasBootloaderHash: link.hasAttribute("data-bootloader-hash"),
        hasId: link.id !== "",
        rel: link.rel,
      })
    ) {
      link.remove();
    }
  };
  document.addEventListener("load", release, true);
  document.addEventListener("error", release, true);
}
