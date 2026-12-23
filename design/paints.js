// Lists of fills, strokes and effects, as in Figma. The first item is at the bottom, the last one on top.
//
// One color or gradient is written straight on the layer. Several paints, pictures and hidden paints go in a
// <pattern data-paints> that the layer points at. Effects SVG has no word for go in a <filter data-effects>.
import { round } from './path.js';
import * as L from './layers.js';

// The tile is three times the layer, so strokes outside it are covered too. Inside, the layer runs from 1 to 2.
const REF = /url\(["']?#([^"')]+)["']?\)/;
const find = (svg, id) => svg?.querySelector(`[id="${CSS.escape(id)}"]`) ?? null;
const paintsDef = (el, prop) => { const id = (el.getAttribute(prop) ?? '').match(REF)?.[1], p = id && find(el.ownerSVGElement, id); return p?.localName === 'pattern' && p.hasAttribute('data-paints') ? p : null; };
const stopsOf = (g) => [...g.querySelectorAll('stop')].map((s) => ({ color: s.getAttribute('stop-color') ?? '#000000', at: Number.parseFloat(s.getAttribute('offset')) || 0, ...(s.hasAttribute('stop-opacity') ? { opacity: s.getAttribute('stop-opacity') } : {}) }));

// Each paint is { color }, { kind: 'linear' | 'radial', angle, stops } or { image, fit, size }, and may be { hidden }.
export function readPaints(el, prop) {
  const def = paintsDef(el, prop);
  if (def) {
    return [...def.children].map((c) => {
      const extra = c.getAttribute('display') === 'none' ? { hidden: true } : {};
      if (c.localName === 'image') return { image: c.getAttribute('href'), fit: c.getAttribute('data-fit') ?? 'fill', size: c.getAttribute('data-size'), ...(c.getAttribute('data-fit') === 'crop' ? { crop: ['x', 'y', 'width', 'height'].map((a) => c.getAttribute(a)) } : {}), ...extra };
      const g = find(el.ownerSVGElement, (c.getAttribute('fill') ?? '').match(REF)?.[1] ?? '');
      return g ? { kind: g.localName === 'linearGradient' ? 'linear' : 'radial', angle: Number(g.getAttribute('data-angle') ?? 90), stops: stopsOf(g), ...extra } : { color: c.getAttribute('fill'), ...extra };
    });
  }
  const g = L.gradientOf(el, prop);
  if (g) return [{ kind: g.kind, angle: g.angle, stops: g.stops.map((s) => ({ color: s.color, at: s.at, ...(s.opacity ? { opacity: s.opacity } : {}) })) }];
  const own = el.hasAttribute('class') || el.style?.getPropertyValue(prop) ? null : el.getAttribute(prop), color = own ?? L.paintOf(el, prop);
  return !color || color === 'none' || /^url/.test(color) ? [] : [{ color }];
}

export function writePaints(el, prop, list) {
  const [one] = list, svg = el.ownerSVGElement, doc = el.ownerDocument;
  if (!list.length) return L.setPaint(el, prop, 'none');
  if (list.length === 1 && !one.hidden && !one.image) return one.kind ? (paintsDef(el, prop) && el.removeAttribute(prop), L.setGradient(el, prop, one)) : L.setPaint(el, prop, one.color);
  const old = paintsDef(el, prop), def = old ?? L.make(doc, 'pattern', { id: L.freeId(svg, 'paint'), 'data-paints': '', x: -1, y: -1, width: 3, height: 3, patternContentUnits: 'objectBoundingBox' });
  if (!old) L.defsOf(svg).append(def);
  def.replaceChildren(...list.map((p) => {
    const show = p.hidden ? { display: 'none' } : {};
    if (p.image) return L.make(doc, 'image', { href: p.image, 'data-fit': p.fit ?? 'fill', 'data-size': p.size, preserveAspectRatio: 'none', x: p.crop?.[0] ?? 1, y: p.crop?.[1] ?? 1, width: p.crop?.[2] ?? 1, height: p.crop?.[3] ?? 1, ...show });
    let fill = p.color;
    if (p.kind) {
      const id = L.freeId(svg, 'gradient'), linear = p.kind === 'linear', r = ((p.angle ?? 90) * Math.PI) / 180, k = 1 / Math.max(Math.abs(Math.cos(r)), Math.abs(Math.sin(r))), x = (Math.cos(r) / 2) * k, y = (Math.sin(r) / 2) * k;
      const g = L.make(doc, linear ? 'linearGradient' : 'radialGradient', { id, gradientUnits: 'userSpaceOnUse', 'data-angle': p.angle ?? 90, ...(linear ? { x1: round(1.5 - x), y1: round(1.5 - y), x2: round(1.5 + x), y2: round(1.5 + y) } : { cx: 1.5, cy: 1.5, r: 0.5 }) });
      g.append(...p.stops.map((s) => L.make(doc, 'stop', { offset: `${round(s.at)}%`, 'stop-color': s.color, 'stop-opacity': s.opacity })));
      L.defsOf(svg).append(g);
      fill = `url(#${id})`;
    }
    return L.make(doc, 'rect', { x: 0, y: 0, width: 3, height: 3, fill, ...show });
  }));
  L.setPaint(el, prop, `url(#${def.id})`);
  fitPaints(el);
}

