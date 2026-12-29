import { describe, expect, test } from "bun:test";
import {
  type ComposerEnterState,
  isVoiceClipCancelIcon,
  shouldKeepEnterInComposer,
} from "./composer-keys";

const normalEnter: ComposerEnterState = {
  key: "Enter",
  isComposing: false,
  compositionActive: false,
  keyCode: 13,
  requireAccelerator: false,
  acceleratorPressed: false,
  shiftKey: false,
};

describe("shouldKeepEnterInComposer", () => {
  test("keeps every composing Enter away from Messenger", () => {
    expect(shouldKeepEnterInComposer({ ...normalEnter, isComposing: true })).toBe(true);
    expect(shouldKeepEnterInComposer({ ...normalEnter, compositionActive: true })).toBe(true);
    expect(shouldKeepEnterInComposer({ ...normalEnter, keyCode: 229 })).toBe(true);
  });

  test("does not affect ordinary keys or the default Enter behavior", () => {
    expect(shouldKeepEnterInComposer({ ...normalEnter, key: "a", isComposing: true })).toBe(false);
    expect(shouldKeepEnterInComposer(normalEnter)).toBe(false);
  });

  test("requires the platform accelerator only when the option is enabled", () => {
    const optIn = { ...normalEnter, requireAccelerator: true };
    expect(shouldKeepEnterInComposer(optIn)).toBe(true);
    expect(shouldKeepEnterInComposer({ ...optIn, acceleratorPressed: true })).toBe(false);
    expect(shouldKeepEnterInComposer({ ...optIn, shiftKey: true })).toBe(false);
  });
});

test("recognizes the cancel icon by its path, not its label", () => {
  const circle = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z";
  expect(isVoiceClipCancelIcon(`${circle}m2.78 4.72a.75.75 0 0 1 0 1.06L9.06 8`)).toBe(true);
  // The composer's + (More actions) starts with the same circle.
  expect(isVoiceClipCancelIcon(`${circle}M8.001 4a.75.75 0 0 1 .75.75v2.5h2.499`)).toBe(false);
  expect(isVoiceClipCancelIcon("M8 .5A3.5 3.5 0 0 0 4.5 4")).toBe(false);
  expect(isVoiceClipCancelIcon(null)).toBe(false);
});
