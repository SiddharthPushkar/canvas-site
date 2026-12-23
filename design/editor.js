// Drawing and editing on a Design frame: selecting, moving, resizing, rotating, snapping, the pen and point editing.
// Mouse positions arrive as q: pixels inside the frame.
import { h, loadFont } from '../panel.js';
import { textChange } from '../textkeys.js';
import {
  IDENTITY, mul, inv, at, turn, angleOf, round, cornersOf, centerOf, boxAround, toD, mapRuns, sidesOf, boundsOf,
  nearestOn, insertPoint, reverseRun, mirrorOf, hasIn, hasOut, fitCurve, rectRuns,
} from './path.js';
import { contains } from './boolean.js';
import * as L from './layers.js';
import * as A from './layout.js';
import * as C from './components.js';
import * as S from './styles.js';
import { readPaints, writePaints, readEffects, writeEffects } from './paints.js';

export const DRAWS = new Set(['rect', 'ellipse', 'line', 'arrow', 'polygon', 'star', 'pen', 'pencil', 'text']);
export const ONLY_DESIGN = new Set(['ellipse', 'line', 'arrow', 'polygon', 'star', 'pen', 'pencil', 'bend', 'cut', 'scale']);
const GREY = '#d9d9d9';

export const constrain = (a, b) => { const r = (Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * Math.PI) / 4, d = Math.round((b.x - a.x) * Math.cos(r) + (b.y - a.y) * Math.sin(r)); return { x: a.x + d * Math.cos(r), y: a.y + d * Math.sin(r) }; };
export const LABEL = { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', polygon: 'Polygon', star: 'Star', frame: 'Frame' };
export function shapeFor(doc, kind, a, b, name) {
  const box = boxAround([a, b]), base = { 'data-name': name };
  if (kind === 'frame') return A.makeFrame(doc, { ...box, w: Math.max(1, box.w), h: Math.max(1, box.h) }, { ...base, 'data-clip': '', fill: '#ffffff' });
  if (kind === 'rect') return L.make(doc, 'rect', { ...base, x: box.x, y: box.y, width: box.w, height: box.h, fill: GREY });
  if (kind === 'ellipse') return L.make(doc, 'ellipse', { ...base, cx: box.x + box.w / 2, cy: box.y + box.h / 2, rx: box.w / 2, ry: box.h / 2, fill: GREY });
  if (kind === 'line' || kind === 'arrow') return L.make(doc, 'path', { ...base, d: toD([{ closed: false, nodes: [a, b] }]), fill: 'none', stroke: '#000000', 'stroke-width': kind === 'arrow' ? 2 : 1 });
  const el = L.make(doc, 'path', { ...base, 'data-shape': kind, 'data-box': `${box.x} ${box.y} ${box.w} ${box.h}`, 'data-count': kind === 'star' ? 5 : 3, ...(kind === 'star' ? { 'data-ratio': 0.382 } : {}), fill: GREY });
  L.redraw(el);
  return el;
}
// The corner that makes the box from a square.
export const squared = (a, b) => { const s = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)); return { x: a.x + s * (b.x < a.x ? -1 : 1), y: a.y + s * (b.y < a.y ? -1 : 1) }; };

