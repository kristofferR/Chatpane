import { describe, expect, test } from "bun:test";
import { createScrollActivity } from "./scroll-activity";

describe("createScrollActivity", () => {
  test("runs immediately when idle", () => {
    const target = new EventTarget();
    const activity = createScrollActivity(target, 30);
    let calls = 0;
    expect(activity.isScrolling()).toBe(false);
    activity.afterScroll(() => {
      calls += 1;
    });
    expect(calls).toBe(1);
    activity.dispose();
  });

  test("defers and deduplicates callbacks until scrolling settles", async () => {
    const target = new EventTarget();
    const activity = createScrollActivity(target, 40);
    // Attach listener by checking state once before dispatching scroll.
    expect(activity.isScrolling()).toBe(false);

    target.dispatchEvent(new Event("scroll"));
    expect(activity.isScrolling()).toBe(true);

    let calls = 0;
    const work = () => {
      calls += 1;
    };
    activity.afterScroll(work);
    activity.afterScroll(work);
    expect(calls).toBe(0);

    // Another scroll event extends the settle window.
    await new Promise((resolve) => setTimeout(resolve, 25));
    target.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(calls).toBe(0);
    expect(activity.isScrolling()).toBe(true);

    // Once quiet past settleMs, queued callback runs once.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(activity.isScrolling()).toBe(false);
    expect(calls).toBe(1);
    activity.dispose();
  });

  test("dispose cancels pending settle work", async () => {
    const target = new EventTarget();
    const activity = createScrollActivity(target, 30);
    activity.isScrolling();
    target.dispatchEvent(new Event("scroll"));
    let calls = 0;
    activity.afterScroll(() => {
      calls += 1;
    });
    activity.dispose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toBe(0);
  });
});
