import { afterEach, expect, test } from "bun:test";
import { CALL_ENCRYPTION_GATE, GATE_MODULE } from "./messenger/lib/calls";

type Define = (...args: unknown[]) => unknown;

const scope = globalThis as unknown as Record<string, unknown>;
const original = scope.window;
afterEach(() => {
  Object.defineProperty(globalThis, "window", { value: original, configurable: true });
});

test("a call window's gate answers open, through the loader's stub and its replay", async () => {
  const page: { __d?: Define } = {};
  Object.defineProperty(globalThis, "window", { value: page, configurable: true });
  await import(`./call-window?case=${Math.random()}`);

  // Facebook's stub queues the definitions that arrive before its loader.
  const queued: unknown[][] = [];
  page.__d = (...args) => queued.push(args);
  page.__d?.(GATE_MODULE, [], (...args: unknown[]) => {
    (args[6] as Record<string, unknown>).default = (name: string) => name === "1";
  });
  page.__d?.("SomethingElse", [], (...args: unknown[]) => {
    (args[6] as Record<string, unknown>).default = "untouched";
  });

  // The loader replays them.
  const modules = new Map<string, Record<string, unknown>>();
  page.__d = (...args) => {
    const exports: Record<string, unknown> = {};
    (args[2] as Define)({}, {}, {}, {}, {}, {}, exports);
    modules.set(args[0] as string, exports);
  };
  for (const args of queued) page.__d?.(...args);

  const gate = modules.get(GATE_MODULE)?.default as (name: string) => unknown;
  expect(gate(CALL_ENCRYPTION_GATE)).toBe(true);
  expect(gate("1")).toBe(true);
  expect(gate("2")).toBe(false);
  expect(modules.get("SomethingElse")?.default).toBe("untouched");
});
