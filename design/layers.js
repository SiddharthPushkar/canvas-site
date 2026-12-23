// The layers of a Design frame. A layer is an SVG element, and the SVG in the file is the whole design.
// Extra facts that SVG has no word for (star points, corner radius, boolean kind) are kept in data- attributes.
import {
  IDENTITY, mul, inv, at, move, turn, angleOf, round, cornersOf, centerOf, boxAround,
  parsePath, toD, mapRuns, boundsOf, ellipseRuns, rectRuns, shapeRuns, roundCorners, hasIn, hasOut,
} from './path.js';
import { combine } from './boolean.js';
import { isFrame, backOf, edgeOf, kidsOf, frameBox, setBox, redrawFrame, stretchFrame, arrangeUp, layoutOf, completeFrame } from './layout.js';
import { fitPaints, readEffects, writeEffects } from './paints.js';

export const NS = 'http://www.w3.org/2000/svg';
const LAYERS = new Set(['rect', 'ellipse', 'path', 'text', 'image', 'g']);

export function make(doc, tag, attrs = {}) {
  const el = doc.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
}
const put = (el, attrs) => { for (const [k, v] of Object.entries(attrs)) v === null || v === undefined ? el.removeAttribute(k) : el.setAttribute(k, typeof v === 'number' ? round(v) : v); };

export const isDesignDoc = (doc) => doc?.querySelector('meta[name="canvas-type"]')?.getAttribute('content') === 'design';
export const rootOf = (doc) => doc?.body?.querySelector(':scope > svg') ?? null;

/* ---------- The tree ---------- */

const isWrapper = (el) => el.localName === 'mask' || el.hasAttribute('data-parts') || el.hasAttribute('data-kids');
export const isLayer = (el) => el.namespaceURI === NS && LAYERS.has(el.localName) && !['data-result', 'data-parts', 'data-kids', 'data-back', 'data-edge'].some((a) => el.hasAttribute(a));
export const layersIn = (parent) => [...parent.children].flatMap((c) => (isWrapper(c) ? layersIn(c) : isLayer(c) ? [c] : []));
export function parentOf(el) {
  let p = el.parentElement;
  while (p && isWrapper(p)) p = p.parentElement;
  return p;
}
export const isRoot = (el) => el?.localName === 'svg' && el.parentElement?.localName === 'body';
export function chainOf(el) { // from the outermost layer down to this one
  const out = [];
  for (let node = el; node && !isRoot(node); node = parentOf(node)) out.unshift(node);
  return out;
}
export const layerOf = (node) => { // the layer a drawn element belongs to
  for (let el = node; el && el.localName !== 'svg'; el = el.parentElement) if (isLayer(el)) return el;
  return null;
};
export const booleanOf = (el) => el.getAttribute('data-boolean');
export const partsOf = (el) => el.querySelector(':scope > [data-parts]');
export const maskOf = (el) => (el.hasAttribute('data-mask') ? el.querySelector(':scope > mask') : null);
export const isGroup = (el) => el.localName === 'g';
export const isHidden = (el) => el.getAttribute('display') === 'none';
export const isLocked = (el) => el.hasAttribute('data-locked');
export const off = (el) => chainOf(el).some((c) => isHidden(c) || isLocked(c));

