import { intersect, type Point, type Rect } from "../domain/rect";

/** 1 つの文書が、いちばん外のビューポートのどこに見えているか。 */
interface View {
  /** この文書の座標の原点。いちばん外のビューポート基準。 */
  origin: Point;
  /** 見えている範囲。いちばん外の文書は `null` で、切り落としは呼び出し側がやる。 */
  clip: Rect | null;
}

/**
 * ポインタの下にあるページ側の要素の矩形を、手前から順に列挙する。
 *
 * オーバーレイはページの上に被さっているので、普通の当たり判定ではオーバーレイ
 * 自身しか取れない。`elementsFromPoint` はその点にある要素を奥まで全部返すので、
 * 自分を除けば残りがページの要素になる。
 *
 * Shadow DOM の中身は返らず、ホストが 1 つ返るだけ。iframe も同じで、中の文書は
 * 見えない。そのままだと、Web Components で組まれたページでは部品全体しか選べない
 * ので、開いている Shadow DOM と同一オリジンの iframe は中まで辿る。閉じた
 * Shadow DOM とクロスオリジンの iframe は中が見えないので、全体で 1 つのまま。
 *
 * `html` と `body` も除く。中身の入れ物であって、撮りたい「もの」ではない。
 * 短いページで `body` が画面の上半分にしか無いとき、その下の余白を押して
 * `body` の矩形が選ばれても、押した本人には理由が分からない。
 *
 * 撮ったあとにページが動いていなければ、矩形は撮った絵と一致する。ホイールと
 * スクロールキーを止めているのはこのためでもある。
 *
 * @param p ビューポート基準の座標
 * @param host 除外するオーバーレイのホスト要素
 * @returns 手前から順に並べた矩形。CSS ピクセル、ビューポート基準
 */
export function rectsUnder(p: Point, host: Element): Rect[] {
  const out: Rect[] = [];
  collect(document, p, { origin: { x: 0, y: 0 }, clip: null }, new Set([host]), out);
  return out;
}

/**
 * 1 つの木（文書か Shadow DOM）の中で、その点にある要素の矩形を集める。
 *
 * 中身を持つ要素は、中身を先に、自分をあとに並べる。中身は入れ物より手前に
 * 描かれるので、手前から順という並びが保たれる。入れ物より手前に別の要素が
 * 挟まる場合の順序までは再現しないが、使うのは先頭から最初に使える 1 つなので、
 * いちばん手前が正しければ足りる。
 *
 * @param scope 調べる木
 * @param p いちばん外のビューポート基準の座標
 * @param view その木が属する文書の見え方
 * @param seen 既に見た要素。同じ要素を 2 度並べないために使う
 * @param out 矩形を足していく先
 */
function collect(
  scope: Document | ShadowRoot,
  p: Point,
  view: View,
  seen: Set<Element>,
  out: Rect[],
): void {
  for (const el of scope.elementsFromPoint(p.x - view.origin.x, p.y - view.origin.y)) {
    // ShadowRoot に尋ねると、Chrome は外側の木の要素も一緒に返す。それは外側を
    // 調べたときに並べるので、ここではこの木のものだけを見る。
    //
    // 同じホストが 2 度返ることもある。中身が 2 つ、別の要素を挟んで重なっていると、
    // どちらもホストに置き換えられて返る。
    if (el.getRootNode() !== scope || seen.has(el)) {
      continue;
    }
    seen.add(el);
    if (el === el.ownerDocument.documentElement || el === el.ownerDocument.body) {
      continue;
    }

    if (el.shadowRoot) {
      collect(el.shadowRoot, p, view, seen, out);
    }
    const inner = viewInside(el, view);
    if (inner) {
      collect(inner.doc, p, inner.view, seen, out);
    }

    const r = el.getBoundingClientRect();
    const rect = { x: r.x + view.origin.x, y: r.y + view.origin.y, w: r.width, h: r.height };
    const visible = view.clip ? intersect(rect, view.clip) : rect;
    if (visible) {
      out.push(visible);
    }
  }
}

/**
 * iframe の中の文書と、その見え方を求める。
 *
 * 中の座標は iframe の内容領域の左上が原点なので、枠線と余白のぶんずらす。
 * iframe は既定で枠線を持つので、ここを省くと数ピクセルずれる。
 *
 * 拡大や回転がかかっている iframe には入らない。原点をずらすだけでは中の座標を
 * 外の座標に直せず、ずれた矩形を返すことになる。隠す用途でずれた矩形を出すよりは、
 * 入らずに iframe 全体を 1 つの要素として扱うほうが安全。
 *
 * @param el 調べる要素
 * @param view その要素が属する文書の見え方
 * @returns 中の文書とその見え方。iframe でないか、中に入れなければ `null`
 */
function viewInside(el: Element, view: View): { doc: Document; view: View } | null {
  // instanceof では見ない。iframe の中の要素は別の window のクラスから作られて
  // いるので、入れ子の iframe を取りこぼす。
  if (el.localName !== "iframe") {
    return null;
  }
  const frame = el as HTMLIFrameElement;
  // クロスオリジンなら null が返る。
  const doc = frame.contentDocument;
  if (!doc) {
    return null;
  }

  const box = frame.getBoundingClientRect();
  if (
    Math.abs(box.width - frame.offsetWidth) > 0.5 ||
    Math.abs(box.height - frame.offsetHeight) > 0.5
  ) {
    return null;
  }

  const style = getComputedStyle(frame);
  const left = px(style.paddingLeft);
  const top = px(style.paddingTop);
  const origin = {
    x: view.origin.x + box.x + frame.clientLeft + left,
    y: view.origin.y + box.y + frame.clientTop + top,
  };
  const content = {
    ...origin,
    w: frame.clientWidth - left - px(style.paddingRight),
    h: frame.clientHeight - top - px(style.paddingBottom),
  };
  // 入れ子なら、外側の iframe に見えている範囲でさらに切る。
  const clip = view.clip ? intersect(content, view.clip) : content;
  return clip ? { doc, view: { origin, clip } } : null;
}

/**
 * 計算済みスタイルの長さを数値にする。
 *
 * @param value `12px` のような値
 * @returns CSS ピクセル。読めなければ 0
 */
function px(value: string): number {
  return Number.parseFloat(value) || 0;
}
