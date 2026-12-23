// Geometry for vector layers: matrices, paths as editable points, and shape outlines. No DOM here.

/* ---------- Matrices, as [a, b, c, d, e, f] ---------- */

export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export function inv([a, b, c, d, e, f]) {
  const k = a * d - b * c || 1e-9;
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k];
}
export const at = (m, p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const move = (dx, dy) => [1, 0, 0, 1, dx, dy];
export function turn(deg, c = { x: 0, y: 0 }) {
  const r = (deg * Math.PI) / 180, s = Math.sin(r), k = Math.cos(r);
  return [k, s, -s, k, c.x - k * c.x + s * c.y, c.y - s * c.x - k * c.y];
}
export const angleOf = (m) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
export const round = (n, k = 1000) => Math.round(n * k) / k + 0;

/* ---------- Boxes ---------- */

export const cornersOf = (b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];
export const centerOf = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export function boxAround(points) {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/* ---------- Paths ----------
   A path is a list of runs: { closed, nodes }. A node is { x, y, ix, iy, ox, oy }:
   the point, its incoming handle and its outgoing handle. Handles are missing on straight sides. */

export const hasIn = (n) => n.ix !== undefined;
export const hasOut = (n) => n.ox !== undefined;
const same = (a, b, e = 1e-4) => Math.abs(a.x - b.x) < e && Math.abs(a.y - b.y) < e;

function arcToCubics(p0, rx, ry, rotation, large, sweep, p) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || same(p0, p)) return [];
  const phi = (rotation * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0.x - p.x) / 2, dy = (p0.y - p.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const grow = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (grow > 1) { rx *= Math.sqrt(grow); ry *= Math.sqrt(grow); }
  const top = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, top / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
  const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p.x) / 2, cy = sin * cx1 + cos * cy1 + (p0.y + p.y) / 2;
  const start = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let delta = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - start;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  const count = Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-6), step = delta / count, out = [];
  const t = (4 / 3) * Math.tan(step / 4);
  const map = (x, y) => ({ x: cos * rx * x - sin * ry * y + cx, y: sin * rx * x + cos * ry * y + cy });
  for (let i = 0; i < count; i++) {
    const a = start + i * step, b = a + step;
    out.push([map(Math.cos(a) - t * Math.sin(a), Math.sin(a) + t * Math.cos(a)), map(Math.cos(b) + t * Math.sin(b), Math.sin(b) - t * Math.cos(b)), map(Math.cos(b), Math.sin(b))]);
  }
  out.at(-1)[2] = p;
  return out;
}