export function kindOf(el) {
  if (booleanOf(el)) return 'boolean';
  if (maskOf(el)) return 'mask';
  if (isFrame(el)) return el.hasAttribute('data-component') ? 'component' : el.hasAttribute('data-instance') ? 'instance' : el.hasAttribute('data-set') ? 'set' : 'frame';
  if (el.localName === 'g') return 'group';
  if (el.localName === 'path') return el.getAttribute('data-shape') ?? 'vector';
  return el.localName;
}
const NAMES = { rect: 'Rectangle', ellipse: 'Ellipse', arc: 'Ellipse', polygon: 'Polygon', star: 'Star', vector: 'Vector', text: 'Text', image: 'Image', group: 'Group', frame: 'Frame', component: 'Component', instance: 'Instance', set: 'Component set', mask: 'Mask group', boolean: 'Boolean' };
export const nameOf = (el) => el.getAttribute('data-name') || (el.localName === 'text' && textOf(el).trim().replace(/\s+/g, ' ').slice(0, 40)) || el.id || NAMES[kindOf(el)];
export function freeName(svg, base) {
  const taken = new Set([...svg.querySelectorAll('[data-name]')].map((el) => el.getAttribute('data-name')));
  for (let i = 1; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

export function defsOf(svg) {
  return svg.querySelector(':scope > defs') ?? svg.appendChild(make(svg.ownerDocument, 'defs')); // last, so layer positions do not shift
}
export function addTop(parent, ...els) {
  const holder = partsOf(parent) ?? kidsOf(parent) ?? parent, last = holder.lastElementChild;
  for (const el of els) holder.insertBefore(el, last?.localName === 'defs' ? last : null);
}

/* ---------- Placement ---------- */

const hasTurn = (m) => Math.abs(m[0] - 1) > 1e-6 || Math.abs(m[1]) > 1e-6 || Math.abs(m[2]) > 1e-6 || Math.abs(m[3] - 1) > 1e-6;
export function matrixOf(el) {
  let m = IDENTITY;
  if (el.hasAttribute('transform')) for (const item of el.transform.baseVal) { const t = item.matrix; m = mul(m, [t.a, t.b, t.c, t.d, t.e, t.f]); }
  return m;
}
export function worldOf(el) {
  let m = IDENTITY;
  for (let node = el; node && !isRoot(node); node = node.parentElement) if (node.hasAttribute('transform')) m = mul(matrixOf(node), m);
  return m;
}
export const outerWorld = (el) => (el.parentElement && !isRoot(el.parentElement) ? worldOf(el.parentElement) : IDENTITY);

// Moves the drawing itself, not its transform.
function shiftShape(el, dx, dy) {
  if (!dx && !dy) return;
  if (isGroup(el)) {
    for (const c of layersIn(el)) shift(c, dx, dy);
    if (isFrame(el)) { const b = frameBox(el); setBox(el, { ...b, x: b.x + dx, y: b.y + dy }); }
    redraw(el);
    return;
  }
  mapShape(el, move(dx, dy));
}
// Moves a layer within its parent.
export function shift(el, dx, dy) {
  const m = matrixOf(el);
  if (!hasTurn(m) && !m[4] && !m[5]) return shiftShape(el, dx, dy);
  setMatrix(el, mul(move(dx, dy), m));
}
// Rotation is always written around the middle of the layer, so files stay readable.
export function setMatrix(el, m) {
  if (!hasTurn(m)) { el.removeAttribute('transform'); return shiftShape(el, m[4], m[5]); }
  const pure = Math.abs(m[0] - m[3]) < 1e-5 && Math.abs(m[1] + m[2]) < 1e-5 && Math.abs(Math.hypot(m[0], m[1]) - 1) < 1e-5;
  if (!pure) { el.setAttribute('transform', `matrix(${m.map((n) => round(n, 1e5)).join(' ')})`); return; }
  const c = centerOf(boxOf(el)), p = at(m, c);
  el.removeAttribute('transform');
  shiftShape(el, p.x - c.x, p.y - c.y);
  el.setAttribute('transform', `rotate(${round(angleOf(m))} ${round(p.x)} ${round(p.y)})`);
}
export const rotationOf = (el) => angleOf(matrixOf(el));

/* ---------- Outlines ---------- */

const n = (el, name) => el[name].baseVal.value;
const params = (el) => ({
  start: Number(el.getAttribute('data-start') ?? 0), sweep: Number(el.getAttribute('data-sweep') ?? 360), ratio: el.hasAttribute('data-ratio') ? Number(el.getAttribute('data-ratio')) : undefined,
  count: el.hasAttribute('data-count') ? Number(el.getAttribute('data-count')) : undefined, flip: el.getAttribute('data-flip') ?? '',
});
const shapeBox = (el) => { const [x, y, w, h] = el.getAttribute('data-box').split(' ').map(Number); return { x, y, w, h }; };
const setShapeBox = (el, b) => el.setAttribute('data-box', [b.x, b.y, b.w, b.h].map((v) => round(v)).join(' '));
export function radiusOf(el) {
  if (isFrame(el)) return backOf(el) ? radiusOf(backOf(el)) : 0;
  if (el.localName === 'rect') return n(el, 'rx') || n(el, 'ry');
  const text = el.getAttribute('data-radius');
  if (!text) return 0;
  const list = text.split(' ').map(Number);
  return list.length > 1 ? list : list[0];
}

// The points a person edits: before corners are rounded.
export function sourceRuns(el) {
  switch (el.localName) {
    case 'rect': case 'image': return rectRuns({ x: n(el, 'x'), y: n(el, 'y'), w: n(el, 'width'), h: n(el, 'height') });
    case 'ellipse': return ellipseRuns({ x: n(el, 'cx') - n(el, 'rx'), y: n(el, 'cy') - n(el, 'ry'), w: n(el, 'rx') * 2, h: n(el, 'ry') * 2 });
    case 'path': return el.hasAttribute('data-shape') ? shapeRuns(el.getAttribute('data-shape'), shapeBox(el), params(el)) : parsePath(el.getAttribute('data-d') ?? el.getAttribute('d'));
    default: return [];
  }
}
// The outline as drawn, in the layer's own space. Groups give the outlines of everything inside.
export function runsOf(el) {
  if (booleanOf(el)) return parsePath(el.querySelector(':scope > [data-result]')?.getAttribute('d'));
  if (isFrame(el)) return backOf(el) ? runsOf(backOf(el)) : rectRuns(frameBox(el));
  if (isGroup(el)) return layersIn(el).flatMap((c) => mapRuns(matrixOf(c), runsOf(c)));
  if (el.localName === 'text') return rectRuns(boxOf(el));
  if (el.localName === 'path' && !el.hasAttribute('data-shape')) return parsePath(el.getAttribute('d'));
  return roundCorners(sourceRuns(el), radiusOf(el));
}
export const evenOdd = (el) => (booleanOf(el) ? true : el.getAttribute('fill-rule') === 'evenodd');

export function boxOf(el) {
  if (isRoot(el) || isFrame(el)) return frameBox(el);
  switch (el.localName) {
    case 'rect': case 'image': return { x: n(el, 'x'), y: n(el, 'y'), w: n(el, 'width'), h: n(el, 'height') };
    case 'ellipse': return { x: n(el, 'cx') - n(el, 'rx'), y: n(el, 'cy') - n(el, 'ry'), w: n(el, 'rx') * 2, h: n(el, 'ry') * 2 };
    case 'path': return el.hasAttribute('data-shape') ? shapeBox(el) : boundsOf(sourceRuns(el));
    case 'text': return textBox(el);
    default: {
      if (booleanOf(el)) return boundsOf(runsOf(el));
      const mask = maskOf(el), list = mask && layersIn(mask).length ? layersIn(mask) : layersIn(el);
      return boxAround(list.flatMap((c) => { const b = boundsIn(c, matrixOf(c)); return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]; }));
    }
  }
}
// The upright box around a layer after a matrix.
export function boundsIn(el, m) {
  if (!hasTurn(m) || ['text', 'image', 'g'].includes(el.localName)) return boxAround(cornersOf(boxOf(el)).map((p) => at(m, p)));
  return boundsOf(el.localName === 'rect' ? rectRuns(boxOf(el)) : runsOf(el), m);
}
export const boundsOfLayer = (el) => boundsIn(el, worldOf(el));
export const boundsOfAll = (els) => boxAround(els.flatMap((el) => { const b = boundsOfLayer(el); return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]; }));

