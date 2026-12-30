import { describe, expect, mock, test } from "bun:test";
import {
  createFacebookModuleDefineInterceptor,
  drainBlockedTelemetryBuffers,
  FacebookFTSIdleCoordinator,
  type FacebookModuleDefine,
  interceptOnce,
  isConversationSearchInput,
  isMediaRestoreTrigger,
  opensConversationInfo,
} from "./facebook-modules";

type ModuleFactory = (...args: unknown[]) => unknown;

function definitionHarness() {
  const definitions = new Map<string, { dependencies: unknown[]; factory: ModuleFactory }>();
  const define: FacebookModuleDefine = (name, dependencies, factory) => {
    if (typeof name === "string" && typeof factory === "function") {
      definitions.set(name, {
        dependencies: Array.isArray(dependencies) ? dependencies : [],
        factory: factory as ModuleFactory,
      });
    }
  };
  return { define, definitions };
}

function execute(factory: ModuleFactory) {
  const exports: Record<string, unknown> = {};
  const module = { exports };
  const result = factory(undefined, undefined, undefined, undefined, undefined, module, exports);
  return { exports, module, result };
}

// `__d` flags Facebook registers its ES-module React components with.
const HASTE_ES_MODULE_FLAGS = 98;

/**
 * Run a factory the way Facebook's Haste loader does: an object or function
 * return replaces `module.exports`, and ES modules (flag 64) export
 * `exports.default` as their default while CommonJS exports `module.exports`.
 */
function hasteLoad(factory: ModuleFactory, flags = 0) {
  const exports: Record<string, unknown> = {};
  const module: { exports: unknown } = { exports };
  const result = factory(undefined, undefined, undefined, undefined, undefined, module, exports);
  if (result != null && (typeof result === "object" || typeof result === "function")) {
    module.exports = result;
  }
  const namespace = module.exports as Record<string, unknown>;
  const defaultExport =
    flags & 64 ? (Object.hasOwn(namespace, "default") ? namespace.default : undefined) : namespace;
  return { defaultExport, exports, module, namespace, result };
}

function defineDefaultExport(
  intercepted: FacebookModuleDefine,
  moduleName: string,
  value: unknown,
) {
  intercepted(moduleName, [], (...args: unknown[]) => {
    (args[6] as Record<string, unknown>).default = value;
  });
}

