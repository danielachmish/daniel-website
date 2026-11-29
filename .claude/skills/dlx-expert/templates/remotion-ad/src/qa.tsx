// QA layout probe: while rendering, measures every visible text element, device screen, overlay and mask
// on every frame and reports the boxes to render.mjs (via console), which writes <video>.layout.json.
// scripts/qa_video_layout.py reads that file and fails on: text outside the 9:16 safe zone, text drawn on
// top of a device screen, and a tap ring / cursor covering text.
//
// Tagging (spread qa(...) on the element):
//   qa('text', id)        a caption / headline (optional: ANY visible text node is measured anyway)
//   qa('screen', id)      the visible screen area of a phone / tablet / laptop mock-up (the element that clips the site)
//   qa('screen-text', id) text that is part of the screen content (only needed for text drawn outside the screen element)
//   qa('overlay', id)     tap ring, cursor, finger, highlight circle: must never cover text
//   qa('mask', id)        an opaque band that hides part of a screen (text on top of it is not "on the screen")
// Text inside a qa('screen') element is automatically screen content.
import React, {useLayoutEffect} from 'react';
import {getRemotionEnvironment, useCurrentFrame, useVideoConfig} from 'remotion';

export type QaKind = 'text' | 'screen' | 'screen-text' | 'overlay' | 'mask';
export const qa = (kind: QaKind, id: string) => ({'data-qa': kind, 'data-qa-id': id});
export const QA_LOG_PREFIX = '__DLX_QA__';

type Box = [number, number, number, number]; // x, y, w, h
type El = {k: QaKind; id: string; b: Box; o: number; round?: 1; hidden?: 1};

const r2 = (n: number) => Math.round(n * 10) / 10;
const inter = (a: DOMRect | Box, b: Box): Box | null => {
  const ax = Array.isArray(a) ? a : [a.left, a.top, a.width, a.height];
  const x1 = Math.max(ax[0], b[0]), y1 = Math.max(ax[1], b[1]);
  const x2 = Math.min(ax[0] + ax[2], b[0] + b[2]), y2 = Math.min(ax[1] + ax[3], b[1] + b[3]);
  return x2 > x1 && y2 > y1 ? [x1, y1, x2 - x1, y2 - y1] : null;
};
const union = (a: Box | null, b: Box): Box => {
  if (!a) return b;
  const x1 = Math.min(a[0], b[0]), y1 = Math.min(a[1], b[1]);
  return [x1, y1, Math.max(a[0] + a[2], b[0] + b[2]) - x1, Math.max(a[1] + a[3], b[1] + b[3]) - y1];
};

// Effective opacity (product up the tree); 0 when hidden or clipped to nothing by a zero-radius clip-path.
const visibility = (el: Element): number => {
  let o = 1;
  for (let e: Element | null = el; e; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
    o *= parseFloat(cs.opacity || '1');
    if (/circle\(\s*0(px|%)?[\s)]/.test(cs.clipPath) || /inset\(\s*(50%|100%)/.test(cs.clipPath)) return 0;
  }
  return o;
};

// A CSS clip-path circle(R at X Y) as a client-space box (other clip-path shapes are ignored).
const circleClip = (e: Element, clip: string): Box | null => {
  const m = /^circle\(\s*([\d.]+)(px|%)?(?:\s+at\s+([\d.]+)(px|%)\s+([\d.]+)(px|%))?\s*\)/.exec(clip);
  const he = e as HTMLElement;
  if (!m || !he.offsetWidth || !he.offsetHeight) return null;
  const w = he.offsetWidth, h = he.offsetHeight;
  const r = m[2] === 'px' ? +m[1] : (+m[1] / 100) * Math.hypot(w, h) / Math.SQRT2;
  const cx = m[3] === undefined ? w / 2 : m[4] === 'px' ? +m[3] : (+m[3] / 100) * w;
  const cy = m[5] === undefined ? h / 2 : m[6] === 'px' ? +m[5] : (+m[5] / 100) * h;
  const rect = e.getBoundingClientRect();
  const sx = rect.width / w, sy = rect.height / h;
  return [rect.left + (cx - r) * sx, rect.top + (cy - r) * sy, 2 * r * sx, 2 * r * sy];
};

// Box clipped by the canvas, by every ancestor that hides overflow (e.g. a phone screen) and by clip-path circles.
// For text, `el` is the text's parent: its own overflow clips the text. For an element, its own overflow does not.
const clipToAncestors = (el: Element, box: Box, W: number, H: number, isText: boolean): Box | null => {
  let b: Box | null = inter(box, [0, 0, W, H]);
  for (let e: Element | null = el; e && b; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if ((isText || e !== el) && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) b = inter(e.getBoundingClientRect(), b);
    if (b && cs.clipPath && cs.clipPath !== 'none') {
      const c = circleClip(e, cs.clipPath);
      if (c) b = inter(c, b);
    }
  }
  return b;
};

// Round elements (tap rings, cursors) are checked as circles, not as their bounding square.
const isRound = (el: Element): boolean => {
  const he = el as HTMLElement;
  const r = parseFloat(getComputedStyle(el).borderTopLeftRadius || '0');
  return he.offsetWidth > 0 && r >= 0.45 * Math.min(he.offsetWidth, he.offsetHeight);
};

let ctx: CanvasRenderingContext2D | null = null;
// Ink box of a text node: the range's line boxes, trimmed vertically to the glyphs' real extent
// (line boxes include empty ascender/descender space and would flag text that is visually inside the zone).
const inkBox = (node: Text): Box | null => {
  const range = document.createRange();
  range.selectNodeContents(node);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
  if (!rects.length) return null;
  const cs = getComputedStyle(node.parentElement as Element);
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  let m: TextMetrics | null = null;
  if (ctx) {
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    m = ctx.measureText((node.textContent || '').trim());
  }
  let out: Box | null = null;
  for (const r of rects) {
    let top = r.top, bottom = r.bottom;
    if (m && m.fontBoundingBoxAscent > 0) {
      const fa = m.fontBoundingBoxAscent, fd = m.fontBoundingBoxDescent;
      const s = r.height / (fa + fd); // > 1 when the text is scaled by a transform
      top = r.top + Math.max(0, fa - m.actualBoundingBoxAscent) * s;
      bottom = Math.min(r.bottom, r.top + (fa + m.actualBoundingBoxDescent) * s);
      if (bottom <= top) { top = r.top; bottom = r.bottom; }
    }
    out = union(out, [r.left, top, r.width, bottom - top]);
  }
  return out;
};

// Is `target` completely hidden at these points by something opaque painted over it (solid background, full opacity)?
// Used so text / tap rings hidden under e.g. a confirmation panel are not reported. Gradients, images and
// translucent layers never count as hiding (conservative: the check still runs on whatever is under them).
const alpha = (c: string) => {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return 0;
  const p = m[1].split(/[\s,/]+/).filter(Boolean);
  return p.length >= 4 ? parseFloat(p[3]) : 1;
};
const hiddenBehindOpaque = (target: Element, box: Box): boolean => {
  const he = target as HTMLElement;
  const prevPE = he.style ? he.style.pointerEvents : '';
  if (he.style) he.style.pointerEvents = 'auto'; // a target with pointer-events:none would not show up in the hit test
  try {
    for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
      let hidden = false;
      for (const e of document.elementsFromPoint(box[0] + box[2] * fx, box[1] + box[3] * fy)) {
        if (e === target || target.contains(e)) break; // reached the target: visible here
        if (e.contains(target)) continue;              // an ancestor, painted below it
        const cs = getComputedStyle(e);
        if (alpha(cs.backgroundColor) >= 0.95 && cs.backgroundImage === 'none' && visibility(e) >= 0.95) { hidden = true; break; }
      }
      if (!hidden) return false;
    }
    return true;
  } finally {
    if (he.style) he.style.pointerEvents = prevPE;
  }
};

