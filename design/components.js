// Components and their instances.
//
// A main component is a frame with data-component="<id>". An instance is a frame with data-instance="<id>" that holds a
// full copy of the component, so every file is complete on its own. What was changed on an instance is listed in
// data-overrides: { "<layer key>": { "<property>": value } }. "" is the instance itself. Layers in a component carry
// data-key, and a layer inside a nested instance is named "<key of that instance>/<key>".
import * as L from './layers.js';
import * as A from './layout.js';
import { readPaints, writePaints, readEffects, writeEffects } from './paints.js';

export const idOf = (el) => el.getAttribute('data-component');
export const usesOf = (el) => el.getAttribute('data-instance');
export const isInstance = (el) => !!el && el.localName === 'g' && el.hasAttribute('data-instance');
export const isComponent = (el) => !!el && el.localName === 'g' && el.hasAttribute('data-component');
export const isSet = (el) => !!el && el.localName === 'g' && el.hasAttribute('data-set');
export const newId = () => `c-${Math.random().toString(36).slice(2, 8)}`;

// The outermost instance around a layer, or null. Layers inside an instance can be restyled but not moved.
export function hostOf(el) { return L.chainOf(el).find((c) => c !== el && isInstance(c)) ?? null; }
export const outerInstances = (svg) => [...svg.querySelectorAll('g[data-instance]')].filter((el) => !hostOf(el));
export const mainsIn = (svg) => [...svg.querySelectorAll('g[data-component]')].filter((el) => A.isFrame(el));
export const setOf = (el) => { const p = L.parentOf(el); return p && isSet(p) ? p : null; };

/* ---------- Finding layers by key ---------- */

// Calls fn(layer, key) for everything in a component or an instance, starting with itself ("").
function walk(root, fn) {
  fn(root, '');
  const visit = (holder, prefix) => {
    for (const el of L.layersIn(holder)) {
      const key = el.getAttribute('data-key');
      if (key) fn(el, prefix + key);
      if (L.isGroup(el)) visit(el, isInstance(el) && key ? `${prefix}${key}/` : prefix);
    }
  };
  visit(root, '');
}
const byKey = (root) => { const map = new Map(); walk(root, (el, key) => map.set(key, el)); return map; };
export const keyOf = (host, el) => { let found = null; walk(host, (c, key) => { if (c === el) found = key; }); return found; };

export function giveKeys(main) {
  const seen = new Set(), list = [];
  const visit = (holder) => { for (const el of L.layersIn(holder)) { list.push(el); if (L.isGroup(el) && !isInstance(el)) visit(el); } };
  visit(main);
  let next = Math.max(0, ...list.map((el) => Number(el.getAttribute('data-key')) || 0)) + 1;
  for (const el of list) { const k = el.getAttribute('data-key'); if (!k || seen.has(k)) el.setAttribute('data-key', next++); seen.add(el.getAttribute('data-key')); }
}

/* ---------- Properties an instance can change ---------- */

