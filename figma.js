// Turns what is selected into one drawing that Figma can paste: plain SVG, written the way Figma writes its own.
// Figma ignores CSS, so every look is put on the shape itself. Layer names go in `id`, which Figma shows as the name.
import { splitTop } from './panel.js';
import { readPaints, readEffects } from './design/paints.js';

const r = (n, k = 100) => Math.round(n * k) / k;
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (name, attrs, inside) => `<${name}${Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}${inside === undefined ? '/>' : `>${inside}</${name}>`}`;
const px = (v) => Number.parseFloat(v) || 0;
const REF = /url\(["']?#([^"')]+)["']?\)/;
const MOST = 4096; // pixels, the largest picture Figma keeps

function color(value) { // { hex, a }, or null when there is nothing to see
  const m = /^(rgba?|color)\(([^)]+)\)$/.exec(value ?? '');
  if (!m) return /^#[0-9a-f]{6}$/i.test(value ?? '') ? { hex: value, a: 1 } : null;
  const parts = m[2].replace(/^srgb\s/, '').split(/[\s,/]+/).filter(Boolean).map(Number), k = m[1] === 'color' ? 255 : 1, a = parts[3] ?? 1;
  return a > 0 ? { hex: `#${parts.slice(0, 3).map((n) => Math.round(Math.min(255, n * k)).toString(16).padStart(2, '0')).join('')}`, a } : null;
}
// Any CSS color, by letting the browser read it.
let brush;
function anyColor(value) {
  brush ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  brush.canvas.width = brush.canvas.height = 1;
  brush.fillStyle = value;
  brush.fillRect(0, 0, 1, 1);
  const [red, green, blue, a] = brush.getImageData(0, 0, 1, 1).data;
  return color(value) ?? (a ? { hex: `#${[red, green, blue].map((n) => n.toString(16).padStart(2, '0')).join('')}`, a: r(a / 255) } : null);
}
const fillWith = (c) => (c ? { fill: c.hex, 'fill-opacity': c.a < 1 ? r(c.a) : null } : { fill: 'none' });
const strokeWith = (c, width) => (c && width ? { stroke: c.hex, 'stroke-opacity': c.a < 1 ? r(c.a) : null, 'stroke-width': r(width) } : {});

class Drawing {
  defs = []; ids = new Set(); pictures = new Map(); copied = new Map(); missed = new Set();
  id(name) {
    const base = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Layer';
    let id = base;
    for (let n = 2; this.ids.has(id); n++) id = `${base}_${n}`;
    this.ids.add(id);
    return id;
  }
  def(name, attrs, inside) { const id = this.id(`${name}-def`).replace(/ /g, '-'); this.defs.push(tag(name, { id, ...attrs }, inside)); return `url(#${id})`; }

  /* Pictures: inside the drawing, as PNG, JPG or GIF */

