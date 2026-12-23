// Shared styles in the Design panel: the lists, the editor for one style, and the menu to choose one.
import { h, iconButton, numberBox, choice, segments, colorRow, section, two, SYSTEM_FONTS, GOOGLE_FONTS } from '../panel.js';
import { showMenu, item, line } from '../menu.js';
import * as S from './styles.js';

let open = null; // the style being edited, and the control to put the cursor in next
const num = (v) => Number.parseFloat(v) || 0;
const NOUN = { colors: 'color', text: 'text' };

export const WEIGHTS = [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold'], ['900', 'Black']];
export const CASES = [['none', 'As typed'], ['uppercase', 'UPPERCASE'], ['lowercase', 'lowercase'], ['capitalize', 'Title Case']];
export function fontSelect(key, family, onpick) {
  const known = [...SYSTEM_FONTS, ...GOOGLE_FONTS], group = (label, fonts) => (fonts.length ? h('optgroup', { label }, ...fonts.map((n) => h('option', { value: n, textContent: n, selected: n === family }))) : null);
  return h('select', { title: 'Font', ariaLabel: 'Font', dataset: { key }, onchange: (e) => onpick(e.target.value) }, family && !known.includes(family) ? group('This frame', [family]) : null, group('System', SYSTEM_FONTS), group('Google Fonts', GOOGLE_FONTS));
}

const cssOf = (p) => (p.kind ? `${p.kind === 'linear' ? `linear-gradient(${(p.angle ?? 90) + 90}deg, ` : 'radial-gradient('}${p.stops.map((s) => `${s.opacity ? `color-mix(in srgb, ${s.color} ${s.opacity * 100}%, transparent)` : s.color} ${s.at}%`).join(', ')})` : p.image ? `center / cover url("${p.image}")` : `linear-gradient(${p.color}, ${p.color})`);
function sample(kind, s) {
  const dot = h('span', { className: kind === 'text' ? 'sample letters' : 'sample', textContent: kind === 'text' ? 'Ag' : '', ariaHidden: 'true' });
  if (kind === 'text') { dot.style.fontFamily = S.fontCss(s.font ?? 'Arial'); dot.style.fontWeight = s.weight ?? 400; dot.style.fontStyle = s.italic ? 'italic' : ''; }
  else dot.style.background = S.paintsOf(s).filter((p) => !p.hidden).map(cssOf).reverse().join(', ');
  return dot;
}
const facts = (s) => `${s.font ?? 'Arial'} ${s.size ?? 16}`;

function chip(ctx, kind, s, onclick, title) {
  return h('button', { type: 'button', className: 'style-chip', title, dataset: { key: `st-chip-${s.id}` }, onclick }, sample(kind, s), h('span', { className: 'what', textContent: s.name }), kind === 'text' ? h('span', { className: 'facts', textContent: facts(s) }) : null);
}
const toggle = (ctx, id) => { open = open === id ? null : id; ctx.update(); };
function startNaming(ctx, id) {
  open = id;
  ctx.update();
  setTimeout(() => { const box = document.querySelector('[data-key="st-name"]'); box?.focus(); box?.select(); }, 60);
}

function editor(ctx, design, kind, s) {
  const set = (change, live) => design.editStyle(kind, s.id, change, live);
  const name = h('input', { type: 'text', value: s.name, ariaLabel: 'Style name', placeholder: 'Style name', spellcheck: false, dataset: { key: 'st-name' }, onkeydown: (e) => { if (e.key === 'Enter') name.blur(); }, onchange: () => (name.value.trim() ? set({ name: name.value.trim() }) : ctx.update()) });
  const rows = [];
  if (kind === 'colors') {
    if (s.color) rows.push(colorRow(ctx, { key: 'st-color', value: s.color, apply: (v, live) => set({ color: v }, live) }));
    else s.paints.forEach((p, i) => {
      const put = (next, live) => set({ paints: s.paints.map((o, j) => (j === i ? { ...o, ...next } : o)) }, live);
      if (p.color) rows.push(colorRow(ctx, { key: `st-paint-${i}`, value: p.color, apply: (v, live) => put({ color: v }, live) }));
      else p.stops?.forEach((stop, n) => rows.push(colorRow(ctx, { key: `st-stop-${i}-${n}`, value: stop.color, apply: (v, live) => put({ stops: p.stops.map((o, j) => (j === n ? { color: v, at: o.at } : o)) }, live) })));
    });
  } else {
    const box = (o) => numberBox(ctx, o), flag = (on, v) => set({ decoration: on ? undefined : v });
    rows.push(fontSelect('st-font', s.font ?? 'Arial', (v) => set({ font: v })),
      two(choice({ key: 'st-weight', title: 'Weight', value: String(s.weight ?? 400), options: WEIGHTS, onpick: (v) => set({ weight: Number(v) }) }), box({ key: 'st-size', label: 'text', title: 'Font size', min: 1, value: s.size ?? 16, apply: (v, live) => set({ size: num(v ?? '16') }, live) })),
      two(box({ key: 'st-line', label: 'lineheight', title: 'Line height', unit: '', step: 0.05, min: 0.5, value: s.line ?? 1.3, apply: (v, live) => set({ line: num(v ?? '1.3') }, live) }), box({ key: 'st-spacing', label: 'spacing', title: 'Letter spacing', step: 0.1, value: s.spacing ?? 0, apply: (v, live) => set({ spacing: num(v) || undefined }, live) })),
      two(segments([['italic', 'Italic', !!s.italic, () => set({ italic: s.italic ? undefined : true })], ['underline', 'Underline', s.decoration === 'underline', () => flag(s.decoration === 'underline', 'underline')], ['strike', 'Strikethrough', s.decoration === 'line-through', () => flag(s.decoration === 'line-through', 'line-through')]]),
        choice({ key: 'st-case', title: 'Letter case', value: s.case ?? 'none', options: CASES, onpick: (v) => set({ case: v === 'none' ? undefined : v }) })));
  }
  return h('div', { className: 'style-edit' }, name, ...rows, h('div', { className: 'actions' },
    h('button', { type: 'button', textContent: 'Done', onclick: () => toggle(ctx, s.id) }),
    h('button', { type: 'button', textContent: 'Delete style', title: 'Layers that use it keep how they look', onclick: () => { open = null; design.removeStyle(kind, s.id); } })));
}

// Shown when nothing is selected.
export function styleLists(ctx, design) {
  const fresh = { colors: { name: 'Color', color: '#0d99ff' }, text: { name: 'Text', font: 'Inter', size: 16, weight: 400, line: 1.4 } };
  return ['colors', 'text'].map((kind) => {
    const list = design.S.styles()[kind];
    return section(kind === 'text' ? 'Text styles' : 'Color styles', [iconButton('plus', `Add ${NOUN[kind]} style`, async () => { const s = design.addStyle(kind, fresh[kind]); await design.saveNewStyles(); startNaming(ctx, s.id); })],
      ...list.flatMap((s) => [chip(ctx, kind, s, () => toggle(ctx, s.id), 'Edit style'), open === s.id ? editor(ctx, design, kind, s) : null]),
      list.length ? null : h('p', { className: 'hint', textContent: kind === 'text' ? 'Name a font, size and weight once, then use it on any text.' : 'Name a color once, then use it on any layer.' }));
  });
}

// The button that opens the list of styles. `make` gives a new style from the layer, or null when it has none.
export function styleButton(ctx, design, kind, current, { pick, make, plain = false }) {
  return iconButton('styles', `${kind === 'text' ? 'Text' : 'Color'} styles`, (e) => menu(ctx, design, kind, current, { pick, make, plain }, e.currentTarget));
}
function menu(ctx, design, kind, current, { pick, make, plain }, at) {
  const list = design.S.styles()[kind].filter((s) => !plain || s.color), r = at.getBoundingClientRect(), made = make?.();
  const items = list.map((s) => { const node = item(s.name, () => pick(s), { checked: s.id === current?.id, keys: kind === 'text' ? facts(s) : undefined }); node.querySelector('.tick').after(sample(kind, s)); return node; });
  if (!list.length) items.push(h('div', { className: 'title', textContent: `No ${NOUN[kind]} styles in this file yet` }));
  if (made) items.push(line(), item(`Create ${NOUN[kind]} style from this layer`, async () => { const s = design.addStyle(kind, made); await pick(s); startNaming(ctx, s.id); }));
  showMenu(r.right - 240, r.bottom + 4, items);
}

// A linked style, in place of the plain values.
export function linkedStyle(ctx, design, kind, s, { pick, detach, plain }) {
  return h('div', { className: 'sub' }, h('div', { className: 'with-button' },
    chip(ctx, kind, s, (e) => menu(ctx, design, kind, s, { pick, plain }, e.currentTarget), 'Choose another style'),
    iconButton('pen', `Edit ${s.name}`, () => toggle(ctx, s.id), open === s.id), iconButton('unlink', 'Detach style', detach)),
  open === s.id ? editor(ctx, design, kind, s) : null);
}
