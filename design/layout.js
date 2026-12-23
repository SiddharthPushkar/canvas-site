// Frames inside a drawing: their background and clipping, constraints, and auto layout.
//
//   <g data-name="Card" data-box="x y w h" data-layout="column" data-gap="12" data-pad="16">
//     <rect data-back …/>          the fill
//     <g data-kids>…layers…</g>    clipped when the frame has data-clip
//     <rect data-edge …/>          the stroke, above what is inside
//   </g>
//
// The drawing itself (the root <svg>) can have auto layout too. Its size is the size of the canvas frame.
import { boxAround, cornersOf, at, round, toD } from './path.js';
import * as L from './layers.js';

const FRAME_ATTRS = ['data-layout', 'data-gap', 'data-cross-gap', 'data-pad', 'data-align', 'data-justify', 'data-wrap', 'data-cols'];
const child = (el, name) => [...el.children].find((c) => c.hasAttribute(name)) ?? null;
export const isFrame = (el) => el?.localName === 'g' && el.hasAttribute('data-box');
export const backOf = (el) => child(el, 'data-back');
export const edgeOf = (el) => child(el, 'data-edge');
export const kidsOf = (el) => child(el, 'data-kids');
export const layoutOf = (el) => (isFrame(el) || L.isRoot(el) ? el.getAttribute('data-layout') : null);
export const isAbsolute = (el) => el.hasAttribute('data-absolute');
export const inFlow = (el) => { const p = L.parentOf(el); return !!p && !!layoutOf(p) && !isAbsolute(el); };
export const flowOf = (el) => L.layersIn(el).filter((k) => !isAbsolute(k) && !L.isHidden(k));

/* ---------- The box ---------- */

const roots = new WeakMap(); // root <svg> -> { w, h }
export const setRootSize = (svg, w, h) => roots.set(svg, { w, h });
export function frameBox(el) {
  if (L.isRoot(el)) return { x: 0, y: 0, ...(roots.get(el) ?? { w: 100, h: 100 }) };
  const [x, y, w, h] = el.getAttribute('data-box').split(/[ ,]+/).map(Number);
  return { x, y, w, h };
}
export function setBox(el, b) {
  if (L.isRoot(el)) return void roots.set(el, { w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)) });
  el.setAttribute('data-box', [b.x, b.y, b.w, b.h].map((v) => round(v)).join(' '));
}

const LOOK = ['fill', 'data-fill-style', 'fill-opacity', 'stroke', 'data-stroke-style', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'stroke-opacity', 'data-stroke-align', 'data-weight', 'data-radius', 'rx'];
// Adds the parts a frame needs. Files may give the look on the group itself, which is easier to write by hand.
export function completeFrame(el) {
  const doc = el.ownerDocument;
  if (!el.hasAttribute('data-box')) { const b = L.boundsOfAll(L.layersIn(el)); setBox(el, L.layersIn(el).length ? b : { x: 0, y: 0, w: 100, h: 100 }); }
  let back = backOf(el), kids = kidsOf(el), edge = edgeOf(el);
  if (!kids) { kids = L.make(doc, 'g', { 'data-kids': '' }); kids.append(...[...el.children].filter((c) => c !== back && c !== edge)); el.append(kids); }
  if (!back) { back = L.make(doc, 'rect', { 'data-back': '', fill: 'none' }); el.prepend(back); }
  if (!edge) { edge = L.make(doc, 'rect', { 'data-edge': '', fill: 'none', stroke: 'none' }); el.append(edge); }
  const radius = el.getAttribute('data-radius') ?? el.getAttribute('rx');
  for (const a of LOOK) {
    if (!el.hasAttribute(a)) continue;
    if (a === 'fill') back.removeAttribute('data-fill-style');
    if (a === 'stroke') edge.removeAttribute('data-stroke-style');
    if (a.includes('fill')) back.setAttribute(a, el.getAttribute(a)); else if (a !== 'data-radius' && a !== 'rx') edge.setAttribute(a, el.getAttribute(a));
    el.removeAttribute(a);
  }
  redrawFrame(el);
  if (radius) { L.setRadius(back, radius.trim().split(/[ ,]+/).map(Number)); redrawFrame(el); }
  return el;
}

