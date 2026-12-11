import { afterEach, describe, expect, it, vi } from "vitest";
import { rectsUnder } from "../../src/application/elements";

/**
 * rectsUnder が触るぶんだけを持つ偽物の DOM。
 *
 * 木（文書か Shadow DOM）は「その点に何があるか」を `hits` で持ち、尋ねられた座標を
 * `asked` に残す。要素は自分が属する木と矩形を持つ。
 */
interface Tree {
  hits: unknown[];
  asked: { x: number; y: number }[];
  elementsFromPoint(x: number, y: number): unknown[];
  ownerDocument?: Tree;
  documentElement?: unknown;
  body?: unknown;
}

function tree(ownerDocument?: Tree): Tree {
  const t: Tree = {
    hits: [],
    asked: [],
    elementsFromPoint(x, y) {
      t.asked.push({ x, y });
      return t.hits;
    },
    ownerDocument,
  };
  return t;
}

function doc(): Tree {
  const d = tree();
  d.documentElement = el(d, [0, 0, 800, 600]);
  d.body = el(d, [0, 0, 800, 600]);
  return d;
}

function el(root: Tree, [x, y, width, height]: number[], extra: object = {}) {
  return {
    localName: "div",
    shadowRoot: null,
    ownerDocument: root.ownerDocument ?? root,
    getRootNode: () => root,
    getBoundingClientRect: () => ({ x, y, width, height }),
    ...extra,
  };
}

/** 枠線 2px、余白なしの iframe。既定のスタイルと同じ。 */
function iframe(root: Tree, box: number[], contentDocument: Tree | null, extra: object = {}) {
  const [, , width, height] = box;
  return el(root, box, {
    localName: "iframe",
    contentDocument,
    offsetWidth: width,
    offsetHeight: height,
    clientLeft: 2,
    clientTop: 2,
    clientWidth: width - 4,
    clientHeight: height - 4,
    ...extra,
  });
}

function setup(page: Tree, padding = "0px") {
  vi.stubGlobal("document", page);
  vi.stubGlobal("getComputedStyle", () => ({
    paddingLeft: padding,
    paddingTop: padding,
    paddingRight: padding,
    paddingBottom: padding,
  }));
}