const measure = (W: number, H: number): El[] => {
  const els: El[] = [];
  const texts = new Map<Element, {k: QaKind; id: string; b: Box | null; o: number; parts: string[]}>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const parent = n.parentElement;
    if (!parent || !(n.textContent || '').trim()) continue;
    if (parent.closest('script,style,noscript,title,[data-qa-skip]')) continue;
    const owner = parent.closest('[data-qa="text"],[data-qa="screen-text"]') || parent;
    const inScreen = !!parent.closest('[data-qa="screen"]');
    const tagged = owner.getAttribute('data-qa');
    const k: QaKind = tagged === 'screen-text' || inScreen ? 'screen-text' : 'text';
    const o = visibility(parent);
    if (o < 0.05) continue;
    const ink = inkBox(n);
    if (!ink) continue;
    const b = clipToAncestors(parent, ink, W, H, true);
    if (!b) continue;
    const prev = texts.get(owner);
    const parts = [...(prev ? prev.parts : []), (n.textContent || '').trim()];
    const id = owner.getAttribute('data-qa-id') || parts.join(' ').replace(/\s+/g, ' ').slice(0, 40);
    texts.set(owner, {k, id, parts, b: union(prev ? prev.b : null, b), o: Math.max(o, prev ? prev.o : 0)});
  }
  texts.forEach((t, owner) => {
    if (!t.b) return;
    // fully hidden text is kept (marked) so the checker can warn about it, but it is not checked for overlaps
    els.push({k: t.k, id: t.id, b: t.b, o: t.o, ...(hiddenBehindOpaque(owner, t.b) ? {hidden: 1 as const} : {})});
  });
  document.querySelectorAll('[data-qa="screen"],[data-qa="overlay"],[data-qa="mask"]').forEach((el) => {
    const o = visibility(el);
    if (o < 0.05) return;
    const r = el.getBoundingClientRect();
    const b = clipToAncestors(el, [r.left, r.top, r.width, r.height], W, H, false);
    if (!b) return;
    const k = el.getAttribute('data-qa') as QaKind;
    if (k === 'overlay' && hiddenBehindOpaque(el, b)) return;
    els.push({k, id: el.getAttribute('data-qa-id') || k, b, o, ...(k === 'overlay' && isRound(el) ? {round: 1 as const} : {})});
  });
  return els.map((e) => ({...e, id: e.id, b: e.b.map(r2) as Box, o: Math.round(e.o * 100) / 100}));
};

// Put <QaProbe /> as the LAST child of the composition root. It renders nothing and only runs while rendering.
export const QaProbe: React.FC = () => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  useLayoutEffect(() => {
    if (!getRemotionEnvironment().isRendering) return;
    try {
      console.log(QA_LOG_PREFIX + JSON.stringify({f: frame, els: measure(width, height)}));
    } catch (e) {
      console.log(QA_LOG_PREFIX + JSON.stringify({f: frame, err: String(e)}));
    }
  });
  return null;
};
