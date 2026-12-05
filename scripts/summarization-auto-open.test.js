import { jest } from "@jest/globals";

/**
 * Coverage for Summarization.autoOpenSummaryPanel (summary auto-open behavior).
 *
 * Follows the summarization-preview.test.js pattern: import the module with a
 * stubbed `global.window` and read the class off `window.Summarization`, then
 * drive a real Summarization instance with a mocked enhancer. `_renderSummaryView`
 * and `_generatePostSummary` are replaced on the instance (they render DOM /
 * call AI providers), everything else runs the real implementation.
 */

const ITEM_ID = "4242";

let Summarization;

beforeAll(async () => {
  global.window = {
    location: { href: "https://news.ycombinator.com/item?id=4242" },
  };
  await import("../src/summarization.js");
  Summarization = global.window.Summarization;
});

afterAll(() => {
  delete global.window;
  delete global.chrome;
  delete global.HNState;
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeLocalCache(overrides = {}) {
  return {
    provider: "openai-router",
    model: "qwen/qwen3.8-flash",
    language: "zh",
    summary: "cached local summary",
    timestamp: Date.now(),
    ...overrides,
  };
}

/**
 * Minimal enhancer mock. `isCommentsPage: true` enables scope tabs, but the
 * scope-tab data load lives inside the mocked `_renderSummaryView`, so it is
 * never exercised here.
 */
function makeEnhancer({
  localCaches = [],
  serverCache = null,
  supportsServer = true,
  panelVisible = false,
} = {}) {
  return {
    _useSelectionScope: false,
    summaryPanel: { isVisible: panelVisible, toggle: jest.fn() },
    adapter: {
      getSiteKey: () => "news.ycombinator.com",
      isCommentsPage: () => true,
      isDedicatedCommentsPage: () => true,
      getPostSummaryCacheId: () => null,
      supportsServerSummary: () => supportsServer,
    },
    domUtils: { getCurrentHNItemId: () => ITEM_ID },
    getCachedSummary: jest.fn(async () => serverCache),
  };
}

function makeSummarization(enhancerOpts) {
  const enhancer = makeEnhancer(enhancerOpts);
  const summarization = new Summarization(enhancer);
  summarization._renderSummaryView = jest.fn(async () => {});
  summarization._generatePostSummary = jest.fn(async () => {});
  return { summarization, enhancer };
}

function installChromeSettings(resolver) {
  const get = jest.fn(() => resolver());
  global.chrome = { storage: { sync: { get } } };
  return get;
}

function installHNState(localCaches) {
  const listSummaries = jest.fn(async () => localCaches);
  global.HNState = {
    listSummaries,
    getSummary: jest.fn(),
    listThreadSummaryScopes: jest.fn(async () => []),
  };
  return { listSummaries };
}

describe("Summarization auto-open summary panel", () => {
  test("default (no autoSummary) prefers the Server cache and falls back to Local", async () => {
    const serverCache = { source: "HN Companion", summary: "server summary" };
    const localCache = makeLocalCache();
    installChromeSettings(async () => ({ settings: { autoSummary: false } }));
    installHNState([localCache]);
    const { summarization, enhancer } = makeSummarization({ serverCache });

    await summarization.autoOpenSummaryPanel(ITEM_ID);

    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    expect(enhancer.getCachedSummary).toHaveBeenCalledTimes(1);
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();

    const state = summarization._summaryViewState;
    expect(state.itemId).toBe(ITEM_ID);
    expect(state.serverCache).toBe(serverCache);
    expect(state.localCache).toBe(localCache);
    expect(state.activeView).toBe("server");
    expect(summarization._renderSummaryView).toHaveBeenCalledTimes(1);
  });

  test("default with no caches opens an empty Local view without generating", async () => {
    installChromeSettings(async () => ({ settings: { autoSummary: false } }));
    installHNState([]);
    const { summarization, enhancer } = makeSummarization({});

    await summarization.autoOpenSummaryPanel(ITEM_ID);

    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    expect(enhancer.getCachedSummary).toHaveBeenCalledTimes(1);
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();
    expect(summarization._summaryViewState.activeView).toBe("local");
    expect(summarization._summaryViewState.serverCache).toBeNull();
  });

  test("autoSummary=true selects the Local cache and never fetches the Server summary", async () => {
    const localCache = makeLocalCache();
    installChromeSettings(async () => ({ settings: { autoSummary: true } }));
    installHNState([localCache]);
    const { summarization, enhancer } = makeSummarization({
      serverCache: { source: "HN Companion" },
    });

    await summarization.autoOpenSummaryPanel(ITEM_ID);

    expect(enhancer.getCachedSummary).not.toHaveBeenCalled();
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();

    const state = summarization._summaryViewState;
    expect(state.localCache).toBe(localCache);
    expect(state.serverCache).toBeNull();
    expect(state.activeView).toBe("local");
    expect(summarization._renderSummaryView).toHaveBeenCalledTimes(1);
  });

  test("autoSummary=true with no local cache generates automatically without loading the Server cache", async () => {
    installChromeSettings(async () => ({ settings: { autoSummary: true } }));
    installHNState([]);
    const { summarization, enhancer } = makeSummarization({});

    await summarization.autoOpenSummaryPanel(ITEM_ID);

    expect(enhancer.getCachedSummary).not.toHaveBeenCalled();
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    expect(summarization._generatePostSummary).toHaveBeenCalledTimes(1);
    expect(summarization._generatePostSummary).toHaveBeenCalledWith({
      automatic: true,
      loadServerCache: false,
    });
  });

  test("auto-open during active generation shows the streaming state untouched", async () => {
    installChromeSettings(async () => ({ settings: { autoSummary: true } }));
    installHNState([]);
    const { summarization, enhancer } = makeSummarization({
      serverCache: { source: "HN Companion" },
    });

    // Seed an in-flight generation for this post (e.g. a previous manual run).
    const seededState = summarization._ensureSummaryViewState(ITEM_ID, null);
    const generating = { isStreaming: true };
    seededState.generating = generating;

    await summarization.autoOpenSummaryPanel(ITEM_ID);

    // Existing generation is surfaced, not restarted or cleared.
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    expect(summarization._renderSummaryView).toHaveBeenCalledTimes(1);
    expect(summarization._summaryViewState.generating).toBe(generating);
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();
    // No cache loading at all: neither Local nor Server.
    expect(global.HNState.listSummaries).not.toHaveBeenCalled();
    expect(enhancer.getCachedSummary).not.toHaveBeenCalled();
  });

  test("duplicate auto-open calls share the in-flight work", async () => {
    const settingsGate = deferred();
    const get = installChromeSettings(() => settingsGate.promise);
    installHNState([]);
    const { summarization, enhancer } = makeSummarization({});

    const first = summarization.autoOpenSummaryPanel(ITEM_ID);
    const inFlight = summarization._autoOpenPromise;
    const second = summarization.autoOpenSummaryPanel(ITEM_ID);

    // Second call reuses the pending flow instead of starting a new one; the
    // single deferred settings read proves no second pipeline was started.
    expect(inFlight).not.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);

    settingsGate.resolve({ settings: { autoSummary: false } });
    await Promise.all([first, second]);

    expect(get).toHaveBeenCalledTimes(1);
    expect(global.HNState.listSummaries).toHaveBeenCalledTimes(1);
    expect(enhancer.getCachedSummary).toHaveBeenCalledTimes(1);
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);

    // In-flight promise is cleared once the shared work settles.
    expect(summarization._autoOpenPromise).toBeNull();
  });

  test("manual summary action invalidates a pending auto-open before settings load", async () => {
    const settingsGate = deferred();
    installChromeSettings(() => settingsGate.promise);
    const { listSummaries } = installHNState([]);
    const { summarization, enhancer } = makeSummarization({});

    const pending = summarization.autoOpenSummaryPanel(ITEM_ID);
    summarization._markSummaryInteraction();
    settingsGate.resolve({ settings: { autoSummary: true } });
    await pending;

    expect(enhancer.summaryPanel.toggle).not.toHaveBeenCalled();
    expect(listSummaries).not.toHaveBeenCalled();
    expect(summarization._renderSummaryView).not.toHaveBeenCalled();
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();
  });

  test("manual summary action invalidates the auto-open before it triggers generation", async () => {
    installChromeSettings(async () => ({ settings: { autoSummary: true } }));
    installHNState([]);
    const { summarization, enhancer } = makeSummarization({});

    const renderGate = deferred();
    summarization._renderSummaryView = jest.fn(() => renderGate.promise);

    const pending = summarization.autoOpenSummaryPanel(ITEM_ID);
    while (summarization._renderSummaryView.mock.calls.length === 0) {
      await tick();
    }

    // Panel has already been opened; a manual action lands between the cached
    // render and the automatic generation decision.
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    renderGate.resolve();
    summarization._markSummaryInteraction();
    await pending;

    expect(summarization._generatePostSummary).not.toHaveBeenCalled();
  });

  test("summarizeAllComments keeps preferring Local and marks a summary interaction", async () => {
    const localCache = makeLocalCache();
    installChromeSettings(async () => ({ settings: { autoSummary: false } }));
    installHNState([localCache]);
    const { summarization, enhancer } = makeSummarization({
      serverCache: { source: "HN Companion" },
    });

    const versionBefore = summarization._summaryInteractionVersion;
    await summarization.summarizeAllComments();

    expect(summarization._summaryInteractionVersion).toBe(versionBefore + 1);
    expect(enhancer.summaryPanel.toggle).toHaveBeenCalledTimes(1);
    // Server cache is still fetched to fill the Server tab, but Local wins.
    expect(enhancer.getCachedSummary).toHaveBeenCalledTimes(1);
    expect(summarization._summaryViewState.activeView).toBe("local");
    expect(summarization._summaryViewState.localCache).toBe(localCache);
    expect(summarization._generatePostSummary).not.toHaveBeenCalled();
  });
});
