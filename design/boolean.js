// Union, subtract, intersect and exclude on real curves, so the result stays editable.
// Every outline is cut where outlines cross. A piece is kept when one side of it is inside the result and the other is not.
import { sidesOf, pointOn, splitCurve, turningPoints } from './path.js';

const NEAR = 0.02;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const boxOf = (p) => { const xs = p.map((q) => q.x), ys = p.map((q) => q.y); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const apart = (a, b, e = 0) => a[2] + e < b[0] || b[2] + e < a[0] || a[3] + e < b[1] || b[3] + e < a[1];
const flat = ([a, b, c, d]) => {
  const l = gap(a, d) || 1e-9, off = (q) => Math.abs((d.x - a.x) * (a.y - q.y) - (a.x - q.x) * (d.y - a.y)) / l;
  return gap(a, d) < 1e-3 ? gap(a, b) + gap(a, c) < 0.01 : off(b) < 0.002 && off(c) < 0.002 && gap(a, b) <= l * 1.01 && gap(c, d) <= l * 1.01;
};

function crossLines(a, b, c, d) {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y }, k = r.x * s.y - r.y * s.x;
  if (Math.abs(k) < 1e-9 * (Math.hypot(r.x, r.y) * Math.hypot(s.x, s.y) + 1e-9)) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / k, u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / k;
  return t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 ? [t, u] : null;
}

function crossings(one, two) {
  const out = [];
  let budget = 6000;
  const visit = (a, a0, a1, b, b0, b1, depth) => {
    if (budget-- < 0 || apart(boxOf(a), boxOf(b), 1e-6)) return;
    const fa = depth > 40 || flat(a), fb = depth > 40 || flat(b);
    if (fa && fb) {
      const hit = crossLines(a[0], a[3], b[0], b[3]);
      if (hit) out.push([a0 + (a1 - a0) * hit[0], b0 + (b1 - b0) * hit[1]]);
      return;
    }
    const am = (a0 + a1) / 2, bm = (b0 + b1) / 2;
    const as = fa ? [[a, a0, a1]] : splitCurve(a, 0.5).map((p, i) => [p, i ? am : a0, i ? a1 : am]);
    const bs = fb ? [[b, b0, b1]] : splitCurve(b, 0.5).map((p, i) => [p, i ? bm : b0, i ? b1 : bm]);
    for (const x of as) for (const y of bs) visit(...x, ...y, depth + 1);
  };
  visit(one.p, 0, 1, two.p, 0, 1, 0);
  return budget < 0 ? [] : out; // running out means the curves lie on top of each other
}

// Where a point lies on a side, if it does.
function whereOn(q, side) {
  const b = side.box;
  if (q.x < b[0] - NEAR || q.x > b[2] + NEAR || q.y < b[1] - NEAR || q.y > b[3] + NEAR) return null;
  if (side.line) {
    const [a, , , d] = side.p, l = (d.x - a.x) ** 2 + (d.y - a.y) ** 2 || 1e-9, t = Math.max(0, Math.min(1, ((q.x - a.x) * (d.x - a.x) + (q.y - a.y) * (d.y - a.y)) / l));
    return gap(pointOn([a, a, d, d], 0) && { x: a.x + (d.x - a.x) * t, y: a.y + (d.y - a.y) * t }, q) < NEAR ? t : null;
  }
  let t = 0, best = Infinity;
  for (let i = 0; i <= 32; i++) { const d = gap(pointOn(side.p, i / 32), q); if (d < best) { best = d; t = i / 32; } }
  for (let step = 1 / 64; step > 1e-7; step /= 2) for (const s of [t - step, t + step]) if (s >= 0 && s <= 1) { const d = gap(pointOn(side.p, s), q); if (d < best) { best = d; t = s; } }
  return best < NEAR ? t : null;
}

const straight = (a, d) => [a, { x: a.x + (d.x - a.x) / 3, y: a.y + (d.y - a.y) / 3 }, { x: a.x + ((d.x - a.x) * 2) / 3, y: a.y + ((d.y - a.y) * 2) / 3 }, d];
export function outlines(runs) {
  const sides = [];
  for (const run of runs) {
    if (run.nodes.length < 2) continue;
    for (const s of sidesOf({ closed: true, nodes: run.nodes })) {
      const line = s.line || (!run.closed && s.i === run.nodes.length - 1);
      const p = line ? straight(s.p[0], s.p[3]) : s.p;
      if (gap(p[0], p[3]) > 1e-4 || !line) sides.push({ p, line, box: boxOf(p) });
    }
  }
  return sides;
}

// Pieces that only go up or only go down, for counting how often an outline wraps around a point.
function climbs(sides) {
  return sides.flatMap((s) => {
    const cuts = [0, ...(s.line ? [] : turningPoints(s.p, 'y')), 1];
    return cuts.slice(1).map((t1, i) => { const t0 = cuts[i]; return { p: s.p, line: s.line, t0, t1, y0: pointOn(s.p, t0).y, y1: pointOn(s.p, t1).y, box: s.box }; });
  });
}
function insideOf(list, q, evenodd) {
  let wind = 0;
  for (const c of list) {
    const up = c.y1 > c.y0, lo = up ? c.y0 : c.y1, hi = up ? c.y1 : c.y0;
    if (q.y < lo || q.y >= hi || q.x > c.box[2]) continue;
    let x;
    if (q.x < c.box[0]) x = Infinity;
    else {
      let a = c.t0, b = c.t1;
      for (let i = 0; i < 44; i++) { const m = (a + b) / 2; if ((pointOn(c.p, m).y > q.y) === up) b = m; else a = m; }
      x = pointOn(c.p, (a + b) / 2).x;
    }
    if (x > q.x) wind += up ? 1 : -1;
  }
  return evenodd ? wind % 2 !== 0 : wind !== 0;
}
export const contains = (runs, q, evenodd = false) => insideOf(climbs(outlines(runs)), q, evenodd);