/* ---------- Writing shapes ---------- */

// Draws a path again from the facts it is made of.
export function redraw(el) {
  if (el.localName === 'path' && el.hasAttribute('data-shape')) el.setAttribute('d', toD(runsOf(el)));
  if (booleanOf(el)) {
    const shapes = layersIn(el).filter((c) => !isHidden(c)).map((c) => ({ runs: mapRuns(matrixOf(c), runsOf(c)), evenodd: evenOdd(c) }));
    put(el.querySelector(':scope > [data-result]'), { d: toD(combine(booleanOf(el), shapes)), 'fill-rule': 'evenodd' });
  }
  if (isFrame(el)) redrawFrame(el);
  if (el.hasAttribute('data-stroke-align')) syncStroke(el);
  fitPaints(el);
}
// Call after a layer changed: shapes built from it and layouts around it follow.
export function refreshAround(el) {
  for (let p = parentOf(el); p && !isRoot(p); p = parentOf(p)) if (booleanOf(p)) redraw(p);
  arrangeUp(el);
}
export function setRuns(el, runs) { // el is a plain vector path
  const radius = radiusOf(el);
  if (radius) { el.setAttribute('data-d', toD(runs)); el.setAttribute('d', toD(roundCorners(runs, radius))); } else { el.removeAttribute('data-d'); el.setAttribute('d', toD(runs)); }
  if (el.hasAttribute('data-stroke-align')) syncStroke(el);
  fitPaints(el);
}
const SHAPE_ATTRS = ['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points', 'data-shape', 'data-box', 'data-count', 'data-ratio', 'data-start', 'data-sweep', 'data-flip'];
function become(el, tag) { // the same layer as another kind of element
  if (el.localName === tag) return el;
  const next = make(el.ownerDocument, tag);
  for (const a of el.attributes) if (!SHAPE_ATTRS.includes(a.name)) next.setAttribute(a.name, a.value);
  el.replaceWith(next);
  return next;
}
// Turns any shape into a plain vector with the same look. Returns the layer, which may be a new element.
export function asVector(el) {
  if (el.localName === 'path' && !el.hasAttribute('data-shape')) return el;
  const runs = sourceRuns(el), radius = radiusOf(el), next = become(el, 'path');
  for (const a of SHAPE_ATTRS) next.removeAttribute(a);
  radius ? next.setAttribute('data-radius', [radius].flat().join(' ')) : next.removeAttribute('data-radius');
  setRuns(next, runs);
  return next;
}
export function asShape(el, kind, more = {}) { // rect and ellipse gain corners or an arc
  const box = boxOf(el), radius = radiusOf(el), next = become(el, 'path');
  put(next, { 'data-shape': kind, ...(radius ? { 'data-radius': [radius].flat().join(' ') } : {}), ...more });
  setShapeBox(next, box);
  redraw(next);
  return next;
}
export function setRadius(el, radius) {
  const list = [radius].flat(), one = list.every((r) => r === list[0]);
  if (isFrame(el)) { setRadius(backOf(el), radius); redraw(el); return el; }
  if (el.localName === 'rect' || kindOf(el) === 'rect') {
    if (one && el.localName === 'rect') { put(el, { rx: list[0] || null, ry: null }); if (el.hasAttribute('data-stroke-align')) syncStroke(el); return el; }
    if (one) { // back to a plain rectangle
      const b = boxOf(el), next = become(el, 'rect');
      for (const a of ['d', 'data-radius']) next.removeAttribute(a);
      put(next, { x: b.x, y: b.y, width: b.w, height: b.h, rx: list[0] || null });
      redraw(next);
      return next;
    }
    return asShape(el, 'rect', { 'data-radius': list.join(' ') });
  }
  const runs = sourceRuns(el);
  put(el, { 'data-radius': one ? list[0] || null : list.join(' ') });
  if (el.hasAttribute('data-shape')) redraw(el); else setRuns(el, runs);
  return el;
}

// Applies a move and stretch (no rotation) to the drawing of one layer.
function mapShape(el, m) {
  carryPaint(el, m);
  const flipX = m[0] < 0, flipY = m[3] < 0;
  const box = (b) => boxAround(cornersOf(b).map((p) => at(m, p)));
  switch (el.localName) {
    case 'rect': case 'image': { const b = box(boxOf(el)); put(el, { x: b.x, y: b.y, width: b.w, height: b.h }); break; }
    case 'ellipse': { const b = box(boxOf(el)); put(el, { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2 }); break; }
    case 'path':
      if (el.hasAttribute('data-shape')) {
        setShapeBox(el, box(shapeBox(el)));
        if (flipX || flipY) {
          const now = el.getAttribute('data-flip') ?? '', next = (now.includes('x') !== flipX ? 'x' : '') + (now.includes('y') !== flipY ? 'y' : '');
          put(el, { 'data-flip': next || null });
        }
        redraw(el);
      } else setRuns(el, mapRuns(m, sourceRuns(el)));
      return;
    case 'text': {
      const from = textBox(el), to = box(from), wide = Math.abs(m[0] - 1) > 1e-6;
      if (wide && el.hasAttribute('data-width')) { el.setAttribute('data-width', round(Math.max(1, to.w))); setText(el, textOf(el)); }
      const now = textBox(el);
      moveText(el, to.x - now.x, to.y - now.y);
      return;
    }
    default:
  }
  if (el.hasAttribute('data-stroke-align')) syncStroke(el);
  fitPaints(el);
}
// Stretches a layer, keeping what is inside a group in proportion. m is in the layer's own space.
export function stretch(el, m) {
  if (isFrame(el)) return stretchFrame(el, m);
  if (!isGroup(el)) return mapShape(el, m);
  for (const c of layersIn(el)) stretchChild(c, m);
  redraw(el);
}
// The same, given in the parent's space. A rotated layer keeps its angle, as in Figma.
export function stretchChild(el, m) {
  const t = matrixOf(el);
  if (!hasTurn(t)) { if (t[4] || t[5]) setMatrix(el, t); return stretch(el, m); }
  const b = boxOf(el), c = centerOf(b), goal = at(m, at(t, c));
  const kx = Math.hypot(m[0] * t[0], m[3] * t[1]) / Math.hypot(t[0], t[1]), ky = Math.hypot(m[0] * t[2], m[3] * t[3]) / Math.hypot(t[2], t[3]);
  const mirrored = m[0] * m[3] < 0;
  stretch(el, [mirrored ? -kx : kx, 0, 0, ky, c.x - (mirrored ? -kx : kx) * c.x, c.y - ky * c.y]);
  const angle = (mirrored ? -angleOf(t) : angleOf(t)) + (m[3] < 0 ? 180 : 0);
  setMatrix(el, mul(move(goal.x - c.x, goal.y - c.y), turn(angle, c)));
}
// Resizes the layer's own box, keeping one corner of it in place on the canvas.
export function resizeTo(el, w, h, keep = { x: 0, y: 0 }) {
  const b = boxOf(el), t = matrixOf(el), sx = b.w > 1e-6 ? w / b.w : 1, sy = b.h > 1e-6 ? h / b.h : 1;
  const o = { x: b.x + b.w * keep.x, y: b.y + b.h * keep.y };
  el.removeAttribute('transform');
  stretch(el, [sx, 0, 0, sy, o.x - sx * o.x, o.y - sy * o.y]);
  setMatrix(el, t);
}
export const flipped = (el, axis, c) => stretchChild(el, axis === 'x' ? [-1, 0, 0, 1, 2 * c.x, 0] : [1, 0, 0, -1, 0, 2 * c.y]);