export function parsePath(d) {
  const runs = [];
  let run = null, p = { x: 0, y: 0 }, start = p, lastC = null, lastQ = null;
  const node = () => run.nodes.at(-1);
  const begin = (q) => { run = { closed: false, nodes: [{ x: q.x, y: q.y }] }; runs.push(run); };
  const ensure = () => { if (!run) begin(p); };
  const lineTo = (q) => { ensure(); run.nodes.push({ x: q.x, y: q.y }); p = q; };
  const curveTo = (a, b, q) => { ensure(); Object.assign(node(), { ox: a.x, oy: a.y }); run.nodes.push({ x: q.x, y: q.y, ix: b.x, iy: b.y }); p = q; };
  for (const [, cmd, args] of String(d ?? '').matchAll(/([a-z])([^a-z]*(?:e[-+]?\d[^a-z]*)*)/gi)) {
    const C = cmd.toUpperCase(), rel = cmd !== C;
    let n;
    if (C === 'A') { // arc flags may be written without spaces
      n = [];
      const re = /\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy, flag = /\s*,?\s*([01])/y;
      for (let pos = 0, i = 0; ; i++) { const r = i % 7 === 3 || i % 7 === 4 ? flag : re; r.lastIndex = pos; const m = r.exec(args); if (!m) break; n.push(Number(m[1])); pos = r.lastIndex; }
    } else n = (args.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    const pt = (i) => ({ x: n[i] + (rel ? p.x : 0), y: n[i + 1] + (rel ? p.y : 0) });
    const size = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[C];
    if (C === 'Z') {
      if (run) {
        run.closed = true;
        const first = run.nodes[0], last = node();
        if (run.nodes.length > 1 && same(first, last, 1e-3)) { if (hasIn(last)) Object.assign(first, { ix: last.ix, iy: last.iy }); run.nodes.pop(); }
      }
      p = start; run = null; lastC = lastQ = null;
      continue;
    }
    if (!size) continue;
    for (let i = 0; i + size <= n.length; i += size) {
      if (C === 'M') { if (i === 0) { const q = pt(i); p = start = q; begin(q); } else lineTo(pt(i)); }
      if (C === 'L') lineTo(pt(i));
      if (C === 'H') lineTo({ x: n[i] + (rel ? p.x : 0), y: p.y });
      if (C === 'V') lineTo({ x: p.x, y: n[i] + (rel ? p.y : 0) });
      if (C === 'C') { const [a, b, q] = [pt(i), pt(i + 2), pt(i + 4)]; curveTo(a, b, q); lastC = b; }
      if (C === 'S') { const a = lastC ? { x: 2 * p.x - lastC.x, y: 2 * p.y - lastC.y } : p, b = pt(i), q = pt(i + 2); curveTo(a, b, q); lastC = b; }
      if (C === 'Q' || C === 'T') {
        const c = C === 'Q' ? pt(i) : lastQ ? { x: 2 * p.x - lastQ.x, y: 2 * p.y - lastQ.y } : p, q = pt(C === 'Q' ? i + 2 : i), from = p;
        const near = (s) => ({ x: s.x + (2 / 3) * (c.x - s.x), y: s.y + (2 / 3) * (c.y - s.y) });
        curveTo(near(from), near(q), q); lastQ = c;
      }
      if (C === 'A') { const q = pt(i + 5), list = arcToCubics(p, n[i], n[i + 1], n[i + 2], !!n[i + 3], !!n[i + 4], q); if (list.length) list.forEach((c) => curveTo(...c)); else lineTo(q); }
      if (C !== 'C' && C !== 'S') lastC = null;
      if (C !== 'Q' && C !== 'T') lastQ = null;
    }
  }
  return runs;
}

const f = (n) => round(n);
export function toD(runs) {
  return runs.filter((r) => r.nodes.length).map((run) => {
    const [first] = run.nodes;
    const seg = (a, b) => (hasOut(a) || hasIn(b)
      ? `C${f(a.ox ?? a.x)} ${f(a.oy ?? a.y)} ${f(b.ix ?? b.x)} ${f(b.iy ?? b.y)} ${f(b.x)} ${f(b.y)}` : `L${f(b.x)} ${f(b.y)}`);
    let out = `M${f(first.x)} ${f(first.y)}`;
    for (let i = 1; i < run.nodes.length; i++) out += ` ${seg(run.nodes[i - 1], run.nodes[i])}`;
    if (run.closed) { const last = run.nodes.at(-1); out += `${hasOut(last) || hasIn(first) ? ` ${seg(last, first)}` : ''} Z`; }
    return out;
  }).join(' ');
}

export const mapNode = (m, n) => {
  const out = { ...n, ...at(m, n) };
  if (hasIn(n)) { const p = at(m, { x: n.ix, y: n.iy }); out.ix = p.x; out.iy = p.y; }
  if (hasOut(n)) { const p = at(m, { x: n.ox, y: n.oy }); out.ox = p.x; out.oy = p.y; }
  return out;
};
export const mapRuns = (m, runs) => runs.map((r) => ({ closed: r.closed, nodes: r.nodes.map((n) => mapNode(m, n)) }));

// The sides of a run, each as four curve points. `line` marks straight ones.
export function sidesOf(run) {
  const n = run.nodes, count = run.closed ? n.length : n.length - 1;
  return Array.from({ length: Math.max(0, count) }, (_, i) => {
    const a = n[i], b = n[(i + 1) % n.length];
    return { i, j: (i + 1) % n.length, line: !hasOut(a) && !hasIn(b), p: [{ x: a.x, y: a.y }, { x: a.ox ?? a.x, y: a.oy ?? a.y }, { x: b.ix ?? b.x, y: b.iy ?? b.y }, { x: b.x, y: b.y }] };
  });
}

export function pointOn([a, b, c, d], t) {
  const u = 1 - t, k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
  return { x: k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x, y: k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y };
}
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export function splitCurve([a, b, c, d], t) {
  const ab = lerp(a, b, t), bc = lerp(b, c, t), cd = lerp(c, d, t), abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t), m = lerp(abc, bcd, t);
  return [[a, ab, abc, m], [m, bcd, cd, d]];
}
// Where a curve turns around on one axis.
export function turningPoints(p, axis) {
  const [a, b, c, d] = p.map((q) => q[axis]);
  const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
  const roots = Math.abs(A) < 1e-9 ? (Math.abs(B) < 1e-9 ? [] : [-C / B]) : (() => { const q = B * B - 4 * A * C; if (q < 0) return []; const s = Math.sqrt(q); return [(-B + s) / (2 * A), (-B - s) / (2 * A)]; })();
  return roots.filter((t) => t > 1e-6 && t < 1 - 1e-6).sort((x, y) => x - y);
}
export function boundsOf(runs, m) {
  const points = [];
  for (const run of m ? mapRuns(m, runs) : runs) {
    for (const n of run.nodes) points.push(n);
    for (const { p, line } of sidesOf(run)) if (!line) for (const axis of ['x', 'y']) for (const t of turningPoints(p, axis)) points.push(pointOn(p, t));
  }
  return boxAround(points);
}