// Pictures keep their proportions when the layer changes shape.
export function fitPaints(el) {
  for (const prop of ['fill', 'stroke']) {
    const def = el.getAttribute(prop)?.startsWith('url') ? paintsDef(el, prop) : null;
    for (const img of def?.querySelectorAll(':scope > image') ?? []) {
      const b = L.boxOf(el), [iw, ih] = (img.getAttribute('data-size') ?? '').split(' ').map(Number), fit = img.getAttribute('data-fit');
      if (fit === 'crop') continue; // the part of the picture chosen in Figma stays
      let w = 1, h = 1;
      if (iw && ih && b.w && b.h && fit !== 'stretch') { const k = (fit === 'fit' ? Math.min : Math.max)(b.w / iw, b.h / ih); w = (iw * k) / b.w; h = (ih * k) / b.h; }
      for (const [k, v] of [['x', 1 + (1 - w) / 2], ['y', 1 + (1 - h) / 2], ['width', w], ['height', h]]) img.setAttribute(k, round(v, 1e6));
    }
  }
  fitEffects(el);
}

/* ---------- Effects ---------- */

const num = (v) => Number.parseFloat(v) || 0;
const effectsDef = (el) => { const id = (el.getAttribute('filter') ?? '').match(REF)?.[1], d = id && find(el.ownerSVGElement, id); return d?.hasAttribute('data-effects') ? d : null; };
// Each effect is { kind: 'shadow' | 'inner', x, y, blur, spread, color } or { kind: 'blur', blur }, and may be { hidden }.
// CSS drop-shadow() is twice as soft as a box-shadow or a Figma shadow with the same number, so CSS holds half of it.
export function readEffects(el) {
  const def = effectsDef(el);
  if (def) { try { return JSON.parse(def.getAttribute('data-effects')); } catch { return []; } }
  const css = el.style.filter;
  if (!css || css === 'none') return [];
  return [...css.matchAll(/(drop-shadow|blur)\(((?:[^()]|\([^()]*\))*)\)/g)].map(([, kind, body]) => {
    if (kind === 'blur') return { kind, blur: num(body) };
    const color = body.match(/[a-z]+\([^)]*\)|#[0-9a-f]+/i)?.[0] ?? '#000000', [x = 0, y = 0, blur = 0] = body.replace(color, '').trim().split(/\s+/).map(num);
    return { kind: 'shadow', x, y, blur: blur * 2, color };
  });
}
export function writeEffects(el, list) {
  const svg = el.ownerSVGElement, doc = el.ownerDocument, old = effectsDef(el);
  el.removeAttribute('filter');
  el.style.removeProperty('filter');
  if (list.length && list.every((s) => !s.hidden && s.kind !== 'inner' && !s.spread)) el.style.filter = list.map((s) => (s.kind === 'blur' ? `blur(${s.blur}px)` : `drop-shadow(${s.x}px ${s.y}px ${s.blur / 2}px ${s.color})`)).join(' ');
  else if (list.length) {
    const def = old ?? L.defsOf(svg).appendChild(L.make(doc, 'filter', { id: L.freeId(svg, 'effect'), 'color-interpolation-filters': 'sRGB' }));
    def.setAttribute('data-effects', JSON.stringify(list));
    const shown = list.filter((s) => !s.hidden), add = (tag, attrs) => def.append(L.make(doc, tag, attrs)), under = [], over = [];
    def.replaceChildren();
    shown.forEach((s, i) => {
      if (s.kind === 'blur') return;
      const inner = s.kind === 'inner', spread = Math.abs(s.spread ?? 0);
      let from = 'SourceAlpha';
      if (spread) { add('feMorphology', { in: from, operator: inner === (s.spread > 0) ? 'erode' : 'dilate', radius: spread, result: `s${i}` }); from = `s${i}`; }
      add('feOffset', { in: from, dx: s.x, dy: s.y, result: `o${i}` });
      add('feGaussianBlur', { in: `o${i}`, stdDeviation: s.blur / 2, result: `b${i}` });
      add('feFlood', { 'flood-color': s.color, result: `c${i}` });
      if (inner) { add('feComposite', { in: `c${i}`, in2: `b${i}`, operator: 'out', result: `i${i}` }); add('feComposite', { in: `i${i}`, in2: 'SourceAlpha', operator: 'in', result: `r${i}` }); over.push(`r${i}`); }
      else { add('feComposite', { in: `c${i}`, in2: `b${i}`, operator: 'in', result: `r${i}` }); under.push(`r${i}`); }
    });
    const merge = L.make(doc, 'feMerge', { result: 'all' });
    merge.append(...[...under, 'SourceGraphic', ...over].map((name) => L.make(doc, 'feMergeNode', { in: name })));
    def.append(merge);
    for (const s of shown) if (s.kind === 'blur') add('feGaussianBlur', { stdDeviation: s.blur });
    el.setAttribute('filter', `url(#${def.id})`);
    fitEffects(el);
  }
  if (!el.getAttribute('style')) el.removeAttribute('style');
}
function fitEffects(el) { // the area an effect may draw in
  if (!el.hasAttribute('filter')) return;
  const def = effectsDef(el);
  if (!def) return;
  const b = L.boxOf(el), reach = Math.max(10, ...readEffects(el).map((s) => Math.max(Math.abs(s.x ?? 0), Math.abs(s.y ?? 0)) + s.blur * 3 + Math.abs(s.spread ?? 0))) + 40, x = reach / Math.max(b.w, 1), y = reach / Math.max(b.h, 1);
  for (const [k, v] of [['x', -x], ['y', -y], ['width', 1 + 2 * x], ['height', 1 + 2 * y]]) def.setAttribute(k, round(v, 1e4));
}