const attr = (name, host = (el) => el) => ({ read: (el) => host(el)?.getAttribute(name) ?? null, write: (el, v) => { const at = host(el); if (at) v === null ? at.removeAttribute(name) : at.setAttribute(name, v); } });
const style = (name) => ({ read: (el) => el.style.getPropertyValue(name) || null, write: (el, v) => { v ? el.style.setProperty(name, v) : el.style.removeProperty(name); if (!el.getAttribute('style')) el.removeAttribute('style'); } });
const unstyled = ({ read, write }) => ({ read, write: (el, v) => { write(el, v); el.removeAttribute('data-text-style'); } });
const TEXT = ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-decoration', 'data-line'];
const PROPS = {
  component: { for: isInstance, read: usesOf, write() {} }, // handled by render
  text: { for: (el) => el.localName === 'text', read: L.textOf, write: (el, v) => L.setText(el, v) },
  ...Object.fromEntries(TEXT.map((n) => [n, { for: (el) => el.localName === 'text', ...unstyled(attr(n)), text: true }])),
  case: { for: (el) => el.localName === 'text', ...unstyled(style('text-transform')), text: true },
  textstyle: { for: (el) => el.localName === 'text', ...attr('data-text-style'), text: true }, // after what it lets go of
  anchor: { for: (el) => el.localName === 'text', read: (el) => el.getAttribute('text-anchor'), write: (el, v) => L.setAnchor(el, v ?? 'start') },
  fill: { for: (el) => el.localName !== 'image' && (!L.isGroup(el) || L.isFrame(el) || L.booleanOf(el)), read: (el) => readPaints(L.fillHost(el), 'fill'), write: (el, v) => writePaints(L.fillHost(el), 'fill', v ?? []) },
  stroke: { for: (el) => el.localName !== 'image' && (!L.isGroup(el) || L.isFrame(el) || L.booleanOf(el)), read: (el) => readPaints(L.strokeHost(el), 'stroke'), write: (el, v) => writePaints(L.strokeHost(el), 'stroke', v ?? []) },
  fillstyle: { for: (el) => el.localName !== 'image', ...attr('data-fill-style', L.fillHost) },
  strokestyle: { for: (el) => el.localName !== 'image', ...attr('data-stroke-style', L.strokeHost) },
  weight: { for: (el) => !L.isGroup(el) || L.isFrame(el), read: (el) => L.weightOf(L.strokeHost(el)), write: (el, v) => L.setWeight(L.strokeHost(el), v ?? 1) },
  strokealign: { for: (el) => !L.isGroup(el) || L.isFrame(el), read: (el) => L.alignOf(L.strokeHost(el)), write: (el, v) => L.setAlign(L.strokeHost(el), v ?? 'center') },
  dash: { for: () => true, ...attr('stroke-dasharray', L.strokeHost) },
  radius: { for: (el) => L.isFrame(el) || ['rect', 'path'].includes(el.localName), read: (el) => [L.radiusOf(el)].flat().join(' '), write: (el, v) => L.setRadius(el, String(v ?? 0).split(' ').map(Number)) },
  opacity: { for: () => true, ...attr('opacity') },
  blend: { for: () => true, ...style('mix-blend-mode') },
  effects: { for: () => true, read: readEffects, write: (el, v) => writeEffects(el, v ?? []) },
  hidden: { for: () => true, read: L.isHidden, write: (el, v) => (v ? el.setAttribute('display', 'none') : el.removeAttribute('display')) },
  gap: { for: A.layoutOf, ...attr('data-gap') }, crossgap: { for: A.layoutOf, ...attr('data-cross-gap') }, pad: { for: A.layoutOf, ...attr('data-pad') },
  sizew: { root: true, for: () => true, ...attr('data-w') }, sizeh: { root: true, for: () => true, ...attr('data-h') },
  w: { root: true, for: (el) => A.sizingOf(el, 'w') === 'fixed', read: (el) => Math.round(L.boxOf(el).w * 100) / 100, write() {} },
  h: { root: true, for: (el) => A.sizingOf(el, 'h') === 'fixed', read: (el) => Math.round(L.boxOf(el).h * 100) / 100, write() {} },
};
const OWN_ONLY = new Set(['hidden']); // on the instance itself, showing and hiding is not an override
function propsOf(el, key) {
  const out = {};
  for (const [name, p] of Object.entries(PROPS)) if ((!p.root || !key) && !(OWN_ONLY.has(name) && !key) && !(name === 'component' && !key) && p.for(el)) out[name] = p.read(el);
  return out;
}
const alike = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* ---------- What components look like now ---------- */