describe("Facebook module interception", () => {
  test("wraps the nickname provider before consumers read the module exports", () => {
    const { define, definitions } = definitionHarness();
    const preference = {
      getSnapshot: () => "off" as const,
      subscribe: (_listener: () => void) => () => {},
    };
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      preference,
    );
    const original = (props: unknown): unknown => props;
    intercepted("MWPContactContext.react", ["react"], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).MWPContactContextProvider = original;
    });
    const exports = { MWPContactContextProvider: original };
    const importModule = (name: string) => {
      expect(name).toBe("react");
      return {
        createElement: (component: unknown, props: unknown) => ({ component, props }),
        useSyncExternalStore: (_subscribe: unknown, snapshot: () => boolean) => snapshot(),
      };
    };
    definitions
      .get("MWPContactContext.react")!
      .factory(undefined, undefined, undefined, importModule, undefined, { exports }, exports);
    expect(exports.MWPContactContextProvider).not.toBe(original);
    const props = { contact: { name: "Alex" }, nickname: "Captain", children: {} };
    expect(exports.MWPContactContextProvider(props)).toEqual({
      component: original,
      props: { ...props, nickname: undefined },
    });
  });

  test("registers title and thread-scope dependencies before Haste factories execute", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      {
        getSnapshot: () => "groups",
        subscribe: () => () => {},
      },
    );
    const original = (_thread: unknown): unknown => ({
      threadTitle: "Captain",
      participantsAndContacts: [[{ nickname: "Captain" }, { name: "Alex" }]],
    });
    defineDefaultExport(intercepted, "useLSGetThreadTitle.react", original);
    const definition = definitions.get("useLSGetThreadTitle.react")!;
    expect(definition.dependencies).toContain("react");
    expect(definition.dependencies).toContain("I64");
    expect(definition.dependencies).toContain("LSMessagingThreadTypeUtil");
    const modules: Record<string, unknown> = {
      react: {
        useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => string) => getSnapshot(),
        useMemo: (compute: () => unknown) => compute(),
      },
      I64: { to_string: (key: unknown) => key },
      intlList: { default: { CONJUNCTIONS: { NONE: "none" } } },
      LSMessagingThreadTypeUtil: { isGroup: (type: unknown) => type === "group" },
      MWPGetThreadTitle: { computeThreadTitle: () => "Alex" },
    };
    const exports = { default: original };
    definition.factory(
      undefined,
      undefined,
      undefined,
      (name: string) => modules[name],
      undefined,
      { exports },
      exports,
    );
    expect(exports.default({ threadKey: "123", threadType: "direct" })).toMatchObject({
      threadTitle: "Alex",
    });
    expect(exports.default({ threadKey: "456", threadType: "group" })).toMatchObject({
      threadTitle: "Captain",
    });
    const snippet = (props: unknown) => props;
    defineDefaultExport(intercepted, "MWThreadSnippetForDisplay.react", snippet);
    const snippetModule = definitions.get("MWThreadSnippetForDisplay.react")!;
    expect(snippetModule.dependencies).toContain("ReStoreVaulting");
    expect(snippetModule.dependencies).toContain("react");
    expect(snippetModule.dependencies).toContain("I64");
    const snippetExports = { default: snippet };
    const snippetModules = {
      ...modules,
      react: {
        createElement: (component: unknown, props: unknown) => ({ component, props }),
        useSyncExternalStore: (_subscribe: unknown, snapshot: () => string) => snapshot(),
        useState: (initial: unknown) => [initial, () => {}],
        useRef: (initial: unknown) => ({ current: initial }),
        useEffect: () => {},
        useLayoutEffect: () => {},
      },
      ReStoreVaulting: { maybeUnvault: () => null },
    } as Record<string, unknown>;
    snippetModule.factory(
      undefined,
      undefined,
      undefined,
      (name: string) => snippetModules[name],
      undefined,
      { exports: snippetExports },
      snippetExports,
    );
    expect(snippetExports.default).not.toBe(snippet);
    const props = { thread: { threadKey: "123" }, snippetRaw: "hello" };
    expect(snippetExports.default(props)).toEqual({ component: snippet, props });
    const reply = () => "You replied to Captain";
    defineDefaultExport(intercepted, "useMWReplySnippetContent", reply);
    const replyModule = definitions.get("useMWReplySnippetContent")!;
    expect(replyModule.dependencies).toContain("react");
    expect(replyModule.dependencies).toContain("I64");
    const replyExports = { default: reply };
    replyModule.factory(
      undefined,
      undefined,
      undefined,
      (name: string) => snippetModules[name],
      undefined,
      { exports: replyExports },
      replyExports,
    );
    expect(replyExports.default).not.toBe(reply);
    expect(replyExports.default()).toBe("You replied to Captain");
    intercepted("MWPThreadCapabilitiesContext", ["react"], () => {});
    expect(definitions.get("MWPThreadCapabilitiesContext")!.dependencies).toContain(
      "LSMessagingThreadTypeUtil",
    );
  });

  test("selects Messenger's dedicated worker before consumers read its gate on macOS", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    );
    const original = mock(function (this: unknown) {
      return this !== undefined;
    });
    intercepted("shouldUseMAWSharedWorker", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).shouldUseMAWSharedWorker = original;
    });
    const { exports } = execute(definitions.get("shouldUseMAWSharedWorker")!.factory);
    const gate = exports.shouldUseMAWSharedWorker as () => boolean;
    expect(gate.call(exports)).toBeFalse();
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.contexts[0]).toBe(exports);
  });

  test("preserves Facebook's worker choice on other platforms", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const gate = () => true;
    const factory = (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).shouldUseMAWSharedWorker = gate;
    };
    intercepted("shouldUseMAWSharedWorker", [], factory);
    expect(definitions.get("shouldUseMAWSharedWorker")!.factory).toBe(factory);
    expect(execute(factory).exports.shouldUseMAWSharedWorker).toBe(gate);
  });

  test("leaves frozen or changed worker gate exports intact", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      true,
    );
    const changed = () => ({ shared: true });
    intercepted("shouldUseMAWSharedWorker", [], () => ({ shouldUseMAWSharedWorker: changed }));
    const result = execute(definitions.get("shouldUseMAWSharedWorker")!.factory).result as {
      shouldUseMAWSharedWorker: typeof changed;
    };
    expect(result.shouldUseMAWSharedWorker()).toEqual({ shared: true });

    const gate = () => true;
    const frozen = Object.freeze({ shouldUseMAWSharedWorker: gate });
    intercepted("shouldUseMAWSharedWorker", [], () => frozen);
    expect(execute(definitions.get("shouldUseMAWSharedWorker")!.factory).result).toBe(frozen);
    expect(frozen.shouldUseMAWSharedWorker()).toBeTrue();

    const differentArity = (_options: unknown) => true;
    intercepted("shouldUseMAWSharedWorker", [], () => ({
      shouldUseMAWSharedWorker: differentArity,
    }));
    expect(
      (
        execute(definitions.get("shouldUseMAWSharedWorker")!.factory).result as {
          shouldUseMAWSharedWorker: typeof differentArity;
        }
      ).shouldUseMAWSharedWorker,
    ).toBe(differentArity);
  });

  test("recognizes conversation search inputs without localized labels", () => {
    expect(
      isConversationSearchInput({
        hasAccessibleName: false,
        insideForm: false,
        insideMain: true,
        role: null,
        type: "search",
      }),
    ).toBeTrue();
    expect(
      isConversationSearchInput({
        hasAccessibleName: false,
        insideForm: false,
        insideMain: true,
        role: "searchbox",
        type: "text",
      }),
    ).toBeTrue();
    expect(
      isConversationSearchInput({
        hasAccessibleName: true,
        insideForm: false,
        insideMain: true,
        role: null,
        type: "text",
      }),
    ).toBeTrue();
  });

  test("rejects composer and unrelated form fields", () => {
    expect(
      isConversationSearchInput({
        hasAccessibleName: true,
        insideForm: false,
        insideMain: true,
        role: "textbox",
        type: "text",
      }),
    ).toBeFalse();
    expect(
      isConversationSearchInput({
        hasAccessibleName: true,
        insideForm: true,
        insideMain: true,
        role: null,
        type: "text",
      }),
    ).toBeFalse();
    expect(
      isConversationSearchInput({
        hasAccessibleName: true,
        insideForm: false,
        insideMain: false,
        role: null,
        type: "search",
      }),
    ).toBeFalse();
  });

  test("recognizes conversation details and media gallery wake triggers without localized labels", () => {
    // Clicking an interactive control inside the details/media sidebar wakes media restore.
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: null,
        insideComposer: false,
        insideDetails: true,
        insideLog: false,
        insideMain: true,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeTrue();
    // Opening the conversation info ("i") toggle in the thread header wakes media restore.
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: "false",
        insideComposer: false,
        insideDetails: false,
        insideLog: false,
        insideMain: true,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeTrue();
    // Closing the conversation info toggle does not wake media restore.
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: "true",
        insideComposer: false,
        insideDetails: false,
        insideLog: false,
        insideMain: true,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeFalse();
    // Clicking into a search/text input (even inside the details sidebar) never wakes media restore.
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: null,
        insideComposer: false,
        insideDetails: true,
        insideLog: false,
        insideMain: true,
        isInteractive: true,
        isTextInput: true,
      }),
    ).toBeFalse();
    // Composer buttons, message log controls, chat list items, and plain whitespace stay ignored.
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: "false",
        insideComposer: true,
        insideDetails: false,
        insideLog: false,
        insideMain: true,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeFalse();
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: "false",
        insideComposer: false,
        insideDetails: false,
        insideLog: true,
        insideMain: true,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeFalse();
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: "false",
        insideComposer: false,
        insideDetails: false,
        insideLog: false,
        insideMain: false,
        isInteractive: true,
        isTextInput: false,
      }),
    ).toBeFalse();
    expect(
      isMediaRestoreTrigger({
        ariaExpanded: null,
        insideComposer: false,
        insideDetails: true,
        insideLog: false,
        insideMain: true,
        isInteractive: false,
        isTextInput: false,
      }),
    ).toBeFalse();
  });

  test("wakes media restore only when a toggle-info click opens the details pane", () => {
    // Menu and Cmd+Shift+I clicks are untrusted, so the info toggle asks first.
    expect(opensConversationInfo("false", true)).toBeTrue();
    expect(opensConversationInfo("true", false)).toBeFalse();
    expect(opensConversationInfo(null, false)).toBeTrue();
    expect(opensConversationInfo(null, true)).toBeFalse();
  });

  test("replaces only the already-hidden Facebook navigation root", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    intercepted(
      "CometBaseAppNavigation.react",
      [],
      (...args: unknown[]) => {
        (args[6] as Record<string, unknown>).default = () => "facebook chrome";
      },
      HASTE_ES_MODULE_FLAGS,
    );

    const { defaultExport } = hasteLoad(
      definitions.get("CometBaseAppNavigation.react")!.factory,
      HASTE_ES_MODULE_FLAGS,
    );
    expect(defaultExport).toBeFunction();
    expect((defaultExport as () => unknown)()).toBeNull();
  });

  test("stubs CometAppLoggedInNavigation.react with zero dependencies and skips its factory", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => false);
    const originalFactory = mock(
      (_a: unknown, _b: unknown, _c: unknown, _d: unknown, _e: unknown, _f: unknown, _g: unknown) =>
        "facebook top nav",
    );
    const declaredDeps = [
      "CometNotificationsReceiveLiveQuery",
      "CometNotificationsBadgeCount.react",
      "SearchCometGlobalTypeahead.react",
    ];

    intercepted("CometAppLoggedInNavigation.react", declaredDeps, originalFactory, 98);

    const definition = definitions.get("CometAppLoggedInNavigation.react")!;
    expect(definition.dependencies).toEqual([]);
    expect(declaredDeps).toHaveLength(3);
    expect(definition.factory.length).toBe(7);

    const { defaultExport, exports, namespace, result } = hasteLoad(definition.factory, 98);
    expect(originalFactory).not.toHaveBeenCalled();
    // Haste keeps the ES namespace object instead of adopting a returned function.
    expect(result).toBeUndefined();
    expect(namespace).toBe(exports);
    expect(typeof namespace).toBe("object");
    expect(namespace.default).toBe(defaultExport);
    expect((defaultExport as () => unknown)()).toBeNull();
  });

  test("removes Messenger's promotion wrapper", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    intercepted("MWInboxQuickPromotionWrapper.react", [], () => "promotion", HASTE_ES_MODULE_FLAGS);

    const { defaultExport } = hasteLoad(
      definitions.get("MWInboxQuickPromotionWrapper.react")!.factory,
      HASTE_ES_MODULE_FLAGS,
    );
    expect((defaultExport as () => unknown)()).toBeNull();
  });

  test("preserves factory arity because Haste uses it to choose an ABI", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const factory = (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      _d: unknown,
      _e: unknown,
      _f: unknown,
      _g: unknown,
    ) => {};

    intercepted("CometBaseAppNavigation.react", [], factory);

    expect(definitions.get("CometBaseAppNavigation.react")?.factory.length).toBe(7);
  });

  test.each([
    "CometAppLoggedInNavigation.react",
    "MWInboxQuickPromotionWrapperImportUnconditionally.react",
    "MAWSecureThreadQuickPromotion.react",
    "MWThreadListQP.react",
    "MWMessageSearchEBRestoreUpsell.react",
    "CometBrowserPushRoot.react",
    "CometCastingMiniplayerRoot.react",
    "CometTopNav.react",
    "CometTopNavTabBadge.react",
    "CometNotificationsDropdownTrigger.react",
    "CometNotificationsBadgeCount.react",
    "SearchCometGlobalTypeahead.react",
  ])("removes the optional feature component %s without running its factory", (moduleName) => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const originalFactory = mock((...args: unknown[]) => {
      (args[6] as Record<string, unknown>).default = () => "optional feature";
    });

    intercepted(moduleName, ["TransitiveDependency"], originalFactory, HASTE_ES_MODULE_FLAGS);

    const definition = definitions.get(moduleName)!;
    expect(definition.dependencies).toEqual([]);
    const { defaultExport, namespace } = hasteLoad(definition.factory, HASTE_ES_MODULE_FLAGS);
    expect(originalFactory).not.toHaveBeenCalled();
    expect(typeof namespace).toBe("object");
    expect((defaultExport as () => unknown)()).toBeNull();
    if (moduleName === "MWThreadListQP.react") {
      expect(((namespace as Record<string, unknown>).MWThreadListQP as () => unknown)()).toBeNull();
    }
  });

  test("only replaces the terminal Haste module and exports arguments", () => {
    for (let arity = 6; arity <= 10; arity++) {
      const { define, definitions } = definitionHarness();
      const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
      const originalFactory = mock((...args: unknown[]) => {
        (args[arity - 1] as Record<string, unknown>).default = () => "optional feature";
      });
      Object.defineProperty(originalFactory, "length", { value: arity });

      intercepted(
        "CometBrowserPushRoot.react",
        ["PushDependency"],
        originalFactory,
        HASTE_ES_MODULE_FLAGS,
      );

      const unrelatedDefault = () => "unrelated";
      const unrelated = { default: unrelatedDefault };
      const exports: Record<string, unknown> = {};
      const module = { exports };
      const factoryArgs = Array.from({ length: arity }, () => undefined as unknown);
      if (arity > 6) factoryArgs[4] = unrelated;
      factoryArgs[arity - 2] = module;
      factoryArgs[arity - 1] = exports;
      const definition = definitions.get("CometBrowserPushRoot.react")!;
      expect(definition.dependencies).toEqual([]);
      expect(definition.factory.length).toBe(arity);
      definition.factory(...factoryArgs);

      expect(originalFactory).not.toHaveBeenCalled();
      expect((exports.default as () => unknown)()).toBeNull();
      expect(module.exports).toBe(exports);
      if (arity > 6) expect(unrelated.default).toBe(unrelatedDefault);
    }
  });

  test("clears declared dependencies, skips the original factory, and replaces CommonJS exports", () => {
    const seenDeps: unknown[] = [];
    const factories = new Map<string, ModuleFactory>();
    const define: FacebookModuleDefine = (name, dependencies, factory) => {
      seenDeps.push(dependencies);
      if (typeof name === "string" && typeof factory === "function") {
        factories.set(name, factory as ModuleFactory);
      }
    };
    Object.defineProperty(define, "apply", { value: undefined });
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const originalFactory = mock((...args: unknown[]) => {
      (args[5] as { exports: unknown }).exports = () => "casting";
    });

    intercepted("CometCastingMiniplayerRoot.react", ["VideoDependency"], originalFactory);
    // Non-array dependency slots stay untouched instead of being coerced.
    intercepted("CometBrowserPushRoot.react", null, originalFactory);

    expect(seenDeps).toEqual([[], null]);
    const { defaultExport, module, namespace, result } = hasteLoad(
      factories.get("CometCastingMiniplayerRoot.react")!,
    );
    expect(originalFactory).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
    expect(module.exports).toBe(defaultExport);
    expect((defaultExport as () => unknown)()).toBeNull();
    expect((namespace.default as () => unknown)()).toBeNull();

    // Frozen module/exports objects fail open cleanly.
    const frozenExports = Object.freeze({});
    const frozenModule = Object.freeze({ exports: frozenExports });
    expect(() =>
      factories.get("CometCastingMiniplayerRoot.react")!(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        frozenModule,
        frozenExports,
      ),
    ).not.toThrow();
  });

  test("leaves unrelated Facebook modules untouched", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const factory = mock(() => "messaging result");

    intercepted("MAWMessagingCore", [], factory);

    const registered = definitions.get("MAWMessagingCore")!.factory;
    expect(registered).toBe(factory);
    expect(registered()).toBe("messaging result");
  });

  test("Banzai producer follows live telemetry setting changes", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const post = mock(() => "posted");

    intercepted("Banzai", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).post = post;
    });

    const { exports } = execute(definitions.get("Banzai")!.factory);
    expect((exports.post as () => unknown)()).toBeUndefined();
    expect(post).not.toHaveBeenCalled();

    blocked = false;
    expect((exports.post as () => unknown)()).toBe("posted");
    expect(post).toHaveBeenCalledTimes(1);
  });

  test("leaves getter-only telemetry exports to plain assignment", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const post = mock(() => "posted");
    intercepted("Banzai", [], (...args: unknown[]) => {
      Object.defineProperty(args[6] as object, "post", {
        configurable: true,
        enumerable: true,
        get: () => post,
      });
    });

    const { exports } = execute(definitions.get("Banzai")!.factory);
    expect(Object.getOwnPropertyDescriptor(exports, "post")?.get).toBeFunction();
    expect(exports.post).toBe(post);
  });

  test("suppresses each ODS metrics producer", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const producers = {
      bumpEntityKey: mock(() => 1),
      bumpFraction: mock(() => 2),
      flush: mock(() => 3),
      setEntitySample: mock(() => 4),
    };

    intercepted("ODS", [], (...args: unknown[]) => {
      Object.assign(args[6] as Record<string, unknown>, producers);
    });

    const { exports } = execute(definitions.get("ODS")!.factory);
    for (const method of Object.keys(producers)) {
      expect((exports[method] as () => unknown)()).toBeUndefined();
    }
    for (const producer of Object.values(producers)) expect(producer).not.toHaveBeenCalled();
  });

  test("Falco skips payload producers while blocked and resumes live", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const log = mock(() => "logged");
    const create = mock(() => ({ log }));

    intercepted("FalcoLoggerInternal", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).create = create;
    });

    const { exports } = execute(definitions.get("FalcoLoggerInternal")!.factory);
    const logger = (exports.create as () => { log: () => unknown })();
    expect(logger.log()).toBeUndefined();
    expect(log).not.toHaveBeenCalled();

    blocked = false;
    expect(logger.log()).toBe("logged");
    expect(log).toHaveBeenCalledTimes(1);
  });

  test("suppresses the active-seconds producer while telemetry is blocked", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const report = mock(() => "reported");

    intercepted("TimeSpentImmediateActiveSecondsLoggerComet", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).maybeReportActiveSecond = report;
    });

    const { exports } = execute(
      definitions.get("TimeSpentImmediateActiveSecondsLoggerComet")!.factory,
    );
    expect((exports.maybeReportActiveSecond as () => unknown)()).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  test("pauses history indexing until conversation search wakes it", () => {
    const { define, definitions } = definitionHarness();
    const searchIndex = new FacebookFTSIdleCoordinator();
    const keepRunning = mock((_keep: boolean) => {});
    const setIsStarted = mock((_started: boolean) => {});
    const startSyncingLoop = mock(() => Promise.resolve());
    const restore = {
      setKeepWhileLoop_FOR_TESTING_ONLY: keepRunning,
      setIsStarted,
      startSyncingLoop,
    };
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => true,
      (value) => searchIndex.register(value),
    );

    intercepted("MAWFTSRestoreSync", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).getFTSRestoreSync = () => restore;
    });
    execute(definitions.get("MAWFTSRestoreSync")!.factory);

    expect(keepRunning).toHaveBeenLastCalledWith(false);
    expect(startSyncingLoop).not.toHaveBeenCalled();

    searchIndex.wake();
    expect(keepRunning).toHaveBeenLastCalledWith(true);
    expect(setIsStarted).toHaveBeenLastCalledWith(false);
    expect(startSyncingLoop).toHaveBeenCalledTimes(1);

    searchIndex.wake();
    expect(startSyncingLoop).toHaveBeenCalledTimes(1);

    searchIndex.pause();
    expect(keepRunning).toHaveBeenLastCalledWith(false);
  });

  test("pauses both FTS and media restores independently and gates direct startSyncingLoop calls", async () => {
    const { define, definitions } = definitionHarness();
    const searchIndex = new FacebookFTSIdleCoordinator();
    const mediaIndex = new FacebookFTSIdleCoordinator();

    class RestoreSync {
      readonly kind: string;
      keepCalls: boolean[] = [];
      startedCalls: boolean[] = [];
      loopCalls: Array<{ self: unknown; args: unknown[] }> = [];

      constructor(kind: string) {
        this.kind = kind;
      }
      setKeepWhileLoop_FOR_TESTING_ONLY(keep: boolean) {
        this.keepCalls.push(keep);
      }
      setIsStarted(started: boolean) {
        this.startedCalls.push(started);
      }
      startSyncingLoop(...args: unknown[]) {
        this.loopCalls.push({ self: this, args });
        return Promise.resolve(`ran:${this.kind}`);
      }
    }

    const ftsRestore = new RestoreSync("fts");
    const mediaRestore = new RestoreSync("media");
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      (restore, kind) => {
        if (kind === "media") mediaIndex.register(restore);
        else searchIndex.register(restore);
      },
    );

    intercepted("MAWFTSRestoreSync", [], (...args: unknown[]) => {
      const exports = args[6] as Record<string, unknown>;
      exports.getFTSRestoreSync = () => ftsRestore;
      exports.getMediaRestoreSync = () => mediaRestore;
    });
    execute(definitions.get("MAWFTSRestoreSync")!.factory);

    expect(ftsRestore.keepCalls).toEqual([false]);
    expect(mediaRestore.keepCalls).toEqual([false]);

    // Direct external calls (such as useTriggerFTSThreadsRestore) are gated while paused.
    await expect(ftsRestore.startSyncingLoop()).resolves.toBeUndefined();
    await expect(mediaRestore.startSyncingLoop()).resolves.toBeUndefined();
    expect(ftsRestore.loopCalls).toHaveLength(0);
    expect(mediaRestore.loopCalls).toHaveLength(0);

    // Waking search resumes only FTS; media stays paused and gated despite sharing a prototype.
    searchIndex.wake();
    expect(ftsRestore.keepCalls).toEqual([false, true]);
    expect(ftsRestore.startedCalls).toEqual([false]);
    expect(ftsRestore.loopCalls).toHaveLength(1);
    expect(ftsRestore.loopCalls[0]?.self).toBe(ftsRestore);
    await expect(ftsRestore.startSyncingLoop("direct")).resolves.toBe("ran:fts");
    expect(ftsRestore.loopCalls).toHaveLength(2);
    expect(ftsRestore.loopCalls[1]?.args).toEqual(["direct"]);

    await expect(mediaRestore.startSyncingLoop()).resolves.toBeUndefined();
    expect(mediaRestore.loopCalls).toHaveLength(0);

    // Pausing search re-gates direct FTS calls; waking media resumes only media.
    searchIndex.pause();
    await expect(ftsRestore.startSyncingLoop()).resolves.toBeUndefined();
    expect(ftsRestore.loopCalls).toHaveLength(2);

    mediaIndex.wake();
    expect(mediaRestore.keepCalls).toEqual([false, true]);
    expect(mediaRestore.startedCalls).toEqual([false]);
    expect(mediaRestore.loopCalls).toHaveLength(1);
    await expect(mediaRestore.startSyncingLoop("gallery")).resolves.toBe("ran:media");
    expect(mediaRestore.loopCalls).toHaveLength(2);
    expect(mediaRestore.loopCalls[1]?.args).toEqual(["gallery"]);
    expect(ftsRestore.loopCalls).toHaveLength(2);
  });

  test("captures lazily created media restore instances and fails open on malformed or frozen restores", async () => {
    const { define, definitions } = definitionHarness();
    const mediaIndex = new FacebookFTSIdleCoordinator();
    const intercepted = createFacebookModuleDefineInterceptor(
      define,
      () => false,
      (restore, kind) => {
        if (kind === "media") mediaIndex.register(restore);
      },
    );

    const lazyKeep = mock((_keep: boolean) => {});
    const lazyStarted = mock((_started: boolean) => {});
    const lazyLoop = mock(() => Promise.resolve("lazy-ran"));
    let ready = false;
    let lazyRestore = {
      setKeepWhileLoop_FOR_TESTING_ONLY: lazyKeep,
      setIsStarted: lazyStarted,
      startSyncingLoop: lazyLoop,
    };

    intercepted("MAWFTSRestoreSync", [], (...args: unknown[]) => {
      const exports = args[6] as Record<string, unknown>;
      exports.getFTSRestoreSync = () => {
        throw new Error("fts unavailable");
      };
      exports.getMediaRestoreSync = () => (ready ? lazyRestore : null);
    });
    const { exports } = execute(definitions.get("MAWFTSRestoreSync")!.factory);
    expect(lazyKeep).not.toHaveBeenCalled();

    // Once Messenger initializes the singleton later, calling the getter pauses it before use.
    ready = true;
    const obtained = (exports.getMediaRestoreSync as () => typeof lazyRestore)();
    expect(obtained).toBe(lazyRestore);
    expect(lazyKeep).toHaveBeenLastCalledWith(false);
    await expect(obtained.startSyncingLoop()).resolves.toBeUndefined();
    expect(lazyLoop).not.toHaveBeenCalled();

    mediaIndex.wake();
    expect(lazyLoop).toHaveBeenCalledTimes(1);

    // A worker reset swaps the singleton while the gallery is open.
    const replacementLoop = mock(() => Promise.resolve("new-worker"));
    lazyRestore = {
      setKeepWhileLoop_FOR_TESTING_ONLY: mock((_keep: boolean) => {}),
      setIsStarted: mock((_started: boolean) => {}),
      startSyncingLoop: replacementLoop,
    };
    (exports.getMediaRestoreSync as () => typeof lazyRestore)();
    expect(lazyKeep).toHaveBeenLastCalledWith(false);
    expect(replacementLoop).toHaveBeenCalledTimes(1);
    mediaIndex.pause();
    mediaIndex.wake();
    await obtained.startSyncingLoop();
    expect(lazyLoop).toHaveBeenCalledTimes(1);
    expect(replacementLoop).toHaveBeenCalledTimes(2);

    // Frozen restore objects fail open without breaking registration or wake/pause.
    const frozenLoop = mock(() => Promise.resolve("frozen"));
    const frozenKeep = mock((_keep: boolean) => {});
    const frozenRestore = Object.freeze({
      setKeepWhileLoop_FOR_TESTING_ONLY: frozenKeep,
      setIsStarted: mock((_started: boolean) => {}),
      startSyncingLoop: frozenLoop,
    });
    const frozenCoordinator = new FacebookFTSIdleCoordinator();
    expect(() => frozenCoordinator.register(frozenRestore)).not.toThrow();
    expect(frozenKeep).toHaveBeenLastCalledWith(false);
    expect(() => frozenCoordinator.wake()).not.toThrow();
    expect(frozenLoop).toHaveBeenCalledTimes(1);
  });

  test("defers WAMediaWasmWorkerClient and WAPrewarmMediaValidate prewarms unconditionally while preserving real media methods", async () => {
    const { define, definitions } = definitionHarness();
    // Prewarm deferral stays active even when telemetry blocking is disabled.
    const intercepted = createFacebookModuleDefineInterceptor(define, () => false);

    // 1. Plain named exports on WAMediaWasmWorkerClient: defer prewarm, keep processing methods.
    const prewarmWasm = mock(() => Promise.resolve("warmed"));
    const transcode = mock((input: string) => Promise.resolve(`transcoded:${input}`));
    const generateThumbnail = mock((input: string) => Promise.resolve(`thumb:${input}`));
    const wasmFactory = (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      _d: unknown,
      _e: unknown,
      _f: unknown,
      exports: Record<string, unknown>,
    ) => {
      exports.prewarmMediaWasmWorker = prewarmWasm;
      exports.transcode = transcode;
      exports.generateThumbnail = generateThumbnail;
    };
    intercepted("WAMediaWasmWorkerClient", ["MediaWorkerPool"], wasmFactory);

    const wasmRegistered = definitions.get("WAMediaWasmWorkerClient")!.factory;
    expect(wasmRegistered.length).toBe(7);
    const { exports: wasmExports } = execute(wasmRegistered);
    await expect(
      (wasmExports.prewarmMediaWasmWorker as () => Promise<unknown>)(),
    ).resolves.toBeUndefined();
    expect(prewarmWasm).not.toHaveBeenCalled();
    await expect(
      (wasmExports.transcode as (input: string) => Promise<string>)("clip"),
    ).resolves.toBe("transcoded:clip");
    await expect(
      (wasmExports.generateThumbnail as (input: string) => Promise<string>)("photo"),
    ).resolves.toBe("thumb:photo");
    expect(wasmExports.transcode).toBe(transcode);
    expect(wasmExports.generateThumbnail).toBe(generateThumbnail);

    // 2. Class/prototype export shape on WAMediaWasmWorkerClient preserves instanceof and methods.
    const protoPrewarm = mock(() => Promise.resolve("proto-warmed"));
    const protoTranscode = mock(function (this: unknown, input: string) {
      return { self: this, input };
    });
    class MediaWasmClient {
      prewarmMediaWasmWorker() {
        return protoPrewarm();
      }
      transcode(input: string) {
        return protoTranscode.call(this, input);
      }
    }
    defineDefaultExport(intercepted, "WAMediaWasmWorkerClient", MediaWasmClient);
    const ClientCtor = execute(definitions.get("WAMediaWasmWorkerClient")!.factory).exports
      .default as typeof MediaWasmClient;
    expect(ClientCtor).toBe(MediaWasmClient);
    const client = new ClientCtor();
    expect(client).toBeInstanceOf(MediaWasmClient);
    await expect(client.prewarmMediaWasmWorker()).resolves.toBeUndefined();
    expect(protoPrewarm).not.toHaveBeenCalled();
    expect(client.transcode("video")).toEqual({ self: client, input: "video" });

    // 3. WAPrewarmMediaValidate: named export and configurable ESM getter export.
    const prewarmValidate = mock(() => Promise.resolve("validated"));
    const validateMedia = mock((file: string) => Promise.resolve(`ok:${file}`));
    intercepted("WAPrewarmMediaValidate", [], (...args: unknown[]) => {
      const exports = args[6] as Record<string, unknown>;
      Object.defineProperty(exports, "prewarmMediaValidate", {
        configurable: true,
        enumerable: true,
        get: () => prewarmValidate,
      });
      exports.validateMedia = validateMedia;
    });
    const { exports: validateExports } = execute(
      definitions.get("WAPrewarmMediaValidate")!.factory,
    );
    await expect(
      (validateExports.prewarmMediaValidate as () => Promise<unknown>)(),
    ).resolves.toBeUndefined();
    expect(prewarmValidate).not.toHaveBeenCalled();
    await expect(
      (validateExports.validateMedia as (file: string) => Promise<string>)("img.png"),
    ).resolves.toBe("ok:img.png");

    // 4. Fail-open: frozen exports, throwing getters, unknown export names, and dependency slots.
    const frozenPrewarm = mock(() => Promise.resolve("frozen"));
    const frozen = Object.freeze({ prewarmMediaValidate: frozenPrewarm });
    intercepted("WAPrewarmMediaValidate", [], (...args: unknown[]) => {
      (args[5] as { exports: unknown }).exports = frozen;
    });
    expect(() => execute(definitions.get("WAPrewarmMediaValidate")!.factory)).not.toThrow();
    await expect(frozen.prewarmMediaValidate()).resolves.toBe("frozen");

    const dependencyPrewarm = mock(() => "dep");
    const dependency = { prewarmMediaWasmWorker: dependencyPrewarm };
    const renamedMethod = mock(() => "renamed");
    const sentinel = { loaded: true };
    intercepted("WAMediaWasmWorkerClient", [], (...args: unknown[]) => {
      const exports = args[6] as Record<string, unknown>;
      Object.defineProperty(exports, "default", {
        enumerable: true,
        get() {
          throw new Error("getter exploded");
        },
      });
      exports.renamedPrewarm = renamedMethod;
      return sentinel;
    });
    const exportsObj: Record<string, unknown> = {};
    const moduleObj = { exports: exportsObj };
    const result = definitions
      .get("WAMediaWasmWorkerClient")!
      .factory(undefined, undefined, undefined, undefined, dependency, moduleObj, exportsObj);
    expect(result).toBe(sentinel);
    expect((exportsObj.renamedPrewarm as () => unknown)()).toBe("renamed");
    expect(dependency.prewarmMediaWasmWorker()).toBe("dep");
    expect(dependencyPrewarm).toHaveBeenCalledTimes(1);
  });

  test("stops RSTWebWorkerClientMainThreadImpl worker launch when telemetry is blocked at boot", () => {
    const runBoot = (blocked: boolean) => {
      const { define, definitions } = definitionHarness();
      const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
      const launches: Array<{ self: unknown; arg: unknown }> = [];

      class RSTWebWorkerClientMainThreadImpl {
        readonly id: string;
        constructor(id: string) {
          this.id = id;
        }
        startRSTFromMainThread(arg: unknown) {
          launches.push({ self: this, arg });
          return "started";
        }
      }

      defineDefaultExport(
        intercepted,
        "RSTWebWorkerClientMainThreadImpl",
        RSTWebWorkerClientMainThreadImpl,
      );
      const { exports } = execute(definitions.get("RSTWebWorkerClientMainThreadImpl")!.factory);
      const Client = exports.default as typeof RSTWebWorkerClientMainThreadImpl;
      const instance = new Client("rst-1");
      const result = instance.startRSTFromMainThread("boot");
      return { instance, launches, result };
    };

    const blockedRun = runBoot(true);
    expect(blockedRun.result).toBeUndefined();
    expect(blockedRun.launches).toHaveLength(0);

    const enabledRun = runBoot(false);
    expect(enabledRun.result).toBe("started");
    expect(enabledRun.launches).toEqual([{ self: enabledRun.instance, arg: "boot" }]);

    // Also covers CommonJS / plain object exports.
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const staticLaunch = mock(() => "static");
    intercepted("RSTWebWorkerClientMainThreadImpl", [], (...args: unknown[]) => {
      (args[5] as { exports: unknown }).exports = { startRSTFromMainThread: staticLaunch };
    });
    const cjs = execute(definitions.get("RSTWebWorkerClientMainThreadImpl")!.factory).module
      .exports as { startRSTFromMainThread: () => unknown };
    expect(cjs.startRSTFromMainThread()).toBeUndefined();
    expect(staticLaunch).not.toHaveBeenCalled();
  });

  test("stops ResponsiveTrackerMainThread setup at boot and toggles repeated event posting live", () => {
    const runBoot = (blockedAtBoot: boolean) => {
      const { define, definitions } = definitionHarness();
      let blocked = blockedAtBoot;
      const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
      const methods = {
        init: mock(() => "init"),
        postEvent: mock(() => "event"),
        postEventLightweight: mock(() => "lightweight"),
        start: mock(() => "start"),
      };
      intercepted("ResponsiveTrackerMainThread", [], (...args: unknown[]) => {
        Object.assign(args[6] as Record<string, unknown>, methods);
      });
      const { exports } = execute(definitions.get("ResponsiveTrackerMainThread")!.factory);
      return { exports, methods, setBlocked: (value: boolean) => (blocked = value) };
    };

    const blockedBoot = runBoot(true);
    expect((blockedBoot.exports.init as () => unknown)()).toBeUndefined();
    expect((blockedBoot.exports.start as () => unknown)()).toBeUndefined();
    expect((blockedBoot.exports.postEvent as () => unknown)()).toBeUndefined();
    expect((blockedBoot.exports.postEventLightweight as () => unknown)()).toBeUndefined();
    for (const fn of Object.values(blockedBoot.methods)) expect(fn).not.toHaveBeenCalled();

    // Repeated posting methods consult the live setting without needing a reload.
    blockedBoot.setBlocked(false);
    expect((blockedBoot.exports.postEvent as () => unknown)()).toBe("event");
    expect((blockedBoot.exports.postEventLightweight as () => unknown)()).toBe("lightweight");

    // When unblocked at boot, one-shot setup runs normally and later blocking still silences posts.
    const unblockedBoot = runBoot(false);
    expect((unblockedBoot.exports.init as () => unknown)()).toBe("init");
    expect((unblockedBoot.exports.start as () => unknown)()).toBe("start");
    unblockedBoot.setBlocked(true);
    expect((unblockedBoot.exports.postEvent as () => unknown)()).toBeUndefined();
    expect((unblockedBoot.exports.postEventLightweight as () => unknown)()).toBeUndefined();
    expect(unblockedBoot.methods.postEvent).not.toHaveBeenCalled();
    expect(unblockedBoot.methods.postEventLightweight).not.toHaveBeenCalled();
  });

  test("disables hyperionAutoLogging AutoLogging.init and initSurfaces at boot, including frozen exports", () => {
    const runFrozenBoot = (blocked: boolean) => {
      const { define, definitions } = definitionHarness();
      const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
      const init = mock(function (this: unknown) {
        return this === frozenAutoLogging;
      });
      const initSurfaces = mock(() => true);
      const getInitOptions = mock(function (this: unknown) {
        return this === frozenAutoLogging ? { surface: "messenger" } : null;
      });
      const frozenAutoLogging = Object.freeze({
        getInitOptions,
        init,
        initSurfaces,
      });

      intercepted("hyperionAutoLogging", [], (...args: unknown[]) => {
        (args[6] as Record<string, unknown>).AutoLogging = frozenAutoLogging;
      });

      const { exports } = execute(definitions.get("hyperionAutoLogging")!.factory);
      const autoLogging = exports.AutoLogging as {
        getInitOptions: () => unknown;
        init: () => boolean;
        initSurfaces: () => boolean;
      };
      Object.freeze(autoLogging);
      expect(Reflect.ownKeys(autoLogging)).toEqual(Reflect.ownKeys(frozenAutoLogging));
      expect(autoLogging.getInitOptions).toBe(autoLogging.getInitOptions);
      return { autoLogging, init, initSurfaces };
    };

    const blockedRun = runFrozenBoot(true);
    expect(blockedRun.autoLogging.getInitOptions()).toEqual({ surface: "messenger" });
    expect(blockedRun.autoLogging.init()).toBe(false);
    expect(blockedRun.autoLogging.initSurfaces()).toBe(false);
    expect(blockedRun.init).not.toHaveBeenCalled();
    expect(blockedRun.initSurfaces).not.toHaveBeenCalled();

    const unblockedRun = runFrozenBoot(false);
    expect(unblockedRun.autoLogging.init()).toBe(true);
    expect(unblockedRun.autoLogging.initSurfaces()).toBe(true);
    expect(unblockedRun.init).toHaveBeenCalledTimes(1);
    expect(unblockedRun.initSurfaces).toHaveBeenCalledTimes(1);

    // Also covers mutable AutoLogging objects in place without cloning.
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const mutableInit = mock(() => true);
    const mutableSurfaces = mock(() => true);
    const mutableAutoLogging = { init: mutableInit, initSurfaces: mutableSurfaces };
    intercepted("hyperionAutoLogging", [], (...args: unknown[]) => {
      (args[6] as Record<string, unknown>).AutoLogging = mutableAutoLogging;
    });
    const mutableExports = execute(definitions.get("hyperionAutoLogging")!.factory).exports;
    expect(mutableExports.AutoLogging).toBe(mutableAutoLogging);
    expect(mutableAutoLogging.init()).toBe(false);
    expect(mutableAutoLogging.initSurfaces()).toBe(false);
    expect(mutableInit).not.toHaveBeenCalled();
    expect(mutableSurfaces).not.toHaveBeenCalled();
  });

  test.each(["DOMMutationTracker", "ImageMutationTracker", "ScrollPerfTracker"])(
    "suppresses %s.init at boot when blocked without touching dependency arguments",
    (moduleName) => {
      const runBoot = (blocked: boolean) => {
        const { define, definitions } = definitionHarness();
        const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
        const init = mock(() => "initialized");
        const factory = (...args: unknown[]) => {
          (args[args.length - 1] as Record<string, unknown>).init = init;
        };
        Object.defineProperty(factory, "length", { value: 8 });

        intercepted(moduleName, [], factory);
        const registered = definitions.get(moduleName)!.factory;
        expect(registered.length).toBe(8);

        const dependencyInit = mock(() => "dependency");
        const dependency = { init: dependencyInit };
        const exports: Record<string, unknown> = {};
        const module = { exports };
        registered(
          undefined,
          undefined,
          undefined,
          undefined,
          dependency,
          undefined,
          module,
          exports,
        );
        return {
          init,
          dependencyInit,
          dependency,
          result: (exports.init as () => unknown)(),
        };
      };

      const blockedRun = runBoot(true);
      expect(blockedRun.result).toBeUndefined();
      expect(blockedRun.init).not.toHaveBeenCalled();
      expect(blockedRun.dependency.init()).toBe("dependency");
      expect(blockedRun.dependencyInit).toHaveBeenCalledTimes(1);

      const unblockedRun = runBoot(false);
      expect(unblockedRun.result).toBe("initialized");
      expect(unblockedRun.init).toHaveBeenCalledTimes(1);
    },
  );

  test("wraps TypingPerfMetric object/prototype methods and leaves raw function exports intact", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);

    // 1. Plain object exports: wraps known lifecycle methods returning a no-op cleanup
    const realCleanup = mock(() => "cleaned");
    const objTrack = mock(() => realCleanup);
    const objInit = mock(() => realCleanup);
    intercepted("TypingPerfMetric", [], (...args: unknown[]) => {
      Object.assign(args[6] as Record<string, unknown>, { init: objInit, track: objTrack });
    });
    const objExports = execute(definitions.get("TypingPerfMetric")!.factory).exports;
    const blockedCleanup = (objExports.track as () => () => unknown)();
    expect(blockedCleanup).toBeFunction();
    expect(blockedCleanup()).toBeUndefined();
    expect(((objExports.init as () => () => unknown)() as () => unknown)()).toBeUndefined();
    expect(objTrack).not.toHaveBeenCalled();
    expect(objInit).not.toHaveBeenCalled();

    blocked = false;
    expect((objExports.track as () => unknown)()).toBe(realCleanup);
    expect(objTrack).toHaveBeenCalledTimes(1);

    // 2. Class export: preserves constructor identity (instanceof) and sibling methods
    blocked = true;
    const classInit = mock(() => "class-init");
    const classStop = mock(() => "stopped");
    class TypingTracker {
      init() {
        return classInit();
      }
      stop() {
        return classStop();
      }
    }
    defineDefaultExport(intercepted, "TypingPerfMetric", TypingTracker);
    const ClassCtor = execute(definitions.get("TypingPerfMetric")!.factory).exports
      .default as typeof TypingTracker;
    expect(ClassCtor).toBe(TypingTracker);
    const tracker = new ClassCtor();
    expect(tracker).toBeInstanceOf(ClassCtor);
    const classCleanup = tracker.init() as unknown as () => unknown;
    expect(classCleanup).toBeFunction();
    expect(classCleanup()).toBeUndefined();
    expect(classInit).not.toHaveBeenCalled();
    expect(tracker.stop()).toBe("stopped");

    // 3. Unfamiliar raw function exports (including hooks/constructors) stay untouched
    function rawExport() {
      return realCleanup;
    }
    defineDefaultExport(intercepted, "TypingPerfMetric", rawExport);
    expect(execute(definitions.get("TypingPerfMetric")!.factory).exports.default).toBe(rawExport);
  });

  test("keeps QPL markers unsampled while blocked and lets existing markers end", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    class FakeQPLCore {
      activeMarkers = new Map<number, Map<number, { points: string[] }>>();
      markerStart(id: number, instanceKey = 0) {
        this.activeMarkers.set(id, new Map([[instanceKey, { points: [] }]]));
      }
      markerPoint(id: number, name: string, options: { instanceKey?: number } = {}) {
        this.activeMarkers
          .get(id)
          ?.get(options.instanceKey ?? 0)
          ?.points.push(name);
      }
      markerEnd(id: number, _action: number, instanceKey = 0) {
        this.activeMarkers.get(id)?.delete(instanceKey);
        return "ended";
      }
      isMarkerOn(id: number, instanceKey = 0) {
        return this.activeMarkers.get(id)?.has(instanceKey) === true;
      }
    }
    // Facebook's default export is the singleton instance, methods on the prototype.
    class FakeQuickPerformanceLogger extends FakeQPLCore {
      markerStartFromNavStart(id: number, instanceKey = 0) {
        this.markerStart(id, instanceKey);
      }
    }
    const qpl = new FakeQuickPerformanceLogger();
    qpl.markerStart(1); // started before blocking took effect
    defineDefaultExport(intercepted, "QuickPerformanceLogger", qpl);
    const exported = execute(definitions.get("QuickPerformanceLogger")!.factory).exports
      .default as FakeQuickPerformanceLogger;

    expect(exported).toBe(qpl);
    expect(exported.markerStart.length).toBe(FakeQPLCore.prototype.markerStart.length);
    expect(exported.markerStart(2)).toBeUndefined();
    exported.markerStartFromNavStart(3);
    exported.markerPoint(1, "blocked-point");
    expect(qpl.isMarkerOn(2)).toBeFalse();
    expect(qpl.isMarkerOn(3)).toBeFalse();
    expect(qpl.activeMarkers.get(1)?.get(0)?.points).toEqual([]);
    expect(exported.markerEnd(1, 2)).toBe("ended");
    expect(qpl.isMarkerOn(1)).toBeFalse();

    blocked = false;
    exported.markerStart(4);
    exported.markerPoint(4, "live-point");
    expect(qpl.activeMarkers.get(4)?.get(0)?.points).toEqual(["live-point"]);
  });

  test("stops ResourceTimingsStore from recording while blocked", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const entries = new Map<string, string>();
    let index = 1;
    const getUID = mock((type: string, uri: string) => {
      const uid = `${index++}_${uri}`;
      entries.set(uid, type);
      return uid;
    });
    const measureRequestSent = mock((_type: string, uid: string) => entries.has(uid));
    intercepted(
      "ResourceTimingsStore",
      ["CircularBuffer"],
      (...args: unknown[]) => {
        Object.assign(args[6] as Record<string, unknown>, { getUID, measureRequestSent });
      },
      98,
    );
    const { exports } = execute(definitions.get("ResourceTimingsStore")!.factory);
    const uidFor = exports.getUID as typeof getUID;

    const blockedUid = uidFor("js", "rsrc.php/a.js");
    expect(typeof blockedUid).toBe("string");
    expect(getUID).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
    // Later calls with the untracked UID find nothing, as for any unknown UID.
    expect((exports.measureRequestSent as typeof measureRequestSent)("js", blockedUid)).toBeFalse();

    blocked = false;
    expect(uidFor("xhr", "/api/graphql/")).toBe("1_/api/graphql/");
    expect(entries.size).toBe(1);
  });

  test("drains Banzai's queued and restored posts only while telemetry is blocked", () => {
    const { define, definitions } = definitionHarness();
    let blocked = false;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const buffers: Record<string, unknown[]> = { basic: ["b1"], vital: ["v1"] };
    const batched: unknown[] = ["batched"];
    const banzai = {
      post: mock((route: string) => {
        buffers.basic!.push(route);
      }),
      _getPostBuffer: (priority?: string) => buffers[priority ?? "basic"] ?? [],
      _flushBatchMap: mock(() => {
        buffers.basic!.push(...batched.splice(0));
      }),
      _restore: mock(() => {
        buffers.vital!.push("restored");
        return "restored";
      }),
    };
    const basic = buffers.basic!;
    defineDefaultExport(intercepted, "Banzai", banzai);
    execute(definitions.get("Banzai")!.factory);

    // Not blocked: Facebook's queues are left alone.
    drainBlockedTelemetryBuffers();
    expect(buffers.basic).toEqual(["b1"]);
    expect(banzai._restore()).toBe("restored");
    expect(buffers.vital).toEqual(["v1", "restored"]);

    blocked = true;
    drainBlockedTelemetryBuffers();
    expect(banzai._flushBatchMap).toHaveBeenCalledTimes(1);
    expect(buffers).toEqual({ basic: [], vital: [] });
    // Truncated in place: Banzai keeps its own array references.
    expect(buffers.basic).toBe(basic);
    expect(banzai._restore()).toBe("restored");
    expect(buffers.vital).toEqual([]);
    banzai.post("blocked:route");
    expect(buffers.basic).toEqual([]);

    blocked = false;
    banzai.post("live:route");
    expect(buffers.basic).toEqual(["live:route"]);
  });

  test.each([
    "QPLUserFlow",
    "CometTimeSpentNavigation",
    "CometVisualCompletion",
    "InteractionTracingCore",
    "CometSearchKeyCommandWrapper.react",
    "setupNotificationsLiveQuery",
    "CometNotificationsReceiveLiveQuery",
    "CometNotificationsThinClientConnectionHandler",
  ])("leaves %s registered as Facebook defined it", (moduleName) => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const factory = mock(() => "original");
    intercepted(moduleName, ["Dependency"], factory, 98);
    expect(definitions.get(moduleName)).toEqual({ dependencies: ["Dependency"], factory });
  });

  test("keeps MAWBridgeUIEventQueueQPLLogger working while QPL is blocked", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);
    const start = mock((instance: number) => instance);
    intercepted("MAWBridgeUIEventQueueQPLLogger", ["QPLUserFlow"], (...args: unknown[]) => {
      Object.assign(args[6] as Record<string, unknown>, { start });
    });
    const { exports } = execute(definitions.get("MAWBridgeUIEventQueueQPLLogger")!.factory);
    expect((exports.start as typeof start)(7)).toBe(7);
    expect(start).toHaveBeenCalledTimes(1);
  });

  test("suppresses BanzaiLazyQueue queuePost and returns a fresh empty array from flushQueue", () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const queued: unknown[] = [];
    const queuePost = mock((event: unknown) => {
      queued.push(event);
    });
    const flushQueue = mock(() => queued.splice(0));

    intercepted("BanzaiLazyQueue", [], (...args: unknown[]) => {
      Object.assign(args[6] as Record<string, unknown>, { queuePost, flushQueue });
    });

    const { exports } = execute(definitions.get("BanzaiLazyQueue")!.factory);
    const post = exports.queuePost as (event: unknown) => unknown;
    const flush = exports.flushQueue as () => unknown[];

    expect(post({ name: "metric" })).toBeUndefined();
    const first = flush();
    expect(first).toEqual([]);
    first.push("mutated");
    expect(flush()).toEqual([]);
    expect(queuePost).not.toHaveBeenCalled();
    expect(flushQueue).not.toHaveBeenCalled();

    blocked = false;
    post({ name: "live" });
    expect(flush()).toEqual([{ name: "live" }]);
  });

  test("suppresses ZenonLSLogsUploader log upload methods while leaving unrelated exports intact", async () => {
    const { define, definitions } = definitionHarness();
    let blocked = true;
    const intercepted = createFacebookModuleDefineInterceptor(define, () => blocked);
    const logCallStartEvents = mock(() => Promise.resolve("uploaded"));
    const uploadLogs = mock(() => Promise.resolve("batch"));
    const unrelatedHelper = mock(() => "keep");

    intercepted("ZenonLSLogsUploader", [], (...args: unknown[]) => {
      Object.assign(args[6] as Record<string, unknown>, {
        logCallStartEvents,
        uploadLogs,
        unrelatedHelper,
      });
    });

    const { exports } = execute(definitions.get("ZenonLSLogsUploader")!.factory);
    await expect((exports.logCallStartEvents as () => Promise<unknown>)()).resolves.toBeUndefined();
    await expect((exports.uploadLogs as () => Promise<unknown>)()).resolves.toBeUndefined();
    expect(logCallStartEvents).not.toHaveBeenCalled();
    expect(uploadLogs).not.toHaveBeenCalled();
    expect((exports.unrelatedHelper as () => unknown)()).toBe("keep");

    blocked = false;
    await expect((exports.logCallStartEvents as () => Promise<unknown>)()).resolves.toBe(
      "uploaded",
    );
    await expect((exports.uploadLogs as () => Promise<unknown>)()).resolves.toBe("batch");
  });

  test("fails open on frozen exports and throwing export getters while preserving factory arity and result", () => {
    const { define, definitions } = definitionHarness();
    const intercepted = createFacebookModuleDefineInterceptor(define, () => true);

    const frozen = Object.freeze({ init: () => "frozen" });
    const factory = (
      _a: unknown,
      _b: unknown,
      _c: unknown,
      _d: unknown,
      _e: unknown,
      module: { exports: unknown },
      _g: unknown,
    ) => {
      module.exports = frozen;
    };
    intercepted("DOMMutationTracker", [], factory);
    const registered = definitions.get("DOMMutationTracker")!.factory;
    expect(registered.length).toBe(7);
    expect(() => execute(registered)).not.toThrow();
    expect(frozen.init()).toBe("frozen");

    // A throwing getter on module exports must never fail the Haste factory load
    // or abort patching sibling/named exports on the same object.
    const postEvent = mock(() => "event");
    const namedStart = mock(() => "named-start");
    const sentinel = { loaded: true };
    intercepted("ResponsiveTrackerMainThread", [], (...args: unknown[]) => {
      const exports = args[6] as Record<string, unknown>;
      Object.defineProperty(exports, "init", {
        enumerable: true,
        get() {
          throw new Error("getter exploded");
        },
      });
      exports.postEvent = postEvent;
      Object.defineProperty(exports, "default", {
        enumerable: true,
        get() {
          throw new Error("default getter exploded");
        },
      });
      exports.ResponsiveTrackerMainThread = { start: namedStart };
      return sentinel;
    });
    const executed = execute(definitions.get("ResponsiveTrackerMainThread")!.factory);
    expect(executed.result).toBe(sentinel);
    expect((executed.exports.postEvent as () => unknown)()).toBeUndefined();
    expect(postEvent).not.toHaveBeenCalled();
    expect(
      (executed.exports.ResponsiveTrackerMainThread as { start: () => unknown }).start(),
    ).toBeUndefined();
    expect(namedStart).not.toHaveBeenCalled();
  });

  test("routes externalDefines in a single pass, preserves define.length, and skips unrelated modules", () => {
    const { define, definitions } = definitionHarness();
    const defineWithArity: FacebookModuleDefine = (a, b, c, _d) => define(a, b, c);
    expect(defineWithArity.length).toBe(4);
    Object.defineProperty(defineWithArity, "apply", { value: undefined });
    const intercepted = new WeakSet<object>();
    const soundCalls: string[] = [];
    const wrapped = interceptOnce(
      defineWithArity,
      (innerDefine) => {
        expect(innerDefine.length).toBe(4);
        const soundDefine: FacebookModuleDefine = (name, deps, factory) => {
          soundCalls.push(String(name));
          const orig = factory as ModuleFactory;
          return innerDefine(name, deps, (...args: unknown[]) => `sound:${String(orig(...args))}`);
        };
        Object.defineProperty(soundDefine, "apply", { value: undefined });
        const dispatched = createFacebookModuleDefineInterceptor(
          innerDefine,
          () => true,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          undefined,
          new Map([["SoundPlayer", soundDefine]]),
        );
        expect(dispatched.length).toBe(4);
        return dispatched;
      },
      intercepted,
    );
    expect(wrapped.length).toBe(4);

    const unrelated = () => "plain";
    wrapped("UnrelatedModule", [], unrelated);
    expect(soundCalls).toEqual([]);
    expect(definitions.get("UnrelatedModule")?.factory).toBe(unrelated);

    const soundFactory = () => "ping";
    wrapped("SoundPlayer", [], soundFactory);
    expect(soundCalls).toEqual(["SoundPlayer"]);
    const wrappedSound = definitions.get("SoundPlayer")!.factory;
    expect(wrappedSound()).toBe("sound:ping");

    // Replaying the already-wrapped factory bypasses interception cleanly.
    wrapped("SoundPlayer", [], wrappedSound);
    expect(soundCalls).toEqual(["SoundPlayer"]);
  });
});