// Fits the background, the stroke and the clipping to the frame's box.
export function redrawFrame(el) {
  const b = frameBox(el), back = backOf(el), kids = kidsOf(el), svg = el.ownerSVGElement;
  if (!back || !kids) return;
  const fit = (shape) => {
    if (shape.localName === 'rect') for (const [k, v] of [['x', b.x], ['y', b.y], ['width', b.w], ['height', b.h]]) shape.setAttribute(k, round(v));
    else shape.setAttribute('data-box', [b.x, b.y, b.w, b.h].map((v) => round(v)).join(' '));
    L.redraw(shape);
  };
  fit(back);
  let edge = edgeOf(el);
  if (edge) {
    if (edge.localName !== back.localName || back.localName === 'path') { // same corners as the background
      const next = L.make(el.ownerDocument, back.localName);
      for (const a of edge.attributes) if (!['x', 'y', 'width', 'height', 'rx', 'd', 'data-shape', 'data-box', 'data-radius'].includes(a.name)) next.setAttribute(a.name, a.value);
      for (const a of ['data-shape', 'data-radius']) if (back.hasAttribute(a)) next.setAttribute(a, back.getAttribute(a));
      edge.replaceWith(next);
      edge = next;
    }
    back.hasAttribute('rx') ? edge.setAttribute('rx', back.getAttribute('rx')) : edge.removeAttribute('rx');
    fit(edge);
  }
  const id = (kids.getAttribute('clip-path') ?? '').match(/#([^"')]+)/)?.[1], old = id && svg?.querySelector(`[id="${CSS.escape(id)}"]`);
  if (!el.hasAttribute('data-clip') || !svg) { kids.removeAttribute('clip-path'); return; }
  const clip = old ?? L.defsOf(svg).appendChild(L.make(el.ownerDocument, 'clipPath', { id: L.freeId(svg, 'frame-clip') }));
  clip.replaceChildren(L.make(el.ownerDocument, 'path', { d: toD(L.runsOf(back)) }));
  kids.setAttribute('clip-path', `url(#${clip.id})`);
}

export function makeFrame(doc, box, attrs = {}) {
  const g = L.make(doc, 'g', attrs);
  setBox(g, box);
  return g; // call completeFrame once it is in the drawing
}

/* ---------- Constraints ---------- */

export const pinOf = (el, axis) => el.getAttribute(`data-pin-${axis}`) ?? 'start'; // start, end, both, center or scale
let loose = false;
export const withoutPins = (fn) => { loose = true; try { return fn(); } finally { loose = false; } };

function pin(el, from, to) {
  const m = L.matrixOf(el), k = L.boundsIn(el, m), next = { ...k };
  for (const [axis, size] of [['x', 'w'], ['y', 'h']]) {
    const how = pinOf(el, axis), grow = to[size] - from[size], ratio = from[size] > 1e-6 ? to[size] / from[size] : 1;
    next[axis] += to[axis] - from[axis];
    if (how === 'end') next[axis] += grow;
    if (how === 'center') next[axis] += grow / 2;
    if (how === 'both') next[size] = Math.max(0.01, k[size] + grow);
    if (how === 'scale') { next[axis] = to[axis] + (k[axis] - from[axis]) * ratio; next[size] = k[size] * ratio; }
  }
  if (!el.hasAttribute('transform') && (Math.abs(next.w - k.w) > 1e-3 || Math.abs(next.h - k.h) > 1e-3)) sizeTo(el, next.w, next.h);
  const now = L.boundsIn(el, L.matrixOf(el));
  L.shift(el, next.x - now.x, next.y - now.y);
}

// Gives a frame a new box. What is inside follows its constraints or the auto layout.
export function resizeFrame(el, to) {
  const from = frameBox(el);
  setBox(el, to);
  const kids = L.layersIn(el);
  if (!loose) for (const k of kids) if (!layoutOf(el) || isAbsolute(k)) pin(k, from, frameBox(el));
  if (layoutOf(el)) arrange(el);
  if (!L.isRoot(el)) L.redraw(el);
}
// The same through a stretch, which may also mirror it.
export function stretchFrame(el, m) {
  const b = frameBox(el), to = boxAround(cornersOf(b).map((p) => at(m, p)));
  for (const [flip, axis] of [[m[0] < 0, 'x'], [m[3] < 0, 'y']]) if (flip) for (const k of L.layersIn(el)) L.flipped(k, axis, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  resizeFrame(el, to);
}

/* ---------- Auto layout ---------- */

const number = (el, name, other = 0) => { const v = Number.parseFloat(el.getAttribute(name)); return Number.isFinite(v) ? v : other; };
export function padOf(el) {
  const [t = 0, r = t, b = t, l = r] = (el.getAttribute('data-pad') ?? '').trim().split(/[ ,]+/).filter(Boolean).map((v) => Number(v) || 0);
  return { t, r, b, l };
}
export const setPad = (el, { t, r, b, l }) => {
  const text = t === b && l === r ? (t === l ? `${t}` : `${t} ${r}`) : `${t} ${r} ${b} ${l}`;
  text === '0' ? el.removeAttribute('data-pad') : el.setAttribute('data-pad', text);
};
export const gapOf = (el) => (el.getAttribute('data-gap') === 'auto' ? 'auto' : number(el, 'data-gap'));
// hug, fill or fixed. Frames with auto layout hug unless told otherwise.
export function sizingOf(el, axis) {
  const v = el.getAttribute(`data-${axis}`);
  if (v === 'fill') return L.isRoot(el) || !inFlow(el) ? 'fixed' : 'fill';
  if (el.localName === 'text') return axis === 'h' || !el.hasAttribute('data-width') ? 'hug' : 'fixed';
  if (L.isRoot(el)) return v === 'hug' && layoutOf(el) ? 'hug' : 'fixed';
  return layoutOf(el) && v !== 'fixed' ? 'hug' : 'fixed';
}
export function setSizing(el, axis, mode) {
  const p = L.parentOf(el);
  if (el.localName === 'text' && axis === 'w') {
    if (mode === 'hug') { el.removeAttribute('data-w'); L.restyleText(el, () => el.removeAttribute('data-width')); return; }
    if (mode === 'fixed' && !el.hasAttribute('data-width')) el.setAttribute('data-width', round(L.boxOf(el).w));
  }
  if (mode === 'fill') {
    if (p && layoutOf(p) && sizingOf(p, axis) === 'hug') p.setAttribute(`data-${axis}`, 'fixed'); // as in Figma
    el.setAttribute(`data-${axis}`, 'fill');
  } else if (L.isRoot(el)) mode === 'hug' ? el.setAttribute(`data-${axis}`, 'hug') : el.removeAttribute(`data-${axis}`);
  else mode === 'fixed' && layoutOf(el) ? el.setAttribute(`data-${axis}`, 'fixed') : el.removeAttribute(`data-${axis}`);
}
// Typing or dragging a size makes that side fixed.
export function fixSize(el, axis) { if (axis === 'h' && el.localName === 'text') return; if (sizingOf(el, axis) !== 'fixed' || el.getAttribute(`data-${axis}`) === 'fill') setSizing(el, axis, 'fixed'); }

const limit = (el, axis, v) => Math.max(number(el, `data-min-${axis}`), Math.min(number(el, `data-max-${axis}`, Infinity), v));
export function sizeTo(el, w, h) {
  const b = L.boxOf(el);
  if (el.localName === 'text') {
    if (Math.abs(w - b.w) < 0.01 && el.hasAttribute('data-width')) return;
    L.restyleText(el, () => el.setAttribute('data-width', round(Math.max(1, w))));
    return;
  }
  w = Math.max(0.01, w); h = Math.max(0.01, h);
  if (Math.abs(w - b.w) > 1e-3 || Math.abs(h - b.h) > 1e-3) L.resizeTo(el, w, h);
}

const turned = (el) => el.hasAttribute('transform');
const outer = (el) => L.boundsIn(el, L.matrixOf(el));
const canFill = (el, axis) => sizingOf(el, axis) === 'fill' && !turned(el);
// Shares out the room left on the main axis, respecting minimum and maximum sizes.
function share(kids, axis, room) {
  const out = new Map();
  let open = [...kids];
  while (open.length) {
    const each = Math.max(0, room / open.length), held = open.filter((k) => Math.abs(limit(k, axis, each) - each) > 1e-6);
    if (!held.length) { open.forEach((k) => out.set(k, each)); break; }
    for (const k of held) { const v = limit(k, axis, each); out.set(k, v); room -= v; }
    open = open.filter((k) => !held.includes(k));
  }
  return out;
}
const sum = (list) => list.reduce((a, b) => a + b, 0);

function baselineOf(el) { // from the top of the layer
  const text = el.localName === 'text' ? el : L.layersIn(el).length ? el.querySelector('text') : null, b = outer(el);
  return text ? Number(text.getAttribute('y') ?? 0) - b.y : b.h;
}

export function arrange(el) {
  const kind = layoutOf(el);
  if (!kind) return;
  const from = frameBox(el), kids = flowOf(el), pad = { ...padOf(el) }, tilt = turned(el) ? L.matrixOf(el) : null;
  const edge = L.isRoot(el) ? null : edgeOf(el);
  if (edge && L.alignOf(edge) === 'inside' && L.strokeOf(edge) !== 'none') { const s = L.weightOf(edge); for (const k of 'trbl') pad[k] += s; }
  const gap = gapOf(el), space = gap === 'auto' ? 0 : gap, across = number(el, 'data-cross-gap', space);
  const hug = { w: sizingOf(el, 'w') === 'hug', h: sizingOf(el, 'h') === 'hug' };
  const row = kind === 'row', wrap = row && el.hasAttribute('data-wrap') && !hug.w, padW = pad.l + pad.r, padH = pad.t + pad.b;
  const size = { w: limit(el, 'w', from.w), h: limit(el, 'h', from.h) };
  const w = (k) => outer(k).w, high = (k) => outer(k).h, setW = (k, v) => sizeTo(k, limit(k, 'w', v), L.boxOf(k).h), setH = (k, v) => sizeTo(k, L.boxOf(k).w, limit(k, 'h', v));
  const biggest = (list, read) => (list.length ? Math.max(...list.map(read)) : 0);
  const rest = (list, axis) => { const own = list.filter((k) => !canFill(k, axis)); return own.length ? own : list; };
  const spots = new Map(); // layer -> where its bounds start

  if (kind === 'grid') {
    const cols = Math.max(1, Math.round(number(el, 'data-cols', 2)));
    if (hug.w) size.w = limit(el, 'w', biggest(rest(kids, 'w'), w) * cols + space * (cols - 1) + padW);
    const cell = Math.max(0, (size.w - padW - space * (cols - 1)) / cols);
    for (const k of kids) if (canFill(k, 'w')) setW(k, cell);
    const rows = [];
    kids.forEach((k, i) => { (rows[Math.floor(i / cols)] ??= []).push(k); });
    let tall = rows.map((r) => biggest(rest(r, 'h'), high));
    if (hug.h) size.h = limit(el, 'h', sum(tall) + across * Math.max(0, rows.length - 1) + padH);
    else if (rows.length) { const each = Math.max(0, (size.h - padH - across * (rows.length - 1)) / rows.length); tall = rows.map(() => each); }
    let y = pad.t;
    rows.forEach((r, i) => { r.forEach((k, j) => { if (canFill(k, 'h')) setH(k, tall[i]); spots.set(k, { x: pad.l + j * (cell + space) + (cell - w(k)) * place(el, 'justify'), y: y + (tall[i] - high(k)) * place(el, 'align') }); }); y += tall[i] + across; });
  } else {
    // Widths first, since the height of text depends on them.
    const gaps = space * Math.max(0, kids.length - 1);
    if (row) {
      const fill = wrap ? [] : kids.filter((k) => canFill(k, 'w')), own = kids.filter((k) => !fill.includes(k));
      if (hug.w) size.w = limit(el, 'w', sum(kids.map(w)) + gaps + padW);
      else for (const [k, v] of share(fill, 'w', size.w - padW - gaps - sum(own.map(w)))) setW(k, v);
    } else {
      if (hug.w) size.w = limit(el, 'w', biggest(rest(kids, 'w'), w) + padW);
      for (const k of kids) if (canFill(k, 'w')) setW(k, Math.max(0, size.w - padW));
    }
    const lines = [[]];
    if (wrap) { let used = 0; for (const k of kids) { const own = w(k); if (lines.at(-1).length && used + space + own > size.w - padW + 0.01) { lines.push([]); used = 0; } used += (lines.at(-1).length ? space : 0) + own; lines.at(-1).push(k); } } else lines[0] = kids;
    if (row) {
      let tall = lines.map((line) => biggest(rest(line, 'h'), high));
      if (hug.h) size.h = limit(el, 'h', sum(tall) + across * (lines.length - 1) + padH);
      if (lines.length === 1) tall = [Math.max(0, size.h - padH)];
      const free = size.h - padH - sum(tall) - across * (lines.length - 1);
      let y = pad.t + free * place(el, 'align');
      lines.forEach((line, i) => {
        for (const k of line) if (canFill(k, 'h')) setH(k, tall[i]);
        const total = sum(line.map(w)), room = size.w - padW - total, between = gap === 'auto' && line.length > 1 ? Math.max(0, room / (line.length - 1)) : space;
        let x = pad.l + (gap === 'auto' ? 0 : (room - space * Math.max(0, line.length - 1)) * place(el, 'justify'));
        const base = el.getAttribute('data-align') === 'baseline' ? biggest(line, baselineOf) : null;
        for (const k of line) { spots.set(k, { x, y: base === null ? y + (tall[i] - high(k)) * place(el, 'align') : y + base - baselineOf(k) }); x += w(k) + between; }
        y += tall[i] + across;
      });
    } else {
      const fill = kids.filter((k) => canFill(k, 'h')), own = kids.filter((k) => !fill.includes(k));
      if (hug.h) size.h = limit(el, 'h', sum(kids.map(high)) + gaps + padH);
      else for (const [k, v] of share(fill, 'h', size.h - padH - gaps - sum(own.map(high)))) setH(k, v);
      const room = size.h - padH - sum(kids.map(high)), between = gap === 'auto' && kids.length > 1 ? Math.max(0, room / (kids.length - 1)) : space;
      let y = pad.t + (gap === 'auto' ? 0 : (room - gaps) * place(el, 'justify'));
      for (const k of kids) { spots.set(k, { x: pad.l + (size.w - padW - w(k)) * place(el, 'align'), y }); y += high(k) + between; }
    }
  }
  for (const [k, p] of spots) { const b = outer(k), dx = from.x + p.x - b.x, dy = from.y + p.y - b.y; if (Math.abs(dx) > 5e-4 || Math.abs(dy) > 5e-4) L.shift(k, dx, dy); }
  if (Math.abs(size.w - from.w) < 1e-3 && Math.abs(size.h - from.h) < 1e-3) return;
  if (tilt) el.removeAttribute('transform');
  const to = { ...from, ...size };
  setBox(el, to);
  if (!loose) for (const k of L.layersIn(el)) if (isAbsolute(k)) pin(k, from, to);
  if (L.isRoot(el)) return;
  L.redraw(el);
  if (tilt) L.setMatrix(el, tilt);
}
const place = (el, name) => ({ center: 0.5, end: 1 })[el.getAttribute(`data-${name}`)] ?? 0;

// Every auto layout in a drawing, from the inside out.
export function arrangeAll(svg) {
  for (const el of [...svg.querySelectorAll('g[data-layout]')].reverse()) if (isFrame(el)) arrange(el);
  if (svg.hasAttribute('data-layout')) arrange(svg);
}
// After a layer changed size: the layouts around it follow.
export function arrangeUp(el) { for (let p = L.parentOf(el); p; p = L.isRoot(p) ? null : L.parentOf(p)) if (layoutOf(p)) arrange(p); else if (L.isRoot(p)) break; }

/* ---------- Turning auto layout on and off ---------- */

const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
// Works out direction, gap, padding and alignment from where things already are.
export function addLayout(el, { padding } = {}) {
  const kids = flowOf(el), boxes = new Map(kids.map((k) => [k, outer(k)])), apart = (axis, size) => { const s = [...boxes.values()].sort((a, b) => a[axis] - b[axis]); return s.every((b, i) => !i || b[axis] >= s[i - 1][axis] + s[i - 1][size] - 1); };
  const mid = [...boxes.values()].map((b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })), spread = (axis) => (mid.length ? Math.max(...mid.map((p) => p[axis])) - Math.min(...mid.map((p) => p[axis])) : 0);
  const row = kids.length > 1 && (apart('x', 'w') ? !apart('y', 'h') || spread('x') > spread('y') : !apart('y', 'h') && spread('x') > spread('y'));
  const [axis, size, cross, tall] = row ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
  kids.sort((a, b) => boxes.get(a)[axis] - boxes.get(b)[axis]);
  const holder = kids[0]?.parentElement;
  if (holder) for (const k of kids) holder.append(k);
  const defs = holder && [...holder.children].find((c) => c.localName === 'defs');
  if (defs) holder.append(defs);
  const list = kids.map((k) => boxes.get(k)), gaps = list.slice(1).map((b, i) => b[axis] - list[i][axis] - list[i][size]);
  el.setAttribute('data-layout', row ? 'row' : 'column');
  el.setAttribute('data-gap', kids.length > 1 ? Math.round(median(gaps)) : 10);
  const off = (k) => Math.max(...list.map((b) => Math.abs(b[cross] + b[tall] * k - list[0][cross] - list[0][tall] * k)));
  const where = list.length < 2 ? 0 : [0, 0.5, 1].reduce((best, k) => (off(k) < off(best) - 0.5 ? k : best), 0);
  const b = frameBox(el), all = list.length ? boxAround(list.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }])) : null;
  // The drawing keeps its size, so aligning to its middle or end would move everything, unless it is there already.
  const stays = !L.isRoot(el) || (all && Math.abs((b[tall] - all[tall]) * where - all[cross]) < 2);
  if (where && stays) el.setAttribute('data-align', where === 1 ? 'end' : 'center');
  if (padding !== undefined) setPad(el, { t: padding, r: padding, b: padding, l: padding });
  else if (all) {
    const p = { t: all.y - b.y, l: all.x - b.x, r: b.x + b.w - all.x - all.w, b: b.y + b.h - all.y - all.h };
    for (const k of 'trbl') p[k] = Math.max(0, Math.round(p[k]));
    if (L.isRoot(el)) { p.r = Math.min(p.l, p.r); p.b = Math.min(p.t, p.b); if (where && stays) p[row ? 't' : 'l'] = p[row ? 'b' : 'r'] = Math.min(row ? p.t : p.l, row ? p.b : p.r); }
    setPad(el, p);
  }
}
export function dropLayout(el) {
  for (const k of L.layersIn(el)) for (const a of ['data-w', 'data-h', 'data-absolute']) if (k.getAttribute(a) !== 'fixed' && !(a !== 'data-absolute' && layoutOf(k))) k.removeAttribute(a);
  for (const a of [...FRAME_ATTRS, 'data-w', 'data-h']) if (!(el.getAttribute(a) === 'fill')) el.removeAttribute(a);
}