// Scales a layer and everything about it: strokes, text, corners, effects and spacing.
export function scaleLayer(el, k) {
  if (isFrame(el)) {
    const t = matrixOf(el), b = frameBox(el);
    el.removeAttribute('transform');
    for (const c of layersIn(el)) { const was = boundsIn(c, matrixOf(c)); scaleLayer(c, k); const now = boundsIn(c, matrixOf(c)); shift(c, b.x + (was.x - b.x) * k - now.x, b.y + (was.y - b.y) * k - now.y); }
    setBox(el, { ...b, w: b.w * k, h: b.h * k });
    for (const a of ['data-gap', 'data-cross-gap', 'data-pad', 'data-min-w', 'data-min-h', 'data-max-w', 'data-max-h']) if (el.hasAttribute(a) && el.getAttribute(a) !== 'auto') el.setAttribute(a, el.getAttribute(a).split(/[ ,]+/).map((v) => round(Number(v) * k)).join(' '));
    scaleLook(backOf(el), k); scaleLook(edgeOf(el), k);
    redraw(el);
    setMatrix(el, t);
  } else if (isGroup(el)) {
    const b = boxOf(el);
    for (const c of layersIn(el)) { const was = boundsIn(c, matrixOf(c)); scaleLayer(c, k); const now = boundsIn(c, matrixOf(c)); shift(c, b.x + (was.x - b.x) * k - now.x, b.y + (was.y - b.y) * k - now.y); }
    if (booleanOf(el)) scaleLook(el, k);
    redraw(el);
  } else if (el.localName === 'text') {
    const size = fontSize(el), gap = Number.parseFloat(el.getAttribute('letter-spacing'));
    restyleText(el, () => { setPaint(el, 'font-size', round(size * k)); if (gap) setPaint(el, 'letter-spacing', round(gap * k)); if (el.hasAttribute('data-width')) el.setAttribute('data-width', round(Number(el.getAttribute('data-width')) * k)); });
    if (strokeOf(el) !== 'none') setWeight(el, round(weightOf(el) * k));
  } else { const b = boxOf(el); scaleLook(el, k); resizeTo(el, Math.max(b.w * k, 1e-6), Math.max(b.h * k, 1e-6)); }
  const fx = readEffects(el);
  if (fx.length) writeEffects(el, fx.map((s) => Object.fromEntries(Object.entries(s).map(([n, v]) => [n, typeof v === 'number' ? round(v * k, 100) : v]))));
}
function scaleLook(el, k) {
  if (!el) return;
  const r = radiusOf(el);
  if ([r].flat().some(Boolean) && el.hasAttribute('data-radius')) el.setAttribute('data-radius', [r].flat().map((v) => round(v * k)).join(' ')); else if (el.hasAttribute('rx') && el.localName === 'rect') el.setAttribute('rx', round(r * k));
  if (strokeOf(el) !== 'none' && !isGroup(el)) setWeight(el, round(weightOf(el) * k));
  scaleDash(el, k);
}
function scaleDash(el, k) {
  for (const prop of ['stroke-dasharray', 'stroke-dashoffset']) {
    const sizes = paintOf(el, prop).trim().split(/[ ,]+/).map((v) => (v.endsWith('%') ? NaN : Number.parseFloat(v)));
    if (sizes.every(Number.isFinite) && sizes.some(Boolean)) setPaint(el, prop, sizes.map((v) => round(v * k)).join(' '));
  }
}
export const boxOfKids = (el) => boxAround(layersIn(el).flatMap((c) => { const b = boundsIn(c, matrixOf(c)); return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]; }));

/* ---------- Text ---------- */

