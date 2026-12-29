import { test } from "bun:test";
import { chromium, runBrowserHarness } from "../../../browser-harness";
import type { initComposerKeys } from "../features/composer-keys";

test.skipIf(!chromium)(
  "Escape closes a picker before cancelling a reply and preserves the draft",
  () =>
    runBrowserHarness(
      "composer-escape",
      `
    import { initComposerKeys } from "../features/composer-keys";
    (${exerciseEscape.toString()})(initComposerKeys);
    `,
      "/messages/t/456/",
      `<main role="main">
      <div role="log"><div id="row" role="row" tabindex="-1">Message</div></div>
      <div id="bar"><div><div><div><h3>Replying</h3></div><div>Quoted text</div></div>
        <button role="button" id="close">Cancel</button></div></div>
      <div role="region">
        <div role="textbox" contenteditable="true" id="box">draft</div>
        <button role="button" id="trigger" aria-expanded="true">GIF</button>
      </div>
      <input id="search">
    </main>
    <div role="dialog" id="picker"><input id="query"></div>
    <input id="outside">
    <div role="dialog" hidden></div>`,
    ),
  60_000,
);

async function exerciseEscape(init: typeof initComposerKeys) {
  const el = (id: string) => document.getElementById(id)!;
  const box = el("box");
  const trigger = el("trigger");
  const picker = el("picker");
  const assert = (condition: boolean, label: string) => {
    if (!condition) throw new Error(label);
  };
  const pressEscape = (options: KeyboardEventInit = {}) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  const tick = () => new Promise((resolve) => setTimeout(resolve, 40));
  try {
    init();
    let clicks = 0;
    el("close").onclick = () => {
      clicks++;
      el("bar").hidden = true;
      box.blur();
    };
    el("query").focus();
    assert(pressEscape(), "Messenger handles the picker");
    await tick();
    assert(document.activeElement === el("query"), "focus stays in the open picker");
    picker.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    el("row").focus();
    await tick();
    assert(document.activeElement === box, "closed picker returns to editor");
    trigger.focus();
    assert(document.activeElement === box && !clicks, "picker bounced focus back");
    trigger.removeAttribute("aria-expanded");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.click();
    picker.hidden = false;
    el("query").focus();
    assert(pressEscape(), "portalled dialog handles Escape");
    picker.hidden = true;
    el("row").focus();
    await tick();
    assert(document.activeElement === box && !clicks, "portalled picker restores editor");
    trigger.setAttribute("aria-controls", picker.id);
    picker.hidden = false;
    trigger.focus();
    assert(pressEscape(), "the picker can leave focus on its trigger");
    picker.hidden = true;
    el("row").focus();
    await tick();
    assert(document.activeElement === box && !clicks, "trigger-owned picker restores editor");
    trigger.removeAttribute("aria-controls");
    assert(
      pressEscape({ isComposing: true }) &&
        pressEscape({ shiftKey: true }) &&
        pressEscape({ repeat: true }) &&
        pressEscape({ key: "Enter" }),
      "IME, modified Escape, key repeat and Enter",
    );
    box.setAttribute("aria-activedescendant", "candidate");
    assert(pressEscape(), "mention suggestions");
    box.removeAttribute("aria-activedescendant");
    picker.setAttribute("role", "listbox");
    picker.hidden = false;
    assert(pressEscape(), "listbox owns Escape");
    picker.hidden = true;
    // Messenger can move focus before document listeners run.
    const moveToMessages = () => el("row").focus();
    window.addEventListener("keydown", moveToMessages, true);
    assert(!pressEscape(), "reply cancelled");
    window.removeEventListener("keydown", moveToMessages, true);
    await tick();
    assert(
      clicks === 1 && document.activeElement === box && box.textContent === "draft",
      "draft and focus",
    );
    el("bar").hidden = false;
    el("bar").querySelector("h3")!.remove();
    assert(pressEscape() && clicks === 1, "link preview left alone");

    trigger.setAttribute("aria-expanded", "true");
    pressEscape();
    trigger.setAttribute("aria-expanded", "false");
    el("search").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el("search").focus();
    await tick();
    assert(document.activeElement === el("search"), "intentional focus change wins");

    const voice = document.createElement("button");
    voice.setAttribute("role", "button");
    voice.innerHTML =
      '<svg><path d="M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72"/></svg>';
    trigger.after(voice);
    let discarded = false;
    voice.onclick = () => {
      discarded = true;
    };
    el("outside").focus();
    assert(pressEscape() && !discarded, "Escape outside the chat leaves the voice clip alone");
    box.focus();
    assert(!pressEscape() && discarded, "Escape in the chat discards the voice clip");
    el("result").textContent = "PASS";
  } catch (error) {
    el("result").textContent = String(error);
  }
}