// Where a layer dropped at q (in the frame's own space) would go. Returns { before, line: [from, to] } or null.
export function slotAt(el, q, moving = []) {
  if (!layoutOf(el)) return null;
  const kids = flowOf(el).filter((k) => !moving.includes(k)), across = layoutOf(el) !== 'column', b = frameBox(el), pad = padOf(el);
  if (!kids.length) return { before: null, line: across ? [{ x: b.x + pad.l, y: b.y + pad.t }, { x: b.x + pad.l, y: b.y + b.h - pad.b }] : [{ x: b.x + pad.l, y: b.y + pad.t }, { x: b.x + b.w - pad.r, y: b.y + pad.t }] };
  const boxes = kids.map(outer);
  let i = across ? boxes.findIndex((k) => q.y < k.y + k.h && q.x < k.x + k.w / 2) : boxes.findIndex((k) => q.y < k.y + k.h / 2);
  if (i < 0) i = kids.length;
  if (across && i === kids.length && boxes.length > 1) { const lineEnd = boxes.findIndex((k, j) => q.y < k.y + k.h && boxes[j + 1] && boxes[j + 1].y >= k.y + k.h - 1); if (lineEnd >= 0) i = lineEnd + 1; }
  const a = boxes[i - 1], c = boxes[i], near = c ?? a, same = a && c && (!across || Math.abs(a.y - c.y) < Math.max(a.h, c.h));
  if (across) { const x = same ? (a.x + a.w + c.x) / 2 : c ? c.x - 3 : a.x + a.w + 3; return { before: kids[i] ?? null, line: [{ x, y: near.y }, { x, y: near.y + near.h }] }; }
  const y = same ? (a.y + a.h + c.y) / 2 : c ? c.y - 3 : a.y + a.h + 3;
  return { before: kids[i] ?? null, line: [{ x: near.x, y }, { x: near.x + near.w, y }] };
}
