import {parse} from "node-html-parser";

let HNAdapter;

beforeAll(async () => {
  global.window = {};
  await import("../src/adapters/site-adapter.js");
  global.SiteAdapter = global.window.SiteAdapter;
  await import("../src/adapters/hn-adapter.js");
  HNAdapter = global.window.HnAdapter;
});

afterAll(() => {
  delete global.SiteAdapter;
  delete global.window;
});

describe("HN author extraction", () => {
  test.each([
    ["legacy author class", '<a class="hnuser" href="user?id=alice">alice</a>'],
    ["author link without a class", '<a href="user?id=alice">alice</a>'],
  ])("extracts the username from %s", (_name, html) => {
    const adapter = new HNAdapter();
    const block = parse(`<span class="comhead">${html}</span>`);

    expect(adapter.getBlockAuthor(block)).toBe("alice");
  });
});