const plainDefs = (svg, text) => text.replace(/url\((?:&quot;)?#([^)&]+)(?:&quot;)?\)/g, (whole, id) => { const d = svg.querySelector(`[id="${CSS.escape(id)}"]`); return d && !/^(clipPath|mask)$/.test(d.localName) ? `{${plainDefs(svg, d.outerHTML.replace(/ id="[^"]*"/, ''))}}` : '{}'; });
// A short text that changes whenever the component would draw differently, wherever it sits on the canvas.
function signature(main) {
  const svg = main.ownerSVGElement, copy = main.cloneNode(true);
  copy.removeAttribute('transform');
  main.after(copy);
  L.ownRefs(copy, svg);
  try {
    const b = L.boxOf(copy);
    L.shift(copy, -b.x, -b.y);
    for (const a of ['data-name', 'data-props', 'data-about', 'data-locked', 'display', 'data-pin-x', 'data-pin-y', 'data-absolute']) copy.removeAttribute(a);
    for (const node of copy.querySelectorAll('[data-synced]')) node.removeAttribute('data-synced');
    const text = plainDefs(svg, copy.outerHTML).replace(/-?\d+\.\d+/g, (v) => String(Math.round(Number(v) * 100) / 100));
    let hash = 5381;
    for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    return hash.toString(36);
  } finally { copy.remove(); L.sweep(svg); }
}
// Remembered per component: its signature, and what each layer looked like, to tell overrides from inherited looks.
export function study(main) {
  giveKeys(main);
  const layers = new Map(), names = new Map();
  walk(main, (el, key) => { layers.set(key, propsOf(el, key)); names.set(key, L.chainOf(el).slice(L.chainOf(main).length).map(L.nameOf).join(' / ')); });
  return { sign: signature(main), layers, names };
}

/* ---------- Overrides ---------- */

export const overridesOf = (inst) => { try { return JSON.parse(inst.getAttribute('data-overrides') ?? '{}'); } catch { return {}; } };
function setOverrides(inst, all) {
  for (const key of Object.keys(all)) if (!Object.keys(all[key]).length) delete all[key];
  Object.keys(all).length ? inst.setAttribute('data-overrides', JSON.stringify(all)) : inst.removeAttribute('data-overrides');
}
// Records how an instance differs from its component. Compares with study() from when they last matched.
export function capture(inst, find) {
  const notes = find(usesOf(inst))?.notes;
  if (!notes) return;
  const all = {}, before = overridesOf(inst), swapped = []; // nested instances that use another component than in the original
  walk(inst, (el, key) => {
    const inner = swapped.filter((s) => key.startsWith(`${s.key}/`)).at(-1), was = inner ? find(inner.id)?.notes.layers.get(key.slice(inner.key.length + 1)) : notes.layers.get(key);
    if (!was) { if (before[key]) all[key] = before[key]; return; }
    let base = was;
    const now = propsOf(el, key), own = {};
    if (now.component && now.component !== was.component) { swapped.push({ key, id: now.component }); own.component = now.component; base = { ...find(now.component)?.notes.layers.get(''), component: now.component, hidden: was.hidden }; }
    for (const name of Object.keys(now)) if (name in base ? !alike(now[name], base[name]) : (!key && (name === 'w' || name === 'h')) || before[key]?.[name] !== undefined) own[name] = now[name];
    if (Object.keys(own).length) all[key] = own;
  });
  setOverrides(inst, all);
}

const NOT_SHARED = new Set(['data-name', 'data-box', 'transform', 'data-pin-x', 'data-pin-y', 'data-absolute', 'data-locked', 'display', 'data-key', 'data-instance', 'data-overrides', 'data-synced']);
const FROM_MAIN = new Set(['data-component', 'data-props', 'data-about', 'id']);

// Draws an instance again from its component. find(id) gives { el, notes } or undefined.
export function render(inst, find, depth = 0) {
  const source = find(usesOf(inst));
  if (!source || source.el === inst || source.el.contains(inst) || depth > 12) return false;
  const { el: main, notes } = source, svg = inst.ownerSVGElement, all = overridesOf(inst), tilt = inst.hasAttribute('transform') ? L.matrixOf(inst) : null, spot = A.isFrame(inst) ? L.boxOf(inst) : null;
  const copy = svg.ownerDocument.importNode(main, true);
  copy.removeAttribute('transform');
  inst.after(copy);
  L.ownRefs(copy, svg, main.ownerSVGElement);
  for (const a of [...inst.attributes]) if (!NOT_SHARED.has(a.name)) inst.removeAttribute(a.name);
  for (const a of copy.attributes) if (!NOT_SHARED.has(a.name) && !FROM_MAIN.has(a.name)) inst.setAttribute(a.name, a.value);
  if (!inst.hasAttribute('data-name')) inst.setAttribute('data-name', isSet(L.parentOf(main)) ? L.nameOf(L.parentOf(main)) : L.nameOf(main));
  inst.removeAttribute('transform');
  inst.replaceChildren(...copy.childNodes);
  copy.remove();
  const b = L.boxOf(main);
  A.setBox(inst, b);
  L.redraw(inst);
  if (spot) L.shift(inst, spot.x - b.x, spot.y - b.y);

  for (const [key, own] of Object.entries(all)) { // swaps come first, since they bring other layers
    if (!own.component) continue;
    const el = byKey(inst).get(key);
    if (!el || !isInstance(el)) continue;
    if (usesOf(el) !== own.component) { el.setAttribute('data-instance', own.component); el.removeAttribute('data-overrides'); }
    render(el, find, depth + 1);
  }
  const map = byKey(inst);
  for (const [key, own] of Object.entries(all)) { const el = map.get(key); if (el) apply(el, own, key); }
  const root = all[''] ?? {}, now = L.boxOf(inst), w = root.w ?? now.w, h = root.h ?? now.h;
  if (Math.abs(w - now.w) > 0.01 || Math.abs(h - now.h) > 0.01) A.resizeFrame(inst, { ...now, w, h });
  for (const el of [...inst.querySelectorAll('g[data-layout]')].reverse()) A.arrange(el);
  A.arrange(inst);
  if (tilt) L.setMatrix(inst, tilt);
  inst.setAttribute('data-synced', notes.sign);
  return true;
}
function apply(el, own, key) {
  const list = Object.entries(own).filter(([name]) => PROPS[name] && name !== 'text'), looks = list.filter(([name]) => PROPS[name].text);
  if (el.localName === 'text' && (looks.length || own.text !== undefined)) L.restyleText(el, () => { for (const [name, v] of looks) PROPS[name].write(el, v); if (own.text !== undefined) L.setText(el, own.text); });
  for (const [name, v] of list) if (!PROPS[name].text && !(PROPS[name].root && key)) { try { const got = PROPS[name].write(el, v); if (got?.nodeType === 1) el = got; } catch { /* a layer of another kind now */ } }
}

export function reset(inst, key = null) {
  const all = overridesOf(inst);
  if (key === null) setOverrides(inst, {});
  else { for (const k of Object.keys(all)) if (k === key || k.startsWith(`${key}/`)) delete all[k]; setOverrides(inst, all); }
  inst.removeAttribute('data-synced');
}
export const changedKeys = (inst) => Object.keys(overridesOf(inst));

// Points an instance at another component. Changes are kept for layers with the same name, as in Figma.
export function swap(inst, id, find) {
  const from = find(usesOf(inst))?.notes, to = find(id)?.notes, all = overridesOf(inst), next = {};
  if (!to) return false;
  const named = new Map([...to.names].map(([key, name]) => [name, key]));
  for (const [key, own] of Object.entries(all)) {
    const target = key === '' ? '' : named.get(from?.names.get(key));
    if (target === undefined) continue;
    const a = from?.layers.get(key) ?? {}, b = to.layers.get(target) ?? {}, kept = Object.fromEntries(Object.entries(own).filter(([name]) => name === 'text' || (name in b && alike(a[name], b[name]))));
    if (Object.keys(kept).length) next[target] = kept;
  }
  inst.setAttribute('data-instance', id);
  setOverrides(inst, next);
  return render(inst, find);
}

// The instance becomes ordinary layers. Instances inside it stay instances.
export function detach(inst, find) {
  const root = overridesOf(inst);
  for (const a of ['data-instance', 'data-overrides', 'data-synced']) inst.removeAttribute(a);
  const visit = (holder) => { for (const el of L.layersIn(holder)) { el.removeAttribute('data-key'); if (isInstance(el)) capture(el, find); else if (L.isGroup(el)) visit(el); } };
  visit(inst);
  return root;
}
// Gives the component the changes made on one of its instances.
export function pushTo(inst, main, find) {
  const all = overridesOf(inst), map = byKey(main);
  for (const [key, own] of Object.entries(all)) {
    const el = map.get(key);
    if (!el) continue;
    if (own.component && isInstance(el)) { el.setAttribute('data-instance', own.component); render(el, find); }
    const { w, h, sizew, sizeh, ...rest } = own;
    apply(el, key ? own : rest, key);
    if (!key) { if (sizew !== undefined) PROPS.sizew.write(el, sizew === 'fill' ? 'fixed' : sizew); if (sizeh !== undefined) PROPS.sizeh.write(el, sizeh === 'fill' ? 'fixed' : sizeh); if (w || h) { const b = L.boxOf(el); A.resizeFrame(el, { ...b, w: w ?? b.w, h: h ?? b.h }); } }
  }
  for (const el of L.layersIn(main).flatMap((c) => [c, ...c.querySelectorAll('g[data-instance]')])) if (isInstance(el) && !hostOf(el)) capture(el, find);
  reset(inst);
}

/* ---------- Making components ---------- */

export function toComponent(frame) {
  frame.setAttribute('data-component', newId());
  giveKeys(frame);
  return frame;
}
// A copied component becomes an instance of the original, as in Figma. Inside a set it becomes another variant.
export function settleCopy(copy, inSet = false) {
  const mains = [copy, ...copy.querySelectorAll('g[data-component]')].filter(isComponent);
  const sets = [copy, ...copy.querySelectorAll('g[data-set]')].filter(isSet);
  if (sets.length) { // a copy of a whole set is a new set of components
    const ids = new Map(mains.map((m) => [idOf(m), newId()]));
    for (const m of mains) m.setAttribute('data-component', ids.get(idOf(m)));
    for (const i of copy.querySelectorAll('g[data-instance]')) if (ids.has(usesOf(i))) i.setAttribute('data-instance', ids.get(usesOf(i)));
    return copy;
  }
  for (const m of mains) {
    if (inSet && m === copy) { m.setAttribute('data-component', newId()); continue; }
    m.setAttribute('data-instance', idOf(m));
    if (Object.keys(variantOf(m)).length) m.removeAttribute('data-name'); // it gets the name of the set
    for (const a of ['data-component', 'data-props', 'data-about']) m.removeAttribute(a);
  }
  return copy;
}

/* ---------- Variants ---------- */

// "Size=Large, State=Hover" -> { Size: 'Large', State: 'Hover' }
export const variantOf = (el) => Object.fromEntries((el.getAttribute('data-name') ?? '').split(',').map((part) => part.split('=').map((s) => s.trim())).filter(([k, v]) => k && v));
export const variantName = (props) => Object.entries(props).map(([k, v]) => `${k}=${v}`).join(', ');
export const variantsOf = (set) => L.layersIn(set).filter(isComponent);
export function variantOptions(set) {
  const out = {};
  for (const v of variantsOf(set)) for (const [k, value] of Object.entries(variantOf(v))) (out[k] ??= new Set()).add(value);
  return Object.fromEntries(Object.entries(out).map(([k, list]) => [k, [...list]]));
}
// The variant with this value, and as many of the other values as possible.
export function pickVariant(set, now, name, value) {
  const want = { ...variantOf(now), [name]: value }, score = (v) => Object.entries(variantOf(v)).reduce((n, [k, x]) => n + (want[k] === x ? 1 : 0), 0);
  return variantsOf(set).filter((v) => variantOf(v)[name] === value).sort((a, b) => score(b) - score(a))[0] ?? null;
}
export function makeSet(mains) {
  const list = L.byOrder(mains), svg = list[0].ownerSVGElement, doc = svg.ownerDocument, names = list.map((el) => L.nameOf(el).split('/').map((s) => s.trim())), slashed = names.every((n) => n.length > 1 && n.length === names[0].length && n[0] === names[0][0]);
  const base = slashed ? names[0][0] : L.nameOf(list[0]).split('/')[0].trim(), box = L.boundsOfAll(list), used = new Set();
  const set = A.makeFrame(doc, { x: box.x - 20, y: box.y - 20, w: box.w + 40, h: box.h + 40 }, { 'data-name': base, 'data-set': '', 'data-radius': 5, stroke: '#9747ff', 'stroke-width': 1, 'stroke-dasharray': '10 5', 'data-stroke-align': 'inside' });
  list[0].before(set);
  A.completeFrame(set);
  list.forEach((el, i) => {
    const own = Object.keys(variantOf(el)).length ? variantOf(el) : slashed ? Object.fromEntries(names[i].slice(1).map((v, j) => [j ? `Property ${j + 1}` : 'Property 1', v])) : { 'Property 1': i ? (L.nameOf(el) === base ? `Variant${i + 1}` : L.nameOf(el)) : 'Default' };
    let name = variantName(own);
    for (let n = 2; used.has(name); n++) name = variantName({ ...own, 'Property 1': `${own['Property 1'] ?? 'Variant'} ${n}` });
    used.add(name);
    el.setAttribute('data-name', name);
    L.moveInto(el, A.kidsOf(set), null);
  });
  return set;
}
export function addVariant(main) {
  let set = setOf(main);
  if (!set) set = makeSet([main]);
  const copy = L.cloneOf(main), taken = new Set(variantsOf(set).map(L.nameOf)), own = variantOf(main), [first = 'Property 1'] = Object.keys(own);
  copy.setAttribute('data-component', newId());
  let name;
  for (let i = variantsOf(set).length; ; i++) { name = variantName({ ...own, [first]: `Variant${i}` }); if (!taken.has(name)) break; }
  copy.setAttribute('data-name', name);
  A.kidsOf(set).append(copy);
  const b = L.boundsOfAll(variantsOf(set).filter((v) => v !== copy)), c = L.boundsOfLayer(copy);
  L.shift(copy, L.boundsOfLayer(main).x - c.x, b.y + b.h + 20 - c.y);
  growSet(set);
  return copy;
}
export function growSet(set) { // the dashed frame stays around its variants
  if (A.layoutOf(set) || !variantsOf(set).length) return;
  const b = L.boundsOfAll(variantsOf(set)), now = L.boxOf(set), x = Math.min(now.x, b.x - 20), y = Math.min(now.y, b.y - 20);
  A.setBox(set, { x, y, w: Math.max(now.x + now.w, b.x + b.w + 20) - x, h: Math.max(now.y + now.h, b.y + b.h + 20) - y });
  L.redraw(set);
}

/* ---------- Component properties: named shortcuts to a layer's text, visibility or nested component ---------- */

export const definedProps = (main) => { try { return JSON.parse(main.getAttribute('data-props') ?? '[]'); } catch { return []; } };
export const setDefined = (main, list) => (list.length ? main.setAttribute('data-props', JSON.stringify(list)) : main.removeAttribute('data-props'));
export function defineProp(main, el, type, name) {
  giveKeys(main);
  const label = L.nameOf(el), targets = setOf(main) ? variantsOf(setOf(main)) : [main];
  for (const m of targets) {
    let hit = null;
    walk(m, (c, key) => { if (!key.includes('/') && (m === main ? c === el : !hit && c.localName === el.localName && L.nameOf(c) === label)) hit = key; });
    if (hit) setDefined(m, [...definedProps(m).filter((p) => p.name !== name && !(p.key === hit && p.type === type)), { name, type, key: hit }]);
  }
}
// For a copy of a whole canvas frame that is not on screen yet.
export function settleDoc(svg) {
  for (const set of svg.querySelectorAll('g[data-set]')) settleCopy(set);
  for (const main of svg.querySelectorAll('g[data-component]')) if (!main.parentElement?.closest('g[data-set]')) settleCopy(main);
}
export const layerFor = (inst, key) => byKey(inst).get(key) ?? null;