  picture(href, base) {
    const url = new URL(href, base).href;
    if (!this.pictures.has(url)) this.pictures.set(url, this.load(url));
    return this.pictures.get(url);
  }
  async load(url) {
    const img = new Image();
    if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.src = url;
    try { await img.decode(); } catch { this.missed.add('pictures from other sites'); return null; }
    let w = img.naturalWidth || 300, h = img.naturalHeight || 150, data = null;
    if (Math.max(w, h) <= MOST) {
      if (/^data:image\/(png|jpeg|gif);base64/.test(url)) data = url;
      else if (!url.startsWith('data:')) {
        const blob = await fetch(url).then((a) => a.blob()).catch(() => null);
        if (blob && /^image\/(png|jpeg|gif)$/.test(blob.type)) data = await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob); });
      }
    }
    if (!data) { // another kind of picture, or a very large one
      const drawnAsLines = /\.svg($|\?)|^data:image\/svg/.test(url), k = Math.min(MOST / Math.max(w, h), drawnAsLines ? 3 : 1), canvas = document.createElement('canvas');
      canvas.width = w = Math.max(1, Math.round(w * k)); canvas.height = h = Math.max(1, Math.round(h * k));
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      try { data = canvas.toDataURL('image/png'); } catch { this.missed.add('pictures from other sites'); return null; }
    }
    const id = this.id('image-def');
    this.defs.push(tag('image', { id, width: w, height: h, preserveAspectRatio: 'none', 'xlink:href': data }));
    return { id, w, h };
  }
  // `at` is where the picture lies on the shape, from 0 to 1: x, y, width, height.
  pictureFill(image, [x, y, w, h]) {
    return this.def('pattern', { patternContentUnits: 'objectBoundingBox', width: 1, height: 1 }, tag('use', { 'xlink:href': `#${image.id}`, transform: `matrix(${r(w / image.w, 1e8)} 0 0 ${r(h / image.h, 1e8)} ${r(x, 1e6)} ${r(y, 1e6)})` }));
  }

  /* Shadows and blur, in the order Figma uses */

  effects(list, box) {
    const shown = list.filter((e) => !e.hidden), under = shown.filter((e) => e.kind === 'shadow'), over = shown.filter((e) => e.kind === 'inner'), blur = shown.find((e) => e.kind === 'blur');
    if (!shown.length) return null;
    const reach = Math.max(...shown.map((e) => Math.max(Math.abs(e.x ?? 0), Math.abs(e.y ?? 0)) + (e.blur ?? 0) * 2 + Math.abs(e.spread ?? 0))) + 2, out = [tag('feFlood', { 'flood-opacity': 0, result: 'BackgroundImageFix' })];
    const alpha = () => out.push(tag('feColorMatrix', { in: 'SourceAlpha', type: 'matrix', values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0', result: 'hardAlpha' }));
    const tint = (c) => { const n = [1, 3, 5].map((i) => r(Number.parseInt(c.hex.slice(i, i + 2), 16) / 255, 1e4)); return tag('feColorMatrix', { type: 'matrix', values: `0 0 0 0 ${n[0]} 0 0 0 0 ${n[1]} 0 0 0 0 ${n[2]} 0 0 0 ${r(c.a)} 0` }); };
    let back = 'BackgroundImageFix', n = 1;
    for (const e of under) {
      const c = anyColor(e.color), result = `effect${n++}_dropShadow`;
      if (!c) continue;
      alpha();
      if (e.spread) out.push(tag('feMorphology', { radius: Math.abs(e.spread), operator: e.spread > 0 ? 'dilate' : 'erode', in: 'SourceAlpha', result }));
      out.push(tag('feOffset', { dx: e.x || null, dy: e.y || null }), tag('feGaussianBlur', { stdDeviation: e.blur / 2 }), tag('feComposite', { in2: 'hardAlpha', operator: 'out' }), tint(c), tag('feBlend', { mode: 'normal', in2: back, result }));
      back = result;
    }
    out.push(tag('feBlend', { mode: 'normal', in: 'SourceGraphic', in2: back, result: 'shape' }));
    let last = 'shape';
    for (const e of over) {
      const c = anyColor(e.color), result = `effect${n++}_innerShadow`;
      if (!c) continue;
      alpha();
      if (e.spread) out.push(tag('feMorphology', { radius: Math.abs(e.spread), operator: e.spread > 0 ? 'erode' : 'dilate', in: 'SourceAlpha', result }));
      out.push(tag('feOffset', { dx: e.x || null, dy: e.y || null }), tag('feGaussianBlur', { stdDeviation: e.blur / 2 }), tag('feComposite', { in2: 'hardAlpha', operator: 'arithmetic', k2: -1, k3: 1 }), tint(c), tag('feBlend', { mode: 'normal', in2: last, result }));
      last = result;
    }
    if (blur) out.push(tag('feGaussianBlur', { stdDeviation: blur.blur, result: `effect${n}_foregroundBlur` }));
    return this.def('filter', { x: r(box.x - reach), y: r(box.y - reach), width: r(box.w + 2 * reach), height: r(box.h + 2 * reach), filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, out.join(''));
  }

  /* Text: one line per tspan, each with its own place */

  text(lines, s, name, more = {}) { // lines: [{ text, x, y }]
    const size = px(s.fontSize), spacing = px(s.letterSpacing), deco = ['underline', 'line-through'].filter((d) => (more.deco ?? s.textDecorationLine).includes(d)).join(' ');
    return tag('text', {
      id: name ? this.id(name) : null, ...more.fill, 'xml:space': 'preserve', style: 'white-space: pre', opacity: more.opacity, transform: more.transform, filter: more.filter,
      'font-family': fontOf(s, this.doc ?? document), 'font-size': r(size), 'font-weight': s.fontWeight === '400' ? null : s.fontWeight, 'font-style': s.fontStyle === 'normal' ? null : 'italic', 'letter-spacing': `${r(spacing / size, 1e4)}em`, 'text-decoration': deco,
    }, lines.map((l) => tag('tspan', { x: r(l.x), y: r(l.y) }, esc(cased(l.text, s.textTransform)))).join(''));
  }
}
const cased = (t, how) => (how === 'uppercase' ? t.toUpperCase() : how === 'lowercase' ? t.toLowerCase() : how === 'capitalize' ? t.replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : t);
const GENERIC = { serif: 'Times New Roman', monospace: 'Roboto Mono', 'ui-serif': 'Georgia', 'ui-monospace': 'Roboto Mono' };
// Whether a font can be used: from the page itself, or on this computer.
function hasFont(name, doc) {
  if ([...doc.fonts].some((f) => f.family.replace(/["']/g, '') === name)) return true;
  brush ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return ['monospace', 'serif'].some((usual) => { const wide = (font) => { brush.font = `40px ${font}`; return brush.measureText('mmMwWli10&@').width; }; return Math.abs(wide(`"${name}", ${usual}`) - wide(usual)) > 0.01; });
}
function fontOf(s, doc) { // the first font that is really there; the ones that only mean "the usual" become Inter
  const list = splitTop(s.fontFamily).map((f) => f.replace(/["']/g, ''));
  for (const name of list) {
    if (/^(system-ui|sans-serif|ui-sans-serif|-apple-system|BlinkMacSystemFont|emoji|cursive|fantasy|math)$/i.test(name)) return 'Inter';
    if (GENERIC[name]) return GENERIC[name];
    if (hasFont(name, doc)) return name;
  }
  return list[0] ?? 'Inter';
}

/* ---------- Shapes: Design frames, and drawings inside web pages ---------- */

const GEOMETRY = ['d', 'x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'x1', 'y1', 'x2', 'y2'];
const byId = (el, id) => el.ownerDocument.getElementById(id) ?? el.ownerSVGElement?.querySelector(`[id="${CSS.escape(id)}"]`);

function gradient(out, g, inPattern = false) {
  let from = g;
  for (let i = 0; i < 4 && !from.querySelector('stop'); i++) { const next = byId(g, (from.getAttribute('href') ?? from.getAttribute('xlink:href') ?? '').slice(1)); if (!next) break; from = next; }
  const stops = [...from.querySelectorAll('stop')].map((s) => { const css = g.ownerDocument.defaultView.getComputedStyle(s), c = anyColor(css.stopColor) ?? { hex: '#000000', a: 0 }, a = c.a * Number(css.stopOpacity); return tag('stop', { offset: s.getAttribute('offset'), 'stop-color': c.hex, 'stop-opacity': a < 1 ? r(a) : null }); }).join('');
  const own = Object.fromEntries(['x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'fx', 'fy', 'spreadMethod', 'gradientUnits', 'gradientTransform'].map((a) => [a, g.getAttribute(a)]));
  if (inPattern) { own.gradientUnits = 'objectBoundingBox'; own.gradientTransform = `translate(-1 -1) ${own.gradientTransform ?? ''}`.trim(); }
  return out.def(g.localName, own, stops);
}
async function paintsOf(out, el, prop, s) { // the paints from back to front, as attributes
  const id = s[prop].match(REF)?.[1], def = id && byId(el, id), opacity = Number(s[`${prop}Opacity`]);
  const plain = (c) => (c ? { [prop]: c.hex, [`${prop}-opacity`]: c.a * opacity < 1 ? r(c.a * opacity) : null } : null), linked = (value) => ({ [prop]: value, [`${prop}-opacity`]: opacity < 1 ? r(opacity) : null });
  if (!id) return [plain(anyColor(s[prop] === 'none' ? 'transparent' : s[prop]))].filter(Boolean);
  if (!def) return [];
  if (/Gradient$/.test(def.localName)) return [linked(gradient(out, def))];
  if (!def.hasAttribute('data-paints')) { out.missed.add('patterns'); return []; }
  const list = [];
  for (const [i, p] of readPaints(el, prop).entries()) {
    if (p.hidden) continue;
    const from = def.children[i];
    if (p.image) { const image = await out.picture(p.image, el.baseURI); if (image) list.push(linked(out.pictureFill(image, [px(from.getAttribute('x')) - 1, px(from.getAttribute('y')) - 1, px(from.getAttribute('width')), px(from.getAttribute('height'))]))); } else if (p.kind) {
      const g = byId(el, from.getAttribute('fill').match(REF)?.[1]);
      if (g) list.push(linked(gradient(out, g, true)));
    } else { const c = plain(anyColor(p.color)); if (c) list.push(c); }
  }
  return list;
}

const boxed = (el) => { try { const b = el.getBBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; } catch { return { x: 0, y: 0, w: 0, h: 0 }; } };
const layerName = (el) => el.getAttribute('data-name') ?? (el.localName === 'text' ? el.textContent : null);

async function shape(out, el, before = '') {
  const kind = el.localName, view = el.ownerDocument.defaultView, s = view.getComputedStyle(el);
  if (el.hasAttribute('data-parts') || s.display === 'none' || /^(defs|style|title|desc|metadata|script|clipPath|mask|symbol|linearGradient|radialGradient|pattern|filter|marker|animate|set)$/.test(kind)) return '';
  const own = el.getAttribute('transform') ?? '', transform = `${before} ${own}`.trim() || null, name = layerName(el);
  const clip = await clipOf(out, el, s), list = readEffects(el), look = { transform, 'clip-path': clip, mask: await maskFor(out, el), opacity: Number(s.opacity) < 1 ? r(Number(s.opacity)) : null, filter: list.length ? out.effects(list, boxed(el)) : null, style: s.mixBlendMode !== 'normal' ? `mix-blend-mode:${s.mixBlendMode}` : null };
  const id = () => (name ? out.id(name) : null);

  if (kind === 'g' || kind === 'a' || kind === 'svg' || kind === 'switch') {
    const at = kind === 'svg' ? { ...look, transform: `${transform ?? ''} ${viewOf(el)}`.trim() || null } : look, mine = id(), inside = [];
    for (const kid of el.children) inside.push(await shape(out, kid));
    const body = inside.join('');
    if (!body) return '';
    return mine || Object.values(at).some((v) => v !== null) ? tag('g', { id: mine, ...at }, body) : body;
  }
  if (kind === 'use') {
    const from = byId(el, (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '').slice(1));
    if (!from) return '';
    const move = `translate(${px(el.getAttribute('x'))} ${px(el.getAttribute('y'))})`, inside = [];
    for (const kid of from.localName === 'symbol' ? from.children : [from]) inside.push(await shape(out, kid));
    return tag('g', { id: id(), ...look, transform: `${transform ?? ''} ${move}`.trim() }, inside.join(''));
  }
  if (kind === 'text') return drawnText(out, el, s, look);
  if (kind === 'image') {
    const b = boxed(el), image = await out.picture(el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '', el.baseURI);
    if (!image) return tag('rect', { id: id(), ...look, x: b.x, y: b.y, width: b.w, height: b.h, fill: '#d9d9d9' });
    const how = el.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet', k = (/slice/.test(how) ? Math.max : Math.min)(b.w / image.w, b.h / image.h), w = /none/.test(how) ? 1 : (image.w * k) / b.w, h = /none/.test(how) ? 1 : (image.h * k) / b.h;
    return tag('rect', { id: id(), ...look, x: r(b.x), y: r(b.y), width: r(b.w), height: r(b.h), fill: out.pictureFill(image, [(1 - w) / 2, (1 - h) / 2, w, h]) });
  }
  if (!/^(rect|path|ellipse|circle|line|polygon|polyline)$/.test(kind)) return '';

  const form = Object.fromEntries(GEOMETRY.map((a) => [a, el.getAttribute(a)])), rule = s.fillRule === 'evenodd' ? { 'fill-rule': 'evenodd', 'clip-rule': 'evenodd' } : {};
  const fills = kind === 'line' ? [] : await paintsOf(out, el, 'fill', s), width = px(s.strokeWidth), strokes = width && s.stroke !== 'none' ? await paintsOf(out, el, 'stroke', s) : [];
  const line = { 'stroke-width': width === 1 ? null : r(width), 'stroke-linecap': s.strokeLinecap === 'butt' ? null : s.strokeLinecap, 'stroke-linejoin': s.strokeLinejoin === 'miter' ? null : s.strokeLinejoin, 'stroke-dasharray': s.strokeDasharray === 'none' ? null : s.strokeDasharray.replace(/px/g, '') };
  if (!fills.length && !strokes.length) return '';
  const drawn = (paint) => tag(kind, { ...form, ...rule, ...paint }), below = /^stroke/.test(s.paintOrder);
  if (fills.length < 2 && strokes.length < 2 && !(below && fills.length && strokes.length)) return tag(kind, { id: id(), ...form, ...rule, fill: 'none', ...fills[0], ...(strokes[0] ? { ...strokes[0], ...line } : {}), ...look });
  const front = fills.map(drawn), edge = strokes.map((p) => drawn({ fill: 'none', ...p, ...line }));
  return tag('g', { id: id(), ...look }, [...(below ? edge : []), ...front, ...(below ? [] : edge)].join(''));
}
function viewOf(svg) { // a drawing inside a drawing
  const b = svg.viewBox?.baseVal, w = px(svg.getAttribute('width')), h = px(svg.getAttribute('height')), x = px(svg.getAttribute('x')), y = px(svg.getAttribute('y'));
  if (!b?.width || !w || !h) return x || y ? `translate(${x} ${y})` : '';
  const k = Math.min(w / b.width, h / b.height);
  return `translate(${r(x + (w - b.width * k) / 2 - b.x * k, 1e4)} ${r(y + (h - b.height * k) / 2 - b.y * k, 1e4)}) scale(${r(k, 1e6)})`;
}
async function copyDef(out, el, prop) { // clips and masks, once each
  const id = (el.getAttribute(prop) ?? '').match(REF)?.[1], def = id && byId(el, id);
  if (!def) return null;
  if (!out.copied.has(def)) {
    const inside = [];
    for (const kid of def.children) {
      if (def.localName === 'mask') inside.push(await shape(out, kid));
      else inside.push(tag(kid.localName, { ...Object.fromEntries(GEOMETRY.map((a) => [a, kid.getAttribute(a)])), transform: kid.getAttribute('transform'), 'clip-rule': kid.getAttribute('clip-rule'), fill: 'white' }));
    }
    const box = def.localName === 'mask' ? Object.fromEntries(['x', 'y', 'width', 'height', 'maskUnits'].map((a) => [a, def.getAttribute(a)])) : { clipPathUnits: def.getAttribute('clipPathUnits') };
    const kind = def.localName === 'mask' && (def.getAttribute('mask-type') ?? def.style.maskType) === 'alpha' ? { style: 'mask-type:alpha' } : {};
    out.copied.set(def, out.def(def.localName, { ...box, ...kind }, inside.join('')));
  }
  return out.copied.get(def);
}
const clipOf = (out, el) => copyDef(out, el, 'clip-path'), maskFor = (out, el) => copyDef(out, el, 'mask');

async function drawnText(out, el, s, look) {
  const view = el.ownerDocument.defaultView, all = el.textContent;
  if (!all.trim()) return '';
  const runs = []; // pieces with one look, on one line
  let at = 0;
  const walk = (node, own, line) => {
    for (const kid of node.childNodes) {
      if (kid.nodeType === 1) { walk(kid, kid, node === el ? kid : line); continue; }
      if (kid.nodeType !== 3 || !kid.data) continue;
      const from = at;
      at += kid.data.length;
      try { const p = el.getStartPositionOfChar(from); runs.push({ text: kid.data, x: p.x, y: p.y, own }); } catch { /* not drawn */ }
    }
  };
  walk(el, el, el);
  const groups = [], deco = (own) => { let d = ''; for (let n = own; n && n !== el.parentElement; n = n.parentElement) d += ` ${view.getComputedStyle(n).textDecorationLine}`; return d; };
  for (const run of runs) {
    const css = view.getComputedStyle(run.own), key = [css.fill, css.fontFamily, css.fontSize, css.fontWeight, css.fontStyle, css.letterSpacing, deco(run.own)].join();
    const last = groups.find((g) => g.key === key);
    if (last) last.lines.push(run); else groups.push({ key, css, deco: deco(run.own), own: run.own, lines: [run] });
  }
  const single = groups.length === 1, name = layerName(el), made = [];
  for (const g of groups) {
    const [fill] = (await paintsOf(out, g.own, 'fill', g.css)).slice(-1);
    made.push(out.text(g.lines, { ...looksOf(g.css), textTransform: s.textTransform }, single ? name : null, { fill: fill ?? { fill: 'none' }, deco: g.deco, ...(single ? look : {}) }));
  }
  return single ? made[0] : tag('g', { id: out.id(name), ...look }, made.join(''));
}
const looksOf = ({ fontSize, letterSpacing, fontWeight, fontStyle, fontFamily, textTransform, textDecorationLine }) => ({ fontSize, letterSpacing, fontWeight, fontStyle, fontFamily, textTransform, textDecorationLine });

/* ---------- Web pages ---------- */

const NAMES = { h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', p: 'Text', img: 'Image', a: 'Link', ul: 'List', ol: 'List', li: 'Item' };
const pageName = (el) => el.getAttribute('data-name') ?? el.id ?? '';
const nameFor = (el) => pageName(el) || el.classList[0] || NAMES[el.localName] || el.localName[0].toUpperCase() + el.localName.slice(1);

function corners(s, w, h) {
  const all = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => { const v = s[`border${c}Radius`].split(' ')[0]; return v.endsWith('%') ? (px(v) / 100) * Math.min(w, h) : px(v); });
  const k = Math.min(1, w / (all[0] + all[1] || 1), h / (all[1] + all[2] || 1), w / (all[2] + all[3] || 1), h / (all[3] + all[0] || 1));
  return all.map((v) => v * k);
}
function block(b, radii, inset = 0) { // the attributes of a box, as a rectangle when it can be one
  const x = b.x + inset, y = b.y + inset, w = Math.max(0, b.w - 2 * inset), h = Math.max(0, b.h - 2 * inset), c = radii.map((v) => Math.max(0, v - inset));
  if (c.every((v) => Math.abs(v - c[0]) < 0.1)) return ['rect', { x: r(x), y: r(y), width: r(w), height: r(h), rx: r(c[0]) || null }];
  const [a, t, u, v] = c, arc = (k, dx, dy) => (k ? `a${r(k)} ${r(k)} 0 0 1 ${r(dx)} ${r(dy)}` : '');
  return ['path', { d: `M${r(x + a)} ${r(y)}H${r(x + w - t)}${arc(t, t, t)}V${r(y + h - u)}${arc(u, -u, u)}H${r(x + v)}${arc(v, -v, -v)}V${r(y + a)}${arc(a, a, -a)}Z` }];
}

function cssStops(parts) {
  const list = parts.map((p) => { const m = /^(.*?)(?:\s+(-?[\d.]+)(%|px))?(?:\s+-?[\d.]+(?:%|px))?$/.exec(p); return { c: anyColor(m[1]) ?? { hex: '#ffffff', a: 0 }, at: m[2] === undefined ? null : Number(m[2]), unit: m[3] }; });
  if (list[0].at === null) list[0].at = 0;
  if (list.at(-1).at === null) { list.at(-1).at = 100; list.at(-1).unit = '%'; }
  return list;
}
function spreadStops(list, length) {
  for (const s of list) if (s.unit === 'px') s.at = (s.at / length) * 100;
  for (let i = 1; i < list.length; i++) if (list[i].at === null) { let k = i; while (list[k].at === null) k++; const step = (list[k].at - list[i - 1].at) / (k - i + 1); for (let j = i; j < k; j++) list[j].at = list[j - 1].at + step; }
  // Invisible stops take the color of the one beside them, as the browser does.
  list.forEach((s, i) => { if (!s.c.a) s.c = { hex: (list[i - 1] ?? list[i + 1] ?? s).c.hex, a: 0 }; });
  return list.map((s) => tag('stop', { offset: `${r(s.at)}%`, 'stop-color': s.c.hex, 'stop-opacity': s.c.a < 1 ? r(s.c.a) : null })).join('');
}
function cssGradient(out, value, b) {
  const kind = /^(?:repeating-)?(linear|radial|conic)-gradient\(/.exec(value)?.[1], parts = splitTop(value.slice(value.indexOf('(') + 1, -1));
  if (kind === 'linear') {
    const TO = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
    let angle = 180;
    if (/^to /.test(parts[0])) { const d = parts.shift().slice(3).split(' ').reduce((a, w) => [a[0] + TO[w][0], a[1] + TO[w][1]], [0, 0]); angle = d[0] && d[1] ? (Math.atan2(d[0] * b.h, -d[1] * b.w) * 180) / Math.PI : (Math.atan2(d[0], -d[1]) * 180) / Math.PI; }
    else if (/^-?[\d.]+(deg|turn|rad)$/.test(parts[0])) { const v = parts.shift(); angle = px(v) * (v.endsWith('turn') ? 360 : v.endsWith('rad') ? 180 / Math.PI : 1); }
    const a = (angle * Math.PI) / 180, length = Math.abs(b.w * Math.sin(a)) + Math.abs(b.h * Math.cos(a)), dx = (Math.sin(a) * length) / 2, dy = (-Math.cos(a) * length) / 2, x = b.x + b.w / 2, y = b.y + b.h / 2;
    return out.def('linearGradient', { x1: r(x - dx), y1: r(y - dy), x2: r(x + dx), y2: r(y + dy), gradientUnits: 'userSpaceOnUse' }, spreadStops(cssStops(parts), length));
  }
  if (kind === 'radial') {
    let shape1 = '', cx = 0.5, cy = 0.5;
    if (!anyColorWord(parts[0])) shape1 = parts.shift();
    const at = /at\s+(\S+)(?:\s+(\S+))?/.exec(shape1), part = (v, size) => (v === undefined ? 0.5 : v.endsWith('%') ? px(v) / 100 : px(v) / size);
    if (at) { cx = part(at[1], b.w); cy = part(at[2], b.h); }
    const far = [Math.max(cx, 1 - cx) * b.w, Math.max(cy, 1 - cy) * b.h], size = shape1.replace(/at.*/, '').match(/-?[\d.]+(px|%)/g);
    let [rx, ry] = far.map((v) => v * Math.SQRT2);
    if (size) { rx = size[0].endsWith('%') ? (px(size[0]) / 100) * b.w : px(size[0]); ry = size[1] ? (size[1].endsWith('%') ? (px(size[1]) / 100) * b.h : px(size[1])) : rx; } else if (/closest-side/.test(shape1)) { rx = Math.min(cx, 1 - cx) * b.w; ry = Math.min(cy, 1 - cy) * b.h; } else if (/farthest-side/.test(shape1)) [rx, ry] = far;
    if (/circle/.test(shape1) && !size) rx = ry = /side/.test(shape1) ? (/closest/.test(shape1) ? Math.min(rx, ry) : Math.max(rx, ry)) : Math.hypot(...far);
    return out.def('radialGradient', { cx: 0, cy: 0, r: 1, gradientUnits: 'userSpaceOnUse', gradientTransform: `translate(${r(b.x + cx * b.w)} ${r(b.y + cy * b.h)}) scale(${r(rx)} ${r(ry)})` }, spreadStops(cssStops(parts), rx));
  }
  out.missed.add('conic gradients');
  return null;
}
const anyColorWord = (t) => /^(rgb|rgba|hsl|hsla|#|color|oklch|oklab|lab|lch|hwb|transparent)/.test(t);

// Where a background or picture lies on its box, from 0 to 1.
function placed(size, position, iw, ih, w, h) {
  const len = (v, whole) => (v.endsWith('%') ? (px(v) / 100) * whole : px(v));
  let pw = iw, ph = ih;
  if (size === 'cover' || size === 'contain') { const k = (size === 'cover' ? Math.max : Math.min)(w / iw, h / ih); pw = iw * k; ph = ih * k; } else if (size === 'fill') { pw = w; ph = h; } else if (size !== 'auto' && size !== 'none') {
    const [a, b = 'auto'] = size.split(' ');
    if (a !== 'auto') pw = len(a, w);
    if (b !== 'auto') ph = len(b, h); else if (a !== 'auto') ph = (ih * pw) / iw;
    if (a === 'auto' && b !== 'auto') pw = (iw * ph) / ih;
  }
  const [x = '50%', y = '50%'] = position.split(' '), put = (v, room) => (v.endsWith('%') ? (px(v) / 100) * room : px(v));
  return [put(x, w - pw) / w, put(y, h - ph) / h, pw / w, ph / h];
}

function shadows(value) {
  return value === 'none' ? [] : splitTop(value).map((one) => {
    const c = /(?:rgba?|color|oklch|oklab|lab|lch|hsla?)\([^)]*\)|#[0-9a-f]+/i.exec(one)?.[0] ?? '#000000', [x = 0, y = 0, blur = 0, spread = 0] = one.replace(c, '').replace('inset', '').trim().split(/\s+/).map(px);
    return { kind: /inset/.test(one) ? 'inner' : 'shadow', x, y, blur, spread, color: c };
  });
}

const rulers = new WeakMap();
function rulerOf(doc, s) {
  if (!rulers.has(doc)) rulers.set(doc, doc.createElement('canvas').getContext('2d'));
  const ruler = rulers.get(doc);
  ruler.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  return ruler;
}
function linesOf(node, s, o) { // the lines of a piece of text as the browser broke them
  const range = node.ownerDocument.createRange(), lines = [], keeps = /^(pre|break-spaces)/.test(s.whiteSpace);
  const m = rulerOf(node.ownerDocument, s).measureText('x'), up = m.fontBoundingBoxAscent, tall = up + m.fontBoundingBoxDescent;
  for (let i = 0; i < node.data.length;) {
    const step = node.data.codePointAt(i) > 0xffff ? 2 : 1;
    range.setStart(node, i); range.setEnd(node, i + step);
    const b = [...range.getClientRects()].at(-1), char = node.data.slice(i, i + step);
    i += step;
    if (!b || (!b.width && /\s/.test(char))) continue;
    const last = lines.at(-1);
    if (last && Math.abs(last.top - b.top) < b.height / 2 && b.left >= last.right - b.height) { last.text += char; last.right = b.right; } else lines.push({ text: char, x: b.left - o.x, top: b.top, right: b.right, y: b.top - o.y + (b.height - tall) / 2 + up });
  }
  return lines.map((l) => ({ ...l, text: keeps ? l.text : l.text.replace(/[\s\n]+/g, ' ').replace(/ $/, (t) => (l === lines.at(-1) ? t : '')) })).filter((l) => l.text.trim());
}

// ::before and ::after are not in the page, so their place is worked out from their styles.
async function pseudo(out, el, part, o, home, s) {
  const p = el.ownerDocument.defaultView.getComputedStyle(el, part), said = /^"((?:[^"\\]|\\.)*)"/.exec(p.content)?.[1]?.replace(/\\(.)/g, '$1');
  if (said === undefined || p.display === 'none' || p.visibility !== 'visible' || Number(p.opacity) === 0) return '';
  const pad = ['Left', 'Right', 'Top', 'Bottom'].map((n) => px(p[`padding${n}`]) + (/none|hidden/.test(p[`border${n}Style`]) ? 0 : px(p[`border${n}Width`]))), extra = p.boxSizing === 'border-box' ? [0, 0] : [pad[0] + pad[1], pad[2] + pad[3]], size = px(p.fontSize), line = px(p.lineHeight) || size * 1.2;
  const w = p.width === 'auto' ? rulerOf(el.ownerDocument, p).measureText(cased(said, p.textTransform)).width + pad[0] + pad[1] : px(p.width) + extra[0], h = p.height === 'auto' ? line + pad[2] + pad[3] : px(p.height) + extra[1];
  let x, y;
  if (/absolute|fixed/.test(p.position)) {
    let up = el;
    const view = el.ownerDocument.defaultView, holds = (n) => { const c = view.getComputedStyle(n); return c.position !== 'static' || c.transform !== 'none'; };
    while (up.parentElement && !holds(up)) up = up.parentElement;
    const q = up.getBoundingClientRect(), c = view.getComputedStyle(up);
    x = q.left - o.x + px(c.borderLeftWidth) + px(p.left) + px(p.marginLeft); y = q.top - o.y + px(c.borderTopWidth) + px(p.top) + px(p.marginTop);
  } else {
    const first = { x: home.x + px(s.paddingLeft) + px(s.borderLeftWidth), y: home.y + px(s.paddingTop) + px(s.borderTopWidth) }, high = home.h - px(s.paddingTop) - px(s.paddingBottom) - px(s.borderTopWidth) - px(s.borderBottomWidth), row = /flex|grid/.test(s.display) && !/column/.test(s.flexDirection), inline = row || /^inline/.test(p.display);
    const range = el.ownerDocument.createRange(); range.selectNodeContents(el);
    const last = [...range.getClientRects()].at(-1), middle = (at, tall) => at + (tall - h) / 2;
    if (part === '::before' || !last) { x = first.x + px(p.marginLeft); y = row && s.alignItems === 'center' ? middle(first.y, high) : inline ? middle(first.y, px(s.lineHeight) || px(s.fontSize) * 1.2) : first.y; } else if (inline) { x = last.right - o.x + (row ? px(s.columnGap) : 0) + px(p.marginLeft); y = row && s.alignItems === 'center' ? middle(first.y, high) : middle(last.top - o.y, last.height); } else { x = first.x + px(p.marginLeft); y = last.bottom - o.y + px(p.marginTop); }
    if (inline) y += (px(p.marginTop) - px(p.marginBottom)) / 2;
    if (p.position === 'relative') { x += px(p.left); y += px(p.top); }
  }
  const b = { x, y, w, h };
  if (!said && (!w || !h)) return '';
  let turn = null;
  if (/^matrix\(/.test(p.transform)) {
    const m = p.transform.slice(7, -1).split(',').map(Number), [ox, oy] = p.transformOrigin.split(' ').map(px);
    if (m[1] || m[2] || m[0] !== 1 || m[3] !== 1) turn = `matrix(${m.slice(0, 4).map((v) => r(v, 1e5)).join(' ')} ${r(x + ox + m[4] - m[0] * (x + ox) - m[2] * (y + oy), 1e3)} ${r(y + oy + m[5] - m[1] * (x + ox) - m[3] * (y + oy), 1e3)})`;
    else { b.x += m[4]; b.y += m[5]; }
  }
  if (o.clip && apart(b, o.clip)) return '';
  const pieces = w && h ? (await boxOf(out, el, p, b, corners(p, w, h), false)).map(([form, at]) => tag(form, at)) : [], c = anyColor(p.color);
  if (said.trim() && c) { const m = rulerOf(el.ownerDocument, p).measureText('x'), tall = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent; pieces.push(out.text([{ text: said, x: b.x + pad[0], y: b.y + pad[2] + (line - tall) / 2 + m.fontBoundingBoxAscent }], looksOf(p), null, { fill: fillWith(c) })); }
  if (!pieces.length) return '';
  const opacity = Number(p.opacity) < 1 ? r(Number(p.opacity)) : null;
  return pieces.length === 1 && !turn && !opacity ? pieces[0] : tag('g', { id: out.id(part === '::before' ? 'Before' : 'After'), transform: turn, opacity }, pieces.join(''));
}

const apart = (a, b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;

async function element(out, el, o) {
  if (/^(script|style|template|noscript|link|meta|br|title)$/.test(el.localName)) return '';
  const view = el.ownerDocument.defaultView, s = view.getComputedStyle(el);
  if (s.display === 'none' || Number(s.opacity) === 0 || (s.display !== 'contents' && el.checkVisibility && !el.checkVisibility())) return ''; // also what a closed <details> holds
  const rect = el.getBoundingClientRect(), b = { x: rect.left - o.x, y: rect.top - o.y, w: rect.width, h: rect.height }, seen = s.visibility === 'visible', pieces = [], name = nameFor(el);
  if (o.clip && b.w && b.h && apart(b, o.clip)) return '';
  if (/matrix\(/.test(s.transform)) { const [, turn] = s.transform.slice(7).split(',').map(Number); if (Math.abs(turn) > 0.01) out.missed.add('rotated elements'); }

  if (el.localName === 'svg') {
    if (!seen || !b.w || !b.h) return '';
    const m = el.getScreenCTM(), inside = [];
    for (const kid of el.children) inside.push(await shape(out, kid));
    const body = inside.join('');
    return body ? tag('g', { id: out.id(el.classList[0] ?? 'Icon'), transform: `matrix(${[m.a, m.b, m.c, m.d].map((v) => r(v, 1e6)).join(' ')} ${r(m.e - o.x, 1e4)} ${r(m.f - o.y, 1e4)})`, opacity: Number(s.opacity) < 1 ? r(Number(s.opacity)) : null }, body) : '';
  }
  const radii = corners(s, b.w, b.h), words = /text/.test(s.webkitBackgroundClip ?? s.backgroundClip);
  if (seen && b.w && b.h && s.display !== 'contents') pieces.push(...await boxOf(out, el, s, b, radii, words));
  if (seen && b.w && b.h && el.localName === 'img') {
    const image = el.currentSrc || el.src ? await out.picture(el.currentSrc || el.src, el.baseURI) : null, [form, at] = block(b, radii);
    pieces.push([form, { ...at, fill: image ? out.pictureFill(image, placed(s.objectFit === 'scale-down' ? 'contain' : s.objectFit, s.objectPosition, image.w, image.h, b.w, b.h)) : '#d9d9d9' }]);
  } else if (/^(video|canvas|iframe|audio|object|embed)$/.test(el.localName) && b.w && b.h) {
    let fill = '#d9d9d9';
    const src = el.localName === 'canvas' ? el.toDataURL() : el.poster, image = src ? await out.picture(src, el.baseURI) : null;
    if (image) fill = out.pictureFill(image, placed('cover', '50% 50%', image.w, image.h, b.w, b.h)); else out.missed.add('videos and embedded pages');
    pieces.push(['rect', { x: r(b.x), y: r(b.y), width: r(b.w), height: r(b.h), fill }]);
  }
  const clips = /hidden|clip|auto|scroll/.test(s.overflowX + s.overflowY), within = clips && b.w && b.h ? { ...o, clip: b } : o;

  const inside = [await pseudo(out, el, '::before', within, b, s)];
  const ink = words ? (/rgba?\([^)]*\)/.exec(s.backgroundImage)?.[0] ?? s.color) : s.webkitTextFillColor ?? s.color;
  const deco = () => { let d = ''; for (let n = el; n && n !== el.ownerDocument.body; n = n.parentElement) d += ` ${view.getComputedStyle(n).textDecorationLine}`; return d; };
  if (seen && /^(input|textarea|select)$/.test(el.localName)) {
    const text = el.localName === 'select' ? el.selectedOptions[0]?.text : /^(checkbox|radio|range|color|file|hidden|image)$/.test(el.type) ? '' : el.value || el.placeholder;
    if (seen && /^(checkbox|radio)$/.test(el.type) && s.appearance !== 'none') {
      const w = Math.min(b.w, b.h) - 1, round = el.type === 'radio', at = { x: r(b.x + 0.5), y: r(b.y + 0.5), width: r(w), height: r(w), rx: r(round ? w / 2 : 2.5) };
      inside.push(tag('rect', { id: out.id(round ? 'Radio' : 'Checkbox'), ...at, fill: el.checked && !round ? '#0075ff' : '#ffffff', stroke: el.checked ? '#0075ff' : '#767676' }));
      if (el.checked) inside.push(round ? tag('circle', { cx: r(b.x + b.w / 2), cy: r(b.y + b.h / 2), r: r(w * 0.3), fill: '#0075ff' }) : tag('path', { d: `M${r(b.x + b.w * 0.25)} ${r(b.y + b.h * 0.52)}l${r(b.w * 0.18)} ${r(b.h * 0.18)}l${r(b.w * 0.32)} ${r(-b.h * 0.36)}`, stroke: '#ffffff', 'stroke-width': r(w / 7) }));
    }
    if (text) inside.push(out.text([{ text, x: b.x + px(s.paddingLeft) + px(s.borderLeftWidth), y: el.localName === 'textarea' ? b.y + px(s.paddingTop) + px(s.fontSize) : b.y + b.h / 2 + px(s.fontSize) * 0.36 }], looksOf(s), text, { fill: fillWith(anyColor(el.value || el.localName === 'select' ? s.color : view.getComputedStyle(el, '::placeholder').color)) }));
  } else {
    if (seen && s.display === 'list-item' && s.listStyleType !== 'none') {
      const size = px(s.fontSize), high = px(s.lineHeight) || size * 1.2, y = b.y + px(s.paddingTop) + high / 2;
      const c = fillWith(anyColor(s.color));
      if (/^disclosure/.test(s.listStyleType)) { const x = b.x + px(s.paddingLeft) + px(s.borderLeftWidth), k = size * 0.3; inside.push(tag('path', { d: /open/.test(s.listStyleType) ? `M${r(x)} ${r(y - k * 0.7)}h${r(2 * k)}l${r(-k)} ${r(k * 1.6)}Z` : `M${r(x + k * 0.2)} ${r(y - k)}v${r(2 * k)}l${r(k * 1.6)} ${r(-k)}Z`, ...c })); }
      else if (/decimal/.test(s.listStyleType)) inside.push(out.text([{ text: `${[...el.parentElement.children].filter((n) => n.localName === 'li').indexOf(el) + (el.parentElement.start || 1)}.`, x: b.x - size * 1.3, y: y + size * 0.35 }], looksOf(s), null, { fill: fillWith(anyColor(s.color)) }));
      else inside.push(tag('circle', { cx: r(b.x - size * 0.85), cy: r(y), r: r(size * 0.17), ...fillWith(anyColor(s.color)) }));
    }
    const kids = [...el.childNodes], z = (n) => { if (n.nodeType !== 1) return 0; const c = view.getComputedStyle(n); return c.position === 'static' ? 0 : Number(c.zIndex) || 0.5; };
    for (const kid of kids.map((n, i) => [n, z(n), i]).sort((a, c) => a[1] - c[1] || a[2] - c[2]).map(([n]) => n)) {
      if (kid.nodeType === 1) inside.push(await element(out, kid, within));
      else if (seen && kid.nodeType === 3 && kid.data.trim()) { const lines = linesOf(kid, s, o), c = anyColor(ink); if (lines.length && c) inside.push(out.text(lines, looksOf(s), kid.data, { fill: fillWith(c), deco: deco() })); }
    }
  }
  inside.push(await pseudo(out, el, '::after', within, b, s));
  const body = inside.filter(Boolean), opacity = Number(s.opacity) < 1 ? r(Number(s.opacity)) : null;
  // A clip is only worth a group when something reaches over the edge or a round corner.
  const far = (n) => { const q = n.getBoundingClientRect(), k = { x: q.left - o.x, y: q.top - o.y, w: q.width, h: q.height }, [tl, tr, br, bl] = radii.map((v) => v * 0.29); if (!k.w || !k.h || apart(k, b)) return false; return k.x < b.x - 1 || k.y < b.y - 1 || k.x + k.w > b.x + b.w + 1 || k.y + k.h > b.y + b.h + 1 || [[tl, b.x + tl, b.y + tl], [tr, b.x + b.w - tr, b.y + tr], [br, b.x + b.w - br, b.y + b.h - br], [bl, b.x + bl, b.y + b.h - bl]].some(([v, cx, cy]) => v > 1 && k.x < cx - v / 2 && k.x + k.w > cx + v / 2 && k.y < cy - v / 2 && k.y + k.h > cy + v / 2); };
  const cut = body.length && clips && [...el.querySelectorAll('*')].some(far);
  const held = cut ? [tag('g', { 'clip-path': out.def('clipPath', {}, tag(block(b, radii)[0], { ...block(b, radii)[1], fill: 'white' })) }, body.join(''))] : body;
  if (!pieces.length && !held.length) return '';
  if (!pieces.length && held.length === 1 && !opacity) return held[0]; // no group around a single layer
  if (pieces.length === 1 && !held.length) return tag(pieces[0][0], { id: out.id(name), ...pieces[0][1], opacity });
  return tag('g', { id: out.id(name), opacity }, pieces.map(([form, at], i) => tag(form, { id: i ? null : out.id('Background'), ...at })).join('') + held.join(''));
}

// Lets the browser draw a box, for looks that a drawing cannot describe. Returns the picture.
async function asPicture(out, el, s, b, look) {
  const swap = async (value) => { let text = value; for (const [whole, quoted, url] of value.matchAll(/url\((?:"((?:[^"\\]|\\.)*)"|([^)]*))\)/g)) { const href = new URL((quoted ?? url).replace(/\\(.)/g, '$1'), el.baseURI).href; if (href.startsWith('data:')) continue; const blob = await fetch(href).then((a) => a.blob()).catch(() => null); if (!blob) continue; const data = await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob); }); text = text.replace(whole, `url("${data}")`); } return text; };
  const css = [];
  for (const prop of look) css.push(`${prop}: ${await swap(s.getPropertyValue(prop))}`);
  const w = Math.ceil(b.w), h = Math.ceil(b.h), k = Math.min(2, MOST / Math.max(w, h)), html = `<div xmlns="http://www.w3.org/1999/xhtml" style="${esc(`box-sizing: border-box; width: ${b.w}px; height: ${b.h}px; ${css.join('; ')}`)}"></div>`;
  return out.picture(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${r(w * k)}" height="${r(h * k)}" viewBox="0 0 ${w} ${h}"><foreignObject width="${w}" height="${h}">${html}</foreignObject></svg>`)}`, el.baseURI);
}
const BACK = ['background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'background-origin', 'background-clip'], MASK = ['mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-origin', 'mask-clip', 'mask-composite', 'mask-mode'];
// Small tiles, turning gradients and the like.
const needsPicture = (s, b) => s.backgroundImage !== 'none' && (/conic-gradient|repeating-/.test(s.backgroundImage) || splitTop(s.backgroundImage).some((one, i) => {
  const sizes = splitTop(s.backgroundSize), size = sizes[i % sizes.length].split(' '), spots = splitTop(s.backgroundPosition), len = (v, whole) => (v === undefined || v === 'auto' ? null : v.endsWith('%') ? (px(v) / 100) * whole : px(v));
  if (/^(cover|contain)$/.test(size[0])) return false;
  const w = len(size[0], b.w), h = len(size[1], b.h);
  return /^url/.test(one) ? w === null && h === null && !/no-repeat/.test(s.backgroundRepeat) : (w !== null && w < b.w - 1) || (h !== null && h < b.h - 1) || !/^0(%|px) 0(%|px)$/.test(spots[i % spots.length]) && (w !== null || h !== null);
}));

async function boxOf(out, el, s, b, radii, words) { // background, border and shadow
  if ((s.maskImage ?? 'none') !== 'none' && (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none')) {
    const image = await asPicture(out, el, s, b, [...BACK, ...MASK]);
    return image ? [['rect', { x: r(b.x), y: r(b.y), width: r(b.w), height: r(b.h), fill: out.pictureFill(image, [0, 0, Math.ceil(b.w) / b.w, Math.ceil(b.h) / b.h]) }]] : [];
  }
  const [form, at] = block(b, radii), paints = [], c = anyColor(s.backgroundColor), pieces = [];
  const drawn = !words && needsPicture(s, b) ? await asPicture(out, el, s, b, BACK) : null;
  if (drawn) paints.push({ fill: out.pictureFill(drawn, [0, 0, Math.ceil(b.w) / b.w, Math.ceil(b.h) / b.h]) });
  else if (c && !words) paints.push(fillWith(c));
  if (!drawn && s.backgroundImage !== 'none' && !words) {
    const sizes = splitTop(s.backgroundSize), spots = splitTop(s.backgroundPosition);
    for (const [i, one] of [...splitTop(s.backgroundImage).entries()].reverse()) {
      if (/^url\(/.test(one)) {
        const image = await out.picture(one.slice(4, -1).replace(/^["']|["']$/g, ''), el.baseURI);
        if (!image) continue;
        const spot = placed(sizes[i % sizes.length], spots[i % spots.length], image.w, image.h, b.w, b.h);
        paints.push({ fill: out.pictureFill(image, spot) });
      } else { const fill = cssGradient(out, one, b); if (fill) paints.push({ fill }); }
    }
  }
  const sides = ['Top', 'Right', 'Bottom', 'Left'].map((n) => ({ w: /none|hidden/.test(s[`border${n}Style`]) ? 0 : px(s[`border${n}Width`]), c: anyColor(s[`border${n}Color`]), style: s[`border${n}Style`] }));
  const even = sides.every((v) => v.w === sides[0].w && v.c?.hex === sides[0].c?.hex && v.c?.a === sides[0].c?.a), fall = shadows(s.boxShadow);
  for (const p of paints) pieces.push([form, { ...at, ...p }]);
  if (even && sides[0].w && sides[0].c) {
    const [w, side] = [sides[0].w, sides[0]], [form2, at2] = block(b, radii, w / 2), dash = side.style === 'dashed' ? `${r(w * 3)} ${r(w * 2)}` : side.style === 'dotted' ? `0 ${r(w * 2)}` : null, edge = { ...strokeWith(side.c, w), 'stroke-dasharray': dash, 'stroke-linecap': side.style === 'dotted' ? 'round' : null };
    if (pieces.length === 1 && side.c.a === 1 && !dash) pieces[0] = [form2, { ...at2, ...paints[0], ...edge }]; else pieces.push([form2, { ...at2, fill: 'none', ...edge }]);
  } else if (!even) {
    const spots = [[b.x, b.y, b.w, sides[0].w], [b.x + b.w - sides[1].w, b.y, sides[1].w, b.h], [b.x, b.y + b.h - sides[2].w, b.w, sides[2].w], [b.x, b.y, sides[3].w, b.h]];
    sides.forEach((v, i) => { const [x, y, w, h] = spots[i]; if (v.w && v.c) pieces.push(['rect', { x: r(x), y: r(y), width: r(w), height: r(h), ...fillWith(v.c) }]); });
  }
  if (fall.length && pieces.length) { const filter = out.effects(fall, b); if (filter) pieces[0][1].filter = filter; }
  return pieces;
}

/* ---------- The whole drawing ---------- */

const wrap = (out, w, h, body) => `<svg width="${r(w)}" height="${r(h)}" viewBox="0 0 ${r(w)} ${r(h)}" fill="none" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}${out.defs.length ? `<defs>${out.defs.join('')}</defs>` : ''}</svg>`;

// frames: [{ name, doc, design, x, y, w, h }]
export async function framesForFigma(list) {
  const out = new Drawing(), x = Math.min(...list.map((f) => f.x)), y = Math.min(...list.map((f) => f.y)), made = [];
  for (const f of list) {
    out.doc = f.doc;
    const view = f.doc.defaultView, body = [];
    let back;
    if (f.design) {
      const svg = f.doc.querySelector('body > svg');
      back = anyColor(view.getComputedStyle(svg).backgroundColor);
      for (const el of svg.children) body.push(await shape(out, el));
    } else {
      const own = view.getComputedStyle(f.doc.body), root = view.getComputedStyle(f.doc.documentElement);
      back = anyColor(root.backgroundColor) ?? anyColor(own.backgroundColor) ?? { hex: '#ffffff', a: 1 };
      body.push(await element(out, f.doc.body, { x: -view.scrollX, y: -view.scrollY }));
    }
    const area = { x: 0, y: 0, width: r(f.w), height: r(f.h) }, inside = `${back ? tag('rect', { ...area, ...fillWith(back) }) : ''}${body.join('')}`;
    made.push(list.length === 1 ? inside : tag('g', { id: out.id(f.name), 'clip-path': out.def('clipPath', {}, tag('rect', { ...area, fill: 'white' })), transform: `translate(${r(f.x - x)} ${r(f.y - y)})` }, inside));
  }
  return { svg: wrap(out, Math.max(...list.map((f) => f.x + f.w)) - x, Math.max(...list.map((f) => f.y + f.h)) - y, made.join('')), missed: [...out.missed] };
}
// Layers of a Design frame. `box` is the area they take up, and `outer` gives the matrix of what a layer is in.
export async function layersForFigma(els, box, outer) {
  const out = new Drawing(), made = [];
  out.doc = els[0].ownerDocument;
  for (const el of els) made.push(await shape(out, el, `translate(${r(-box.x)} ${r(-box.y)}) matrix(${outer(el).join(' ')})`.replace(/ ?matrix\(1 0 0 1 0 0\)/, '').replace(/^translate\(0 0\) ?/, '')));
  return { svg: wrap(out, box.w, box.h, made.join('')), missed: [...out.missed] };
}
// Elements of one web page.
export async function elementsForFigma(els) {
  const out = new Drawing(), list = els.map((el) => el.getBoundingClientRect()), x = Math.min(...list.map((b) => b.left)), y = Math.min(...list.map((b) => b.top)), made = [];
  out.doc = els[0].ownerDocument;
  for (const el of els) made.push(await element(out, el, { x, y }));
  return { svg: wrap(out, Math.max(1, ...list.map((b) => b.right - x)), Math.max(1, ...list.map((b) => b.bottom - y)), made.join('')), missed: [...out.missed] };
}
