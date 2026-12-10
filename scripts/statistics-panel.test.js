import { jest } from "@jest/globals";

/**
 * Regression tests for the duplicated "Comment Statistics" panel.
 *
 * Two defects produced two stacked panels on HN comment pages:
 *  1. dispose() called `statisticsPanel?.panel?.remove?.()`, but statisticsPanel
 *     IS the panel Element (no `.panel` wrapper), so a disposed instance left
 *     its panel in the DOM for the next instance to stack beside.
 *  2. initCommentsPageNavigation() inserted its panel without clearing a
 *     leftover `.hn-statistics-panel` from a previous instance / injection.
 *
 * Like selection-tools.test.js, these borrow the real prototype and stub the
 * DOM collaborators instead of constructing HNEnhancer.
 */

let HNEnhancer;
let consoleErrorSpy;

function makeEl() {
  return {
    remove: jest.fn(),
    appendChild: jest.fn(),
    insertBefore: jest.fn(),
    querySelector: jest.fn(() => null),
    querySelectorAll: jest.fn(() => []),
    classList: { toggle: jest.fn(), add: jest.fn(), remove: jest.fn() },
    style: {},
    innerHTML: "",
    parentNode: null,
  };
}

function createEnhancer() {
  const enhancer = Object.create(HNEnhancer.prototype);
  enhancer.selectionTools = null;
  enhancer.summaryPanel = null;
  enhancer._docListeners = [];
  return enhancer;
}

beforeAll(async () => {
  global.window = {};
  await import("../src/hn-enhancer.js");
  HNEnhancer = global.window.HNEnhancer;
  consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(() => {
  consoleErrorSpy?.mockRestore();
  delete global.window;
  delete global.document;
});

afterEach(() => {
  jest.clearAllMocks();
  delete global.document;
});

describe("dispose()", () => {
  test("removes the statistics panel element itself", () => {
    const enhancer = createEnhancer();
    const panel = makeEl();
    enhancer.statisticsPanel = panel;
    global.document = { querySelectorAll: jest.fn(() => []) };

    enhancer.dispose();

    expect(panel.remove).toHaveBeenCalledTimes(1);
  });
});

describe("initCommentsPageNavigation() statistics mount", () => {
  function mountWithLeftoverPanel() {
    const enhancer = createEnhancer();
    const ownPanel = makeEl();
    const leftoverPanel = makeEl();
    const commentTree = makeEl();
    commentTree.parentNode = { insertBefore: jest.fn() };
    const wrapper = makeEl();

    enhancer.statisticsPanel = ownPanel;
    enhancer.summaryPanel = { panel: makeEl() };
    enhancer.adapter = { getSiteKey: () => "news.ycombinator.com" };
    enhancer.uiComponents = { injectToggleGrandchildrenRootLink: jest.fn() };
    enhancer.domUtils = {
      calculateCommentStatistics: jest.fn(() => ({})),
      getCurrentHNItemId: jest.fn(() => null),
    };
    enhancer._injectPageActionLinks = jest.fn();
    enhancer.addCacheIndicators = jest.fn();
    enhancer.refreshBookmarksDisplay = jest.fn();
    enhancer.refreshSavedCommentsDisplay = jest.fn();
    enhancer.updateStatisticsPanel = jest.fn();
    enhancer._setupKarmaFetchButton = jest.fn();
    enhancer.focusCommentFromHash = jest.fn();

    global.document = {
      querySelector: jest.fn((sel) => {
        if (sel === ".main-content-wrapper") return wrapper;
        if (sel === "table.comment-tree") return commentTree;
        return null;
      }),
      querySelectorAll: jest.fn((sel) =>
        sel === ".hn-statistics-panel" ? [leftoverPanel, ownPanel] : []
      ),
      createElement: jest.fn(makeEl),
      body: makeEl(),
    };

    enhancer.initCommentsPageNavigation();
    return { ownPanel, leftoverPanel, commentTree };
  }

  test("removes a leftover panel from a previous instance", () => {
    const { leftoverPanel } = mountWithLeftoverPanel();
    expect(leftoverPanel.remove).toHaveBeenCalledTimes(1);
  });

  test("inserts its own panel exactly once, before the comment tree", () => {
    const { ownPanel, commentTree } = mountWithLeftoverPanel();
    expect(ownPanel.remove).not.toHaveBeenCalled();
    expect(commentTree.parentNode.insertBefore).toHaveBeenCalledTimes(1);
    expect(commentTree.parentNode.insertBefore).toHaveBeenCalledWith(
      ownPanel,
      commentTree
    );
  });
});