export function nearestOn(p, side) {
  let best = { t: 0, d: Infinity };
  const test = (t) => { const q = pointOn(side.p, t), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < best.d) best = { t, d, x: q.x, y: q.y }; };
  for (let i = 0; i <= 24; i++) test(i / 24);
  for (let step = 1 / 48; step > 1e-5; step /= 2) { const { t } = best; test(Math.max(0, t - step)); test(Math.min(1, t + step)); }
  return best;
}

// Adds a point to a side without changing the shape. Returns its number in the run.
export function insertPoint(run, index, t) {
  const side = sidesOf(run)[index], a = run.nodes[side.i], b = run.nodes[side.j];
  const q = pointOn(side.p, t);
  let made = { x: q.x, y: q.y };
  if (side.line) made = lerp(a, b, t);
  else {
    const [l, r] = splitCurve(side.p, t);
    Object.assign(a, { ox: l[1].x, oy: l[1].y });
    Object.assign(b, { ix: r[2].x, iy: r[2].y });
    made = { ...made, ix: l[2].x, iy: l[2].y, ox: r[1].x, oy: r[1].y };
  }
  run.nodes.splice(side.i + 1, 0, made);
  return side.i + 1;
}

export function reverseRun(run) {
  run.nodes = run.nodes.map(({ x, y, ix, iy, ox, oy }) => ({ x, y, ...(ox !== undefined ? { ix: ox, iy: oy } : {}), ...(ix !== undefined ? { ox: ix, oy: iy } : {}) })).reverse();
  return run;
}

// 2: handles mirror angle and length, 1: angle only, 0: independent.
export function mirrorOf(n) {
  if (!hasIn(n) || !hasOut(n)) return 0;
  const a = { x: n.ix - n.x, y: n.iy - n.y }, b = { x: n.ox - n.x, y: n.oy - n.y }, la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
  if (la < 1e-3 || lb < 1e-3) return 0;
  const cross = Math.abs(a.x * b.y - a.y * b.x) / (la * lb), dot = a.x * b.x + a.y * b.y;
  if (cross > 0.01 || dot > 0) return 0;
  return Math.abs(la - lb) < 0.02 + la * 0.005 ? 2 : 1;
}

/* ---------- Shapes ---------- */

const K = 0.5522847498;
export function ellipseRuns(b) {
  const { x, y } = centerOf(b), rx = b.w / 2, ry = b.h / 2, kx = rx * K, ky = ry * K;
  return [{ closed: true, nodes: [
    { x, y: y - ry, ix: x - kx, iy: y - ry, ox: x + kx, oy: y - ry }, { x: x + rx, y, ix: x + rx, iy: y - ky, ox: x + rx, oy: y + ky },
    { x, y: y + ry, ix: x + kx, iy: y + ry, ox: x - kx, oy: y + ry }, { x: x - rx, y, ix: x - rx, iy: y + ky, ox: x - rx, oy: y - ky },
  ] }];
}
export const rectRuns = (b) => [{ closed: true, nodes: cornersOf(b) }];