export const textOf = (el) => {
  const lines = [...el.querySelectorAll(':scope > tspan')];
  if (!lines.length) return el.textContent;
  return lines.map((t, i) => (i ? (t.hasAttribute('data-soft') ? ' ' : '\n') : '') + t.textContent).join('');
};
const fontSize = (el) => Number.parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).fontSize) || 16;
export const lineHeightOf = (el) => Number(el.getAttribute('data-line') ?? 1.3);
const anchorOf = (el) => ({ middle: 0.5, end: 1 })[el.getAttribute('text-anchor')] ?? 0;
function setText_x(el, x) { el.setAttribute('x', round(x)); for (const t of el.querySelectorAll(':scope > tspan')) t.setAttribute('x', round(x)); }
function moveText(el, dx, dy) {
  setText_x(el, Number(el.getAttribute('x') ?? 0) + dx);
  el.setAttribute('y', round(Number(el.getAttribute('y') ?? 0) + dy));
}
function textBox(el) {
  let b = { x: 0, y: 0, width: 0, height: 0 };
  try { b = el.getBBox(); } catch { /* not drawn */ }
  const x = Number(el.getAttribute('x') ?? 0), size = fontSize(el);
  if (!b.height) b = { x, y: Number(el.getAttribute('y') ?? 0) - size, width: 0, height: size * 1.2 };
  else if (el.hasAttribute('data-full')) { // from Figma: the box is as high as its lines, not as its letters
    const lines = Math.max(1, el.querySelectorAll(':scope > tspan').length), line = size * lineHeightOf(el), letters = b.height - (lines - 1) * line;
    b = { x: b.x, y: b.y - (line - letters) / 2, width: b.width, height: lines * line };
  }
  if (!el.hasAttribute('data-width')) {
    // The drawn box can include a pixel of a letter that leans out, which would make text sit unevenly.
    const lines = [...el.children];
    if (b.width && lines.every((t) => t.localName === 'tspan' && !t.childElementCount && Number(t.getAttribute('x')) === x)) { const w = lines.length ? Math.max(...lines.map((t) => t.getComputedTextLength())) : el.getComputedTextLength(); if (w) return { x: x - w * anchorOf(el), y: b.y, w, h: b.height }; }
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }
  const w = Number(el.getAttribute('data-width'));
  return { x: x - w * anchorOf(el), y: b.y, w, h: b.height };
}
// Writes the lines of a text layer, wrapping them when the layer has a fixed width.
export function setText(el, text) {
  const doc = el.ownerDocument, limit = el.hasAttribute('data-width') ? Number(el.getAttribute('data-width')) : 0;
  const x = el.getAttribute('x') ?? 0, dy = round(fontSize(el) * lineHeightOf(el));
  el.replaceChildren();
  const line = (value, soft) => {
    const t = make(doc, 'tspan', { x, ...(el.childElementCount ? { dy } : {}), ...(soft ? { 'data-soft': '' } : {}) });
    t.textContent = value;
    el.append(t);
    return t;
  };
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let t = line(para, false);
    if (!limit || t.getComputedTextLength() <= limit) continue;
    const words = para.split(' ');
    let now = words.shift();
    t.textContent = now;
    for (const word of words) {
      t.textContent = `${now} ${word}`;
      if (t.getComputedTextLength() > limit) { t.textContent = now; now = word; t = line(now, true); } else now = t.textContent;
    }
  }
}
export function setAnchor(el, anchor) {
  const before = textBox(el);
  put(el, { 'text-anchor': anchor === 'start' ? null : anchor });
  const x = before.x + before.w * anchorOf(el);
  setText_x(el, x);
}
// Text size and font changes keep the top left corner where it was.
export function restyleText(el, change) {
  const before = textBox(el);
  change();
  setText(el, textOf(el));
  const after = textBox(el), k = anchorOf(el);
  moveText(el, before.x + before.w * k - (after.x + after.w * k), before.y - after.y);
}

/* ---------- Paint ---------- */

const computed = (el) => el.ownerDocument.defaultView.getComputedStyle(el);
export const paintOf = (el, prop) => computed(el).getPropertyValue(prop);
// Attributes keep the SVG portable. Styles win only when the page's CSS would override the attribute.
// Setting a value by hand lets go of the shared style it came from.
const STYLED = { fill: 'data-fill-style', stroke: 'data-stroke-style', 'font-family': 'data-text-style', 'font-size': 'data-text-style', 'font-weight': 'data-text-style', 'font-style': 'data-text-style', 'letter-spacing': 'data-text-style', 'text-decoration': 'data-text-style' };
export function setPaint(el, prop, value) {
  if (STYLED[prop]) el.removeAttribute(STYLED[prop]);
  el.style.removeProperty(prop);
  if (!el.getAttribute('style')) el.removeAttribute('style');
  if (value === null) return el.removeAttribute(prop);
  el.setAttribute(prop, value);
  if (el.hasAttribute('class')) el.style.setProperty(prop, value);
}
export const fillOf = (el) => paintOf(el, 'fill');
export const strokeOf = (el) => paintOf(el, 'stroke');
export const weightOf = (el) => Number(el.getAttribute('data-weight') ?? (Number.parseFloat(paintOf(el, 'stroke-width')) || 0));
export const alignOf = (el) => el.getAttribute('data-stroke-align') ?? 'center';

