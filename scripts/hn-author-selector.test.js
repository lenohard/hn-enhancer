/**
 * Regression coverage for HN comment author detection.
 *
 * HN used to render the comment author as
 *   <a href="user?id=pg" class="hnuser">pg</a>
 * and now omits the class (verified against live markup 2026-12-05).
 * Every author read must keep working so chat context gathering, which
 * skips comments without an author, does not return empty results.
 */

function makeBlock({ legacy = null, comhead = null, any = null } = {}) {
  return {
    querySelector(selector) {
      if (selector === ".hnuser") return legacy;
      if (selector === '.comhead a[href^="user?id="]') return comhead;
      if (selector === 'a[href^="user?id="]') return any;
      return null;
    },
  };
}

function makeLink(text) {
  return { textContent: ` ${text} ` };
}

describe("HnAdapter author detection", () => {
  let HnAdapter;
  let adapter;

  beforeAll(async () => {
    global.window = {};
    await import("../src/adapters/site-adapter.js");
    global.SiteAdapter = global.window.SiteAdapter;
    await import("../src/adapters/hn-adapter.js");
    HnAdapter = global.window.HnAdapter;
    adapter = new HnAdapter();
  });

  afterAll(() => {
    delete global.window;
    delete global.SiteAdapter;
  });

  test("still reads the legacy .hnuser author link", () => {
    const block = makeBlock({ legacy: makeLink("pg") });
    expect(adapter.getBlockAuthor(block)).toBe("pg");
  });

  test("reads the author from the profile link when .hnuser is absent", () => {
    const block = makeBlock({ comhead: makeLink("kens") });
    expect(adapter.getBlockAuthor(block)).toBe("kens");
  });

  test("falls back to any user profile link inside the block", () => {
    const block = makeBlock({ any: makeLink("rpmisms") });
    expect(adapter.getBlockAuthor(block)).toBe("rpmisms");
  });

  test("returns an empty string when the block has no author", () => {
    expect(adapter.getBlockAuthor(makeBlock())).toBe("");
    expect(adapter.getBlockAuthor(null)).toBe("");
  });
});

describe("DomUtils author detection fallback", () => {
  let DomUtils;

  beforeAll(async () => {
    global.window = {};
    await import("../src/dom-utils.js");
    DomUtils = global.window.DomUtils;
  });

  afterAll(() => {
    delete global.window;
  });

  test("reads the profile link when .hnuser is absent", () => {
    const utils = new DomUtils(null);
    const block = makeBlock({ comhead: makeLink("nvader") });
    expect(utils.getCommentAuthor(block)).toBe("nvader");
  });

  test("returns null when no author is present", () => {
    const utils = new DomUtils(null);
    expect(utils.getCommentAuthor(makeBlock())).toBe(null);
  });
});