// Arc like Figma's: start and sweep in degrees, ratio is the size of the hole.
function arcRuns(b, { start = 0, sweep = 270, ratio = 0 }) {
  const c = centerOf(b), full = Math.abs(sweep) >= 359.99;
  const ring = (k, from, size) => {
    const rx = (b.w / 2) * k, ry = (b.h / 2) * k, steps = Math.max(1, Math.ceil(Math.abs(size) / 90 - 1e-6)), step = ((size / steps) * Math.PI) / 180, t = (4 / 3) * Math.tan(step / 4);
    return Array.from({ length: steps + 1 }, (_, i) => {
      const a = (from * Math.PI) / 180 + i * step, cos = Math.cos(a), sin = Math.sin(a), n = { x: c.x + rx * cos, y: c.y + ry * sin };
      if (i) { n.ix = c.x + rx * (cos + t * sin); n.iy = c.y + ry * (sin - t * cos); }
      if (i < steps) { n.ox = c.x + rx * (cos - t * sin); n.oy = c.y + ry * (sin + t * cos); }
      return n;
    });
  };
  const wrap = (nodes) => { const last = nodes.pop(); Object.assign(nodes[0], { ix: last.ix, iy: last.iy }); return { closed: true, nodes }; };
  if (full) return [wrap(ring(1, start, 360)), ...(ratio > 0 ? [wrap(ring(ratio, start, -360))] : [])];
  const outer = ring(1, start, sweep);
  return [{ closed: true, nodes: ratio > 0 ? [...outer, ...ring(ratio, start + sweep, -sweep)] : [...outer, { x: c.x, y: c.y }] }];
}

function starRuns(b, count, ratio) {
  const c = centerOf(b), nodes = [], total = ratio === null ? count : count * 2;
  for (let i = 0; i < total; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / total, k = ratio !== null && i % 2 ? ratio : 1;
    nodes.push({ x: c.x + (b.w / 2) * k * Math.cos(a), y: c.y + (b.h / 2) * k * Math.sin(a) });
  }
  return [{ closed: true, nodes }];
}