const lookup = (svg, id) => svg.querySelector(`[id="${CSS.escape(id)}"]`);
const REF = /url\(["']?#([^"')]+)["']?\)/;
export function gradientOf(el, prop) {
  const id = (el.getAttribute(prop) ?? '').match(REF)?.[1], g = id && lookup(el.ownerSVGElement, id);
  if (!g || !/Gradient$/.test(g.localName)) return null;
  const stops = [...g.querySelectorAll('stop')].map((s) => ({ color: s.getAttribute('stop-color') ?? '#000000', at: Number.parseFloat(s.getAttribute('offset')) * (/%/.test(s.getAttribute('offset') ?? '') ? 1 : 100) || 0, opacity: s.getAttribute('stop-opacity') }));
  return { kind: g.localName === 'linearGradient' ? 'linear' : 'radial', angle: Number(g.getAttribute('data-angle') ?? 90), stops, el: g };
}
// Gradients from other tools are placed on the canvas, not on the shape, so they move along with it.
function carryPaint(el, m) {
  for (const prop of ['fill', 'stroke']) {
    const g = gradientOf(el, prop)?.el;
    if (g?.getAttribute('gradientUnits') !== 'userSpaceOnUse') continue;
    let own = IDENTITY;
    for (const item of g.gradientTransform.baseVal) { const t = item.matrix; own = mul(own, [t.a, t.b, t.c, t.d, t.e, t.f]); }
    g.setAttribute('gradientTransform', `matrix(${mul(m, own).map((v) => round(v, 1e6)).join(' ')})`);
  }
}
export const freeId = (svg, base) => { for (let i = 1; ; i++) if (!lookup(svg, `${base}-${i}`)) return `${base}-${i}`; };
export function setGradient(el, prop, { kind, angle, stops }) {
  const svg = el.ownerSVGElement, doc = el.ownerDocument, old = gradientOf(el, prop);
  const id = old && old.kind === kind ? old.el.id : freeId(svg, 'gradient');
  const g = old && old.kind === kind ? old.el : defsOf(svg).appendChild(make(doc, kind === 'linear' ? 'linearGradient' : 'radialGradient', { id }));
  if (kind === 'linear') {
    const r = (angle * Math.PI) / 180, x = Math.cos(r) / 2, y = Math.sin(r) / 2, k = 1 / Math.max(Math.abs(Math.cos(r)), Math.abs(Math.sin(r)));
    put(g, { 'data-angle': angle, x1: 0.5 - x * k, y1: 0.5 - y * k, x2: 0.5 + x * k, y2: 0.5 + y * k });
    for (const a of ['gradientUnits', 'gradientTransform']) g.removeAttribute(a);
  }
  g.replaceChildren(...stops.map((s) => make(doc, 'stop', { offset: `${round(s.at)}%`, 'stop-color': s.color, 'stop-opacity': s.opacity })));
  setPaint(el, prop, `url(#${id})`);
}

// SVG only draws strokes on the middle of the line. Inside strokes are cut to the shape, outside ones hide behind it.
export function syncStroke(el) {
  const svg = el.ownerSVGElement;
  if (!svg) return;
  const align = alignOf(el), weight = weightOf(el), old = el.getAttribute('data-stroke-def');
  if (old) lookup(svg, old)?.remove();
  put(el, { 'data-stroke-def': null });
  if (el.getAttribute('clip-path')?.includes('stroke-')) el.removeAttribute('clip-path');
  if (!maskOf(el) && el.getAttribute('mask')?.includes('stroke-')) el.removeAttribute('mask');
  el.removeAttribute('paint-order');
  if (align === 'center') {
    if (el.hasAttribute('data-weight')) { setPaint(el, 'stroke-width', weight); el.removeAttribute('data-weight'); }
    el.removeAttribute('data-stroke-align');
    return;
  }
  put(el, { 'data-weight': weight });
  setPaint(el, 'stroke-width', weight * 2);
  const doc = el.ownerDocument, d = toD(runsOf(el)), rule = evenOdd(el) ? 'evenodd' : undefined;
  if (align === 'inside') {
    const id = old ?? freeId(svg, 'stroke-clip');
    const clip = make(doc, 'clipPath', { id });
    clip.append(make(doc, 'path', { d, 'clip-rule': rule }));
    defsOf(svg).append(clip);
    put(el, { 'clip-path': `url(#${id})`, 'data-stroke-def': id });
  } else if (fillOf(el) !== 'none') put(el, { 'paint-order': 'stroke' });
  else {
    const id = old ?? freeId(svg, 'stroke-mask'), b = boxOf(el), pad = weight * 6 + 10;
    const area = { x: round(b.x - pad), y: round(b.y - pad), width: round(b.w + pad * 2), height: round(b.h + pad * 2) };
    const mask = make(doc, 'mask', { id, maskUnits: 'userSpaceOnUse', ...area });
    mask.append(make(doc, 'rect', { ...area, fill: '#fff' }), make(doc, 'path', { d, fill: '#000', 'fill-rule': rule }));
    defsOf(svg).append(mask);
    put(el, { mask: `url(#${id})`, 'data-stroke-def': id });
  }
}
export function setAlign(el, align) {
  if (align === 'center') { if (el.hasAttribute('data-stroke-align')) { el.setAttribute('data-stroke-align', 'center'); syncStroke(el); } return; }
  el.setAttribute('data-stroke-align', align);
  syncStroke(el);
}
export function setWeight(el, weight) {
  if (el.hasAttribute('data-weight')) { el.setAttribute('data-weight', weight); syncStroke(el); } else setPaint(el, 'stroke-width', weight);
}

