// Drawing shapes outside Design frames. In a Web frame the shape becomes an element at that place in the page,
// and on the empty canvas it gets a Design frame of its own. Points are in canvas pixels until it is placed.
import { h } from '../panel.js';
import { toD, boundsOf, boxAround, fitCurve, hasOut, hasIn } from './path.js';
import { DRAWS, LABEL, shapeFor, constrain, squared } from './editor.js';
import { blankDesign, make, setEnd } from './layers.js';
import { sectionsOf } from '../versions.js';

const EDGE = 20;          // room around the shape in its new frame
const PAPER = [240, 180]; // the smallest frame for the pencil, so there is room for more strokes
const HOSTS = new Set(['section', 'header', 'footer', 'main', 'article', 'nav', 'aside', 'div']);
const STROKES = new Set(['line', 'arrow', 'pencil', 'pen']);
const WEIGHT = { line: 1, pen: 1, arrow: 2, pencil: 2 };
const whole = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });

export function setupLoose(ctx) {
  let shown = null;  // what is being drawn, as SVG markup
  let pen = null;    // the points of a path being drawn with the pen
  let ghost = null;  // where the pen's next side would end
  let isBusy = false;

  const vector = (runs, kind) => make(document, 'path', { 'data-name': 'Vector', d: toD(runs), fill: 'none', stroke: '#000000', 'stroke-width': WEIGHT[kind], ...(kind === 'pencil' ? { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } : {}) });
  const shape = (kind, a, b) => shapeFor(document, kind, a, b, LABEL[kind]);
  const boxOf = (points) => { const b = boxAround(points); return { ...b, w: Math.max(1, b.w), h: Math.max(1, b.h) }; };

  /* ---------- Placing ---------- */

  // `draw(dx, dy)` makes the shape again, moved by that much.
  async function place(kind, box, draw, f) {
    if (f) return intoPage(f, kind, box, draw);
    const edge = kind === 'text' ? 0 : EDGE, [minW, minH] = kind === 'pencil' ? PAPER : [40, 40];
    const w = Math.ceil(Math.max(minW, box.w + 2 * edge)), tall = Math.ceil(Math.max(minH, box.h + 2 * edge));
    const x = Math.round(box.x - (w - box.w) / 2), y = Math.round(box.y - (tall - box.h) / 2);
    const svg = make(document, 'svg');
    svg.style.cssText = 'position: absolute; width: 0; height: 0;';
    document.body.append(svg);
    const el = draw(-x, -y);
    svg.append(el);
    if (kind === 'arrow') setEnd(el, 'end', 'arrow');
    const label = kind === 'text' ? 'Text' : LABEL[kind] ?? 'Vector';
    let html = blankDesign(label, w, tall, svg.innerHTML);
    if (kind === 'text') html = html.replace('<svg ', '<svg data-layout="row" '); // the frame grows with the text
    svg.remove();
    isBusy = true;
    try { await ctx.newDrawing(`${label}.html`, html, { x, y, w, h: tall, auto: false }, kind); } finally { isBusy = false; shown = null; ctx.draw(); }
  }

  function intoPage(f, kind, box, draw) {
    shown = null;
    if (!f.doc) return;
    const doc = f.doc, view = doc.defaultView, from = { x: box.x - f.x, y: box.y - f.y };
    const under = doc.elementFromPoint(Math.min(f.w - 1, Math.max(0, from.x + box.w / 2)), Math.min(f.h - 1, Math.max(0, from.y + box.h / 2)));
    const host = sectionsOf(doc).find((el) => el.contains(under) && HOSTS.has(el.localName)) ?? doc.body;
    if (host !== doc.body && view.getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const inHost = view.getComputedStyle(host).position !== 'static', r = host.getBoundingClientRect();
    const spare = STROKES.has(kind) ? 2 : 0; // room for the thickness of the line
    const w = Math.ceil(box.w + 2 * spare), tall = Math.ceil(box.h + 2 * spare);
    const at = { left: `${Math.round(from.x - spare - (inHost ? r.left + host.clientLeft : 0))}px`, top: `${Math.round(from.y - spare - (inHost ? r.top + host.clientTop : 0))}px` };
    const spot = `position: absolute; left: ${at.left}; top: ${at.top}; width: ${w}px; height: ${tall}px;`;
    let el;
    if (kind === 'ellipse') {
      el = doc.createElement('div');
      el.setAttribute('style', `${spot} border-radius: 50%; background-color: #d9d9d9;`);
    } else {
      const drawn = draw(spare - box.x, spare - box.y), isLine = STROKES.has(kind);
      el = make(doc, 'svg', { viewBox: `0 0 ${w} ${tall}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', style: `${spot} max-width: none; overflow: visible; color: ${isLine ? '#000000' : '#d9d9d9'};` });
      const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': WEIGHT[kind], 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' };
      el.append(make(doc, 'path', { d: drawn.getAttribute('d'), ...(isLine ? line : { fill: 'currentColor' }) }));
    }
    el.setAttribute('class', `${kind === 'pen' || kind === 'pencil' ? 'vector' : kind}-shape`);
    host.append(el);
    ctx.placed(f, el);
  }

  /* ---------- Dragging ---------- */

  // The head of an arrow is part of its path, since a page has no shared markers.
  function arrowPath(a, b) {
    const turn = Math.atan2(b.y - a.y, b.x - a.x), side = (by) => ({ x: b.x - 11 * Math.cos(turn + by), y: b.y - 11 * Math.sin(turn + by) });
    return [{ closed: false, nodes: [a, b] }, { closed: false, nodes: [side(0.6), b, side(-0.6)] }];
  }
  const shift = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });

  function shapeDrag(kind, p0, f) {
    const isLine = kind === 'line' || kind === 'arrow', a0 = whole(p0);
    let a = a0, b = a0;
    const show = () => { shown = (kind === 'arrow' ? vector(arrowPath(a, b), kind) : shape(kind, a, b)).outerHTML; };
    const done = () => {
      ctx.setTool('select');
      const [from, to] = [a, b], runs = kind === 'arrow' && f ? arrowPath(from, to) : null;
      const box = runs ? boxOf(runs.flatMap((r) => r.nodes)) : boxOf([from, to]);
      const move = (runs ?? []).length ? (dx, dy) => vector(runs.map((r) => ({ ...r, nodes: r.nodes.map((n) => shift(n, dx, dy)) })), kind) : (dx, dy) => shape(kind, shift(from, dx, dy), shift(to, dx, dy));
      return place(kind, box, move, f);
    };
    return {
      drag(q, e) {
        a = a0;
        b = isLine ? (e.shiftKey ? whole(constrain(a, q)) : whole(q)) : e.shiftKey ? squared(a, whole(q)) : whole(q);
        if (e.altKey) a = { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
        show();
      },
      drop: done,
      click() { a = a0; b = { x: a0.x + 100, y: a0.y + (isLine ? 0 : 100) }; show(); return done(); },
      cancel() { shown = null; ctx.setTool('select'); },
    };
  }

  function pencilDrag(p0, f) {
    const points = [p0], z = ctx.view().z;
    return {
      drag(q) { points.push(q); shown = vector([{ closed: false, nodes: points }], 'pencil').outerHTML; },
      drop() {
        const closes = points.length > 8 && Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y) < 8 / z;
        const nodes = fitCurve(closes ? [...points.slice(0, -1), points[0]] : points, 2 / z + 0.5), run = { closed: false, nodes };
        if (closes && nodes.length > 2) { const last = nodes.pop(); Object.assign(nodes[0], { ix: last.ix, iy: last.iy }); run.closed = true; }
        return path('pencil', run, f);
      },
      click() {}, cancel() { shown = null; },
    };
  }

  const moved = (n, dx, dy) => ({ x: n.x + dx, y: n.y + dy, ...(hasIn(n) ? { ix: n.ix + dx, iy: n.iy + dy } : {}), ...(hasOut(n) ? { ox: n.ox + dx, oy: n.oy + dy } : {}) });
  function path(kind, run, f) {
    const b = boundsOf([run]), box = { x: b.x, y: b.y, w: Math.max(1, b.w), h: Math.max(1, b.h) };
    return place(kind, box, (dx, dy) => vector([{ ...run, nodes: run.nodes.map((n) => moved(n, dx, dy)) }], kind), f);
  }

  /* ---------- The pen ---------- */

  const near = (n, q) => Math.hypot(n.x - q.x, n.y - q.y) * ctx.view().z < 7;
  function finishPen(isClosed = false) {
    if (!pen) return;
    const { nodes, frame } = pen;
    pen = ghost = null;
    if (nodes.length > 1) {
      shown = vector([{ closed: isClosed, nodes }], 'pen').outerHTML;
      void path('pen', { closed: isClosed, nodes }, frame ? ctx.frames.get(frame) : null);
    }
    if (ctx.tool() === 'pen') ctx.setTool('select');
    ctx.draw();
  }
  function penDown(e, q, f) {
    const isNew = !pen;
    pen ??= { nodes: [], frame: f?.name ?? null };
    const { nodes } = pen, last = nodes.at(-1);
    if (nodes.length > 1 && near(nodes[0], q)) {
      const first = nodes[0];
      return { drag(now) { Object.assign(first, { ix: 2 * first.x - now.x, iy: 2 * first.y - now.y }); }, drop: () => finishPen(true), click: () => finishPen(true), cancel: () => finishPen() };
    }
    if (last && near(last, q)) return { drag() {}, drop() {}, click: () => finishPen(), cancel() {} };
    const node = whole(!isNew && e.shiftKey ? constrain(last, q) : q);
    nodes.push(node);
    ghost = null;
    return { drag(now) { Object.assign(node, { ox: now.x, oy: now.y, ix: 2 * node.x - now.x, iy: 2 * node.y - now.y }); }, drop() {}, click() {}, cancel() { nodes.pop(); if (!nodes.length) pen = null; } };
  }

  /* ---------- For the canvas ---------- */

  // Returns a drag, true when the press was dealt with, or null when this is not for here.
  function down(e, q, f) {
    const tool = ctx.tool();
    if (pen && tool === 'pen') return penDown(e, q, f);
    if (!DRAWS.has(tool) || f?.design || (f && (tool === 'rect' || tool === 'text'))) return null; // those two join the page's layout
    if (isBusy) return true;
    if (tool === 'pen') return penDown(e, q, f);
    if (tool === 'pencil') return pencilDrag(q, f);
    if (tool === 'text') {
      const make_ = () => { ctx.setTool('select'); const at = whole(q); return place('text', { x: at.x, y: at.y - 16, w: 60, h: 32 }, () => make(document, 'text', { 'data-name': 'Text', x: 0, y: 24, fill: '#000000', 'font-family': 'system-ui, sans-serif', 'font-size': 24, style: 'white-space: pre;' }), null); };
      return { drag() {}, drop: make_, click: make_, cancel() {} };
    }
    return shapeDrag(tool, q, f);
  }
  return {
    down,
    hover(e, q) { if (!pen) return; ghost = e.shiftKey ? constrain(pen.nodes.at(-1), q) : q; ctx.draw(); },
    isDrawing: () => !!pen || isBusy,
    stop: () => finishPen(),
    leave: () => { pen = ghost = shown = null; },
    key(k, ctrl) {
      if (!pen) return false;
      if (k === 'escape' || k === 'enter') { finishPen(); return true; }
      if (k === 'backspace' || k === 'delete' || (ctrl && k === 'z')) { pen.nodes.pop(); if (!pen.nodes.length) pen = ghost = null; ctx.draw(); return true; }
      return false;
    },
    overlay() {
      if (!pen && !shown) return [];
      const { x, y, z } = ctx.view(), blue = 'fill="none" stroke="#0d99ff" vector-effect="non-scaling-stroke"', parts = [];
      if (pen) {
        const { nodes } = pen, last = nodes.at(-1), s = 3.5 / z;
        parts.push(`<path d="${toD([{ closed: false, nodes }])}" ${blue}/>`);
        if (ghost) parts.push(`<path d="${toD([{ closed: false, nodes: [{ x: last.x, y: last.y, ...(hasOut(last) ? { ox: last.ox, oy: last.oy } : {}) }, { x: ghost.x, y: ghost.y }] }])}" ${blue} opacity=".7"/>`);
        if (hasOut(last)) parts.push(`<path d="M${last.ix} ${last.iy}L${last.ox} ${last.oy}" ${blue}/>`);
        for (const n of nodes) parts.push(`<circle cx="${n.x}" cy="${n.y}" r="${s}" fill="#fff" stroke="#0d99ff" vector-effect="non-scaling-stroke"/>`);
        if (ghost && nodes.length > 1 && near(nodes[0], ghost)) parts.push(`<circle cx="${nodes[0].x}" cy="${nodes[0].y}" r="${7 / z}" ${blue}/>`);
      } else parts.push(shown);
      const holder = h('div');
      holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" style="position: absolute; inset: 0; width: 100%; height: 100%;"><g transform="translate(${x} ${y}) scale(${z})">${parts.join('')}</g></svg>`;
      return [holder.firstChild];
    },
  };
}