// Rounds corners between straight sides. radius: one number, or one per corner.
export function roundCorners(runs, radius) {
  const of = (i) => (Array.isArray(radius) ? radius[i] ?? 0 : radius);
  if (Array.isArray(radius) ? !radius.some((r) => r > 0) : !(radius > 0)) return runs;
  return runs.map((run) => {
    const n = run.nodes, last = n.length - 1;
    if (n.length < 3) return run;
    const out = [];
    n.forEach((p, i) => {
      const a = n[i ? i - 1 : last], b = n[i === last ? 0 : i + 1], r = of(i);
      if (!(r > 0) || (!run.closed && (i === 0 || i === last)) || hasIn(p) || hasOut(p) || hasOut(a) || hasIn(b)) { out.push({ ...p }); return; }
      const la = Math.hypot(a.x - p.x, a.y - p.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
      if (la < 1e-6 || lb < 1e-6) { out.push({ ...p }); return; }
      const ua = { x: (a.x - p.x) / la, y: (a.y - p.y) / la }, ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
      const angle = Math.acos(Math.max(-1, Math.min(1, ua.x * ub.x + ua.y * ub.y)));
      if (angle < 0.01 || angle > Math.PI - 0.01) { out.push({ ...p }); return; }
      const free = (l, other) => (of(other) > 0 && Array.isArray(radius) ? (l * r) / (r + of(other)) : l / 2);
      const cut = Math.min(r / Math.tan(angle / 2), free(la, i ? i - 1 : last), free(lb, i === last ? 0 : i + 1)), real = cut * Math.tan(angle / 2);
      const k = cut - (4 / 3) * Math.tan((Math.PI - angle) / 4) * real;
      out.push({ x: p.x + ua.x * cut, y: p.y + ua.y * cut, ox: p.x + ua.x * k, oy: p.y + ua.y * k }, { x: p.x + ub.x * cut, y: p.y + ub.y * cut, ix: p.x + ub.x * k, iy: p.y + ub.y * k });
    });
    return { closed: run.closed, nodes: out };
  });
}

// The corners of a shape before rounding, turned over when it was flipped.
export function shapeRuns(kind, box, o) {
  const runs = kind === 'arc' ? arcRuns(box, o) : kind === 'star' ? starRuns(box, o.count ?? 5, o.ratio ?? 0.382) : kind === 'polygon' ? starRuns(box, o.count ?? 3, null) : rectRuns(box);
  if (!o.flip) return runs;
  const c = centerOf(box), sx = o.flip.includes('x') ? -1 : 1, sy = o.flip.includes('y') ? -1 : 1;
  return mapRuns([sx, 0, 0, sy, c.x - sx * c.x, c.y - sy * c.y], runs);
}

/* ---------- Pencil ---------- */

// Fits smooth curves through a hand-drawn line (Schneider's method).
export function fitCurve(points, error) {
  const pts = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > 1e-6);
  if (pts.length < 2) return pts.map(({ x, y }) => ({ x, y }));
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y }), unit = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; }, dot = (a, b) => a.x * b.x + a.y * b.y;
  const curves = [];
  const fit = (list, t1, t2, depth) => {
    const first = list[0], last = list.at(-1), reach = Math.hypot(last.x - first.x, last.y - first.y);
    const along = (k) => [first, { x: first.x + t1.x * k, y: first.y + t1.y * k }, { x: last.x + t2.x * k, y: last.y + t2.y * k }, last];
    if (list.length === 2) { curves.push(along(reach / 3)); return; }
    let u = [0];
    for (let i = 1; i < list.length; i++) u.push(u[i - 1] + Math.hypot(list[i].x - list[i - 1].x, list[i].y - list[i - 1].y));
    u = u.map((v) => v / u.at(-1));
    let curve, worst, where;
    for (let round = 0; round < 5; round++) {
      let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
      list.forEach((p, i) => {
        const t = u[i], v = 1 - t, b0 = v * v * v, b1 = 3 * v * v * t, b2 = 3 * v * t * t, b3 = t * t * t;
        const a1 = { x: t1.x * b1, y: t1.y * b1 }, a2 = { x: t2.x * b2, y: t2.y * b2 }, r = { x: p.x - first.x * (b0 + b1) - last.x * (b2 + b3), y: p.y - first.y * (b0 + b1) - last.y * (b2 + b3) };
        c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2); x0 += dot(a1, r); x1 += dot(a2, r);
      });
      const det = c00 * c11 - c01 * c01;
      let k1 = det ? (x0 * c11 - x1 * c01) / det : 0, k2 = det ? (c00 * x1 - c01 * x0) / det : 0;
      if (k1 < reach * 1e-3 || k2 < reach * 1e-3 || k1 > reach * 4 || k2 > reach * 4) k1 = k2 = reach / 3;
      curve = [first, { x: first.x + t1.x * k1, y: first.y + t1.y * k1 }, { x: last.x + t2.x * k2, y: last.y + t2.y * k2 }, last];
      worst = 0; where = list.length >> 1;
      list.forEach((p, i) => { const q = pointOn(curve, u[i]), d = Math.hypot(q.x - p.x, q.y - p.y); if (d > worst) { worst = d; where = i; } });
      if (worst < error) { curves.push(curve); return; }
      if (worst > error * 6) break;
      u = list.map((p, i) => (i === 0 ? 0 : i === list.length - 1 ? 1 : nearestT(curve, p, u[i])));
    }
    if (depth > 24) { curves.push(curve); return; }
    where = Math.max(1, Math.min(list.length - 2, where));
    const mid = unit(sub(list[where - 1], list[where + 1]));
    fit(list.slice(0, where + 1), t1, mid, depth + 1);
    fit(list.slice(where), { x: -mid.x, y: -mid.y }, t2, depth + 1);
  };
  const look = Math.min(3, pts.length - 1);
  fit(pts, unit(sub(pts[look], pts[0])), unit(sub(pts.at(-1 - look), pts.at(-1))), 0);
  const nodes = [{ x: curves[0][0].x, y: curves[0][0].y }];
  for (const [, a, b, q] of curves) { Object.assign(nodes.at(-1), { ox: a.x, oy: a.y }); nodes.push({ x: q.x, y: q.y, ix: b.x, iy: b.y }); }
  return nodes;
}
function nearestT(curve, p, t) {
  for (let step = 0.02; step > 1e-4; step /= 2) {
    const d = (s) => { const q = pointOn(curve, s); return (q.x - p.x) ** 2 + (q.y - p.y) ** 2; };
    const lo = Math.max(0, t - step), hi = Math.min(1, t + step);
    if (d(lo) < d(t)) t = lo; else if (d(hi) < d(t)) t = hi;
  }
  return t;
}