const ENDS = {
  arrow: '<path d="M1 1L6 5L1 9" fill="none" stroke="context-stroke" stroke-linecap="round" stroke-linejoin="round"/>', triangle: '<path d="M0 0L8 5L0 10Z" fill="context-stroke"/>',
  circle: '<circle cx="5" cy="5" r="3" fill="context-stroke"/>', diamond: '<path d="M5 1L9 5L5 9L1 5Z" fill="context-stroke"/>',
};
export const endOf = (el, side) => (el.getAttribute(`marker-${side}`) ?? '').match(/#end-(\w+)/)?.[1] ?? 'none';
export function setEnd(el, side, kind) {
  if (kind === 'none') return el.removeAttribute(`marker-${side}`);
  const svg = el.ownerSVGElement, id = `end-${kind}`;
  if (!lookup(svg, id)) {
    const marker = make(svg.ownerDocument, 'marker', { id, viewBox: '0 0 10 10', refX: kind === 'triangle' ? 4 : kind === 'arrow' ? 6 : 5, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
    marker.innerHTML = ENDS[kind];
    defsOf(svg).append(marker);
  }
  el.setAttribute(`marker-${side}`, `url(#${id})`);
}

/* ---------- Copies and shared parts ---------- */

// Gives a copied layer its own gradients, masks and so on. `from` is the drawing the copy came from.
export function ownRefs(el, svg, from = svg) {
  const names = new Map(), nodes = [el, ...el.querySelectorAll('*')], defs = defsOf(svg);
  const inside = new Set(nodes.filter((c) => c.id).map((c) => c.id));
  const visit = (node) => {
    for (const a of [...node.attributes]) {
      const id = a.value.match(REF)?.[1];
      if (!id || (id.startsWith('end-') && lookup(svg, id))) continue;
      if (!names.has(id)) {
        const base = id.replace(/-\d+$/, '');
        const source = inside.has(id) ? nodes.find((c) => c.id === id) : lookup(from, id);
        if (!source) continue;
        let next = id.startsWith('end-') ? id : freeId(svg, base);
        for (let i = 1; [...names.values()].includes(next); i++) next = `${base}-c${i}`;
        names.set(id, next);
        if (inside.has(id)) source.id = next;
        else { const copy = svg.ownerDocument.importNode(source, true); copy.id = next; defs.append(copy); for (const c of [copy, ...copy.querySelectorAll('*')]) visit(c); }
      }
      node.setAttribute(a.name, a.value.replace(REF, `url(#${names.get(id)})`));
    }
    if (node.hasAttribute('data-stroke-def') && names.has(node.getAttribute('data-stroke-def'))) node.setAttribute('data-stroke-def', names.get(node.getAttribute('data-stroke-def')));
  };
  nodes.forEach(visit);
  for (const c of nodes) if (c.id && isLayer(c)) c.removeAttribute('id');
  return el;
}
export function cloneOf(el) {
  const copy = el.cloneNode(true);
  el.after(copy); // in place first, so that its own references can be found
  return ownRefs(copy, el.ownerSVGElement);
}
// Removes gradients and clips nothing uses any more.
export function sweep(svg) {
  const defs = svg.querySelector(':scope > defs');
  if (!defs) return;
  for (let gone = true; gone;) { // a paint that goes may have been the last user of a gradient
    gone = false;
    const used = new Set([...svg.outerHTML.matchAll(/(?:url\((?:&quot;|["'])?#|href="#)([^"')&]+)/g)].map((m) => m[1]));
    for (const el of [...defs.children]) if (/^(linearGradient|radialGradient|clipPath|mask|marker|filter|pattern)$/.test(el.localName) && el.id && !used.has(el.id)) { el.remove(); gone = true; }
  }
}

/* ---------- Combining ---------- */

const byOrder = (els) => [...els].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
export { byOrder, isFrame, backOf, edgeOf, kidsOf, layoutOf };
// Where a layer's fill and stroke are written. A frame keeps them on its background and its edge.
export const fillHost = (el) => (isFrame(el) ? backOf(el) : el);
export const strokeHost = (el) => (isFrame(el) ? edgeOf(el) : el);
// Moves a layer into another parent without moving it on the canvas.
export function moveInto(el, holder, before) {
  const world = worldOf(el);
  holder.insertBefore(el, before);
  setMatrix(el, mul(inv(outerWorld(el)), world));
}
export function groupUp(els, attrs = {}) {
  const list = byOrder(els), top = list.at(-1), svg = top.ownerSVGElement, doc = top.ownerDocument;
  const g = make(doc, 'g', { 'data-name': freeName(svg, attrs['data-name'] ?? 'Group') });
  top.after(g);
  for (const el of list) moveInto(el, g, null);
  return g;
}
export function ungroup(g) {
  const kids = layersIn(g), look = ['fill', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight'];
  for (const el of kids) { for (const a of look) if (!el.hasAttribute(a) && g.hasAttribute(a)) el.setAttribute(a, g.getAttribute(a)); moveInto(el, g.parentElement, g); }
  g.remove();
  return kids;
}
const LOOKS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'style', 'data-weight', 'data-stroke-align'];
export const canCombine = (el) => (isFrame(el) ? false : isGroup(el) ? !!booleanOf(el) || layersIn(el).every(canCombine) : !['text', 'image'].includes(el.localName));
export function makeBoolean(els, kind) {
  const list = byOrder(els), doc = list[0].ownerDocument, source = kind === 'subtract' ? list[0] : list.at(-1); // as in Figma
  const g = groupUp(list, { 'data-name': { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' }[kind] });
  const kids = [...g.children], parts = make(doc, 'g', { 'data-parts': '', display: 'none' });
  g.setAttribute('data-boolean', kind);
  for (const a of LOOKS) if (source.hasAttribute(a)) g.setAttribute(a, source.getAttribute(a));
  if (isGroup(source) && !booleanOf(source)) { const leaf = source.querySelector('[fill]'); if (leaf) g.setAttribute('fill', leaf.getAttribute('fill')); }
  parts.append(...kids);
  g.append(make(doc, 'path', { 'data-result': '' }), parts);
  redraw(g);
  return g;
}
export function makeMask(els) {
  const list = byOrder(els), svg = list[0].ownerSVGElement, g = groupUp(list, { 'data-name': 'Mask group' });
  const id = freeId(svg, 'mask'), mask = make(g.ownerDocument, 'mask', { id, maskUnits: 'userSpaceOnUse', x: -100000, y: -100000, width: 200000, height: 200000, style: 'mask-type: alpha' });
  g.setAttribute('data-mask', '');
  g.setAttribute('mask', `url(#${id})`);
  mask.append(g.firstElementChild);
  g.prepend(mask);
  return g;
}
export function dropMask(g) {
  const mask = maskOf(g);
  mask.replaceWith(...mask.children);
  g.removeAttribute('mask');
  g.removeAttribute('data-mask');
  return g;
}
// One plain vector from any layers, with the look of the top one.
export function flatten(els) {
  const list = byOrder(els), top = list.at(-1), leaf = isGroup(top) && !booleanOf(top) ? layersIn(top).at(-1) ?? top : top, doc = top.ownerDocument;
  const base = outerWorld(top), runs = list.flatMap((el) => mapRuns(mul(inv(base), worldOf(el)), runsOf(el)));
  const el = make(doc, 'path', { 'data-name': top.getAttribute('data-name') || 'Vector', d: toD(runs), ...(list.every((c) => evenOdd(c)) ? { 'fill-rule': 'evenodd' } : {}) });
  for (const a of LOOKS) if (leaf.hasAttribute(a) || top.hasAttribute(a)) el.setAttribute(a, leaf.getAttribute(a) ?? top.getAttribute(a));
  top.after(el);
  for (const old of list) old.remove();
  if (el.hasAttribute('data-stroke-align')) syncStroke(el);
  return el;
}

/* ---------- Bringing in SVG from elsewhere ---------- */

// Rewrites shapes this editor has no word for (circle, line, polygon) and folds transforms into the drawing.
export function tidy(svg) {
  for (const el of [...svg.querySelectorAll('g[data-box], g[data-layout]')].reverse()) if (!backOf(el) || !kidsOf(el) || !el.hasAttribute('data-box')) completeFrame(el);
  const doc = svg.ownerDocument, num = (el, a) => el[a]?.baseVal?.value ?? 0;
  for (const el of svg.querySelectorAll('circle, line, polyline, polygon')) {
    if (el.closest('defs, marker, pattern, symbol')) continue;
    if (el.localName === 'circle') { const c = { cx: num(el, 'cx'), cy: num(el, 'cy'), rx: num(el, 'r'), ry: num(el, 'r') }; put(become(el, 'ellipse'), c); continue; }
    const pts = el.localName === 'line' ? [{ x: num(el, 'x1'), y: num(el, 'y1') }, { x: num(el, 'x2'), y: num(el, 'y2') }] : [...el.points].map(({ x, y }) => ({ x, y }));
    const closed = el.localName === 'polygon';
    put(become(el, 'path'), { d: toD([{ closed, nodes: pts }]) });
  }
  for (const holder of svg.querySelectorAll('svg, symbol, switch, a')) if (holder.localName === 'a' || holder.localName === 'switch') { const g = make(doc, 'g'); g.append(...holder.childNodes); holder.replaceWith(g); }
  const claimed = new Set();
  for (const el of svg.querySelectorAll('[fill^="url"], [stroke^="url"]')) {
    for (const prop of ['fill', 'stroke']) {
      const g = gradientOf(el, prop)?.el;
      if (g?.getAttribute('gradientUnits') !== 'userSpaceOnUse') continue;
      if (claimed.has(g)) { const copy = g.cloneNode(true); copy.id = freeId(svg, 'gradient'); g.after(copy); el.setAttribute(prop, `url(#${copy.id})`); claimed.add(copy); } else claimed.add(g);
    }
  }
  const settle = (el, outer) => {
    const m = mul(outer, matrixOf(el));
    if (isFrame(el)) { if (m !== IDENTITY && !(outer === IDENTITY && !el.hasAttribute('transform'))) setMatrix(el, m); layersIn(el).forEach((c) => settle(c, IDENTITY)); return; }
    if (isGroup(el) && !booleanOf(el) && !maskOf(el)) {
      const spin = Math.abs(m[0] - m[3]) < 1e-5 && Math.abs(m[1] + m[2]) < 1e-5 && Math.abs(Math.hypot(m[0], m[1]) - 1) < 1e-5;
      if (spin && hasTurn(m) && outer === IDENTITY) { layersIn(el).forEach((c) => settle(c, IDENTITY)); return; }
      if (el.hasAttribute('clip-path') || el.hasAttribute('mask') || el.hasAttribute('filter')) { if (outer !== IDENTITY) el.setAttribute('transform', `matrix(${m.join(' ')})`); return; }
      el.removeAttribute('transform');
      layersIn(el).forEach((c) => settle(c, hasTurn(m) || m[4] || m[5] ? m : IDENTITY));
      return;
    }
    if (m === IDENTITY || (outer === IDENTITY && !el.hasAttribute('transform'))) return;
    if (outer === IDENTITY && /^rotate\([^,)]+[ ,][^)]+\)$/.test(el.getAttribute('transform').trim())) return;
    const plain = Math.abs(m[1]) < 1e-6 && Math.abs(m[2]) < 1e-6, scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const pure = Math.abs(m[0] - m[3]) < 1e-5 && Math.abs(m[1] + m[2]) < 1e-5 && Math.abs(scale - 1) < 1e-5;
    if (pure) return setMatrix(el, m);
    if (['text', 'image', 'g'].includes(el.localName)) { el.setAttribute('transform', `matrix(${m.map((v) => round(v, 1e5)).join(' ')})`); return; }
    const w = paintOf(el, 'stroke') !== 'none' ? weightOf(el) : 0;
    el.removeAttribute('transform');
    let next = el;
    if (plain && el.localName !== 'path') { const r = radiusOf(el); mapShape(el, m); if (r) setRadius(el, r * scale); } else { next = asVector(el); carryPaint(next, m); setRuns(next, mapRuns(m, sourceRuns(next))); if (radiusOf(next)) { const r = radiusOf(next); if (!Array.isArray(r)) setRadius(next, r * scale); } }
    if (w) { setPaint(next, 'stroke-width', round(w * scale)); scaleDash(next, scale); }
  };
  layersIn(svg).forEach((el) => settle(el, IDENTITY));
}

export const blankDesign = (title, w, h, content = '') => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="canvas" content="width=${w}, height=${h}">
  <meta name="canvas-type" content="design">
  <title>${title}</title>
  <style>
    html, body { margin: 0; height: 100%; }
    body > svg { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
<svg xmlns="${NS}" style="background: #ffffff;">${content}</svg>
</body>
</html>
`;