const part = (p, t0, t1) => {
  if (t0 > t1) return part(p, t1, t0).reverse();
  const right = t0 > 0 ? splitCurve(p, t0)[1] : p;
  return t1 < 1 ? splitCurve(right, (t1 - t0) / (1 - t0))[0] : right;
};

// shapes: [{ runs, evenodd }], bottom layer first. Returns runs.
export function combine(kind, shapes) {
  const sets = shapes.map((s) => { const sides = outlines(s.runs); return { sides, climbs: climbs(sides), evenodd: !!s.evenodd }; });
  const inside = (q) => {
    const hits = sets.map((s) => insideOf(s.climbs, q, s.evenodd));
    if (kind === 'intersect') return hits.length > 0 && hits.every(Boolean);
    if (kind === 'exclude') return hits.filter(Boolean).length % 2 === 1;
    if (kind === 'subtract') return !!hits[0] && !hits.slice(1).some(Boolean);
    return hits.some(Boolean);
  };
  const all = sets.flatMap((s) => s.sides);
  for (const s of all) s.cuts = [0, 1];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (apart(a.box, b.box, NEAR)) continue;
      for (const [t, u] of a.line && b.line ? [crossLines(a.p[0], a.p[3], b.p[0], b.p[3])].filter(Boolean) : crossings(a, b)) { a.cuts.push(t); b.cuts.push(u); }
      for (const q of [b.p[0], b.p[3]]) { const t = whereOn(q, a); if (t !== null) a.cuts.push(t); }
      for (const q of [a.p[0], a.p[3]]) { const t = whereOn(q, b); if (t !== null) b.cuts.push(t); }
    }
  }

  const corners = [];
  const corner = (q) => { let i = corners.findIndex((c) => gap(c, q) < NEAR * 2); if (i < 0) i = corners.push(q) - 1; return i; };
  const pieces = [], seen = new Map();
  for (const side of all) {
    const cuts = side.cuts.map((t) => Math.max(0, Math.min(1, t))).sort((a, b) => a - b), keep = [0];
    for (const t of cuts) if (t > keep.at(-1) && gap(pointOn(side.p, t), pointOn(side.p, keep.at(-1))) > NEAR) keep.push(t);
    if (keep.at(-1) !== 1) { if (keep.length > 1 && gap(pointOn(side.p, keep.at(-1)), side.p[3]) <= NEAR) keep.pop(); keep.push(1); }
    for (let i = 1; i < keep.length; i++) {
      const [t0, t1] = [keep[i - 1], keep[i]], p = part(side.p, t0, t1), from = corner(p[0]), to = corner(p[3]);
      if (from === to && gap(p[1], p[0]) < NEAR * 2) continue;
      const mid = pointOn(p, 0.5), key = `${Math.min(from, to)}-${Math.max(from, to)}`;
      if ((seen.get(key) ?? []).some((m) => gap(m, mid) < NEAR * 3)) continue; // the same line twice
      seen.set(key, [...(seen.get(key) ?? []), mid]);
      const a = pointOn(p, 0.499), b = pointOn(p, 0.501), l = gap(a, b) || 1e-9, n = { x: (-(b.y - a.y) / l) * 0.03, y: ((b.x - a.x) / l) * 0.03 };
      const right = inside({ x: mid.x + n.x, y: mid.y + n.y }), left = inside({ x: mid.x - n.x, y: mid.y - n.y });
      if (right !== left) pieces.push(right ? { side, t0, t1, from, to } : { side, t0: t1, t1: t0, from: to, to: from });
    }
  }

  const runs = [];
  while (pieces.length) {
    const loop = [pieces.pop()];
    while (loop.at(-1).to !== loop[0].from) {
      const i = pieces.findIndex((c) => c.from === loop.at(-1).to);
      if (i < 0) break;
      loop.push(...pieces.splice(i, 1));
    }
    // Rejoin pieces of the same side that were cut where nothing happened.
    const joins = (a, b) => (a.side === b.side && Math.abs(a.t1 - b.t0) < 1e-9 && a.t1 > a.t0 === b.t1 > b.t0) || (a.side.line && b.side.line && inLine(a, b));
    const inLine = (a, b) => { const [p, q, r] = [corners[a.from], corners[a.to], corners[b.to]], l = gap(p, r); return l > NEAR && Math.abs((r.x - p.x) * (p.y - q.y) - (p.x - q.x) * (r.y - p.y)) / l < 0.01 && (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) > 0; };
    const merge = (a, b) => (a.side === b.side ? { ...a, t1: b.t1, to: b.to } : { ...a, side: { line: true, p: straight(corners[a.from], corners[b.to]) }, t0: 0, t1: 1, to: b.to });
    const tidy = [];
    for (const c of loop) if (tidy.length && joins(tidy.at(-1), c)) tidy[tidy.length - 1] = merge(tidy.at(-1), c); else tidy.push(c);
    if (tidy.length > 2 && joins(tidy.at(-1), tidy[0])) tidy[0] = merge(tidy.pop(), tidy[0]);
    if (tidy.length < 2 && tidy[0].side.line) continue;
    const nodes = tidy.map((c) => ({ x: corners[c.from].x, y: corners[c.from].y }));
    tidy.forEach((c, i) => {
      if (c.side.line) return;
      const p = part(c.side.p, c.t0, c.t1), next = nodes[(i + 1) % nodes.length];
      Object.assign(nodes[i], { ox: p[1].x, oy: p[1].y });
      Object.assign(next, { ix: p[2].x, iy: p[2].y });
    });
    runs.push({ closed: true, nodes });
  }
  return runs;
}
