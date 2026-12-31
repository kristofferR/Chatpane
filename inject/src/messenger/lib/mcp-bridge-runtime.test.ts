import { beforeAll, describe, expect, mock, test } from "bun:test";

const bridgePath = new URL("../../../../src-tauri/inject/mcp-bridge.js", import.meta.url);

class FakeElement {
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  readonly childNodes: Array<{ nodeType: number; textContent: string }> = [];
  readonly attributes = new Map<string, string>();
  hidden = false;
  id = "";
  tabIndex = -1;
  checked: boolean | undefined;
  disabled: boolean | undefined;
  display = "block";
  visibility = "visible";
  outerHTML = "<fake></fake>";

  constructor(tagName: string, text = "") {
    this.tagName = tagName.toUpperCase();
    if (text) this.childNodes.push({ nodeType: 3, textContent: text });
  }

  append(...children: FakeElement[]) {
    this.children.push(...children);
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    if (name === "id") return this.id || null;
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string) {
    return (name === "id" && !!this.id) || this.attributes.has(name);
  }

  get textContent(): string {
    return [
      ...this.childNodes.map((node) => node.textContent),
      ...this.children.map((child) => child.textContent),
    ].join("");
  }

  get innerText(): string {
    return this.textContent;
  }
}

interface PageMapResult {
  elements: Array<{ depth: number; text?: string }>;
  content: string;
  maxDepth: number;
  truncated?: boolean;
}

type BridgeListener = (event: { payload: Record<string, unknown> }) => void;

interface BridgeHarness {
  document: {
    documentElement: FakeElement;
    querySelectorAll(selector: string): FakeElement[];
  };
  execute(code: string): unknown;
  executeAsync(code: string): Promise<unknown>;
  sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  window: Record<string, unknown>;
  map(payload: Record<string, unknown>): PageMapResult;
}

let bridgeSource = "";

beforeAll(async () => {
  bridgeSource = await Bun.file(bridgePath).text();
});