export function setupDesign(ctx) {
  let edit = null;     // point editing: { frame, path, points: Set of "run.node" }
  let pen = null;      // the run being drawn, as its number
  let ghost = null;    // where the pointer is, for the pen's next side
  let guides = [], marquee = null, measuring = null, alt = false;
  let landing = null;  // while dragging: { f, el, line }, the frame the layers would go into

  const z = () => ctx.view().z;
  const svgOf = (f) => (f?.design ? L.rootOf(f.doc) : null);
  const inFrame = (f, p) => { const w = ctx.toWorld(p); return { x: w.x - f.x, y: w.y - f.y }; };
  const screen = (f) => { const v = ctx.view(); return [v.z, 0, 0, v.z, v.x + f.x * v.z, v.y + f.y * v.z]; };
  const frameAt = (p) => { const w = ctx.toWorld(p); return [...ctx.frames.values()].reverse().find((f) => w.x >= f.x && w.y >= f.y && w.x < f.x + f.w && w.y < f.y + f.h) ?? null; };

  function selected() {
    const s = ctx.selection();
    if (!s.length || s.some((r) => !r.path || r.frame !== s[0].frame)) return null;
    const f = ctx.frames.get(s[0].frame);
    if (!svgOf(f)) return null;
    const els = s.map(ctx.elementOf).filter((el) => el && L.isLayer(el));
    return els.length ? { f, els } : null;
  }
  // Without layers whose parent is selected too.
  const outermost = (els) => els.filter((el) => !els.some((o) => o !== el && o.contains(el)));
  const work = () => { const s = selected(); return s && { f: s.f, els: outermost(s.els) }; };

  const pick = (f, els) => ctx.select(els.map((el) => ctx.refTo(f, el)));
  function finish(f, els, extra) {
    const live = els.filter((el) => el.isConnected);
    live.forEach(L.refreshAround);
    guides = []; landing = null;
    store(f, live, () => ctx.setSelection(live.length ? live.map((el) => ctx.refTo(f, el)) : [{ frame: f.name, path: null }]), undefined, extra);
    ctx.update();
  }
  // Settles layouts and components, then saves this frame and the others that changed with it.
  function store(f, els, choose, boxes, extra) {
    const svg = svgOf(f);
    svg.querySelectorAll('g[data-set]').forEach(C.growSet);
    A.arrangeAll(svg);
    choose?.();
    const others = propagate(f);
    for (const g of [f, ...others]) L.sweep(svgOf(g));
    ctx.commitDesign(f, others, boxes, extra);
  }

  /* ---------- Components ---------- */

  const notes = new Map();   // component id -> what it looked like when its instances last matched
  let elsewhere = new Map(); // components on other pages of this file: id -> { el, f }
  const drawings = () => [...ctx.frames.values()].filter((f) => f.design && !f.version && svgOf(f)).sort((a, b) => (a.name < b.name ? -1 : 1));
  function library() {
    const all = new Map(elsewhere);
    for (const f of drawings().reverse()) for (const el of C.mainsIn(svgOf(f))) all.set(C.idOf(el), { el, f });
    return all;
  }
  const finder = (all = library()) => (id) => { const e = all.get(id); if (!e) return undefined; if (!notes.has(id)) notes.set(id, C.study(e.el)); return { ...e, notes: notes.get(id) }; };
  // Brings every instance in line with its component. Returns the other frames that changed.
  function propagate(f, everything = false) {
    const all = library(), list = drawings(), find = (id) => (all.has(id) ? { ...all.get(id), notes: notes.get(id) } : notes.has(id) ? { notes: notes.get(id) } : undefined);
    if (!list.some((g) => svgOf(g).querySelector('[data-instance]'))) { // nothing to bring in line; components are studied when first used
      for (const [id, e] of all) if (everything || e.f === f) notes.delete(id);
      return [];
    }
    for (const [id, e] of all) if (!notes.has(id)) notes.set(id, C.study(e.el));
    // What was changed on an instance is noted against the component as it was when they last matched.
    for (const g of everything ? list : [f]) for (const inst of C.outerInstances(svgOf(g))) if (inst.getAttribute('data-synced') === notes.get(C.usesOf(inst))?.sign) C.capture(inst, find);
    const out = new Set(), stale = (el) => { const now = find(C.usesOf(el)); return !!now?.el && el.getAttribute('data-synced') !== now.notes.sign; };
    let look = everything ? null : new Set([f]);
    for (let pass = 0; pass < 12; pass++) {
      for (const [id, e] of all) if (!look || look.has(e.f)) notes.set(id, C.study(e.el));
      const next = new Set();
      for (const g of list) for (const inst of C.outerInstances(svgOf(g))) {
        if (![inst, ...inst.querySelectorAll('g[data-instance]')].some(stale)) continue;
        if (C.render(inst, find)) { S.applyStyles(inst); L.refreshAround(inst); next.add(g); }
      }
      if (!next.size) break;
      for (const g of next) { svgOf(g).querySelectorAll('g[data-set]').forEach(C.growSet); A.arrangeAll(svgOf(g)); out.add(g); }
      look = next;
    }
    out.delete(f);
    return [...out];
  }
  // After frames were loaded: components may have changed while they were closed.
  // `all` is false when only frames were loaded and nothing else changed.
  let settling = null, settleAll = false;
  function settleSoon(all = true) {
    settleAll ||= all;
    clearTimeout(settling);
    settling = setTimeout(async () => {
      if (!ctx.idle()) return settleSoon();
      const list = drawings(), missing = () => { const have = library(); return list.some((f) => [...svgOf(f).querySelectorAll('g[data-instance]')].some((el) => !have.has(C.usesOf(el)))); };
      if (missing()) await loadElsewhere();
      if (!ctx.idle()) return settleSoon();
      await Promise.all(list.map((f) => S.fontsReady(svgOf(f))));
      if (!ctx.idle() || list.some((f) => ctx.frames.get(f.name) !== f || !svgOf(f)?.isConnected)) return settleSoon();
      const fresh = settleAll ? list : list.filter((f) => !f.settled), changed = new Set([...fresh, ...propagate(null, true)]);
      settleAll = false;
      if (restyle(fresh)) for (const f of propagate(null, true)) changed.add(f);
      for (const f of changed) { L.sweep(svgOf(f)); f.settled = true; }
      ctx.saveQuiet([...changed]);
    }, 250);
  }
  // Puts the shared styles on these drawings and on components of other pages.
  function restyle(list) {
    const away = [...new Set([...elsewhere.values()].map((e) => e.f))], changed = [...list, ...away].filter((f) => S.applyStyles(L.rootOf(f.doc)));
    if (!changed.length) return false;
    for (const f of changed) { const svg = L.rootOf(f.doc); svg.querySelectorAll('g[data-set]').forEach(C.growSet); A.arrangeAll(svg); }
    // What instances look like now is not something changed on them, so compare with the components as they are now.
    for (const [id, e] of library()) notes.set(id, C.study(e.el));
    return true;
  }
  let kept = S.styles(); // the styles as last saved
  function useStyles(data) { S.useStyles(data); kept = S.styles(); restyle([]); }
  // Changes the list of styles, and every drawing on this page that uses them, as one step.
  async function changeStyles(next, live = false) {
    S.useStyles(next);
    const list = drawings();
    if (live) { restyle(list); return ctx.draw(); }
    const from = kept, to = S.styles();
    if (JSON.stringify(from) === JSON.stringify(to)) return ctx.update();
    kept = to;
    ctx.hold();
    try { await Promise.all(list.map((f) => S.fontsReady(svgOf(f)))); } finally { ctx.release(true); }
    const here = list.filter((f) => ctx.frames.get(f.name) === f && svgOf(f)?.isConnected);
    restyle(here);
    propagate(null, true);
    for (const f of here) L.sweep(svgOf(f));
    ctx.commitDesign(here[0], here.slice(1), {}, { from, to });
  }
  const editStyle = (kind, id, change, live) => changeStyles({ ...S.styles(), [kind]: S.styles()[kind].map((s) => { if (s.id !== id) return s; const n = { ...s, ...change }; for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]; return n; }) }, live);
  const addStyle = (kind, s) => { const names = new Set(S.styles()[kind].map((x) => x.name)); let name = s.name; for (let i = 2; names.has(name); i++) name = `${s.name} ${i}`; const made = { id: S.newId(), ...s, name }; S.useStyles({ ...S.styles(), [kind]: [...S.styles()[kind], made] }); return made; };
  const saveNewStyles = () => changeStyles(S.styles());
  const removeStyle = (kind, id) => {
    const attrs = kind === 'text' ? ['data-text-style'] : ['data-fill-style', 'data-stroke-style'];
    for (const f of drawings()) for (const a of attrs) { const svg = svgOf(f); for (const el of [svg, ...svg.querySelectorAll(`[${a}]`)]) if (el.getAttribute(a) === id) el.removeAttribute(a); }
    for (const [key, e] of library()) notes.set(key, C.study(e.el));
    return changeStyles({ ...S.styles(), [kind]: S.styles()[kind].filter((s) => s.id !== id) });
  };
  // Links parts of layers to a style. A style that was just made is saved in the same step.
  async function linkStyle(f, els, hosts, part, s) {
    if (part === 'text') { ctx.hold(); try { await S.fontReady(f.doc, s.font ?? 'Arial', s.weight); } finally { ctx.release(true); } }
    const live = hosts.filter((el) => el.isConnected);
    for (const el of live) L.isRoot(el) ? S.linkRoot(el, s) : S.link(el, part, s);
    const from = kept, to = S.styles(), extra = JSON.stringify(from) === JSON.stringify(to) ? undefined : { from, to };
    kept = to;
    els.length ? finish(f, els, extra) : store(f, [], undefined, undefined, extra);
  }
  async function loadElsewhere() {
    const docs = await ctx.otherDesigns(), next = new Map();
    for (const f of docs) { prepare(f); await S.fontsReady(L.rootOf(f.doc)); if (S.applyStyles(L.rootOf(f.doc))) A.arrangeAll(L.rootOf(f.doc)); for (const el of C.mainsIn(L.rootOf(f.doc))) next.set(C.idOf(el), { el, f }); }
    for (const id of next.keys()) notes.delete(id);
    elsewhere = next;
  }

  // The innermost frame at a point that could take these layers, or the drawing itself.
  function frameUnder(f, q, moving = [], home = null) {
    const size = moving.length ? L.boundsOfAll(moving) : null, hasMain = moving.some((el) => C.isComponent(el) || el.querySelector('g[data-component]')), uses = moving.flatMap((el) => [el, ...el.querySelectorAll('g[data-instance]')]).map(C.usesOf);
    const dig = (holder) => {
      for (const el of L.layersIn(holder).reverse()) {
        if (moving.includes(el) || !L.isGroup(el) || L.isHidden(el) || L.isLocked(el) || L.booleanOf(el) || L.maskOf(el)) continue;
        if (!L.isFrame(el)) { const inner = dig(el); if (inner) return inner; continue; }
        const b = L.boxOf(el), p = at(inv(L.worldOf(el)), q);
        if (C.isInstance(el) || p.x < b.x || p.y < b.y || p.x > b.x + b.w || p.y > b.y + b.h) continue;
        if (C.isSet(el) && !(moving.length ? moving.every(C.isComponent) : false)) { const inner = dig(el); if (inner) return inner; continue; }
        if (C.isComponent(el) && (hasMain || uses.includes(C.idOf(el)))) continue;
        const inner = dig(el);
        if (inner) return inner;
        if (el !== home && size && (size.w > b.w + 0.5 || size.h > b.h + 0.5)) continue;
        return el;
      }
      return null;
    };
    return dig(svgOf(f)) ?? svgOf(f);
  }
  const holderOf = (el) => (L.isRoot(el) ? el : A.kidsOf(el) ?? el);
  const endOf = (holder) => (holder.lastElementChild?.localName === 'defs' ? holder.lastElementChild : null);
  function putInto(el, target, before = null, from = L.parentOf(el)) {
    const holder = holderOf(target);
    L.moveInto(el, holder, before ?? endOf(holder));
    if (from !== target) { el.removeAttribute('data-absolute'); for (const a of ['data-w', 'data-h']) if (el.getAttribute(a) === 'fill') el.removeAttribute(a); }
  }
  // New shapes go into the frame they are drawn on.
  const homeFor = (f, q) => { const t = frameUnder(f, q); return L.isRoot(t) || L.worldOf(t).every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9) ? t : svgOf(f); };

  /* ---------- Finding layers ---------- */

  function leafAt(f, q) {
    const reach = 4 / z(), spots = [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach], [reach * 0.7, reach * 0.7], [-reach * 0.7, -reach * 0.7], [reach * 0.7, -reach * 0.7], [-reach * 0.7, reach * 0.7]];
    for (const [dx, dy] of spots) {
      for (const node of f.doc.elementsFromPoint(q.x + dx, q.y + dy)) {
        const el = node.namespaceURI === L.NS ? L.layerOf(node) : null;
        if (el && !L.off(el)) return el;
      }
    }
    return null;
  }
  // Like Figma: the outermost layer first, or a neighbour of what is already selected.
  function promote(leaf) {
    const chain = L.chainOf(leaf), now = selected()?.els ?? [];
    let i = 0;
    while (i < chain.length - 1 && now.some((el) => el !== chain[i] && chain[i].contains(el))) i++;
    return chain[i];
  }
  function hit(f, p, deep = false) {
    const leaf = leafAt(f, inFrame(f, p));
    return leaf && (deep ? leaf : promote(leaf));
  }
  const boxHit = (els, q) => els.some((el) => contains(mapRuns(L.worldOf(el), rectRuns(L.boxOf(el))), q));

  /* ---------- Selection box and handles ---------- */

  function frameOf(els) { // the box being resized, in its own space, and how that sits in the frame
    return els.length === 1 ? { box: L.boxOf(els[0]), m: L.worldOf(els[0]) } : { box: L.boundsOfAll(els), m: IDENTITY };
  }
  const HANDLES = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
  function handleAt(p) {
    const s = work();
    if (!s || edit || !['select', 'scale'].includes(ctx.tool()) || s.els.some(C.hostOf) || s.els.some(L.off)) return null;
    const { box, m } = frameOf(s.els), all = mul(screen(s.f), m), spot = (k) => at(all, { x: box.x + box.w * HANDLES[k][0], y: box.y + box.h * HANDLES[k][1] });
    const d = (q) => Math.hypot(q.x - p.x, q.y - p.y), wide = box.w * z(), tall = box.h * z();
    const radius = radiusDot(s, wide, tall);
    if (radius && d(at(all, radius)) < 7) return { kind: 'radius', ...s };
    for (const dir of ['se', 'ne', 'sw', 'nw']) if (d(spot(dir)) < 7) return { kind: 'size', dir, box, m, ...s };
    const q = at(inv(all), p), k = z(), near = 5 / k;
    const inX = q.x > box.x && q.x < box.x + box.w, inY = q.y > box.y && q.y < box.y + box.h;
    if (inX && wide > 16) { if (Math.abs(q.y - box.y) < near) return { kind: 'size', dir: 'n', box, m, ...s }; if (Math.abs(q.y - box.y - box.h) < near) return { kind: 'size', dir: 's', box, m, ...s }; }
    if (inY && tall > 16) { if (Math.abs(q.x - box.x) < near) return { kind: 'size', dir: 'w', box, m, ...s }; if (Math.abs(q.x - box.x - box.w) < near) return { kind: 'size', dir: 'e', box, m, ...s }; }
    if (!(inX && inY)) for (const dir of ['se', 'ne', 'sw', 'nw']) if (d(spot(dir)) < 22) return { kind: 'rotate', dir, box, m, ...s };
    return null;
  }
  function radiusDot(s, wide, tall) {
    const [el] = s.els;
    if (s.els.length !== 1 || (L.kindOf(el) !== 'rect' && !L.isFrame(el)) || C.isSet(el) || wide < 48 || tall < 48) return null;
    const b = L.boxOf(el), r = [L.radiusOf(el)].flat()[0], inset = Math.min(Math.max(r, 12 / z()), Math.min(b.w, b.h) / 2);
    return { x: b.x + inset, y: b.y + inset };
  }
  const FACES = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 };
  function cursorFor(t) {
    if (!t) return null;
    if (t.kind === 'radius') return { kind: 'radius', angle: 0 };
    return { kind: t.kind === 'rotate' ? 'rotate' : 'resize', angle: FACES[t.dir] + angleOf(t.m) };
  }

  /* ---------- Keeping the start of a drag ---------- */

  const remember = (el) => ({ el, attrs: [...el.attributes].map((a) => [a.name, a.value]), kids: el.childNodes.length ? [...el.childNodes].map((c) => c.cloneNode(true)) : null });
  function snapshot(els) {
    const list = els.map(remember), paints = [...els[0].ownerSVGElement.querySelectorAll('[gradientUnits="userSpaceOnUse"]')].map((g) => [g, g.getAttribute('gradientTransform')]);
    return () => {
      for (const { el, attrs, kids } of list) {
        for (const a of [...el.attributes]) if (!attrs.some(([k]) => k === a.name)) el.removeAttribute(a.name);
        for (const [k, v] of attrs) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
        if (kids) el.replaceChildren(...kids.map((c) => c.cloneNode(true)));
      }
      for (const [g, v] of paints) v === null ? g.removeAttribute('gradientTransform') : g.setAttribute('gradientTransform', v);
    };
  }

  /* ---------- Snapping ---------- */

  function linesFor(f, els) {
    const near = L.layersIn(L.parentOf(els[0]) ?? svgOf(f)).filter((el) => !els.includes(el) && !L.isHidden(el)).slice(0, 200).map(L.boundsOfLayer);
    return [{ x: 0, y: 0, w: f.w, h: f.h }, ...near];
  }
  // Finds the closest line for each of some x (or y) positions.
  function snapTo(values, boxes, axis) {
    const size = axis === 'x' ? 'w' : 'h';
    let best = null;
    for (const b of boxes) for (const line of [b[axis], b[axis] + b[size] / 2, b[axis] + b[size]]) for (const v of values) { const d = line - v; if (Math.abs(d) < 5 / z() && (!best || Math.abs(d) < Math.abs(best.d) - 1e-6)) best = { d, line }; }
    return best;
  }
  function showGuides(boxes, now, x, y) {
    guides = [];
    const span = (axis, line) => {
      const size = axis === 'x' ? 'w' : 'h', cross = axis === 'x' ? 'y' : 'x', len = axis === 'x' ? 'h' : 'w';
      const on = [now, ...boxes.filter((b) => [b[axis], b[axis] + b[size] / 2, b[axis] + b[size]].some((v) => Math.abs(v - line) < 0.01))];
      const a = Math.min(...on.map((b) => b[cross])), b = Math.max(...on.map((b) => b[cross] + b[len]));
      guides.push(axis === 'x' ? [{ x: line, y: a }, { x: line, y: b }] : [{ x: a, y: line }, { x: b, y: line }]);
    };
    if (x) span('x', x.line);
    if (y) span('y', y.line);
  }

  /* ---------- Drags. Each is { drag(q, e), drop(), click() } ---------- */

  const start = (f, p, moves) => ({ kind: 'design', f, p, ...moves });

  const KEEPS = 'Layers inside an instance keep their place. Edit the main component, or detach the instance (Ctrl+Alt+B).';
  const still = (click) => ({ drag() {}, drop() { ctx.toast(KEEPS); ctx.update(); }, click });
  function moveDrag(f, els, q0, click) {
    if (els.some(C.hostOf)) return still(click);
    const svg = svgOf(f), home = L.parentOf(els[0]), free = els.every((el) => L.parentOf(el) === home) && (L.isRoot(home) || L.isFrame(home)), flows = els.some(A.inFlow);
    const back = snapshot(els), from = L.boundsOfAll(els), places = els.map((el) => [el, el.parentElement, el.nextSibling]);
    let twins = null, away = null, target = home, slot = null, boxes = linesFor(f, els); // away: puts lifted layers back to where the drag began
    const lift = () => { back(); for (const el of L.byOrder(els)) L.moveInto(el, svg, endOf(svg)); away = snapshot(els); };
    const land = () => { away(); for (const [el, holder, next] of [...places].reverse()) holder.insertBefore(el, next); back(); away = null; };
    const place = (dx, dy) => { for (const el of els) shiftBy(el, dx, dy); els.forEach(L.refreshAround); };
    return {
      copies: true,
      drag(q, e) {
        let dx = q.x - q0.x, dy = q.y - q0.y;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        if (!!e.altKey !== !!twins) {
          if (away) land(); else back();
          if (twins) { twins.forEach((t) => t.remove()); twins = null; } else twins = els.map((el) => { const t = L.cloneOf(el); el.before(t); return t; });
        }
        const now0 = free ? frameUnder(f, q, els, home) : home, lifted = free && (now0 !== home || flows);
        if (lifted && !away) lift(); else if (!lifted && away) land(); else (away ?? back)();
        if (now0 !== target) { target = now0; boxes = [L.isRoot(target) ? { x: 0, y: 0, w: f.w, h: f.h } : L.boundsOfLayer(target), ...L.layersIn(target).filter((el) => !els.includes(el) && !L.isHidden(el)).slice(0, 200).map(L.boundsOfLayer)]; }
        dx = Math.round(from.x + dx) - from.x; dy = Math.round(from.y + dy) - from.y;
        guides = []; landing = null; slot = null;
        const flowing = away && A.layoutOf(target) && !els.every(A.isAbsolute);
        if (flowing) slot = A.slotAt(target, at(inv(L.worldOf(target)), q), els);
        if (away && (target !== home || slot)) landing = { f, el: target, line: slot?.line };
        if (!e.ctrlKey && !e.metaKey && !flowing) {
          const now = { ...from, x: from.x + dx, y: from.y + dy };
          const x = e.shiftKey && !dx ? null : snapTo([now.x, now.x + now.w / 2, now.x + now.w], boxes, 'x'), y = e.shiftKey && !dy ? null : snapTo([now.y, now.y + now.h / 2, now.y + now.h], boxes, 'y');
          dx += x?.d ?? 0; dy += y?.d ?? 0;
          showGuides(boxes, { ...from, x: from.x + dx, y: from.y + dy }, x, y);
        }
        place(dx, dy);
      },
      drop() {
        if (away) for (const el of L.byOrder(els)) putInto(el, target, slot?.before, home);
        if (away && !L.isRoot(home) && home.isConnected) L.redraw(home);
        if (twins) els = els.map((el, i) => { const inSet = !!C.setOf(twins[i]) && L.parentOf(el) === C.setOf(twins[i]); if (inSet) el.setAttribute('data-name', freeVariant(el)); return C.settleCopy(el, inSet); });
        finish(f, els);
      },
      cancel: () => { if (away) land(); else back(); twins?.forEach((t) => t.remove()); finish(f, els); },
      click,
    };
  }
  function freeVariant(el) {
    const own = C.variantOf(el), [first = 'Property 1'] = Object.keys(own), taken = new Set(C.variantsOf(C.setOf(el)).filter((v) => v !== el).map(L.nameOf));
    for (let i = 2; ; i++) { const name = C.variantName({ ...own, [first]: `Variant${i}` }); if (!taken.has(name)) return name; }
  }

  function sizeDrag({ f, els, dir, box, m }, q0) {
    if (els.some(C.hostOf)) return still();
    if (ctx.tool() === 'scale') return scaleDrag({ f, els, dir, box, m }, q0);
    const texts = els.filter((el) => el.localName === 'text' && /[ew]/.test(dir));
    const back = snapshot(els), one = els.length === 1, l0 = at(inv(m), q0), boxes = linesFor(f, els), upright = Math.abs(m[1]) < 1e-6;
    return {
      drag(q, e) {
        back();
        for (const el of els) { if (/[ew]/.test(dir)) A.fixSize(el, 'w'); if (/[ns]/.test(dir)) A.fixSize(el, 'h'); if (e.shiftKey) { A.fixSize(el, 'w'); A.fixSize(el, 'h'); } }
        if (one) for (const el of texts) if (!el.hasAttribute('data-width')) el.setAttribute('data-width', round(L.boxOf(el).w));
        const l = at(inv(m), q), dx = l.x - l0.x, dy = l.y - l0.y, c = centerOf(box);
        let x1 = box.x, x2 = box.x + box.w, y1 = box.y, y2 = box.y + box.h;
        const snap = upright && !e.ctrlKey && !e.metaKey;
        let gx = null, gy = null;
        const edge = (v, axis) => { v = Math.round(v); if (!snap) return v; const s = snapTo([v], boxes, axis); if (axis === 'x') gx = s; else gy = s; return v + (s?.d ?? 0); };
        if (dir.includes('e')) x2 = edge(x2 + dx, 'x');
        if (dir.includes('w')) x1 = edge(x1 + dx, 'x');
        if (dir.includes('s')) y2 = edge(y2 + dy, 'y');
        if (dir.includes('n')) y1 = edge(y1 + dy, 'y');
        if (e.altKey) { if (dir.includes('e')) x1 = 2 * c.x - x2; if (dir.includes('w')) x2 = 2 * c.x - x1; if (dir.includes('s')) y1 = 2 * c.y - y2; if (dir.includes('n')) y2 = 2 * c.y - y1; }
        let sx = box.w > 1e-6 ? (x2 - x1) / box.w : 1, sy = box.h > 1e-6 ? (y2 - y1) / box.h : 1;
        const keep = e.altKey ? c : { x: dir.includes('w') ? box.x + box.w : dir.includes('e') ? box.x : c.x, y: dir.includes('n') ? box.y + box.h : dir.includes('s') ? box.y : c.y };
        if (e.shiftKey) {
          gx = gy = null;
          const k = dir.length === 1 ? (/[ew]/.test(dir) ? Math.abs(sx) : Math.abs(sy)) : Math.max(Math.abs(sx), Math.abs(sy));
          sx = k * (dir.length > 1 || /[ew]/.test(dir) ? Math.sign(sx) || 1 : 1); sy = k * (dir.length > 1 || /[ns]/.test(dir) ? Math.sign(sy) || 1 : 1);
        }
        const least = (s, size) => (size > 1e-6 && Math.abs(s * size) < 1 ? (s < 0 ? -1 : 1) / size : s);
        sx = least(sx, box.w); sy = least(sy, box.h);
        const s = [sx, 0, 0, sy, keep.x - sx * keep.x, keep.y - sy * keep.y];
        const stretchAll = () => {
          if (one) { const [el] = els, t = L.matrixOf(el); el.removeAttribute('transform'); L.stretch(el, s); L.setMatrix(el, t); }
          else for (const el of els) { const o = L.outerWorld(el); L.stretchChild(el, mul(inv(o), mul(s, o))); }
        };
        e.ctrlKey || e.metaKey ? A.withoutPins(stretchAll) : stretchAll(); // Ctrl leaves what is inside frames alone
        els.forEach(L.refreshAround);
        if (snap && (gx || gy)) showGuides(boxes, boxAround(cornersOf(box).map((v) => at(mul(m, s), v))), gx, gy); else guides = [];
      },
      drop: () => finish(f, els),
      cancel: () => { back(); finish(f, els); },
    };
  }

  // The Scale tool also scales strokes, text, corners and spacing.
  function scaleDrag({ f, els, dir, box, m }, q0) {
    const back = snapshot(els), l0 = at(inv(m), q0), start = structuredClone(box);
    return {
      drag(q, e) {
        back();
        const l = at(inv(m), q), c = centerOf(start), keep = e.altKey ? c : { x: dir.includes('w') ? start.x + start.w : dir.includes('e') ? start.x : c.x, y: dir.includes('n') ? start.y + start.h : dir.includes('s') ? start.y : c.y };
        const wide = dir.includes('e') ? l.x - l0.x : dir.includes('w') ? l0.x - l.x : 0, tall = dir.includes('s') ? l.y - l0.y : dir.includes('n') ? l0.y - l.y : 0, twice = e.altKey ? 2 : 1;
        const k = Math.max(0.01, Math.max(/[ew]/.test(dir) ? (start.w + wide * twice) / start.w : 0, /[ns]/.test(dir) ? (start.h + tall * twice) / start.h : 0));
        scaleAll(els, k, at(m, keep));
      },
      drop: () => finish(f, els),
      cancel: () => { back(); finish(f, els); },
    };
  }
  function scaleAll(els, k, c) {
    for (const el of els) {
      const o = L.outerWorld(el), p = at(inv(o), c), b0 = L.boundsIn(el, L.matrixOf(el));
      L.scaleLayer(el, k);
      const b = L.boundsIn(el, L.matrixOf(el));
      L.shift(el, p.x + (b0.x - p.x) * k - b.x, p.y + (b0.y - p.y) * k - b.y);
    }
    els.forEach(L.refreshAround);
  }

  function rotateDrag({ f, els, box, m }, q0) {
    if (els.some(C.hostOf)) return still();
    const back = snapshot(els), c = at(m, centerOf(box)), a0 = Math.atan2(q0.y - c.y, q0.x - c.x), base = angleOf(m);
    const spin = { by: 0 }; // for the cursor
    return {
      spin,
      drag(q, e) {
        back();
        let by = ((Math.atan2(q.y - c.y, q.x - c.x) - a0) * 180) / Math.PI;
        by = e.shiftKey ? Math.round((base + by) / 15) * 15 - base : Math.round(base + by) - base;
        spin.by = by;
        for (const el of els) { const o = L.outerWorld(el); L.setMatrix(el, mul(mul(inv(o), mul(turn(by, c), o)), L.matrixOf(el))); }
        els.forEach(L.refreshAround);
      },
      drop: () => finish(f, els),
      cancel: () => { back(); finish(f, els); },
    };
  }

  function radiusDrag({ f, els }) {
    let [el] = els;
    const b = L.boxOf(el), m = inv(L.worldOf(el));
    return { drag(q) { const l = at(m, q); el = L.setRadius(el, Math.max(0, Math.min(Math.round((l.x - b.x + l.y - b.y) / 2), Math.floor(Math.min(b.w, b.h) / 2)))); L.refreshAround(el); ctx.setSelection([ctx.refTo(f, el)]); }, drop: () => finish(f, [el]) };
  }

  // The layers that an area touches.
  function layersAt(f) {
    const all = L.layersIn(svgOf(f)).filter((el) => !L.isHidden(el) && !L.isLocked(el)).map((el) => [el, L.boundsOfLayer(el)]);
    return (b) => all.filter(([, r]) => r.x <= b.x + b.w && r.x + r.w >= b.x && r.y <= b.y + b.h && r.y + r.h >= b.y).map(([el]) => el);
  }
  function marqueeDrag(f, q0, add) {
    const now = selected(), before = add && now?.f === f ? now.els : [], touched = layersAt(f);
    return {
      drag(q) {
        const b = (marquee = { f, ...boxAround([q0, q]) });
        ctx.setSelection([...new Set([...before, ...touched(b)])].map((el) => ctx.refTo(f, el)));
      },
      drop() { marquee = null; ctx.update(); },
      click() { marquee = null; if (!add) ctx.select([{ frame: f.name, path: null }]); },
    };
  }

  /* ---------- Drawing shapes ---------- */

  function drawDrag(f, kind, q0) {
    const svg = svgOf(f), name = L.freeName(svg, LABEL[kind]), a0 = { x: Math.round(q0.x), y: Math.round(q0.y) };
    const home = homeFor(f, q0);
    let el = null;
    const set = (a, b) => { el?.remove(); el = shapeFor(f.doc, kind, a, b, name); L.addTop(home, el); if (kind === 'frame') A.completeFrame(el); if (kind === 'arrow') L.setEnd(el, 'end', 'arrow'); };
    const done = () => { ctx.setTool('select'); if (kind === 'frame') swallow(el); finish(f, [el]); };
    return {
      drag(q, e) {
        let a = a0, b = { x: Math.round(q.x), y: Math.round(q.y) };
        if (kind === 'line' || kind === 'arrow') { if (e.shiftKey) b = constrain(a, q); }
        else if (e.shiftKey) b = squared(a, b);
        if (e.altKey) a = { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
        set(a, b);
      },
      drop: done,
      click() { set(a0, kind === 'line' || kind === 'arrow' ? { x: a0.x + 100, y: a0.y } : { x: a0.x + 100, y: a0.y + 100 }); done(); },
      cancel() { el?.remove(); ctx.setTool('select'); },
    };
  }
  // A frame drawn around layers takes them in, as in Figma.
  function swallow(frame) {
    const b = L.boundsOfLayer(frame), up = L.parentOf(frame);
    if (A.layoutOf(up)) return;
    for (const el of L.layersIn(up)) { if (el === frame || L.isLocked(el) || L.isHidden(el)) continue; const o = L.boundsOfLayer(el); if (o.x >= b.x && o.y >= b.y && o.x + o.w <= b.x + b.w && o.y + o.h <= b.y + b.h) putInto(el, frame); }
  }
  function pencilDrag(f, q0) {
    const svg = homeFor(f, q0), root = svgOf(f), points = [q0], el = L.make(f.doc, 'path', { 'data-name': L.freeName(root, 'Vector'), fill: 'none', stroke: '#000000', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    return {
      drag(q) { if (!el.parentNode) L.addTop(svg, el); points.push(q); el.setAttribute('d', toD([{ closed: false, nodes: points }])); },
      drop() {
        const closes = points.length > 8 && Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y) < 8 / z();
        const nodes = fitCurve(closes ? [...points.slice(0, -1), points[0]] : points, 2 / z() + 0.5), run = { closed: false, nodes };
        if (closes && nodes.length > 2) { const last = nodes.pop(); Object.assign(nodes[0], { ix: last.ix, iy: last.iy }); run.closed = true; }
        L.setRuns(el, [run]);
        finish(f, [el]); // the pencil stays on, as in Figma
      },
      click() {}, cancel() { el.remove(); },
    };
  }

  /* ---------- Text ---------- */

  function textDrag(f, q0) {
    const svg = homeFor(f, q0), attrs = { fill: '#000000', 'font-family': 'system-ui, sans-serif', 'font-size': 24, style: 'white-space: pre;' };
    const begin = (more) => { const el = L.make(f.doc, 'text', { ...attrs, ...more }); L.addTop(svg, el); ctx.setTool('select'); pick(f, [el]); editText(f, el); };
    return {
      drag(q) { marquee = { f, ...boxAround([q0, q]) }; },
      drop() { const b = marquee; marquee = null; begin(b.w > 12 ? { x: round(b.x, 1), y: round(b.y + 24, 1), 'data-width': round(b.w, 1) } : { x: round(q0.x, 1), y: round(q0.y + 8, 1) }); },
      click() { marquee = null; begin({ x: round(q0.x, 1), y: round(q0.y + 8, 1) }); },
    };
  }

  // A text layer has one look for all its letters, so the shortcuts change the whole layer.
  function applyKey(texts, key) {
    if (key.kind === 'align') { const to = { left: 'start', center: 'middle', right: 'end' }[key.to]; texts.forEach((el) => L.setAnchor(el, to)); return; }
    const looks = texts.map((el) => { const { fontWeight, fontStyle, fontSize, textDecorationLine } = el.ownerDocument.defaultView.getComputedStyle(el); return { fontWeight, fontStyle, fontSize, textDecorationLine }; }), change = textChange(key, looks);
    texts.forEach((el, i) => L.restyleText(el, () => {
      for (const [prop, value] of Object.entries(change(looks[i]))) L.setPaint(el, prop === 'text-decoration-line' ? 'text-decoration' : prop, ['400', 'normal', 'none'].includes(value) ? null : prop === 'font-size' ? Number.parseFloat(value) : value);
    }));
  }
  function restyleTexts(key) {
    const { f, els } = selected(), all = (el) => (el.localName === 'text' ? [el] : L.isGroup(el) && !L.booleanOf(el) ? L.layersIn(el).flatMap(all) : []), texts = els.flatMap(all).filter((el) => !L.isLocked(el));
    if (!texts.length) return false;
    applyKey(texts, key);
    finish(f, els);
    return true;
  }

  // Typing happens in a real text box laid exactly over the drawn text.
  function editText(f, el) {
    const whole = L.textOf(el), box = f.doc.createElement('div'), field = f.doc.createElement('div');
    const place = () => {
      const text = L.textOf(el);
      if (!text) L.setText(el, 'x'); // to measure
      const s = f.doc.defaultView.getComputedStyle(el), size = Number.parseFloat(s.fontSize), line = size * L.lineHeightOf(el);
      let up = size * 0.93, tall = size * 1.2;
      try { const b = el.getBBox(), lines = el.querySelectorAll(':scope > tspan').length; up = Number(el.getAttribute('y') ?? 0) - b.y; tall = b.height - (lines - 1) * line; } catch { /* use the usual proportions */ }
      const k = { middle: 0.5, end: 1 }[el.getAttribute('text-anchor')] ?? 0, wide = el.getAttribute('data-width'), m = L.worldOf(el);
      box.setAttribute('style', `position: absolute; left: 0; top: 0; transform-origin: 0 0; transform: matrix(${m.join(',')});`);
      Object.assign(field.style, {
        position: 'absolute', left: `${Number(el.getAttribute('x') ?? 0)}px`, top: `${Number(el.getAttribute('y') ?? 0) - up - (line - tall) / 2}px`, transform: `translateX(${-k * 100}%)`,
        width: wide ? `${wide}px` : 'max-content', minWidth: '1px', whiteSpace: wide ? 'pre-wrap' : 'pre', outline: 'none', textAlign: ['left', 'center', 'right'][k * 2],
        color: /^url/.test(s.fill) || s.fill === 'none' ? '#000' : s.fill, lineHeight: `${line}px`,
        fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, fontStyle: s.fontStyle, letterSpacing: s.letterSpacing, textTransform: s.textTransform, textDecorationLine: s.textDecorationLine,
      });
      if (!text) L.setText(el, '');
    };
    place();
    field.setAttribute('contenteditable', 'plaintext-only');
    field.textContent = whole;
    box.append(field);
    f.doc.body.append(box);
    const seen = el.getAttribute('visibility'), typed = () => field.innerText.replace(/\n$/, '');
    el.setAttribute('visibility', 'hidden');
    ctx.beginEdit(f, field, () => {
      const text = typed();
      box.remove();
      seen === null ? el.removeAttribute('visibility') : el.setAttribute('visibility', seen);
      if (!text.trim()) { if (C.hostOf(el)) { L.setText(el, whole); return finish(f, [el]); } el.remove(); return finish(f, []); }
      if (text !== L.textOf(el)) L.setText(el, text);
      finish(f, [el]);
    }, (key) => {
      const text = typed(), empty = !text.trim();
      if (empty || text !== L.textOf(el)) L.setText(el, empty ? 'x' : text);
      applyKey([el], key);
      if (empty) L.setText(el, '');
      place();
    });
  }

  /* ---------- Editing points ---------- */

  function editing() {
    if (!edit) return null;
    const f = ctx.frames.get(edit.frame), el = svgOf(f) && ctx.elementOf({ frame: edit.frame, path: edit.path });
    if (!el || !L.isLayer(el) || L.isGroup(el) || ['text', 'image'].includes(el.localName) || C.hostOf(el)) { edit = pen = null; return null; }
    const runs = L.sourceRuns(el);
    for (const key of [...edit.points]) { const [r, i] = key.split('.'); if (!runs[r]?.nodes[i]) edit.points.delete(key); }
    if (pen !== null && (!runs[pen] || runs[pen].closed)) pen = null;
    return { f, el, runs, points: edit.points, m: L.worldOf(el) };
  }
  function startPoints(f, el) {
    if (L.isGroup(el) || ['text', 'image'].includes(el.localName)) return;
    if (C.hostOf(el)) return ctx.toast(KEEPS);
    pick(f, [el]);
    edit = { frame: f.name, path: ctx.refTo(f, el).path, points: new Set() };
    ctx.update();
  }
  function endPen() {
    const s = editing(), run = s && pen !== null ? s.runs[pen] : null;
    pen = null; ghost = null;
    if (!run || run.nodes.length > 1) return;
    s.runs.splice(s.runs.indexOf(run), 1); // a single point draws nothing
    if (s.runs.length) { write(s, s.runs); save(s.f); } else { s.el.remove(); edit = null; finish(s.f, []); }
  }
  function stopPoints() {
    endPen();
    edit = null;
    if (['pen', 'bend', 'cut'].includes(ctx.tool())) ctx.setTool('select');
    ctx.update();
  }
  function write(s, runs) { // the layer becomes a plain vector on its first real change
    s.el = L.asVector(s.el);
    L.setRuns(s.el, runs);
    L.refreshAround(s.el);
  }
  function save(f) {
    const s = editing();
    guides = [];
    store(f, s ? [s.el] : [], () => { if (s) ctx.setSelection([ctx.refTo(f, s.el)]); });
    ctx.update();
  }

  const key = (r, i) => `${r}.${i}`;
  function pointAt(s, p) { // what is under the pointer while editing points
    const m = mul(screen(s.f), s.m), d = (x, y) => { const q = at(m, { x, y }); return Math.hypot(q.x - p.x, q.y - p.y); };
    for (const k of s.points) {
      const [r, i] = k.split('.').map(Number), node = s.runs[r].nodes[i];
      if (hasOut(node) && d(node.ox, node.oy) < 6) return { kind: 'handle', r, i, side: 'o' };
      if (hasIn(node) && d(node.ix, node.iy) < 6) return { kind: 'handle', r, i, side: 'i' };
    }
    let best = null;
    s.runs.forEach((run, r) => run.nodes.forEach((node, i) => { const far = d(node.x, node.y); if (far < 7 && (!best || far <= best.far)) best = { kind: 'node', r, i, far }; }));
    if (best) return best;
    s.runs.forEach((run, r) => sidesOf(run).forEach((side) => { const near = nearestOn(p, { p: side.p.map((q) => at(m, q)) }); if (near.d < 6 && (!best || near.d < best.far)) best = { kind: 'side', r, i: side.i, t: near.t, far: near.d }; }));
    return best;
  }

  const setHandle = (node, side, p) => { node[`${side}x`] = p.x; node[`${side}y`] = p.y; };
  const dropHandle = (node, side) => { delete node[`${side}x`]; delete node[`${side}y`]; };
  const clone = (runs) => structuredClone(runs);
  const grid = () => (z() >= 4 ? 4 : 1);
  function smooth(run, i) {
    const n = run.nodes, node = n[i], a = n[i - 1] ?? (run.closed ? n.at(-1) : null), b = n[i + 1] ?? (run.closed ? n[0] : null);
    const from = a ?? node, to = b ?? node, l = Math.hypot(to.x - from.x, to.y - from.y) || 1, u = { x: (to.x - from.x) / l, y: (to.y - from.y) / l };
    const la = a ? Math.hypot(a.x - node.x, a.y - node.y) / 3 : 0, lb = b ? Math.hypot(b.x - node.x, b.y - node.y) / 3 : 0;
    if (a) setHandle(node, 'i', { x: node.x - u.x * la, y: node.y - u.y * la });
    if (b) setHandle(node, 'o', { x: node.x + u.x * lb, y: node.y + u.y * lb });
  }
  const corner = (node) => { dropHandle(node, 'i'); dropHandle(node, 'o'); };

  function moveNodes(s, q0, main) {
    const from = clone(s.runs), l0 = at(inv(s.m), q0), keys = new Set(s.points), m = s.m;
    // A branch starts on a point of another path and moves with it. Two loose ends, as after a cut, stay apart.
    const loose = (r, i) => !from[r].closed && (i === 0 || i === from[r].nodes.length - 1);
    const spots = [...keys].map((k) => { const [r, i] = k.split('.').map(Number); return { ...from[r].nodes[i], loose: loose(r, i) }; });
    from.forEach((run, r) => run.nodes.forEach((node, i) => { if (spots.some((o) => Math.hypot(o.x - node.x, o.y - node.y) < 0.01 && !(o.loose && loose(r, i)))) keys.add(key(r, i)); }));
    const others = from.flatMap((run, r) => run.nodes.filter((_, i) => !keys.has(key(r, i))));
    return {
      drag(q, e) {
        const l = at(inv(m), q);
        let dx = l.x - l0.x, dy = l.y - l0.y;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        guides = [];
        if (main) {
          const g = grid();
          dx = Math.round((main.x + dx) * g) / g - main.x; dy = Math.round((main.y + dy) * g) / g - main.y;
          if (e.shiftKey) Math.abs(l.x - l0.x) > Math.abs(l.y - l0.y) ? (dy = 0) : (dx = 0);
          if (!e.ctrlKey && !e.metaKey) {
            for (const axis of ['x', 'y']) {
              const now = main[axis] + (axis === 'x' ? dx : dy), near = others.reduce((a, o) => (Math.abs(o[axis] - now) < Math.abs((a?.[axis] ?? Infinity) - now) ? o : a), null);
              if (!near || Math.abs(near[axis] - now) > 5 / z() || (e.shiftKey && !(axis === 'x' ? dx : dy))) continue;
              if (axis === 'x') dx += near.x - now; else dy += near.y - now;
              guides.push([near, axis]);
            }
            guides = guides.map(([o, axis]) => [at(m, o), at(m, axis === 'x' ? { x: o.x, y: main.y + dy } : { x: main.x + dx, y: o.y })]);
          }
        }
        const runs = clone(from);
        for (const k of keys) {
          const [r, i] = k.split('.'), node = runs[r].nodes[i];
          node.x += dx; node.y += dy;
          for (const side of ['i', 'o']) if (node[`${side}x`] !== undefined) { node[`${side}x`] += dx; node[`${side}y`] += dy; }
        }
        write(s, runs);
      },
      drop: () => save(s.f),
      cancel: () => { write(s, from); save(s.f); },
    };
  }
  // Drags one handle. fresh: the pointer pulls new, mirrored handles out of the point.
  function handleDrag(s, r, i, side, fresh = false) {
    const from = clone(s.runs), m = s.m, mode = fresh ? 2 : mirrorOf(from[r].nodes[i]);
    return {
      drag(q, e) {
        const runs = clone(from), node = runs[r].nodes[i], other = side === 'o' ? 'i' : 'o';
        let l = at(inv(m), q);
        if (e.shiftKey) l = constrain(node, l);
        setHandle(node, side, l);
        const len = Math.hypot(l.x - node.x, l.y - node.y) || 1, was = node[`${other}x`] === undefined ? null : Math.hypot(node[`${other}x`] - node.x, node[`${other}y`] - node.y);
        const reach = mode === 2 ? len : was;
        const edge = !runs[r].closed && (other === 'i' ? i === 0 : i === runs[r].nodes.length - 1);
        if (mode && !e.altKey && !(edge && !fresh) && reach) setHandle(node, other, { x: node.x - ((l.x - node.x) * reach) / len, y: node.y - ((l.y - node.y) * reach) / len });
        write(s, runs);
      },
      drop: () => save(s.f),
      cancel: () => { write(s, from); save(s.f); },
    };
  }
  function bendSide(s, t) {
    const from = clone(s.runs), m = s.m, at0 = Math.min(0.85, Math.max(0.15, t.t));
    const side = sidesOf(from[t.r]).find((x) => x.i === t.i), u = 1 - at0, k = 1 / (3 * u * at0 * (u * u + at0 * at0));
    let l0 = null;
    return {
      drag(q) {
        const l = at(inv(m), q);
        l0 ??= l;
        const runs = clone(from), a = runs[t.r].nodes[side.i], b = runs[t.r].nodes[side.j], dx = (l.x - l0.x) * k, dy = (l.y - l0.y) * k;
        const third = (p, o) => ({ x: p.x + (o.x - p.x) / 3, y: p.y + (o.y - p.y) / 3 });
        const c1 = side.line ? third(a, b) : side.p[1], c2 = side.line ? third(b, a) : side.p[2];
        setHandle(a, 'o', { x: c1.x + dx * u, y: c1.y + dy * u });
        setHandle(b, 'i', { x: c2.x + dx * at0, y: c2.y + dy * at0 });
        write(s, runs);
      },
      drop: () => save(s.f),
      cancel: () => { write(s, from); save(s.f); },
    };
  }
  function cutAt(runs, r, i) {
    const run = runs[r], n = run.nodes, node = n[i], first = { ...node }, last = { ...node };
    dropHandle(first, 'i'); dropHandle(last, 'o');
    if (run.closed) runs[r] = { closed: false, nodes: [first, ...n.slice(i + 1), ...n.slice(0, i), last] };
    else if (i > 0 && i < n.length - 1) runs.splice(r, 1, { closed: false, nodes: [...n.slice(0, i), last] }, { closed: false, nodes: [first, ...n.slice(i + 1)] });
    else return false;
    return true;
  }

  function pointsDown(e, p, s) {
    const q = inFrame(s.f, p), t = pointAt(s, p), tool = ctx.tool(), bend = tool === 'bend' || (tool === 'select' && (e.ctrlKey || e.metaKey)), { runs, points } = s;
    const only = (...keys) => { points.clear(); keys.forEach((k) => points.add(k)); ctx.update(); };
    if (tool === 'cut') {
      if (!t || t.kind === 'handle') return start(s.f, p, { drag() {}, drop() {}, click() {} });
      const i = t.kind === 'side' ? insertPoint(runs[t.r], sidesOf(runs[t.r]).findIndex((x) => x.i === t.i), t.t) : t.i;
      points.clear();
      const done = () => { if (cutAt(runs, t.r, i)) { write(s, runs); save(s.f); ctx.toast('Cut here. Drag the ends apart with the Move tool (V).'); } };
      return start(s.f, p, { drag() {}, drop: done, click: done });
    }
    if (t?.kind === 'handle') return start(s.f, p, handleDrag(s, t.r, t.i, t.side));
    if (t?.kind === 'node') {
      const k = key(t.r, t.i);
      if (bend) {
        only(k);
        return start(s.f, p, { ...handleDrag(s, t.r, t.i, 'o', true), click() { const node = runs[t.r].nodes[t.i]; hasIn(node) || hasOut(node) ? corner(node) : smooth(runs[t.r], t.i); write(s, runs); save(s.f); } });
      }
      if (e.shiftKey) { points.has(k) ? points.delete(k) : points.add(k); ctx.update(); return start(s.f, p, { drag() {}, drop() {}, click() {} }); }
      const alone = points.has(k);
      if (!alone) only(k);
      return start(s.f, p, { ...moveNodes(s, q, runs[t.r].nodes[t.i]), click: () => only(k) });
    }
    if (t?.kind === 'side') {
      if (bend) return start(s.f, p, { ...bendSide(s, t), click() {} });
      const j = (t.i + 1) % runs[t.r].nodes.length, both = [key(t.r, t.i), key(t.r, j)];
      if (e.shiftKey) both.forEach((k) => points.add(k)); else if (!both.every((k) => points.has(k))) only(...both);
      ctx.update();
      return start(s.f, p, { ...moveNodes(s, q, runs[t.r].nodes[t.i]), click() {} });
    }
    // Empty space: select points with a box.
    const before = e.shiftKey ? [...points] : [];
    if (!e.shiftKey) only();
    return start(s.f, p, {
      drag(now) {
        const b = (marquee = { f: s.f, ...boxAround([q, now]) });
        points.clear();
        before.forEach((k) => points.add(k));
        runs.forEach((run, r) => run.nodes.forEach((node, i) => { const o = at(s.m, node); if (o.x >= b.x && o.x <= b.x + b.w && o.y >= b.y && o.y <= b.y + b.h) points.add(key(r, i)); }));
      },
      drop() { marquee = null; ctx.update(); }, click() { marquee = null; },
    });
  }

  function penDown(e, p, f) {
    let s = editing();
    if (s && s.f !== f) { stopPoints(); ctx.setTool('pen'); s = null; }
    const q = inFrame(f, p);
    if (!s) {
      const svg = svgOf(f), el = L.make(f.doc, 'path', { 'data-name': L.freeName(svg, 'Vector'), d: '', fill: 'none', stroke: '#000000', 'stroke-width': 1 });
      L.addTop(homeFor(f, q), el);
      edit = { frame: f.name, path: ctx.refTo(f, el).path, points: new Set() };
      pen = null;
      s = { f, el, runs: [], points: edit.points, m: IDENTITY };
    }
    const { runs, points } = s, t = pointAt({ ...s, points: new Set() }, p), g = grid();
    const end = (r, i) => !runs[r].closed && (i === 0 || i === runs[r].nodes.length - 1);
    const only = (r, i) => { points.clear(); points.add(key(r, i)); };
    const keep = { drop: () => save(f), click: () => save(f) };
    const pull = (r, i, side) => { write(s, runs); return start(f, p, { ...handleDrag(s, r, i, side, true), ...keep }); };
    const place = () => { let l = at(inv(s.m), q); const last = pen !== null ? runs[pen].nodes.at(-1) : null; if (e.shiftKey && last) l = constrain(last, l); return { x: Math.round(l.x * g) / g, y: Math.round(l.y * g) / g }; };

    if (pen === null) {
      if (t?.kind === 'node' && end(t.r, t.i)) { // carry on from this end
        if (t.i === 0 && runs[t.r].nodes.length > 1) reverseRun(runs[t.r]);
        pen = t.r;
        only(t.r, runs[t.r].nodes.length - 1);
        write(s, runs);
        return start(f, p, { drag() {}, ...keep });
      }
      if (t?.kind === 'side') {
        const i = insertPoint(runs[t.r], sidesOf(runs[t.r]).findIndex((x) => x.i === t.i), t.t);
        only(t.r, i);
        write(s, runs);
        return start(f, p, { drag() {}, ...keep });
      }
      const from = t?.kind === 'node' ? runs[t.r].nodes[t.i] : place(); // from a middle point this starts a branch
      runs.push({ closed: false, nodes: [{ x: from.x, y: from.y }] });
      pen = runs.length - 1;
      only(pen, 0);
      return pull(pen, 0, 'o');
    }

    const run = runs[pen], last = run.nodes.length - 1;
    if (t?.kind === 'node' && t.r === pen && t.i === last) { // a second click on the last point makes its next side straight
      dropHandle(run.nodes[last], 'o');
      write(s, runs);
      return start(f, p, { drag() {}, ...keep });
    }
    if (t?.kind === 'node' && t.r === pen && t.i === 0 && last > 0) {
      run.closed = true;
      only(pen, 0);
      const r = pen;
      pen = null;
      write(s, runs);
      const from = clone(runs), m = s.m;
      return start(f, p, { drag(now) { const next = clone(from), node = next[r].nodes[0], l = at(inv(m), now); setHandle(node, 'i', { x: 2 * node.x - l.x, y: 2 * node.y - l.y }); write(s, next); }, ...keep });
    }
    if (t?.kind === 'node' && t.r !== pen && end(t.r, t.i)) { // join two paths
      const other = runs[t.r];
      if (t.i !== 0) reverseRun(other);
      run.nodes.push(...other.nodes);
      runs.splice(t.r, 1);
      pen = null;
      const r = runs.indexOf(run);
      only(r, last + 1);
      write(s, runs);
      return start(f, p, { drag() {}, ...keep });
    }
    const spot = t?.kind === 'node' ? { x: runs[t.r].nodes[t.i].x, y: runs[t.r].nodes[t.i].y } : place();
    run.nodes.push(spot);
    only(pen, last + 1);
    return pull(pen, last + 1, 'o');
  }

  // Changes the selected points. fn may change the runs in place or return new ones.
  function changePoints(fn) {
    const s = editing();
    if (!s) return;
    const runs = fn(s.runs, [...s.points].map((k) => k.split('.').map(Number))) ?? s.runs;
    if (!runs.length) { edit = pen = null; const { f, el } = s; el.remove(); return finish(f, []); }
    write(s, runs);
    save(s.f);
  }
  function deletePoints(heal) {
    const s = editing();
    if (!s?.points.size) return;
    const gone = new Set(s.points);
    s.points.clear();
    pen = null;
    changePoints((runs) => runs.flatMap((run, r) => {
      const dead = run.nodes.map((_, i) => gone.has(key(r, i)));
      if (!dead.some(Boolean)) return [run];
      if (heal) { const nodes = run.nodes.filter((_, i) => !dead[i]); return nodes.length > 1 ? [{ closed: run.closed && nodes.length > 1, nodes }] : []; }
      const from = run.closed ? dead.indexOf(true) : 0, order = run.nodes.map((_, i) => (i + from) % run.nodes.length), out = [[]];
      for (const i of order) if (dead[i]) out.push([]); else out.at(-1).push(run.nodes[i]);
      return out.filter((n) => n.length > 1).map((nodes) => { dropHandle(nodes[0], 'i'); dropHandle(nodes.at(-1), 'o'); return { closed: false, nodes }; });
    }));
  }
  function joinPoints() {
    const s = editing(), ends = s ? [...s.points].map((k) => k.split('.').map(Number)).filter(([r, i]) => !s.runs[r].closed && (i === 0 || i === s.runs[r].nodes.length - 1)) : [];
    if (ends.length !== 2) return ctx.toast('Select two open ends to join them');
    const [[a, i], [b, j]] = ends;
    s.points.clear();
    changePoints((runs) => {
      if (a === b) { runs[a].closed = true; return runs; }
      if (i === 0) reverseRun(runs[a]);
      if (j !== 0) reverseRun(runs[b]);
      runs[a].nodes.push(...runs[b].nodes);
      runs.splice(b, 1);
      return runs;
    });
  }
  const setMirror = (mode) => changePoints((runs, keys) => {
    for (const [r, i] of keys) {
      const node = runs[r].nodes[i];
      if (mode === 'corner') { corner(node); continue; }
      if (!hasIn(node) && !hasOut(node)) smooth(runs[r], i);
      if (!hasIn(node) || !hasOut(node)) { const side = hasIn(node) ? 'o' : 'i', o = hasIn(node) ? 'i' : 'o'; setHandle(node, side, { x: 2 * node.x - node[`${o}x`], y: 2 * node.y - node[`${o}y`] }); }
      if (mode === 0) { if (mirrorOf(node)) node.ox += 0.02 * (Math.abs(node.oy - node.y) + 1); continue; } // just enough to come apart
      const a = { x: node.ox - node.x, y: node.oy - node.y }, len = Math.hypot(a.x, a.y) || 1, reach = mode === 2 ? len : Math.hypot(node.ix - node.x, node.iy - node.y);
      setHandle(node, 'i', { x: node.x - (a.x / len) * reach, y: node.y - (a.y / len) * reach });
    }
  });

  /* ---------- Pointer ---------- */

  // Returns a drag, true when the press was dealt with, or null to let the canvas handle it.
  function down(e, p) {
    const f = frameAt(p), s = editing();
    let tool = ctx.tool();
    if ((tool === 'design' || tool === 'frame') && svgOf(f)) { if (s) stopPoints(); return start(f, p, drawDrag(f, 'frame', inFrame(f, p))); }
    if (DRAWS.has(tool) && !(s && tool === 'select')) {
      if (!svgOf(f)) return null; // app/design/loose.js draws outside Design frames
      const q = inFrame(f, p);
      if (tool === 'pen') return penDown(e, p, f);
      if (s) stopPoints();
      return start(f, p, tool === 'pencil' ? pencilDrag(f, q) : tool === 'text' ? textDrag(f, q) : drawDrag(f, tool, q));
    }
    if (s) return pointsDown(e, p, s);
    if (tool === 'scale') tool = 'select';
    if (tool !== 'select') return ONLY_DESIGN.has(tool) ? (ctx.toast('Double-click a shape first, then bend or cut its path'), ctx.setTool('select'), true) : null;

    const handle = handleAt(p);
    if (handle && !(handle.kind === 'rotate' && e.shiftKey && hit(f, p))) { // Shift+click on a neighbour adds it
      const q = inFrame(handle.f, p); return start(handle.f, p, handle.kind === 'size' ? sizeDrag(handle, q) : handle.kind === 'rotate' ? rotateDrag(handle, q) : radiusDrag(handle, q));
    }
    if (!svgOf(f)) return null;
    const q = inFrame(f, p), sel = selected(), now = sel?.f === f ? sel.els : [], el = hit(f, p, e.ctrlKey || e.metaKey);
    // Shapes inside a boolean or a mask are not drawn themselves, so a press in their box counts as theirs.
    const within = el && now.length && now.every((o) => o !== el && el.contains(o));
    if ((!el || within) && now.length && !e.shiftKey && !now.some(L.off) && boxHit(now, q)) return start(f, p, moveDrag(f, outermost(now), q, () => (within ? pick(f, [el]) : ctx.select([{ frame: f.name, path: null }]))));
    if (!el) {
      if (!L.layersIn(svgOf(f)).length) return null; // an empty frame is dragged itself, others by their name
      return start(f, p, marqueeDrag(f, q, e.shiftKey));
    }
    if (e.shiftKey) { pick(f, now.includes(el) ? now.filter((o) => o !== el) : [...now.filter((o) => !o.contains(el) && !el.contains(o)), el]); return start(f, p, { drag() {}, drop() {}, click() {} }); }
    const held = now.includes(el) || now.some((o) => o.contains(el));
    if (!held) pick(f, [el]);
    const moving = outermost(held ? now : [el]);
    return start(f, p, moveDrag(f, moving, q, () => { if (now.length > 1 && held) pick(f, [el]); }));
  }
  function move(d, e, p) { alt = e.altKey; d.drag(inFrame(d.f, p), e, p); ctx.draw(); }
  function up(d, e, cancelled) {
    marquee = d.moved ? marquee : null;
    if (cancelled && d.cancel) d.cancel(); else d.moved ? d.drop?.() : d.click?.();
    marquee = null; guides = []; landing = null;
    ctx.draw();
  }
  // While nothing is pressed. Returns what is under the pointer, or undefined when it is not in a Design frame.
  function hover(e, p) {
    alt = e.altKey;
    const f = frameAt(p), s = editing(), tool = ctx.tool();
    ghost = pen !== null && s && f === s.f ? inFrame(f, p) : null;
    if (ghost) ctx.draw();
    if (s) {
      const t = tool === 'hand' ? null : pointAt(s, p);
      ctx.cursor({ kind: tool === 'hand' ? 'hand' : tool === 'pen' ? 'pen' : !t ? 'arrow' : tool === 'cut' ? 'cross' : t.kind === 'side' ? 'move' : 'point' });
      return null;
    }
    ctx.cursor(tool === 'select' || tool === 'scale' ? cursorFor(handleAt(p)) : null);
    if (!svgOf(f)) return undefined;
    if (tool !== 'select' && tool !== 'scale') return null;
    const el = hit(f, p, e.ctrlKey || e.metaKey);
    return el ? ctx.refTo(f, el) : null;
  }
  function dblclick(p) {
    const s = editing(), f = frameAt(p);
    if (s) {
      if (ctx.tool() === 'pen') return true;
      const t = pointAt(s, p);
      if (!t) stopPoints();
      else if (t.kind === 'side') { const i = insertPoint(s.runs[t.r], sidesOf(s.runs[t.r]).findIndex((x) => x.i === t.i), t.t); s.points.clear(); s.points.add(key(t.r, i)); write(s, s.runs); save(s.f); }
      return true;
    }
    if (!svgOf(f)) return false;
    if (ctx.tool() !== 'select') return true;
    const q = inFrame(f, p), now = selected()?.els ?? [];
    let leaf = leafAt(f, q);
    const [one] = now;
    if (now.length === 1 && L.booleanOf(one)) { // the shapes inside are not drawn, so look them up
      const inner = L.layersIn(one).reverse().find((c) => contains(mapRuns(L.worldOf(c), L.runsOf(c)), q, L.evenOdd(c)));
      if (inner) { pick(f, [inner]); return true; }
    }
    if (!leaf && now.length === 1) leaf = one;
    if (!leaf) return true;
    const chain = L.chainOf(leaf), i = now.length === 1 ? chain.indexOf(one) : -1;
    if (i < 0) { if (now.length === 1 && L.parentOf(one) && L.booleanOf(L.parentOf(one))) enter(f, one); else pick(f, [promote(leaf)]); return true; }
    if (i < chain.length - 1) pick(f, [chain[i + 1]]); else enter(f, one);
    return true;
  }
  function enter(f, el) {
    if (L.off(el)) return;
    if (el.localName === 'text') return editText(f, el);
    if (L.isGroup(el)) { const kids = L.layersIn(el); if (kids.length) pick(f, kids); return; }
    if (el.localName !== 'image') startPoints(f, el);
  }

  /* ---------- What is drawn over the canvas ---------- */

  function outline(el, f) {
    const m = mul(screen(f), L.worldOf(el));
    return toD(mapRuns(m, L.runsOf(el)));
  }
  const poly = (points, extra) => `<polygon points="${points.map((p) => `${p.x},${p.y}`).join(' ')}" ${extra}/>`;
  function overlay(hover) {
    const parts = [], tags = [], s = editing(), sel = selected(), mine = (el) => C.isComponent(el) || C.isInstance(el) || C.isSet(el) || !!C.hostOf(el);
    const hoverEl = hover?.path ? ctx.elementOf(hover) : null, tone = !s && ((sel?.els.length && sel.els.every(mine)) || (!sel && hoverEl && L.isLayer(hoverEl) && mine(hoverEl))) ? '#9747ff' : '#0d99ff', blue = `fill="none" stroke="${tone}"`;
    const line = (a, b, extra) => parts.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ${extra}/>`);
    if (hover?.path && !s) {
      const f = ctx.frames.get(hover.frame), el = svgOf(f) && ctx.elementOf(hover);
      if (el && L.isLayer(el) && !sel?.els.includes(el)) {
        parts.push(L.isGroup(el) && !L.booleanOf(el) ? poly(cornersOf(L.boxOf(el)).map((p) => at(mul(screen(f), L.worldOf(el)), p)), `${blue} stroke-width="1.500"`) : `<path d="${outline(el, f)}" ${blue} stroke-width="1.500"/>`);
        if (alt && sel?.f === f) distances(L.boundsOfAll(sel.els), sel.els.some((o) => el.contains(o)) ? L.boundsOfLayer(el) : L.boundsOfLayer(el), f);
      }
    } else if (alt && sel && !s && measuring) distances(L.boundsOfAll(sel.els), { x: 0, y: 0, w: sel.f.w, h: sel.f.h }, sel.f);
    function distances(a, b, f) {
      const m = screen(f), red = 'stroke="#f24822"';
      const label = (p, q, value) => { if (value < 0.5) return; const [x, y] = [at(m, p), at(m, q)]; line(x, y, red); tags.push({ x: (x.x + y.x) / 2, y: (x.y + y.y) / 2, text: String(round(value, 10)), red: true }); };
      const cx = a.x + a.w / 2, cy = a.y + a.h / 2, inside = a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
      if (inside) { label({ x: b.x, y: cy }, { x: a.x, y: cy }, a.x - b.x); label({ x: a.x + a.w, y: cy }, { x: b.x + b.w, y: cy }, b.x + b.w - a.x - a.w); label({ x: cx, y: b.y }, { x: cx, y: a.y }, a.y - b.y); label({ x: cx, y: a.y + a.h }, { x: cx, y: b.y + b.h }, b.y + b.h - a.y - a.h); return; }
      if (b.x >= a.x + a.w) label({ x: a.x + a.w, y: cy }, { x: b.x, y: cy }, b.x - a.x - a.w); else if (b.x + b.w <= a.x) label({ x: b.x + b.w, y: cy }, { x: a.x, y: cy }, a.x - b.x - b.w);
      if (b.y >= a.y + a.h) label({ x: cx, y: a.y + a.h }, { x: cx, y: b.y }, b.y - a.y - a.h); else if (b.y + b.h <= a.y) label({ x: cx, y: b.y + b.h }, { x: cx, y: a.y }, a.y - b.y - b.h);
    }

    if (s) {
      const m = mul(screen(s.f), s.m), show = mapRuns(m, s.runs);
      parts.push(`<path d="${toD(show)}" ${blue} stroke-width="1"/>`);
      if (pen !== null && ghost && show[pen]) {
        const a = show[pen].nodes.at(-1), g = at(screen(s.f), ghost), first = show[pen].nodes[0];
        parts.push(`<path d="${toD([{ closed: false, nodes: [{ x: a.x, y: a.y, ...(hasOut(a) ? { ox: a.ox, oy: a.oy } : {}) }, g] }])}" ${blue} stroke-width="1" opacity=".7"/>`);
        if (show[pen].nodes.length > 1 && Math.hypot(first.x - g.x, first.y - g.y) < 7) parts.push(`<circle cx="${first.x}" cy="${first.y}" r="7" ${blue} stroke-width="1.500"/>`);
      }
      show.forEach((run, r) => run.nodes.forEach((n, i) => {
        if (!s.points.has(key(r, i))) return;
        for (const side of ['i', 'o']) if (n[`${side}x`] !== undefined) { const x = n[`${side}x`], y = n[`${side}y`]; line(n, { x, y }, 'stroke="#0d99ff"'); parts.push(`<rect x="${x - 3}" y="${y - 3}" width="6" height="6" transform="rotate(45 ${x} ${y})" fill="#fff" stroke="#0d99ff"/>`); }
      }));
      show.forEach((run, r) => run.nodes.forEach((n, i) => { const on = s.points.has(key(r, i)); parts.push(`<circle cx="${n.x}" cy="${n.y}" r="${on ? 4.5 : 3.5}" fill="${on ? '#0d99ff' : '#fff'}" stroke="${on ? '#fff' : '#0d99ff'}" stroke-width="1.500"/>`); }));
    } else if (sel) {
      const { f } = sel, els = outermost(sel.els), { box, m } = frameOf(els), all = mul(screen(f), m), corners = cornersOf(box).map((p) => at(all, p));
      if (els.length > 1) for (const el of els) parts.push(poly(cornersOf(L.boxOf(el)).map((p) => at(mul(screen(f), L.worldOf(el)), p)), `${blue} stroke-width="1"`));
      parts.push(poly(corners, `${blue} stroke-width="1.500"`));
      if (!els.some(L.off) && !els.some(C.hostOf)) {
        const deg = angleOf(m), size = box.w * z() < 14 && box.h * z() < 14 ? 5 : 7;
        for (const p of corners) parts.push(`<rect x="${p.x - size / 2}" y="${p.y - size / 2}" width="${size}" height="${size}" transform="rotate(${deg} ${p.x} ${p.y})" fill="#fff" stroke="${tone}" stroke-width="1.200"/>`);
        const dot = radiusDot({ f, els }, box.w * z(), box.h * z());
        if (dot) { const p = at(all, dot); parts.push(`<circle cx="${p.x}" cy="${p.y}" r="3.500" fill="#fff" stroke="#0d99ff" stroke-width="1.200"/>`); }
      }
      const b = boxAround(corners);
      tags.push({ x: b.x + b.w / 2, y: b.y + b.h + 15, text: `${round(box.w, 10)} × ${round(box.h, 10)}` });
    }
    if (landing) {
      const m = mul(screen(landing.f), L.isRoot(landing.el) ? IDENTITY : L.worldOf(landing.el));
      parts.push(poly(cornersOf(L.boxOf(landing.el)).map((p) => at(m, p)), 'fill="none" stroke="#0d99ff" stroke-width="2"'));
      if (landing.line) line(at(m, landing.line[0]), at(m, landing.line[1]), 'stroke="#0d99ff" stroke-width="3" stroke-linecap="round"');
    }
    const f = s?.f ?? sel?.f;
    if (f) for (const [a, b] of guides) line(at(screen(f), a), at(screen(f), b), 'stroke="#f24822"');
    const nodes = [];
    if (parts.length) { const holder = h('div', { className: 'vec' }); holder.innerHTML = `<svg width="100%" height="100%">${parts.join('')}</svg>`; nodes.push(holder); }
    if (marquee) { const a = at(screen(marquee.f), marquee), k = z(); nodes.push(h('div', { className: 'box draw', style: { left: `${a.x}px`, top: `${a.y}px`, width: `${marquee.w * k}px`, height: `${marquee.h * k}px` } })); }
    for (const t of tags) nodes.push(h('div', { className: `tag${t.red ? ' red' : ''}`, textContent: t.text, style: { left: `${t.x}px`, top: `${t.y - 9}px` } }));
    return nodes;
  }

  /* ---------- Actions ---------- */

  function act(fn, { needs = 1, message, inside = false } = {}) { // fn gets the layers and returns the ones to select. inside: also allowed within an instance
    const s = work();
    if (!s || s.els.length < needs) return ctx.toast(message ?? 'Select a layer first');
    if (!inside && s.els.some(C.hostOf)) return ctx.toast(KEEPS);
    const out = fn(s.els, s.f);
    if (out) finish(s.f, out);
  }
  const remove = () => act((els) => {
    if (els.some(C.hostOf)) { for (const el of els) if (C.hostOf(el)) el.setAttribute('display', 'none'); els = els.filter((el) => !C.hostOf(el)); } // an instance hides what it cannot remove
    const holders = els.map(L.parentOf);
    els.forEach((el) => el.remove());
    for (let p of holders) while (p && !L.isRoot(p) && !L.isFrame(p) && p.isConnected && !L.layersIn(p).length) { const up = L.parentOf(p); p.remove(); p = up; }
    holders.filter((p) => p.isConnected && !L.isRoot(p)).forEach((p) => { L.redraw(p); L.refreshAround(p); });
    return [];
  }, { inside: true });
  const duplicate = () => act((els) => {
    if (els.length === 1 && C.isComponent(els[0]) && C.setOf(els[0])) return [C.addVariant(els[0])];
    const list = L.byOrder(els), copies = list.map((el) => C.settleCopy(L.cloneOf(el))), top = list.at(-1);
    if (list.every((el) => el.parentElement === top.parentElement)) top.after(...copies);
    return copies;
  });
  const group = () => act((els) => [L.groupUp(els)]);
  const ungroup = () => act((els, f) => els.flatMap((el) => {
    if (!L.isGroup(el)) return [el];
    if (C.isInstance(el)) C.detach(el, finder());
    if (L.isFrame(el)) A.dropLayout(el);
    void f;
    return L.ungroup(L.maskOf(el) ? L.dropMask(el) : el);
  }));

  /* Frames, auto layout and components */
  function frameUp(els, look = {}) {
    const list = L.byOrder(els), top = list.at(-1), svg = top.ownerSVGElement, b = L.boundsOfAll(list);
    const g = A.makeFrame(top.ownerDocument, b, { 'data-name': L.freeName(svg, 'Frame'), ...look });
    L.addTop(svg, g);
    A.completeFrame(g);
    L.moveInto(g, top.parentElement, top.nextSibling);
    for (const el of list) putInto(el, g);
    return g;
  }
  const asFrame = (el) => { // a group becomes a frame with the same layers
    const g = frameUp(L.layersIn(el), { 'data-name': L.nameOf(el) });
    L.moveInto(g, el.parentElement, el);
    el.remove();
    return g;
  };
  const isPlainGroup = (el) => L.isGroup(el) && !L.isFrame(el) && !L.booleanOf(el) && !L.maskOf(el);
  const frameSelection = () => act((els) => [frameUp(els)]);
  const autoLayout = () => {
    const s = selected();
    if (!s) { const f = ctx.frames.get(ctx.selection()[0]?.frame); if (!svgOf(f) || A.layoutOf(svgOf(f))) return; A.addLayout(svgOf(f)); return finish(f, []); }
    return act((els) => {
      if (els.length === 1 && L.isFrame(els[0]) && !C.isInstance(els[0])) { if (!A.layoutOf(els[0])) A.addLayout(els[0]); return els; }
      if (els.length === 1 && isPlainGroup(els[0])) { const g = asFrame(els[0]); A.addLayout(g, { padding: 0 }); return [g]; }
      const g = frameUp(els);
      A.addLayout(g, { padding: els.length > 1 ? 0 : 10 });
      return [g];
    });
  };
  const removeLayout = () => { const s = selected(); if (!s) { const f = ctx.frames.get(ctx.selection()[0]?.frame); if (svgOf(f)) { A.dropLayout(svgOf(f)); finish(f, []); } return; } act((els) => { if (els.some(C.isInstance)) return void ctx.toast('Detach the instance first (Ctrl+Alt+B)'); els.filter(L.isFrame).forEach(A.dropLayout); return els; }); };
  const fitFrame = () => act((els) => { for (const el of els) if (L.isFrame(el) && L.layersIn(el).length && !A.layoutOf(el)) { A.setBox(el, L.boxOfKids(el)); L.redraw(el); } return els; });
  const component = () => act((els) => {
    if (els.some((el) => C.isInstance(el) && els.length === 1)) return void ctx.toast('This is already an instance. Detach it first (Ctrl+Alt+B), or put it in a frame.');
    if (els.some((el) => C.isComponent(el) || C.isSet(el) || el.querySelector('g[data-component]') || L.chainOf(el).some(C.isComponent))) return void ctx.toast('A component cannot hold another main component. Use an instance of it.');
    const frame = els.length === 1 && L.isFrame(els[0]) ? els[0] : els.length === 1 && isPlainGroup(els[0]) ? asFrame(els[0]) : frameUp(els, els.length === 1 ? { 'data-name': L.nameOf(els[0]) } : { 'data-name': L.freeName(els[0].ownerSVGElement, 'Component') });
    return [C.toComponent(frame)];
  });
  const combineVariants = () => act((els) => (els.length > 1 && els.every((el) => C.isComponent(el) && !C.setOf(el)) ? [C.makeSet(els)] : void ctx.toast('Select two or more main components')));
  const addVariant = () => act((els) => {
    const main = C.isSet(els[0]) ? C.variantsOf(els[0]).at(-1) : els[0];
    return main && C.isComponent(main) ? [C.addVariant(main)] : void ctx.toast('Select a main component');
  });
  const detach = () => act((els) => { const list = els.filter(C.isInstance); if (!list.length) return void ctx.toast('Select an instance to detach'); list.forEach((el) => C.detach(el, finder())); return els; });
  const resetInstance = (inst, key) => { const { f, els } = selected(), refs = els.map((el) => ctx.refTo(f, el)); C.reset(inst, key); finishRefs(f, refs); };
  function finishRefs(f, refs) { store(f, [], () => ctx.setSelection(refs)); ctx.setSelection(refs); ctx.update(); }
  function swapTo(inst, id) {
    const f = selected().f, find = finder();
    if (!find(id)) return ctx.toast('That component could not be found');
    if (L.chainOf(inst).some((c) => C.isComponent(c) && (C.idOf(c) === id || find(id).el.querySelector(`g[data-instance="${CSS.escape(C.idOf(c))}"]`)))) return ctx.toast('A component cannot contain itself');
    const host = C.hostOf(inst);
    if (host) { inst.setAttribute('data-instance', id); inst.removeAttribute('data-overrides'); C.render(inst, find); } else C.swap(inst, id, find);
    finish(f, [inst]);
  }
  const goToMain = (inst) => { const e = library().get(C.usesOf(inst)); if (!e) return ctx.toast('The main component could not be found'); ctx.showLayer(e.f, C.setOf(e.el) && C.variantsOf(C.setOf(e.el)).length < 2 ? C.setOf(e.el) : e.el); };
  const titleOf = (el) => { const set = C.setOf(el); return set ? L.nameOf(set) : L.nameOf(el); };
  // Everything that can be inserted: components, and one entry for each set of variants.
  function catalog() {
    const seen = new Set(), out = [];
    for (const [id, { el, f }] of library()) { const set = C.setOf(el); if (set) { if (seen.has(set)) continue; seen.add(set); } const main = set ? firstVariant(set) : el; out.push({ id: C.idOf(main) || id, name: titleOf(el), place: f.page ? f.page.split('/')[1] : '' }); }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  const firstVariant = (set) => [...C.variantsOf(set)].sort((a, b) => { const p = L.boundsOfLayer(a), q = L.boundsOfLayer(b); return p.y - q.y || p.x - q.x; })[0]; // top left, as in Figma
  function about(el) { // for selection.json
    const using = Object.fromEntries([['fill', L.isGroup(el) && !L.isFrame(el) ? el : L.fillHost(el)], ['stroke', L.isGroup(el) && !L.isFrame(el) ? el : L.strokeHost(el)], ['text', el]].map(([part, at]) => [part, S.styleOf(at, part)?.name]).filter(([, name]) => name));
    const host = C.hostOf(el), inst = host ?? (C.isInstance(el) ? el : null), main = inst && library().get(C.usesOf(inst));
    return { ...(Object.keys(using).length ? { styles: using } : {}), ...(C.isComponent(el) ? { component: C.idOf(el) } : {}), ...(inst ? { instanceOf: { component: C.usesOf(inst), ...(main ? { name: L.nameOf(main.el), frame: main.f.name } : {}) }, ...(host ? { key: C.keyOf(host, el) } : {}) } : {}) };
  }
  function pushToMain(inst) {
    const f = selected().f, found = library().get(C.usesOf(inst));
    if (!found || !ctx.frames.has(found.f.name) || ctx.frames.get(found.f.name) !== found.f) return ctx.toast('The main component is on another page. Open that page to change it.');
    C.pushTo(inst, found.el, finder());
    L.refreshAround(found.el);
    if (found.f === f) return finish(f, [inst]);
    // The component is in another frame: that frame leads, and this one follows.
    store(found.f, [found.el]);
    ctx.setSelection([ctx.refTo(f, inst)]);
    ctx.update();
  }
  function place(id, f, spot) { // puts a new instance into a drawing
    const find = finder(), found = find(id);
    if (!svgOf(f)) return ctx.toast('Select a Design frame first');
    if (!found) return ctx.toast('That component could not be found');
    const sel = selected(), into = sel?.f === f && sel.els.length === 1 && L.isFrame(sel.els[0]) && !C.isInstance(sel.els[0]) && !C.hostOf(sel.els[0]) && !L.chainOf(sel.els[0]).some((c) => C.isComponent(c) && (C.idOf(c) === id || C.hostOf(c))) && !C.isSet(sel.els[0]) ? sel.els[0] : svgOf(f);
    const b = L.boxOf(found.el), room = into === svgOf(f) ? { x: 0, y: 0, w: f.w, h: f.h } : L.boxOf(into), c = spot ?? { x: room.x + room.w / 2, y: room.y + room.h / 2 };
    const g = A.makeFrame(f.doc, { x: Math.round(c.x - b.w / 2), y: Math.round(c.y - b.h / 2), w: b.w, h: b.h }, { 'data-instance': id });
    L.addTop(into, g);
    if (!C.render(g, find)) { g.remove(); return ctx.toast('A component cannot contain itself'); }
    finish(f, [g]);
  }

  const combine = (kind) => act((els) => {
    if (els.length === 1 && L.booleanOf(els[0])) {
      const [el] = els, name = L.nameOf(el), title = (k) => k[0].toUpperCase() + k.slice(1);
      if (name.replace(/ \d+$/, '') === title(L.booleanOf(el))) el.setAttribute('data-name', L.freeName(el.ownerSVGElement, title(kind)));
      el.setAttribute('data-boolean', kind);
      L.redraw(el);
      return els;
    }
    if (els.length < 2) return void ctx.toast('Select two or more shapes to combine');
    if (!els.every(L.canCombine)) return void ctx.toast('Text and images cannot be combined with shapes');
    return [L.makeBoolean(els, kind)];
  });
  const flatten = () => act((els) => (els.every(L.canCombine) ? [L.flatten(els)] : void ctx.toast('Text and images cannot be flattened')));
  const mask = () => act((els) => {
    if (els.length === 1 && L.maskOf(els[0])) return [L.dropMask(els[0])];
    if (els.length < 2) return void ctx.toast('Select the mask shape and the layers above it');
    return [L.makeMask(els)];
  });
  const flip = (axis) => act((els) => {
    const c = centerOf(L.boundsOfAll(els));
    for (const el of els) {
      const o = L.outerWorld(el);
      if (els.length === 1) { const t = L.matrixOf(el), b = centerOf(L.boxOf(el)); el.removeAttribute('transform'); L.stretch(el, axis === 'x' ? [-1, 0, 0, 1, 2 * b.x, 0] : [1, 0, 0, -1, 0, 2 * b.y]); L.setMatrix(el, t); } else L.flipped(el, axis, at(inv(o), c));
    }
    return els;
  });
  function shiftBy(el, dx, dy) { const o = L.outerWorld(el), v = at(inv([o[0], o[1], o[2], o[3], 0, 0]), { x: dx, y: dy }); L.shift(el, v.x, v.y); }
  // where: 0 start, 0.5 middle, 1 end. One layer lines up with its group or frame.
  const align = (axis, where) => act((els, f) => {
    const size = axis === 'x' ? 'w' : 'h', up = L.parentOf(els[0]);
    const to = els.length > 1 ? L.boundsOfAll(els) : L.isRoot(up) ? { x: 0, y: 0, w: f.w, h: f.h } : L.boundsOfLayer(up);
    for (const el of els) { if (A.inFlow(el)) continue; const b = L.boundsOfLayer(el), d = to[axis] + (to[size] - b[size]) * where - b[axis]; shiftBy(el, axis === 'x' ? d : 0, axis === 'y' ? d : 0); }
    return els;
  });
  const spread = (axis) => act((els) => {
    const size = axis === 'x' ? 'w' : 'h', list = els.map((el) => ({ el, b: L.boundsOfLayer(el) })).sort((a, b) => a.b[axis] - b.b[axis]);
    const from = list[0].b[axis], end = Math.max(...list.map((o) => o.b[axis] + o.b[size])), gap = (end - from - list.reduce((sum, o) => sum + o.b[size], 0)) / (list.length - 1);
    let pos = from;
    for (const { el, b } of list) { const d = pos - b[axis]; shiftBy(el, axis === 'x' ? d : 0, axis === 'y' ? d : 0); pos += b[size] + gap; }
    return els;
  }, { needs: 3, message: 'Select three or more layers to space them evenly' });
  const order = (where) => act((els) => {
    const list = L.byOrder(els);
    for (const el of where === 'forward' || where === 'back' ? [...list].reverse() : list) {
      const box = el.parentElement, near = [...box.children].filter((c) => L.isLayer(c)), i = near.indexOf(el);
      if (where === 'front') box.insertBefore(el, near.at(-1) === el ? el.nextSibling : near.at(-1).nextSibling);
      if (where === 'back') box.insertBefore(el, near[0]);
      if (where === 'forward' && near[i + 1] && !els.includes(near[i + 1])) near[i + 1].after(el);
      if (where === 'backward' && near[i - 1] && !els.includes(near[i - 1])) near[i - 1].before(el);
    }
    return els;
  });
  const toggle = (attr, value) => act((els) => { const on = els.some((el) => !el.hasAttribute(attr)); for (const el of els) on ? el.setAttribute(attr, value) : el.removeAttribute(attr); return els; }, { inside: attr === 'display' });
  const nudge = (dx, dy) => {
    if (edit?.points.size) return changePoints((runs, keys) => { for (const [r, i] of keys) { const n = runs[r].nodes[i]; n.x += dx; n.y += dy; for (const s of ['i', 'o']) if (n[`${s}x`] !== undefined) { n[`${s}x`] += dx; n[`${s}y`] += dy; } } });
    act((els) => {
      for (const el of els) {
        if (!A.inFlow(el)) { shiftBy(el, dx, dy); continue; }
        const up = L.parentOf(el), list = A.flowOf(up), i = list.indexOf(el), by = A.layoutOf(up) === 'column' ? Math.sign(dy) : Math.sign(dx) || (A.layoutOf(up) === 'grid' ? Math.sign(dy) * (Number(up.getAttribute('data-cols')) || 2) : 0), other = by && list[i + by];
        if (other) by > 0 ? other.after(el) : other.before(el); // arrows change the order in auto layout
      }
      return els;
    });
  };
  const swapPaint = () => act((els) => { for (const el of els) { const f = L.fillHost(el), s = L.strokeHost(el), a = readPaints(f, 'fill'), b = readPaints(s, 'stroke'), fs = S.styleOf(f, 'fill'), ss = S.styleOf(s, 'stroke'); writePaints(f, 'fill', b); writePaints(s, 'stroke', a); if (a.length && !L.weightOf(s)) L.setWeight(s, 1); if (ss) S.link(f, 'fill', ss); if (fs) S.link(s, 'stroke', fs); L.redraw(el); } return els; }, { inside: true });
  // Drops a layer elsewhere in the layers list. where: 'before' and 'after' as seen in the list, whose top is the front.
  function reorder(f, el, target, where) {
    if (el === target || el.contains(target)) return;
    const from = L.parentOf(el), into = where === 'inside' ? target : L.parentOf(target), holder = where === 'inside' ? L.partsOf(target) ?? A.kidsOf(target) ?? target : target.parentElement;
    if (C.hostOf(el) || C.hostOf(target) || C.isInstance(into)) return ctx.toast(KEEPS);
    if (C.isSet(into) && !C.isComponent(el)) return ctx.toast('A component set holds only components');
    if (L.chainOf(into).some(C.isComponent) && (C.isComponent(el) || el.querySelector('g[data-component]') || [el, ...el.querySelectorAll('g[data-instance]')].some((i) => L.chainOf(into).some((c) => C.isComponent(c) && C.idOf(c) === C.usesOf(i))))) return ctx.toast('A component cannot contain itself or another main component');
    if (A.layoutOf(into) && where !== 'inside') where = where === 'before' ? 'after' : 'before'; // these lists run in layout order
    if (L.isRoot(holder) === false && L.booleanOf(L.isLayer(holder) ? holder : L.parentOf(target) ?? holder) && !L.canCombine(el)) return ctx.toast('Text and images cannot go inside a boolean');
    const last = holder.lastElementChild;
    L.moveInto(el, holder, where === 'inside' ? (last?.localName === 'defs' ? last : null) : where === 'before' ? target.nextSibling : target);
    if (from && !L.isRoot(from) && from.isConnected) { if (L.layersIn(from).length || L.isFrame(from)) { L.redraw(from); L.refreshAround(from); } else from.remove(); }
    finish(f, [el]);
  }

  async function eyedropper() {
    if (!window.EyeDropper) return ctx.toast('This browser has no color picker for the screen');
    try { const { sRGBHex } = await new window.EyeDropper().open(); act((els) => { for (const el of els) { const line = L.fillOf(L.fillHost(el)) === 'none' && L.strokeOf(L.strokeHost(el)) !== 'none'; L.setPaint(line ? L.strokeHost(el) : L.fillHost(el), line ? 'stroke' : 'fill', sRGBHex); } return els; }, { inside: true }); } catch { /* cancelled */ }
  }

  /* ---------- Getting SVG in and out ---------- */

  // The layers to copy, from back to front, with the area they take up.
  function forCopy(els) {
    const list = L.byOrder(outermost(els)), b = L.boundsOfAll(list);
    const pad = Math.max(0, ...list.flatMap((el) => [el, ...el.querySelectorAll('*')]).filter((el) => (L.isLayer(el) || el.hasAttribute('data-edge')) && L.strokeOf(el) !== 'none').map((el) => (L.alignOf(el) === 'inside' ? 0 : L.alignOf(el) === 'outside' ? L.weightOf(el) : L.weightOf(el) / 2)));
    const box = { x: round(b.x - pad), y: round(b.y - pad), w: round(Math.max(b.w + pad * 2, 1)), h: round(Math.max(b.h + pad * 2, 1)) };
    return { list, box };
  }
  function svgText(els, { plain = false } = {}) {
    const svg = els[0].ownerSVGElement, { list, box } = forCopy(els);
    const body = list.map((el) => { const o = L.outerWorld(el), text = clean(el, plain); return o.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9) ? text : `<g transform="matrix(${o.join(' ')})">${text}</g>`; }).join('\n');
    return wrapSvg(svg, box, body, plain ? '' : ' data-canvas="layers"');
  }
  const clean = (el, plain) => { const copy = el.cloneNode(true); if (plain) for (const node of [copy, ...copy.querySelectorAll('*')]) { if (node.hasAttribute('data-parts')) node.remove(); else for (const a of [...node.attributes]) if (a.name.startsWith('data-')) node.removeAttribute(a.name); } return copy.outerHTML; };
  function wrapSvg(svg, b, body, extra = '', back = '') {
    const defs = svg.querySelector(':scope > defs'), used = [];
    const seek = (text) => { for (const [, id] of text.matchAll(/url\((?:&quot;|["'])?#([^"')&]+)/g)) { const d = defs?.querySelector(`[id="${CSS.escape(id)}"]`); if (d && !used.includes(d)) { used.push(d); seek(d.outerHTML); } } };
    seek(body);
    return `<svg xmlns="${L.NS}" width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"${extra}>${used.length ? `<defs>${used.map((d) => d.outerHTML).join('')}</defs>` : ''}\n${back}${body}\n</svg>`;
  }
  function frameSvg(f) {
    const svg = svgOf(f), color = f.doc.defaultView.getComputedStyle(svg).backgroundColor, clear = /, 0\)$/.test(color);
    return wrapSvg(svg, { x: 0, y: 0, w: f.w, h: f.h }, L.layersIn(svg).map((el) => clean(el, true)).join('\n'), '', clear ? '' : `<rect width="${f.w}" height="${f.h}" fill="${color}"/>`);
  }

  // Puts SVG from anywhere into a frame. Returns the new layers.
  function bringIn(f, text, at0, middle = false) {
    const svg = svgOf(f), holder = f.doc.createElement('template');
    holder.innerHTML = text.slice(text.search(/<svg[\s>]/i));
    const temp = holder.content.querySelector('svg');
    if (!temp) return [];
    const ours = temp.getAttribute('data-canvas') === 'layers';
    for (const bad of temp.querySelectorAll('script, foreignObject, metadata, title, desc, animate, animateTransform, set')) bad.remove();
    for (const el of [temp, ...temp.querySelectorAll('*')]) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
    f.doc.body.append(temp);
    try {
      if (temp.querySelector('style')) {
        for (const el of temp.querySelectorAll('[class]')) { for (const p of ['fill', 'stroke', 'stroke-width', 'opacity', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']) el.setAttribute(p, L.paintOf(el, p)); el.removeAttribute('class'); }
        temp.querySelectorAll('style').forEach((s) => s.remove());
      }
      if (!ours) {
        const vb = temp.viewBox.baseVal, w = Number.parseFloat(temp.getAttribute('width')) || vb?.width || 100, k = vb?.width && !/%/.test(temp.getAttribute('width') ?? '') ? w / vb.width : 1;
        const g = L.make(f.doc, 'g', { 'data-name': L.freeName(svg, 'Graphic') });
        for (const p of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity']) if (temp.hasAttribute(p)) g.setAttribute(p, temp.getAttribute(p));
        if (k !== 1) g.setAttribute('transform', `scale(${k})`);
        g.append(...[...temp.children].filter((c) => c.localName !== 'defs'));
        temp.append(g);
      }
      L.tidy(temp);
      let layers = L.layersIn(temp);
      if (!ours && layers[0] && L.layersIn(layers[0]).length === 1 && !L.isGroup(L.layersIn(layers[0])[0])) layers = L.ungroup(layers[0]);
      if (!layers.length) return [];
      if (!ours || middle) { const b = L.boundsOfAll(layers), c = at0 ?? { x: f.w / 2, y: f.h / 2 }; layers.forEach((el) => L.shift(el, Math.round(c.x - b.x - b.w / 2), Math.round(c.y - b.y - b.h / 2))); }
      layers.forEach((el) => L.ownRefs(el, svg, temp));
      const now = selected(), into = now?.f === f && now.els.length === 1 && L.isFrame(now.els[0]) && !C.isInstance(now.els[0]) && !C.hostOf(now.els[0]) && !C.isSet(now.els[0]) && !at0 ? now.els[0] : null;
      const have = library(); // before these layers are in, so a copied main component finds its original
      L.addTop(into ?? svg, ...layers);
      for (const el of layers) for (const m of [el, ...el.querySelectorAll('g[data-component]')]) if (C.isComponent(m) && have.has(C.idOf(m))) C.settleCopy(m);
      if (into) { const b = L.boundsOfAll(layers), r = L.boundsOfLayer(into); if (b.x < r.x || b.y < r.y || b.x + b.w > r.x + r.w || b.y + b.h > r.y + r.h) layers.forEach((el) => shiftBy(el, Math.round(r.x + r.w / 2 - b.x - b.w / 2), Math.round(r.y + r.h / 2 - b.y - b.h / 2))); }
      return layers;
    } finally { temp.remove(); }
  }
  // `middle` puts Canvas layers in the middle too, which otherwise keep their place.
  function paste(f, text, spot, { middle = false, fonts = [] } = {}) {
    const layers = bringIn(f, text, spot, middle);
    if (!layers.length) return ctx.toast('That drawing has nothing in it to show');
    fonts.forEach((name) => loadFont(f.doc, name));
    finish(f, layers);
  }
  function pasteText(f, text) {
    const el = L.make(f.doc, 'text', { x: Math.round(f.w / 2 - 100), y: Math.round(f.h / 2), fill: '#000000', 'font-family': 'system-ui, sans-serif', 'font-size': 24, style: 'white-space: pre;' });
    L.addTop(svgOf(f), el);
    L.setText(el, text);
    finish(f, [el]);
  }
  async function readImage(file) {
    if (file.size > 8e6) return ctx.toast('That image is over 8 MB. Use a smaller one.');
    const src = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    const img = new Image();
    img.src = src;
    try { await img.decode(); } catch { return ctx.toast('That image could not be read'); }
    return { paint: { image: src, fit: 'fill', size: `${img.width} ${img.height}` }, img };
  }
  async function placeImage(f, file, spot, whole = false) {
    const got = await readImage(file);
    if (!got || !svgOf(f)) return;
    const { img, paint } = got;
    const k = whole ? 1 : Math.min(1, (f.w * 0.8) / img.width, (f.h * 0.8) / img.height), w = Math.round(img.width * k), height = Math.round(img.height * k), c = spot ?? { x: f.w / 2, y: f.h / 2 };
    // A picture is a rectangle filled with it, as in Figma, so it can have corners, a stroke or another shape.
    const el = L.make(f.doc, 'rect', { 'data-name': file.name.replace(/\.\w+$/, '') || 'Image', x: Math.round(c.x - w / 2), y: Math.round(c.y - height / 2), width: w, height, fill: 'none' });
    L.addTop(spot ? homeFor(f, spot) : svgOf(f), el);
    writePaints(el, 'fill', [paint]);
    finish(f, [el]);
  }

  const download = (blob, name) => { const url = URL.createObjectURL(blob); h('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000); };
  async function exportAs(kind, scale = 1) {
    const s = selected(), f = s?.f ?? ctx.frames.get(ctx.selection()[0]?.frame);
    if (!svgOf(f)) return;
    const text = s ? svgText(s.els, { plain: true }) : frameSvg(f), name = (s?.els.length === 1 ? L.nameOf(s.els[0]) : f.name.replace(/\.html$/i, '')).replace(/[<>:"/\\|?*]/g, '-');
    if (kind === 'svg') return download(new Blob([text], { type: 'image/svg+xml' }), `${name}.svg`);
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })), img = new Image();
    img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); return ctx.toast('This could not be turned into a PNG'); }
    const canvas = h('canvas', { width: Math.min(16000, Math.ceil(img.width * scale)), height: Math.min(16000, Math.ceil(img.height * scale)) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => (blob ? download(blob, `${name}${scale > 1 ? `@${scale}x` : ''}.png`) : ctx.toast('This is too large for a PNG')));
  }

  /* ---------- Keyboard ---------- */

  // Returns true when the key was used here.
  function key_(e, k, ctrl) {
    const s = editing(), sel = selected(), frame = svgOf(ctx.frames.get(ctx.selection()[0]?.frame));
    alt = e.altKey;
    if (s) {
      if (k === 'escape' || k === 'enter') { if (pen !== null) { endPen(); ctx.update(); } else stopPoints(); return true; }
      if (k === 'delete' || k === 'backspace') { deletePoints(e.shiftKey); return true; }
      if (ctrl && k === 'j') { joinPoints(); return true; }
      if (ctrl && k === 'a') { s.runs.forEach((run, r) => run.nodes.forEach((_, i) => s.points.add(key(r, i)))); ctx.update(); return true; }
      if (!ctrl && k === 'x') { ctx.setTool('cut'); return true; }
      if (!ctrl && k === 'b') { ctx.setTool('bend'); return true; }
      if (k === 'v') { endPen(); ctx.setTool('select'); return true; }
      if (!ctrl && 'frdtolh'.includes(k) && k.length === 1) stopPoints();
    }
    if (k.startsWith('arrow') && !ctrl && !e.altKey && (sel || s)) { const by = e.shiftKey ? 10 : 1; nudge(k === 'arrowleft' ? -by : k === 'arrowright' ? by : 0, k === 'arrowup' ? -by : k === 'arrowdown' ? by : 0); return true; }
    if (!ctrl && !e.altKey) {
      const tools = e.shiftKey ? { l: 'arrow', p: 'pencil' } : { p: 'pen', o: 'ellipse', l: 'line', ...(frame || sel ? { k: 'scale' } : {}) };
      if (tools[k]) { ctx.setTool(tools[k]); return true; }
    }
    if (ctrl && k === 'a' && frame) { const f = ctx.frames.get(ctx.selection()[0].frame), up = sel ? L.parentOf(sel.els[0]) : frame; const all = L.layersIn(up).filter((el) => !L.isHidden(el) && !L.isLocked(el)); if (all.length) pick(f, all); return true; }
    if (ctrl && e.altKey && e.shiftKey && e.code === 'KeyR' && sel) return run(fitFrame);
    if (!sel && frame && e.shiftKey && !ctrl && e.code === 'KeyA') { e.altKey ? removeLayout() : autoLayout(); return true; }
    if (!sel) return !!frame && ((ctrl && k === 'e') || (ctrl && k === 'g')); // keep the browser from taking these
    const { f, els } = sel, run = (fn) => { fn(); return true; };
    if (ctrl && e.altKey && e.code === 'KeyM') return run(mask);
    if (ctrl && e.altKey) { const fn = { KeyG: frameSelection, KeyK: component, KeyB: detach }[e.code]; return fn ? run(fn) : false; }
    if (e.altKey && e.shiftKey) {
      if (e.code === 'KeyA') return run(removeLayout);
      const kind = { KeyU: 'union', KeyS: 'subtract', KeyI: 'intersect', KeyE: 'exclude' }[e.code];
      if (kind) return run(() => combine(kind));
      if (e.code === 'KeyF') return run(flatten);
      if (e.code === 'KeyH') return run(() => spread('x'));
      if (e.code === 'KeyV') return run(() => spread('y'));
      return false;
    }
    if (e.altKey) {
      const to = { KeyA: ['x', 0], KeyH: ['x', 0.5], KeyD: ['x', 1], KeyW: ['y', 0], KeyV: ['y', 0.5], KeyS: ['y', 1] }[e.code];
      return to ? run(() => align(...to)) : false;
    }
    if (ctrl && k === 'g') return run(e.shiftKey ? ungroup : group);
    if (ctrl && k === 'backspace') return run(ungroup);
    if (ctrl && k === 'e') return run(flatten);
    if (ctrl && k === 'd') return run(duplicate);
    if (ctrl && e.shiftKey && k === 'h') return run(() => toggle('display', 'none'));
    if (ctrl && e.shiftKey && k === 'l') return run(() => toggle('data-locked', ''));
    if (ctrl && e.code === 'BracketRight') return run(() => order('forward'));
    if (ctrl && e.code === 'BracketLeft') return run(() => order('backward'));
    if (ctrl) return false;
    if (e.code === 'BracketRight') return run(() => order('front'));
    if (e.code === 'BracketLeft') return run(() => order('back'));
    if (k === 'f2') return run(ctx.rename);
    if (e.shiftKey && k === 'h') return run(() => flip('x'));
    if (e.shiftKey && k === 'v') return run(() => flip('y'));
    if (e.shiftKey && k === 'x') return run(swapPaint);
    if (e.shiftKey && k === 'a') return run(autoLayout);
    if (k === 'i') return run(eyedropper);
    if (k === 'delete' || k === 'backspace') return run(remove);
    if (k === 'escape' || (k === 'enter' && e.shiftKey) || k === '\\') { if (ctx.tool() !== 'select') return false; const up = L.parentOf(els[0]); L.isRoot(up) ? ctx.select([{ frame: f.name, path: null }]) : pick(f, [up]); return true; }
    if (k === 'enter' && els.length === 1 && !e.target.closest?.('button, a')) return run(() => enter(f, els[0]));
    if (k === 'tab' && !e.target.closest?.('aside, #toolbar')) { const list = L.layersIn(L.parentOf(els[0])).filter((el) => !L.off(el)), i = list.indexOf(els[0]); if (list.length) pick(f, [list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length]]); return true; }
    if (/^\d$/.test(k) && !e.shiftKey) return run(() => act((list) => { for (const el of list) L.setPaint(el, 'opacity', k === '0' ? null : Number(k) / 10); return list; }, { inside: true }));
    return false;
  }

  /* ---------- Loading ---------- */

  function mounted(f) {
    f.design = L.isDesignDoc(f.doc);
    if (!f.design) return;
    prepare(f);
    if (f.doc.fonts?.status === 'loading') f.doc.fonts.ready.then(() => { const svg = svgOf(f); if (svg && ctx.idle()) { A.arrangeAll(svg); ctx.reread(f); } }); // text has its real size only now
    f.settled = false;
    if (!f.version) settleSoon(false);
  }
  function prepare(f) {
    let svg = L.rootOf(f.doc);
    if (!svg) { svg = L.make(f.doc, 'svg', { style: 'background: #ffffff;' }); f.doc.body.append(svg); }
    A.setRootSize(svg, f.w, f.h);
    const vb = svg.viewBox.baseVal;
    let m = IDENTITY;
    if (vb?.width && vb.height) { const k = Math.min(f.w / vb.width, f.h / vb.height); m = [k, 0, 0, k, (f.w - vb.width * k) / 2 - vb.x * k, (f.h - vb.height * k) / 2 - vb.y * k]; }
    svg.removeAttribute('viewBox');
    if (m.some((v, i) => Math.abs(v - IDENTITY[i]) > 1e-3) && L.layersIn(svg).length) {
      const g = L.make(f.doc, 'g', { transform: `matrix(${m.join(' ')})` });
      g.append(...[...svg.children].filter((c) => c.localName !== 'defs'));
      svg.prepend(g);
      L.tidy(svg);
      L.ungroup(g);
    } else L.tidy(svg);
    for (const el of svg.querySelectorAll('g[data-boolean]')) if (!el.querySelector(':scope > [data-result]')) { const kids = [...el.children], parts = L.make(f.doc, 'g', { 'data-parts': '', display: 'none' }); parts.append(...kids); el.append(L.make(f.doc, 'path', { 'data-result': '' }), parts); }
    for (const el of [...svg.querySelectorAll('g[data-boolean]')].reverse()) L.redraw(el);
    for (const el of svg.querySelectorAll('path[data-shape][data-box]:not([d])')) L.redraw(el);
    A.arrangeAll(svg);
  }
  const sizeOf = (f) => { const b = L.boxOf(svgOf(f)); return { w: b.w, h: b.h }; };
  // While the canvas frame itself is resized, what is inside follows its constraints or the auto layout.
  function frameDrag(f) {
    const svg = svgOf(f), kids = L.layersIn(svg), back = kids.length ? snapshot(kids) : () => {}, from = sizeOf(f);
    return (w, height, keep = false) => {
      back();
      A.setRootSize(svg, from.w, from.h);
      if (A.layoutOf(svg)) { if (w !== from.w) svg.removeAttribute('data-w'); if (height !== from.h) svg.removeAttribute('data-h'); }
      const go = () => A.resizeFrame(svg, { x: 0, y: 0, w, h: height });
      keep ? A.withoutPins(go) : go();
      A.arrangeAll(svg);
      return sizeOf(f);
    };
  }


  return {
    editText, restyleTexts, svgOf, selected, work, hit, down, move, up, hover, dblclick, overlay, key: key_, mounted, finish, pick, act, editing, stopPoints, startPoints, enter,
    isDesign: (f) => !!svgOf(f), inFrame, frameAt,
    leave: () => { elsewhere = new Map(); edit = pen = null; ghost = null; guides = []; marquee = null; },
    setAlt: (on, over) => { alt = on; measuring = over; },
    A, C, S, useStyles, editStyle, addStyle, removeStyle, saveNewStyles, linkStyle, settleSoon, store, readImage, sizeOf, frameDrag, library, loadElsewhere, frameSelection, autoLayout, removeLayout, fitFrame, component, combineVariants, addVariant, detach, resetInstance, swapTo, pushToMain, place, goToMain, titleOf, catalog, firstVariant, about, hostOf: C.hostOf, finder,
    remove, duplicate, group, ungroup, combine, flatten, mask, flip, align, spread, order, toggle, reorder, shiftBy, swapPaint,
    changePoints, deletePoints, joinPoints, setMirror, setPointsTool: (t) => { endPen(); ctx.setTool(t); ctx.update(); },
    layersAt, forCopy, svgText, frameSvg, paste, pasteText, placeImage, exportAs, download,
  };
}