const under = (x: number, y: number, host: unknown = {}) =>
  rectsUnder({ x, y }, host as unknown as Element);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rectsUnder", () => {
  it("lists page elements front to back, without the overlay, html, or body", () => {
    const page = doc();
    const host = el(page, [0, 0, 800, 600]);
    const cell = el(page, [10, 20, 100, 30]);
    const table = el(page, [0, 0, 400, 300]);
    page.hits = [host, cell, table, page.body, page.documentElement];
    setup(page);

    expect(under(50, 30, host)).toEqual([
      { x: 10, y: 20, w: 100, h: 30 },
      { x: 0, y: 0, w: 400, h: 300 },
    ]);
  });

  it("puts what is inside an open shadow root before its host", () => {
    const page = doc();
    const shadow = tree(page);
    const card = el(page, [0, 0, 300, 200], { shadowRoot: shadow });
    const email = el(shadow, [20, 40, 180, 18]);
    // Chrome は ShadowRoot に尋ねても、外側の木の要素を一緒に返す。
    shadow.hits = [email, card, page.body, page.documentElement];
    page.hits = [card, page.body, page.documentElement];
    setup(page);

    expect(under(50, 45)).toEqual([
      { x: 20, y: 40, w: 180, h: 18 },
      { x: 0, y: 0, w: 300, h: 200 },
    ]);
  });

  it("keeps a slotted element in front of the shadow tree that wraps it", () => {
    const page = doc();
    const shadow = tree(page);
    const card = el(page, [0, 0, 300, 200], { shadowRoot: shadow });
    const slotted = el(page, [20, 40, 180, 18]);
    const wrapper = el(shadow, [10, 10, 280, 180]);
    shadow.hits = [slotted, wrapper, card];
    page.hits = [slotted, card];
    setup(page);

    expect(under(50, 45)).toEqual([
      { x: 20, y: 40, w: 180, h: 18 },
      { x: 10, y: 10, w: 280, h: 180 },
      { x: 0, y: 0, w: 300, h: 200 },
    ]);
  });

  it("lists a host once when the browser returns it twice", () => {
    const page = doc();
    const shadow = tree(page);
    const card = el(page, [0, 0, 300, 200], { shadowRoot: shadow });
    const between = el(page, [0, 0, 50, 50]);
    shadow.hits = [];
    page.hits = [card, between, card];
    setup(page);

    expect(under(10, 10)).toEqual([
      { x: 0, y: 0, w: 300, h: 200 },
      { x: 0, y: 0, w: 50, h: 50 },
    ]);
    expect(shadow.asked).toHaveLength(1);
  });

  it("goes down through nested shadow roots", () => {
    const page = doc();
    const outer = tree(page);
    const inner = tree(page);
    const app = el(page, [0, 0, 800, 600], { shadowRoot: outer });
    const row = el(outer, [0, 100, 800, 40], { shadowRoot: inner });
    const name = el(inner, [16, 110, 120, 20]);
    inner.hits = [name, row, app];
    outer.hits = [row, app];
    page.hits = [app];
    setup(page);

    expect(under(20, 115)[0]).toEqual({ x: 16, y: 110, w: 120, h: 20 });
  });

  it("shifts what is inside a same-origin iframe by its position, border, and padding", () => {
    const page = doc();
    const inside = doc();
    const frame = iframe(page, [100, 50, 404, 304], inside);
    const field = el(inside, [10, 20, 200, 24]);
    inside.hits = [field, inside.body, inside.documentElement];
    page.hits = [frame];
    setup(page, "8px");

    expect(under(150, 90)).toEqual([
      // 100 + 2 + 8 + 10, 50 + 2 + 8 + 20
      { x: 120, y: 80, w: 200, h: 24 },
      { x: 100, y: 50, w: 404, h: 304 },
    ]);
    // 中の文書には、中の座標で尋ねる。
    expect(inside.asked).toEqual([{ x: 40, y: 30 }]);
  });

  it("cuts off the part of an element scrolled out of the iframe", () => {
    const page = doc();
    const inside = doc();
    const frame = iframe(page, [100, 50, 404, 304], inside);
    // 内容領域は 400 × 300。右と上にはみ出している。
    const wide = el(inside, [300, -40, 500, 100]);
    inside.hits = [wide];
    page.hits = [frame];
    setup(page);

    expect(under(450, 60)[0]).toEqual({ x: 402, y: 52, w: 100, h: 60 });
  });

  it("treats a cross-origin iframe as one element", () => {
    const page = doc();
    const frame = iframe(page, [100, 50, 404, 304], null);
    page.hits = [frame];
    setup(page);

    expect(under(150, 90)).toEqual([{ x: 100, y: 50, w: 404, h: 304 }]);
  });

  it("stays out of a scaled iframe, where an offset alone would misplace the rectangle", () => {
    const page = doc();
    const inside = doc();
    // 見た目は 202 × 152 だが、レイアウト上は 404 × 304。半分に縮めてある。
    const frame = iframe(page, [100, 50, 202, 152], inside, {
      offsetWidth: 404,
      offsetHeight: 304,
    });
    inside.hits = [el(inside, [10, 20, 200, 24])];
    page.hits = [frame];
    setup(page);

    expect(under(150, 90)).toEqual([{ x: 100, y: 50, w: 202, h: 152 }]);
    expect(inside.asked).toEqual([]);
  });

  it("cuts by every iframe on the way down when iframes are nested", () => {
    const page = doc();
    const middle = doc();
    const deep = doc();
    const outer = iframe(page, [100, 100, 204, 204], middle);
    // 外側の内容領域は 200 × 200。内側はその右下へはみ出している。
    const innerFrame = iframe(middle, [150, 150, 204, 204], deep);
    const block = el(deep, [0, 0, 200, 200]);
    deep.hits = [block];
    middle.hits = [innerFrame];
    page.hits = [outer];
    setup(page);

    // 内側の内容領域の原点は 102 + 150 + 2 = 254。外側に見えているのは 302 まで。
    expect(under(260, 260)[0]).toEqual({ x: 254, y: 254, w: 48, h: 48 });
  });
});