test("observes ErrorPubSub once, preserves exports, and isolates listener failures", () => {
  const { define, definitions } = definitionHarness();
  let observed = 0;
  let subscriptions = 0;
  let emit: ((error: unknown) => void) | undefined;
  const stream = {
    addListener(listener: (error: unknown) => void) {
      subscriptions++;
      emit = listener;
      listener({ messageParams: [1675004] });
    },
  };
  const intercepted = createFacebookModuleDefineInterceptor(
    define,
    () => false,
    undefined,
    () => {
      observed++;
      throw new Error("observer failure");
    },
  );
  defineDefaultExport(intercepted, "ErrorPubSub", stream);
  const factory = definitions.get("ErrorPubSub")!.factory;
  expect(execute(factory).exports.default).toBe(stream);
  execute(factory);
  expect(subscriptions).toBe(1);
  expect(observed).toBe(1);
  expect(() => emit?.({})).not.toThrow();
  expect(observed).toBe(2);
});

test("intercepts a definition once when the loader replays its stub queue", () => {
  const intercepted = new WeakSet<object>();
  let passes = 0;
  // Each pass wraps the factory, as Chatpane's notification and sound hooks do.
  const intercept =
    (define: FacebookModuleDefine): FacebookModuleDefine =>
    (name, dependencies, factory) => {
      passes++;
      return define(name, dependencies, () => (factory as ModuleFactory)());
    };
  const queued: unknown[][] = [];
  const stub = interceptOnce((...args) => queued.push(args), intercept, intercepted);
  const factory = () => "exports";
  stub("Module", [], factory);

  const { define, definitions } = definitionHarness();
  const loader = interceptOnce(define, intercept, intercepted);
  for (const args of queued) loader(...args);
  loader("Later", [], factory);

  expect(passes).toBe(2);
  expect(definitions.get("Module")?.factory).toBe(queued[0]?.[2] as ModuleFactory);
  expect(definitions.get("Module")?.factory()).toBe("exports");
});