function createHarness(
  root: FakeElement,
  configureWindow?: (window: Record<string, unknown>) => void,
  initialStorage: Record<string, string> = {},
): BridgeHarness {
  const listeners = new Map<string, BridgeListener>();
  const callbacks = new Map<number, BridgeListener>();
  const emissions: Array<{ event: string; payload: unknown }> = [];
  let nextCallback = 1;
  const scopes = new Map<string, FakeElement[]>();
  const document = {
    readyState: "complete",
    title: "MCP bridge test",
    documentElement: root,
    body: root,
    querySelector(selector: string) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector: string) {
      if (selector === "[") throw new Error("invalid selector");
      return scopes.get(selector) ?? [];
    },
  };
  const internals = {
    metadata: {
      currentWebview: { label: "main" },
      currentWindow: { label: "main" },
    },
    transformCallback(callback: BridgeListener) {
      const id = nextCallback++;
      callbacks.set(id, callback);
      return id;
    },
    invoke(command: string, args: Record<string, unknown>) {
      if (command === "plugin:event|listen") {
        const callback = callbacks.get(Number(args.handler));
        if (!callback) throw new Error(`missing callback ${String(args.handler)}`);
        listeners.set(String(args.event), callback);
      } else if (command === "plugin:event|emit") {
        emissions.push({ event: String(args.event), payload: args.payload });
      }
      return Promise.resolve();
    },
  };
  const window = { __TAURI_INTERNALS__: internals } as Record<string, unknown>;
  const storage = new Map(Object.entries(initialStorage));
  const sessionStorage = {
    getItem(key: string) {
      return storage.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      storage.set(key, value);
    },
    removeItem(key: string) {
      storage.delete(key);
    },
  };
  configureWindow?.(window);
  const location = { href: "https://www.facebook.com/messages" };
  const quietConsole = { log() {} };

  // Execute the exact committed bridge against a deliberately tiny DOM/Tauri
  // shim. This makes the cap tests exercise the live handler, not a copy.
  new Function(
    "window",
    "document",
    "location",
    "innerWidth",
    "innerHeight",
    "getComputedStyle",
    "console",
    "sessionStorage",
    bridgeSource,
  )(
    window,
    document,
    location,
    1200,
    800,
    (element: FakeElement) => ({
      display: element.display,
      visibility: element.visibility,
    }),
    quietConsole,
    sessionStorage,
  );

  return {
    document,
    execute(code) {
      emissions.length = 0;
      const handler = listeners.get("execute-js");
      if (!handler) throw new Error("execute-js listener was not registered");
      handler({ payload: { _payload: code, _correlationId: "test" } });
      const response = emissions.find((emission) => emission.event === "execute-js-response-test");
      if (!response?.payload || typeof response.payload !== "object") {
        throw new Error("execute-js did not emit a response");
      }
      const result = (response.payload as { result?: unknown }).result;
      if (typeof result !== "string") return result;
      try {
        return JSON.parse(result);
      } catch {
        return result;
      }
    },
    async executeAsync(code) {
      emissions.length = 0;
      const handler = listeners.get("execute-js");
      if (!handler) throw new Error("execute-js listener was not registered");
      handler({ payload: { _payload: code, _correlationId: "test" } });
      for (let turn = 0; turn < 50; turn++) {
        const response = emissions.find(
          (emission) => emission.event === "execute-js-response-test",
        );
        if (response?.payload && typeof response.payload === "object") {
          const result = (response.payload as { result?: unknown }).result;
          return typeof result === "string" ? JSON.parse(result) : result;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      throw new Error("execute-js did not emit a response");
    },
    sessionStorage,
    window,
    map(payload) {
      emissions.length = 0;
      const handler = listeners.get("get-page-map");
      if (!handler) throw new Error("get-page-map listener was not registered");
      handler({ payload: { ...payload, _correlationId: "test" } });
      const response = emissions.find(
        (emission) => emission.event === "get-page-map-response-test",
      );
      if (!response || typeof response.payload !== "string") {
        throw new Error("get-page-map did not emit a serialized response");
      }
      return JSON.parse(response.payload) as PageMapResult;
    },
  };
}

describe("runtime MCP muted-row detection", () => {
  test.each([
    { rightGap: 38, muted: true },
    { rightGap: 65, muted: false },
  ])("classifies a slashed bell with a $rightGap px gap", ({ rightGap, muted }) => {
    class RowElement extends FakeElement {
      readonly selectors = new Map<string, RowElement[]>();
      box = { x: 0, y: 0, width: 300, height: 60 };
      click = mock(() => undefined);

      getBoundingClientRect() {
        return this.box;
      }

      querySelectorAll(selector: string): RowElement[] {
        return this.selectors.get(selector) ?? [];
      }

      querySelector(selector: string) {
        return this.querySelectorAll(selector)[0] ?? null;
      }

      closest(_selector: string) {
        return null;
      }
    }

    const root = new RowElement("div");
    const row = new RowElement("a");
    row.setAttribute("href", "/messages/t/123");
    const svg = new RowElement("svg");
    svg.box = { x: 300 - rightGap - 16, y: 22, width: 16, height: 16 };
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", "0 0 16 16");
    const path = new RowElement("path");
    path.setAttribute("d", "M2.5 6c0-.322");
    svg.selectors.set("path, line, polyline, circle", [path]);
    svg.selectors.set("path[d]", [path]);
    svg.selectors.set("path", [path]);
    row.selectors.set("svg", [svg]);
    const harness = createHarness(root);
    harness.document.querySelectorAll = (selector) =>
      selector === '[role="grid"] a[href*="/t/"], [role="navigation"] a[href*="/t/"]' ? [row] : [];

    expect(harness.execute("__chatpane_mcp_notification_row_probe__")).toMatchObject({
      rows: [
        {
          mute: {
            status: muted ? "muted" : "none",
            rowIconMuted: muted,
            svgShapes: [{ rightGap, pathPrefixMatched: true }],
          },
        },
      ],
    });
    expect(harness.execute("__chatpane_mcp_notification_open_muted_row__")).toEqual({
      applied: muted,
    });
    expect(row.click).toHaveBeenCalledTimes(muted ? 1 : 0);
  });
});

describe("runtime MCP page-map bounds", () => {
  test("composes its Haste instrumentation with an existing define accessor", () => {
    let assigned: unknown;
    const inheritedAssignments: unknown[] = [];
    const root = new FakeElement("div");
    const harness = createHarness(
      root,
      (window) => {
        Object.defineProperty(window, "__d", {
          configurable: true,
          get: () => assigned,
          set: (value) => {
            inheritedAssignments.push(value);
            assigned = value;
          },
        });
      },
      { __chatpane_mcp_perf_profile__: "on" },
    );
    const nativeDefine = mock(() => undefined);

    harness.window.__d = nativeDefine;
    expect(inheritedAssignments).toHaveLength(1);
    expect(inheritedAssignments[0]).not.toBe(nativeDefine);

    (harness.window.__d as (...args: unknown[]) => unknown)(
      "CometNavigationTracing",
      [],
      () => undefined,
    );
    expect(nativeDefine).toHaveBeenCalledTimes(1);
  });

  test("profiles and replaces an exact React component before its dependencies execute", () => {
    for (let arity = 6; arity <= 10; arity++) {
      const root = new FakeElement("div");
      const originalFactory = mock(() => undefined);
      Object.defineProperty(originalFactory, "length", { value: arity });
      let definition:
        | { dependencies: unknown[]; factory: (...args: unknown[]) => unknown }
        | undefined;
      const nativeDefine = (_name: unknown, dependencies: unknown, factory: unknown) => {
        definition = {
          dependencies: dependencies as unknown[],
          factory: factory as (...args: unknown[]) => unknown,
        };
      };
      const harness = createHarness(root, undefined, {
        __chatpane_mcp_component_null__: "OptionalFeature.react",
      });

      harness.window.__d = nativeDefine;
      (harness.window.__d as (...args: unknown[]) => unknown)(
        "OptionalFeature.react",
        ["ExpensiveDependency"],
        originalFactory,
      );

      expect(definition?.dependencies).toEqual([]);
      expect(definition?.factory.length).toBe(arity);
      const unrelatedDefault = () => "unrelated";
      const unrelated = { default: unrelatedDefault };
      const exports: Record<string, unknown> = {};
      const module = { exports };
      const factoryArgs = Array.from({ length: arity }, () => undefined as unknown);
      if (arity > 6) factoryArgs[4] = unrelated;
      factoryArgs[arity - 2] = module;
      factoryArgs[arity - 1] = exports;
      definition?.factory(...factoryArgs);
      expect(originalFactory).not.toHaveBeenCalled();
      expect((exports.default as () => unknown)()).toBeNull();
      expect((module.exports as unknown as () => unknown)()).toBeNull();
      if (arity > 6) expect(unrelated.default).toBe(unrelatedDefault);
      const runtime = harness.window.__CHATPANE_MCP_MODULE_RUNTIME__ as {
        replacedDefinitions: number;
      };
      expect(runtime.replacedDefinitions).toBe(1);
      definition?.factory(...factoryArgs);
      expect(runtime.replacedDefinitions).toBe(1);
    }
  });

  test("records component replacement only after an export mutation succeeds", () => {
    const root = new FakeElement("div");
    let replacementFactory: ((...args: unknown[]) => unknown) | undefined;
    const harness = createHarness(
      root,
      (window) => {
        window.__d = (_name: unknown, _dependencies: unknown, factory: unknown) => {
          replacementFactory = factory as (...args: unknown[]) => unknown;
        };
      },
      { __chatpane_mcp_component_null__: "ReadOnlyFeature.react" },
    );

    (harness.window.__d as (...args: unknown[]) => unknown)(
      "ReadOnlyFeature.react",
      [],
      () => undefined,
    );
    const original = () => "original";
    const exports = {};
    Object.defineProperty(exports, "default", { value: original });
    const module = {};
    Object.defineProperty(module, "exports", { value: original });
    replacementFactory?.(undefined, undefined, undefined, undefined, undefined, module, exports);

    const runtime = harness.window.__CHATPANE_MCP_MODULE_RUNTIME__ as {
      replacedDefinitions: number;
    };
    expect(runtime.replacedDefinitions).toBe(0);
  });

  test("keeps dependencies keyed by exact component experiment", () => {
    const root = new FakeElement("div");
    const harness = createHarness(
      root,
      (window) => {
        window.__d = () => undefined;
      },
      {
        __chatpane_mcp_component_null__: "NullFeature.react",
        __chatpane_mcp_component_passthrough__: "BoundaryFeature.react",
      },
    );

    const define = harness.window.__d as (...args: unknown[]) => unknown;
    define("NullFeature.react", ["NullDependency"], () => undefined);
    define("BoundaryFeature.react", ["BoundaryDependency"], () => undefined);

    const runtime = harness.window.__CHATPANE_MCP_MODULE_RUNTIME__ as {
      componentDependencies: Record<string, string[]>;
    };
    expect(runtime.componentDependencies).toEqual({
      "NullFeature.react": ["NullDependency"],
      "BoundaryFeature.react": ["BoundaryDependency"],
    });
  });

  test.each([5, 11])("profiles React factories with arity %i", (arity) => {
    const root = new FakeElement("div");
    const originalFactory = mock(() => "factory result");
    Object.defineProperty(originalFactory, "length", { value: arity });
    let instrumentedFactory: ((...args: unknown[]) => unknown) | undefined;
    const harness = createHarness(
      root,
      (window) => {
        window.__d = (_name: unknown, _dependencies: unknown, factory: unknown) => {
          instrumentedFactory = factory as (...args: unknown[]) => unknown;
        };
      },
      { __chatpane_mcp_react_profile__: "on" },
    );

    (harness.window.__d as (...args: unknown[]) => unknown)("OddArity.react", [], originalFactory);

    expect(instrumentedFactory?.length).toBe(arity);
    expect(instrumentedFactory?.(...Array.from({ length: arity }))).toBe("factory result");
    expect(originalFactory).toHaveBeenCalledTimes(1);
    const runtime = harness.window.__CHATPANE_MCP_MODULE_RUNTIME__ as {
      reactExecuted: number;
      reactModules: Record<string, { executions: number }>;
    };
    expect(runtime.reactExecuted).toBe(1);
    expect(runtime.reactModules["OddArity.react"]?.executions).toBe(1);
  });

  test("passes through falsy children and persists exact experiment selections", () => {
    const root = new FakeElement("div");
    let factory: ((...args: unknown[]) => unknown) | undefined;
    const harness = createHarness(
      root,
      (window) => {
        window.__d = (_name: unknown, _dependencies: unknown, replacementFactory: unknown) => {
          factory = replacementFactory as (...args: unknown[]) => unknown;
        };
      },
      {
        __chatpane_mcp_component_passthrough__: "LoggingBoundary.react",
      },
    );

    (harness.window.__d as (...args: unknown[]) => unknown)(
      "LoggingBoundary.react",
      ["Logger"],
      () => undefined,
    );
    const exports: Record<string, unknown> = {};
    const module = { exports };
    factory?.(undefined, undefined, undefined, undefined, undefined, module, exports);
    expect((exports.default as (props: { children: unknown }) => unknown)({ children: 0 })).toBe(0);

    expect(harness.execute("__chatpane_mcp_react_profile__:on")).toEqual({
      applied: true,
      reactProfile: "on",
      reloadRequired: true,
    });
    expect(harness.sessionStorage.getItem("__chatpane_mcp_react_profile__")).toBe("on");
  });

  test("records only credential-free HTTPS JavaScript bundles from Facebook's CDN", () => {
    const root = new FakeElement("div");
    const harness = createHarness(root);

    expect(harness.execute("__chatpane_mcp_static_bundle_test_probe__")).toEqual([
      "static.xx.fbcdn.net/bundle.js",
      "static.xx.fbcdn.net/bundle-02.js",
      "static.xx.fbcdn.net/bundle-03.js",
      "static.xx.fbcdn.net/bundle-04.js",
      "static.xx.fbcdn.net/bundle-05.js",
      "static.xx.fbcdn.net/bundle-06.js",
      "static.xx.fbcdn.net/bundle-07.js",
      "static.xx.fbcdn.net/bundle-08.js",
      "static.xx.fbcdn.net/bundle-09.js",
      "static.xx.fbcdn.net/bundle-10.js",
      "static.xx.fbcdn.net/bundle-11.js",
      "static.xx.fbcdn.net/bundle-12.js",
    ]);
  });

  test("clamps depth against a synthetic deep tree", () => {
    const root = new FakeElement("section");
    let parent = root;
    for (let depth = 0; depth < 50; depth++) {
      const child = new FakeElement("section");
      parent.append(child);
      parent = child;
    }
    const harness = createHarness(root);

    const result = harness.map({ maxDepth: 999, includeContent: false });
    expect(result.maxDepth).toBe(30);
    expect(Math.max(...result.elements.map((element) => element.depth))).toBe(30);
  });

  test("truncates excessive visited nodes and element counts", () => {
    const nodeRoot = new FakeElement("div");
    nodeRoot.append(...Array.from({ length: 10_050 }, () => new FakeElement("div")));
    const nodeResult = createHarness(nodeRoot).map({ includeContent: false });
    expect(nodeResult.truncated).toBe(true);

    const elementRoot = new FakeElement("div");
    elementRoot.append(...Array.from({ length: 2_100 }, () => new FakeElement("button")));
    const elementResult = createHarness(elementRoot).map({ includeContent: false });
    expect(elementResult.truncated).toBe(true);
    expect(elementResult.elements).toHaveLength(2_000);
  });

  test("truncates serialized output before the element cap", () => {
    const root = new FakeElement("div");
    root.append(
      ...Array.from({ length: 1_000 }, (_, index) => {
        const button = new FakeElement("button", `${index}-${"x".repeat(300)}`);
        button.id = `button-${index}`;
        return button;
      }),
    );

    const result = createHarness(root).map({ includeContent: true });
    expect(result.truncated).toBe(true);
    expect(result.elements.length).toBeLessThan(2_000);
    expect(JSON.stringify(result).length).toBeLessThan(221_000);
  });

  test("keeps continuous profiling opt-in by default while read-only probes remain functional", () => {
    const root = new FakeElement("div");
    const nativeDefine = mock(() => undefined);
    const nativeSetTimeout = mock(() => 1);
    const nativeSetInterval = mock(() => 1);
    class NativeMutationObserver {}
    class NativeWebSocket extends EventTarget {
      static CLOSED = 3;
      readyState = 1;
    }

    const harness = createHarness(root, (window) => {
      window.__d = nativeDefine;
      window.setTimeout = nativeSetTimeout;
      window.setInterval = nativeSetInterval;
      window.MutationObserver = NativeMutationObserver;
      window.WebSocket = NativeWebSocket;
    });

    expect(harness.window.__d).toBe(nativeDefine);
    expect(harness.window.setTimeout).toBe(nativeSetTimeout);
    expect(harness.window.setInterval).toBe(nativeSetInterval);
    expect(harness.window.MutationObserver).toBe(NativeMutationObserver);
    expect(harness.window.WebSocket).toBe(NativeWebSocket);
    expect(harness.window.__CHATPANE_MCP_PERF__).toBeUndefined();
    expect(harness.window.__CHATPANE_MCP_MODULE_RUNTIME__).toBeUndefined();

    // Read-only probes stay operational without continuous wrappers.
    Object.assign(harness.document, {
      images: [],
      visibilityState: "visible",
      hasFocus: () => true,
    });
    expect(harness.execute("__chatpane_mcp_performance_probe__")).toMatchObject({
      visibility: "visible",
      focused: true,
      dom: { nodes: 0 },
    });
    expect(harness.execute("__chatpane_mcp_module_runtime_probe__")).toMatchObject({
      profile: "none",
      registered: 0,
    });
    expect(harness.execute("__chatpane_mcp_component_experiment_probe__")).toMatchObject({
      modules: { registered: 0, executed: 0 },
    });
    expect(
      harness.execute("__chatpane_mcp_performance_experiment__:trace-scheduler"),
    ).toMatchObject({
      applied: false,
      profilingRequired: true,
      reloadRequired: true,
    });

    // Opt-in toggle persists and clears in sessionStorage.
    expect(harness.execute("__chatpane_mcp_perf_profile__:on")).toEqual({
      applied: true,
      perfProfile: "on",
      reloadRequired: true,
    });
    expect(harness.sessionStorage.getItem("__chatpane_mcp_perf_profile__")).toBe("on");
    expect(harness.execute("__chatpane_mcp_perf_profile__:clear")).toEqual({
      applied: true,
      perfProfile: "clear",
      reloadRequired: true,
    });
    expect(harness.sessionStorage.getItem("__chatpane_mcp_perf_profile__")).toBeNull();
  });

  test("enables performance instrumentation when opted in and prunes closed WebSockets from socketRefs", () => {
    const root = new FakeElement("div");
    class FakeWebSocket extends EventTarget {
      static CLOSED = 3;
      readyState = 1;
      readonly url: string;
      constructor(url: string) {
        super();
        this.url = url;
      }
      close() {
        this.readyState = FakeWebSocket.CLOSED;
        this.dispatchEvent(new Event("close"));
      }
    }

    const harness = createHarness(
      root,
      (window) => {
        window.WebSocket = FakeWebSocket;
      },
      { __chatpane_mcp_perf_profile__: "on" },
    );

    const perf = harness.window.__CHATPANE_MCP_PERF__ as {
      socketRefs: Array<{ socket: FakeWebSocket; endpoint: string }>;
      sockets: { created: number; closed: number };
    };
    expect(perf).toBeDefined();
    expect(harness.window.__CHATPANE_MCP_MODULE_RUNTIME__).toBeDefined();

    const WS = harness.window.WebSocket as typeof FakeWebSocket;
    const first = new WS("wss://edge-chat.facebook.com/chat");
    const second = new WS("wss://edge-chat.facebook.com/rpsignaling");
    expect(perf.socketRefs).toHaveLength(2);

    // Closing fires "close" and prunes the closed socket immediately.
    first.close();
    expect(perf.sockets.closed).toBe(1);
    expect(perf.socketRefs.map((entry) => entry.socket)).toEqual([second]);

    // A socket marked CLOSED without a close event is also pruned on next creation.
    second.readyState = FakeWebSocket.CLOSED;
    const third = new WS("wss://edge-chat.facebook.com/streamcontroller");
    expect(perf.socketRefs.map((entry) => entry.socket)).toEqual([third]);
  });
});

describe("runtime MCP memory forensics", () => {
  test("audits memory holders without leaking text, URLs or module names", () => {
    const secret = "SECRET-1234567890";
    const element = (tag: string, attributes: Record<string, string>, text = "") => {
      const node = new FakeElement(tag, text);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      return node;
    };
    const image = (src: string, width: number, height: number) =>
      Object.assign(element("img", { src }), {
        currentSrc: src,
        complete: true,
        naturalWidth: width,
        naturalHeight: height,
      });
    const scripts = [
      element("script", { src: `https://static.xx.fbcdn.net/${secret}.js` }),
      element("script", {}, `var x = "${secret}";`),
      element("script", { "data-sjs": "", type: "application/json" }, `{"t":"${secret}"}`),
    ];
    const links = [
      element("link", { rel: "preload", href: `https://example.com/${secret}` }),
      element("link", { rel: "stylesheet preload" }),
      element("link", { rel: secret }),
      element("link", { rel: "secretcontactname" }),
    ];
    const images = [
      image(`https://scontent.xx.fbcdn.net/${secret}.jpg`, 1000, 1000),
      image(`blob:https://www.facebook.com/${secret}`, 500, 400),
      image("data:image/png;base64,AAAA", 0, 0),
    ];
    const frames = [
      Object.assign(element("iframe", { src: `https://www.fbsbx.com/${secret}` }), {
        contentDocument: null,
      }),
      Object.assign(element("iframe", {}), { contentDocument: {} }),
    ];
    const byTag: Record<string, FakeElement[]> = {
      script: scripts,
      link: links,
      img: images,
      iframe: frames,
      style: [element("style", {}, `.${secret}{}`)],
    };
    const harness = createHarness(new FakeElement("div"), (window) => {
      window.performance = {
        now: () => 1234.4,
        getEntriesByType: (type: string) =>
          ({ resource: [1, 2, 3], mark: [1], measure: [1, 2], paint: [1, 2] })[type] ?? [],
        memory: { usedJSHeapSize: 50 * 1048576, totalJSHeapSize: 80 * 1048576 },
      };
      window.require = (name: string) => {
        if (name !== "__debug") throw new Error(`Requiring unknown module "${name}"`);
        return {
          modulesMap: {
            [`${secret}Module`]: { exports: {} },
            RelayModernStore: { exports: undefined },
            RelayRuntime: { exports: {} },
          },
        };
      };
    });
    harness.document.querySelectorAll = (selector) =>
      selector === "*" ? Object.values(byTag).flat() : (byTag[selector] ?? []);
    Object.assign(harness.document, {
      styleSheets: [
        { cssRules: [1, 2, 3] },
        {
          get cssRules(): never {
            throw new Error("SecurityError");
          },
        },
      ],
      adoptedStyleSheets: [{}],
    });

    const audit = harness.execute("__chatpane_mcp_memory_audit_probe__");
    expect(audit).toEqual({
      uptimeMs: 1234,
      domNodes: 13,
      scripts: {
        external: 1,
        inline: { count: 1, utf16Bytes: `var x = "${secret}";`.length * 2 },
        dataSjs: { count: 1, utf16Bytes: `{"t":"${secret}"}`.length * 2 },
      },
      links: { preload: 2, stylesheet: 1, other: 2 },
      styles: { sheets: 2, adopted: 1, readable: 1, unreadable: 1, rules: 3, styleElements: 1 },
      performanceEntries: {
        resource: 3,
        mark: 1,
        measure: 2,
        paint: 2,
        longtask: 0,
        navigation: 0,
        event: 0,
      },
      jsHeap: { usedMB: 50, totalMB: 80 },
      images: {
        total: 3,
        decoded: 2,
        decodedMegapixels: 1.2,
        blob: 1,
        blobMegapixels: 0.2,
        data: 1,
      },
      frames: { total: 2, sameOrigin: 1, crossOrigin: 1 },
      modules: { defined: 3, initialized: 2, relay: 2 },
      instrumentedModules: null,
    });
    expect(JSON.stringify(audit)).not.toContain("SECRET");
    expect(JSON.stringify(audit)).not.toContain("secretcontactname");
  });

  test("source probe sends cookies to Facebook but not to its CORS-wildcard CDN", async () => {
    const calls: Array<{ host: string; credentials: unknown }> = [];
    const originalFetch = globalThis.fetch;
    const originalEntries = performance.getEntriesByType;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ host: new URL(url).hostname, credentials: init?.credentials });
      return new Response('__d("ExampleBanzaiLogger",[],function(){});');
    }) as typeof fetch;
    performance.getEntriesByType = ((type: string) =>
      type === "resource"
        ? [
            { name: "https://static.xx.fbcdn.net/rsrc.php/v4/a.js" },
            { name: "https://www.facebook.com/static_resources/webworker/init_script/" },
          ]
        : []) as typeof performance.getEntriesByType;
    try {
      const harness = createHarness(new FakeElement("div"));
      const result = (await harness.executeAsync("__chatpane_mcp_source_probe__")) as {
        scanned: number;
        failures: number;
      };
      expect(result).toMatchObject({ scanned: 2, failures: 0 });
      expect(calls).toEqual([
        { host: "static.xx.fbcdn.net", credentials: "omit" },
        { host: "www.facebook.com", credentials: "include" },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      performance.getEntriesByType = originalEntries;
    }
  });
});
