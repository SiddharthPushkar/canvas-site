// The Design panel: Figma-style controls that read computed CSS and write inline styles.
import { GOOGLE_FONTS, fontLink } from './fonts.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') Object.assign(el.style, value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
}

/* ---------- Icons ---------- */

const ICONS = {
  play: '<path d="M4.500 2.500l8.500 5.500-8.500 5.500z"/>',
  select: '<path transform="translate(1.6 1.6) scale(.6)" d="M.065 1.765C-.268.705.741-.284 1.788.075l19.299 6.624c1.145.393 1.236 1.983.143 2.504l-8.262 3.942a1.5 1.5 0 0 0-.629.62l-3.708 7.484c-.54 1.09-2.129.966-2.495-.195L.064 1.764Z" fill="currentColor" stroke="none"/>',
  hand: '<path d="M5 9.2V3.9a1 1 0 0 1 2 0M7 7.2V2.9a1 1 0 0 1 2 0v4.3M9 3.9a1 1 0 0 1 2 0v3.7M11 5.8a1 1 0 0 1 2 0v3.8c0 2.7-1.7 4.6-4.4 4.6-1.9 0-3.1-.8-4.1-2.4L2.9 9.7a1 1 0 0 1 1.6-1.2L5 9.2"/>',
  frame: '<path d="M4.600 3h6.800M4.600 13h6.800M3 4.600v6.800M13 4.600v6.800"/><rect x="1.500" y="1.500" width="3" height="3" rx=".8"/><rect x="11.500" y="1.500" width="3" height="3" rx=".8"/><rect x="1.500" y="11.500" width="3" height="3" rx=".8"/><rect x="11.500" y="11.500" width="3" height="3" rx=".8"/>',
  rect: '<rect x="1.800" y="1.800" width="12.400" height="12.400" rx="2.200"/>',
  text: '<path d="M2.500 4.500v-2h11v2M8 2.500v11M6 13.500h4"/>',
  box: '<rect x="2.500" y="2.500" width="11" height="11" rx="1" stroke-dasharray="2 1.500"/>',
  image: '<rect x="2" y="3" width="12" height="10" rx="1"/><path d="M2.500 12l3.500-4 2.500 2.500L10.500 8l3 3.500"/>',
  link: '<path d="M7 9l2-2M6.500 5l1.700-1.700a2.700 2.700 0 0 1 3.900 3.900L10.500 9M9.500 11l-1.700 1.700a2.700 2.700 0 0 1-3.900-3.900L5.500 7"/>',
  row: '<rect x="2" y="4" width="3.500" height="8"/><rect x="7" y="4" width="3.500" height="8"/><path d="M13 5.500L15 8l-2 2.500"/>',
  column: '<rect x="4" y="2" width="8" height="3.500"/><rect x="4" y="7" width="8" height="3.500"/><path d="M5.500 13L8 15l2.500-2"/>',
  grid: '<rect x="2.500" y="2.500" width="4.500" height="4.500"/><rect x="9" y="2.500" width="4.500" height="4.500"/><rect x="2.500" y="9" width="4.500" height="4.500"/><rect x="9" y="9" width="4.500" height="4.500"/>',
  flow: '<path d="M2.500 4h11M2.500 8h11M2.500 12h7"/>',
  spread: '<path d="M2 2v12M14 2v12"/><rect x="4" y="5" width="2.500" height="6"/><rect x="9.500" y="5" width="2.500" height="6"/>',
  left: '<path d="M2.500 2v12M5 5.500h8M5 10.500h5"/>',
  hcenter: '<path d="M8 2v12M4 5.500h8M5.500 10.500h5"/>',
  right: '<path d="M13.500 2v12M3 5.500h8M6 10.500h5"/>',
  top: '<path d="M2 2.500h12M5.500 5v8M10.500 5v5"/>',
  vcenter: '<path d="M2 8h12M5.500 4v8M10.500 5.500v5"/>',
  bottom: '<path d="M2 13.500h12M5.500 3v8M10.500 6v5"/>',
  tleft: '<path d="M2.500 4h11M2.500 8h7M2.500 12h9"/>',
  tcenter: '<path d="M2.500 4h11M4.500 8h7M3.500 12h9"/>',
  tright: '<path d="M2.500 4h11M6.500 8h7M4.500 12h9"/>',
  tjustify: '<path d="M2.500 4h11M2.500 8h11M2.500 12h11"/>',
  underline: '<path d="M4.500 2.500v5a3.500 3.500 0 0 0 7 0v-5M3.500 13.500h9"/>',
  strike: '<path d="M2.500 8h11M11 4.500C10 2.500 5.500 2.500 5.500 5M5 11.500c1 2 6 2 6-.500"/>',
  italic: '<path d="M7 3h5M4 13h5M9.500 3l-3 10"/>',
  corners: '<path d="M2.500 6V4.500a2 2 0 0 1 2-2H6M10 2.500h1.500a2 2 0 0 1 2 2V6M13.500 10v1.500a2 2 0 0 1-2 2H10M6 13.500H4.500a2 2 0 0 1-2-2V10"/>',
  radius: '<path d="M3 13V8a5 5 0 0 1 5-5h5"/>',
  sides: '<rect x="5" y="5" width="6" height="6"/><path d="M5 2h6M5 14h6M2 5v6M14 5v6"/>',
  padh: '<path d="M2.500 2.500v11M13.500 2.500v11"/><rect x="5.500" y="5.500" width="5" height="5"/>',
  padv: '<path d="M2.500 2.500h11M2.500 13.500h11"/><rect x="5.500" y="5.500" width="5" height="5"/>',
  gap: '<path d="M2.500 2.500h2v11h-2M13.500 2.500h-2v11h2M8 5.500v5"/>',
  angle: '<path d="M3 3v10h10M3 7a6 6 0 0 1 6 6"/>',
  opacity: '<circle cx="8" cy="8" r="5.500"/><path d="M8 2.500v11M8 5h4.500M8 8h5.500M8 11h4.500"/>',
  lineheight: '<path d="M2.500 2.500h11M2.500 13.500h11M5.500 11L8 5l2.500 6M6.400 9h3.200"/>',
  spacing: '<path d="M2.500 2.500v11M13.500 2.500v11M5.500 11L8 5l2.500 6M6.400 9h3.200"/>',
  weight: '<path d="M2.500 4h11M2.500 8h11" stroke-width="1"/><path d="M2.500 12.500h11" stroke-width="2.500"/>',
  absolute: '<rect x="5.500" y="5.500" width="5" height="5"/><path d="M8 1.500v2M8 12.500v2M1.500 8h2M12.500 8h2"/>',
  eye: '<path d="M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="2"/>',
  eyeoff: '<path d="M2 6c1 2 3.300 3.500 6 3.500S13 8 14 6M4 8.700L2.800 10.500M8 9.500v2.300M12 8.700l1.200 1.800"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  help: '<circle cx="8" cy="8" r="6"/><path d="M6.300 6.300A1.750 1.750 0 1 1 8 8.500v.500M8 11.200h.01"/>',
  minus: '<path d="M3 8h10"/>',
  copy: '<rect x="5.500" y="5.500" width="8" height="8" rx="1"/><path d="M10.500 5.500v-3h-8v8h3"/>',
  trash: '<path d="M2.500 4.500h11M6 4.500v-2h4v2M4 4.500l.7 9h6.600l.7-9"/>',
  parent: '<path d="M8 13V4M4.500 7L8 3.500 11.500 7"/>',
  wrap: '<rect x="1.500" y="1.500" width="13" height="13" rx="1" stroke-dasharray="2 1.500"/><rect x="5" y="5" width="6" height="6"/>',
  panels: '<rect x="1.500" y="3" width="13" height="10" rx="1"/><path d="M5 3v10M11 3v10"/>',
  full: '<path d="M2.500 6V2.500H6M10 2.500h3.500V6M13.500 10v3.500H10M6 13.500H2.500V10"/>',
  down: '<path d="M5 6.500L8 9.500l3-3"/>',
  more: '<path d="M4 8h.01M8 8h.01M12 8h.01" stroke-width="2"/>',
  undo: '<path d="M5.500 3L2.500 6l3 3M2.500 6H10a3.500 3.500 0 0 1 0 7H7"/>',
  design: '<path d="M4.600 13C5 8 8 5 13 4.600"/><path d="M4.600 3H13v8.400M3 4.600V13h8.400" opacity=".45"/><rect x="1.500" y="11.500" width="3" height="3" rx=".8"/><rect x="11.500" y="1.500" width="3" height="3" rx=".8"/>',
  pen: '<g transform="translate(-4 -4)"><path transform="translate(13.500 13.500)" d="M.14 3.754 3.753.14a.48.48 0 0 1 .677 0l.843.842a.5.5 0 0 1 0 .708L1.689 5.273a.5.5 0 0 1-.707 0L.14 4.43a.48.48 0 0 1 0-.676z"/><path transform="translate(5.500 5.500)" d="M.525-.357L9.137 2.416c.558.18.96.669 1.029 1.251l.3 2.532c.054.456-.104.912-.429 1.237l-2.6 2.601a1.5 1.5 0 0 1-1.237.428l-2.532-.3a1.5 1.5 0 0 1-1.251-1.029L-.357.525A.7.7 0 0 1 .525-.357z"/><path d="M5.6 5.6l4.59 4.59"/><circle cx="11" cy="11" r="1.150"/></g>',
  pencil: '<path d="M2.500 13.500l.8-3.300 8.300-8.300a1.400 1.400 0 0 1 2 0l.5.5a1.400 1.400 0 0 1 0 2l-8.300 8.300zM10.400 3.100l2.500 2.500"/>',
  ellipse: '<circle cx="8" cy="8" r="5.500"/>', line: '<path d="M3 13L13 3"/>', arrow: '<path d="M3 13L13 3M7 3h6v6"/>',
  polygon: '<path d="M8 3l5.500 10h-11z"/>', star: '<path d="M8 2l1.800 4 4.400.5-3.300 3 .9 4.300L8 11.700l-3.800 2.100.9-4.300-3.300-3L6.200 6z"/>',
  vector: '<path d="M3 12C3 6 13 10 13 4"/><circle cx="3" cy="12.500" r="1.300"/><circle cx="13" cy="3.500" r="1.300"/>',
  shapes: '<path d="M2.500 2.500h7v7h-7z"/><circle cx="10" cy="10" r="4"/>',
  component: '<path d="M8 1.500l2.700 2.700L8 6.900 5.300 4.200zM8 9.100l2.700 2.700L8 14.500l-2.700-2.700zM4.200 5.300L6.900 8l-2.700 2.700L1.500 8zM11.800 5.300L14.500 8l-2.700 2.700L9.100 8z" fill="currentColor" stroke="none"/>', instance: '<path d="M8 2.500L13.500 8 8 13.500 2.500 8z"/>', set: '<rect x="1.500" y="1.500" width="13" height="13" stroke-dasharray="2 1.500"/><path d="M8 4.500L11.500 8 8 11.500 4.500 8z" fill="currentColor"/>',
  hug: '<path d="M2 8h4M4 5.500L6.500 8 4 10.500M14 8h-4M12 5.500L9.500 8l2.500 2.500"/>', clip: '<path d="M4 1.500V12h10.500M1.500 4H12v10.500"/>', refresh: '<path d="M13 8a5 5 0 1 1-1.500-3.500M13 2.500v3h-3"/>', minmax: '<path d="M2.500 3v10M13.500 3v10M5 8h6M6.500 6L5 8l1.500 2M9.500 6L11 8l-1.500 2"/>',
  group: '<rect x="2" y="2" width="12" height="12" stroke-dasharray="2 2"/>',
  union: '<path d="M2.500 2.500h7v4h4v7h-7v-4h-4z" fill="currentColor"/>', subtract: '<path d="M2.500 2.500h7v4h-3v3h-4z" fill="currentColor"/><path d="M9.500 6.500h4v7h-7v-4" stroke-dasharray="1.500 1.500"/>',
  intersect: '<path d="M2.500 2.500h7v7h-7zM6.500 6.500h7v7h-7z"/><path d="M6.500 6.500h3v3h-3z" fill="currentColor"/>', exclude: '<path d="M2.500 2.500h7v4h-3v3h-4zM9.500 6.500h4v7h-7v-4h3z" fill="currentColor"/>',
  mask: '<rect x="2.500" y="2.500" width="11" height="11"/><circle cx="8" cy="8" r="3.500" fill="currentColor"/>',
  fliph: '<path d="M8 2v12M6 4.500v7H2zM10 4.500v7h4z"/>', flipv: '<path d="M2 8h12M4.500 6h7V2zM4.500 10h7v4z"/>',
  spreadh: '<path d="M2.500 2.500v11M13.500 2.500v11"/><rect x="6" y="4.500" width="4" height="7"/>', spreadv: '<path d="M2.500 2.500h11M2.500 13.500h11"/><rect x="4.500" y="6" width="7" height="4"/>',
  lock: '<rect x="3.500" y="7" width="9" height="6.500" rx="1"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/>', unlock: '<rect x="3.500" y="7" width="9" height="6.500" rx="1"/><path d="M5.500 7V5a2.500 2.500 0 0 1 4.800-1"/>',
  cut: '<path d="M5 11L13 3M5 5l8 8"/><circle cx="3.800" cy="12.200" r="1.700"/><circle cx="3.800" cy="3.800" r="1.700"/>',
  bend: '<path d="M2.500 12.500C4 4 12 4 13.500 12.500"/><path d="M3 4.500h10"/><circle cx="8" cy="4.500" r="1.300"/>',
  mnone: '<path d="M3 12.500C3 7 5 5 8 5s5 2 5 7.500" opacity=".5"/><circle cx="8" cy="5" r="1.500"/>', mangle: '<path d="M4 5h8"/><circle cx="8" cy="5" r="1.500"/><path d="M3 12.500C3 7 5 5 8 5s5 2 5 7.500" opacity=".5"/>',
  mboth: '<path d="M2 5h12M2 3.500v3M14 3.500v3"/><circle cx="8" cy="5" r="1.500"/><path d="M3 12.500C3 7 5 5 8 5s5 2 5 7.500" opacity=".5"/>', mcorner: '<path d="M3 13L8 4l5 9"/>',
  styles: '<g fill="currentColor" stroke="none"><circle cx="5" cy="5" r="1.700"/><circle cx="11" cy="5" r="1.700"/><circle cx="5" cy="11" r="1.700"/><circle cx="11" cy="11" r="1.700"/></g>',
  unlink: '<path d="M6.500 5l1.700-1.700a2.700 2.700 0 0 1 3.900 3.900L10.500 9M9.500 11l-1.700 1.700a2.700 2.700 0 0 1-3.900-3.900L5.500 7M2.500 2.500l11 11"/>',
  close: '<path d="M4.500 4.500l7 7M11.500 4.500l-7 7"/>',
  redo: '<path d="M10.500 3l3 3-3 3M13.500 6H6a3.500 3.500 0 0 0 0 7h3"/>',
};
export function icon(name) {
  const span = h('span', { className: 'icon' });
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}
export const iconButton = (name, title, onclick, pressed, disabled = false) => h('button', {
  className: 'ib', type: 'button', title, ariaLabel: title, onclick, disabled, dataset: { key: `b-${title}` },
  ...(pressed === undefined ? {} : { ariaPressed: String(!!pressed) }),
}, icon(name));

/* ---------- Colors ---------- */

const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
export function parseColor(css) {
  if (!css || !CSS.supports('color', css)) return null;
  paint.fillStyle = '#000';
  paint.fillStyle = css;
  const out = paint.fillStyle;
  if (/^#[0-9a-f]{6}$/i.test(out)) return { hex: out, a: 1 };
  const m = out.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
  const hex = (list) => `#${list.map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  if (m) return { hex: hex([m[1], m[2], m[3]]), a: m[4] === undefined ? 1 : Number(m[4]) };
  paint.clearRect(0, 0, 1, 1);
  paint.fillRect(0, 0, 1, 1);
  const d = paint.getImageData(0, 0, 1, 1).data;
  return { hex: hex([d[0], d[1], d[2]]), a: +(d[3] / 255).toFixed(2) };
}
const colorCss = ({ hex, a }) => (a >= 1 ? hex : `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, ${+a.toFixed(2)})`);

/* ---------- Sizing (also used by the canvas handles) ---------- */

const computed = (el) => el.ownerDocument.defaultView.getComputedStyle(el);
const num = (value) => Number.parseFloat(value) || 0;
export const sizeOf = (el, axis) => {
  const own = axis === 'width' ? el.offsetWidth : el.offsetHeight;
  return Math.round(own ?? el.getBoundingClientRect()[axis]);
};
const mainAxis = (el) => {
  const parent = el.parentElement && computed(el.parentElement);
  return parent && /flex/.test(parent.display) ? (parent.flexDirection.startsWith('row') ? 'width' : 'height') : null;
};

export function setSize(el, axis, value) {
  const style = computed(el);
  if (style.display === 'inline' && !['img', 'svg', 'video', 'input'].includes(el.localName)) el.style.display = 'inline-block';
  let css = value;
  if (/px$/.test(value)) {
    let size = num(value);
    if (style.boxSizing === 'content-box') {
      const [a, b] = axis === 'width' ? ['Left', 'Right'] : ['Top', 'Bottom'];
      size -= num(style[`padding${a}`]) + num(style[`padding${b}`]) + num(style[`border${a}Width`]) + num(style[`border${b}Width`]);
    }
    css = `${Math.max(0, Math.round(size))}px`;
  }
  if (mainAxis(el) === axis) { el.style.removeProperty('flex'); el.style.flexShrink = '0'; }
  el.style.setProperty(axis, css);
  // A max or min from the stylesheet would otherwise silently win.
  if (/px$/.test(value)) {
    const off = sizeOf(el, axis) - Math.round(num(value));
    if (off < -1 && style[axis === 'width' ? 'maxWidth' : 'maxHeight'] !== 'none') el.style.setProperty(`max-${axis}`, 'none');
    if (off > 1 && num(style[axis === 'width' ? 'minWidth' : 'minHeight'])) el.style.setProperty(`min-${axis}`, '0');
  }
}

function sizeMode(el, axis) {
  const inline = el.style.getPropertyValue(axis);
  if (inline === 'fit-content') return 'Hug';
  if (inline === '100%' || (mainAxis(el) === axis && num(el.style.flexGrow) > 0)) return 'Fill';
  return inline && inline !== 'auto' ? 'Fixed' : 'Auto';
}
function setSizeMode(el, axis, mode) {
  const main = mainAxis(el) === axis;
  if (mode === 'Fixed') return setSize(el, axis, `${sizeOf(el, axis)}px`);
  el.style.removeProperty(axis);
  if (main) { el.style.removeProperty('flex'); }
  if (mode === 'Hug') el.style.setProperty(axis, 'fit-content');
  if (mode === 'Fill') main ? (el.style.flex = '1 1 0') : el.style.setProperty(axis, '100%');
}

/* ---------- Controls ---------- */

const units = /^-?(\d+\.?\d*|\.\d+)(px|%|r?em|vw|vh|ch|fr)$/;

// A number box whose label can be dragged sideways, like Figma's.
export function numberBox(ctx, { key, label, title, value, unit = 'px', placeholder = '', step = 1, min = -Infinity, max = Infinity, words = [], disabled = false, apply }) {
  const clamp = (n) => Math.min(max, Math.max(min, +n.toFixed(2)));
  const input = h('input', {
    type: 'text', value: value ?? '', placeholder, title, ariaLabel: title, disabled, spellcheck: false, autocomplete: 'off', dataset: { key },
    onfocus: () => input.select(),
    onchange: () => {
      const text = input.value.trim().toLowerCase();
      if (!text) return apply(null, false);
      if (words.includes(text)) return apply(text, false);
      if (/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return apply(clamp(Number(text)) + unit, false);
      if (unit === '%' && /^[\d.]+%$/.test(text)) return apply(clamp(Number.parseFloat(text)) + unit, false);
      if (unit === 'px' && units.test(text)) return apply(text, false);
      ctx.toast(`"${text}" is not a size`);
      ctx.update();
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const by = step * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
      input.value = clamp((Number.parseFloat(input.value) || 0) + by);
      apply(input.value + unit, false);
    },
  });
  const grip = h('span', {
    className: 'grip', title,
    onpointerdown: (e) => {
      if (disabled || e.button !== 0) return;
      e.preventDefault();
      document.activeElement?.blur?.();
      grip.setPointerCapture(e.pointerId);
      const start = Number.parseFloat(input.value) || 0, x = e.clientX;
      let now = null;
      ctx.hold();
      const move = (ev) => {
        if (now === null && Math.abs(ev.clientX - x) < 3) return;
        now = clamp(start + Math.round((ev.clientX - x) / 2) * step * (ev.shiftKey ? 10 : 1));
        input.value = now;
        apply(now + unit, true);
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        if (now === null) input.focus(); else apply(now + unit, false);
        ctx.release();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    },
  }, ICONS[label] ? icon(label) : label);
  return h('div', { className: `num${disabled ? ' off' : ''}` }, grip, input);
}

export function choice({ key, title, value, options, onpick }) {
  const list = options.map((o) => (Array.isArray(o) ? o : [o, o]));
  if (!list.some(([v]) => v === value)) list.unshift([value, value || 'Mixed']);
  return h('select', { ariaLabel: title, title, dataset: { key }, onchange: (e) => onpick(e.target.value) },
    ...list.map(([v, text]) => h('option', { value: v, textContent: text, selected: v === value })));
}
export const segments = (items) => h('div', { className: 'seg' }, ...items.map(([name, title, on, pick, off]) => iconButton(name, title, pick, on, off)));

export function colorRow(ctx, { key, value, apply, remove }) {
  const color = parseColor(value) ?? { hex: '#000000', a: 1 };
  const picker = h('input', {
    type: 'color', value: color.hex, ariaLabel: 'Color', dataset: { key: `${key}-pick` },
    oninput: () => { hex.value = picker.value.slice(1).toUpperCase(); apply(colorCss({ hex: picker.value, a: color.a || 1 }), true); },
    onchange: () => apply(colorCss({ hex: picker.value, a: color.a || 1 }), false),
  });
  picker.style.opacity = Math.max(0.15, color.a);
  const hex = h('input', {
    type: 'text', value: color.hex.slice(1).toUpperCase(), ariaLabel: 'Hex color', spellcheck: false, dataset: { key: `${key}-hex` },
    onfocus: () => hex.select(),
    onkeydown: (e) => { if (e.key === 'Enter') hex.blur(); },
    onchange: () => {
      const text = hex.value.trim();
      const next = parseColor(/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) ? `#${text}` : text);
      if (!next) { ctx.toast(`"${text}" is not a color`); return ctx.update(); }
      apply(colorCss({ hex: next.hex, a: next.a < 1 ? next.a : color.a || 1 }), false);
    },
  });
  const alpha = numberBox(ctx, {
    key: `${key}-a`, label: '%', title: 'Color opacity', value: Math.round(color.a * 100), unit: '%', min: 0, max: 100,
    apply: (v, live) => apply(colorCss({ hex: color.hex, a: num(v ?? '100') / 100 }), live),
  });
  return h('div', { className: 'color-row' }, h('div', { className: 'swatch' }, picker, hex, alpha),
    remove ? iconButton('minus', `Remove ${key}`, remove) : null);
}

export const section = (title, actions, ...rows) => h('section', { className: 'group' },
  h('div', { className: 'head' }, h('h2', { textContent: title }), ...(actions ?? [])), ...rows);
export const two = (...items) => h('div', { className: 'two' }, ...items);

export function splitTop(text) { // split on commas outside brackets
  const out = [];
  let depth = 0, part = '';
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && !depth) { out.push(part.trim()); part = ''; } else part += c;
  }
  return [...out, part.trim()].filter(Boolean);
}

/* ---------- Fonts ---------- */

export const SYSTEM_FONTS = ['system-ui', 'Arial', 'Georgia', 'Segoe UI', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Consolas'];
export { GOOGLE_FONTS };
export const SERIFS = new Set(['Georgia', 'Times New Roman', 'Fraunces', 'Lora', 'Playfair Display', 'Source Serif 4']);
export const MONOS = new Set(['Consolas', 'JetBrains Mono']);

export function loadFont(doc, family) {
  if (!GOOGLE_FONTS.includes(family)) return;
  const href = fontLink(family);
  if ([...doc.querySelectorAll('link')].some((l) => l.getAttribute('href') === href)) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.setAttribute('href', href);
  doc.head.append(link, '\n');
}

/* ---------- The panel ---------- */

const expanded = { padding: false, margin: false, radius: false };
const VOID = new Set(['img', 'input', 'svg', 'video', 'hr', 'br', 'iframe', 'canvas']);
export const hasOwnText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());

export function designSections(ctx, targets) {
  const { el } = targets[0];
  const isBody = el.localName === 'body';
  const style = computed(el);

  const same = (read) => {
    const first = read(el);
    return targets.every((t) => read(t.el) === first) ? first : null;
  };
  const get = (prop) => same((e) => computed(e).getPropertyValue(prop));
  const px = (prop) => { const v = get(prop); if (v === null) return null; const n = +Number.parseFloat(v).toFixed(2); return Number.isNaN(n) ? '' : /%$/.test(v) ? `${n}%` : n; };
  const mixed = (value) => (value === null ? 'Mixed' : '');

  const change = (fn, live = false) => {
    for (const t of targets) {
      fn(t.el);
      if (!live && !t.el.getAttribute('style')) t.el.removeAttribute('style');
    }
    const touched = [...new Set(targets.map((t) => t.f))];
    if (live) { touched.forEach(ctx.measure); ctx.draw(); } else { touched.forEach(ctx.commit); ctx.update(); }
  };
  const set = (props, live) => change((e) => {
    for (const [prop, value] of Object.entries(props)) {
      if (value === null) e.style.removeProperty(prop); else e.style.setProperty(prop, value);
    }
  }, live);
  const box = (label, title, props, options = {}) => {
    const list = [props].flat();
    const values = list.map(px);
    const value = values.every((v) => v === values[0]) ? values[0] : null;
    return numberBox(ctx, {
      key: list.join(), label, title, value, placeholder: mixed(value), ...options,
      apply: (v, live) => set(Object.fromEntries(list.map((p) => [p, v])), live),
    });
  };
  const out = [];

  /* Position */
  if (!isBody) {
    const parent = computed(el.parentElement);
    const absolute = /absolute|fixed/.test(style.position);
    const flexible = /flex|grid/.test(parent.display);
    const alignX = (where) => change((e) => {
      const s = computed(e), p = e.offsetParent ?? e.parentElement;
      if (/absolute|fixed/.test(s.position)) {
        const room = p.clientWidth - e.offsetWidth;
        e.style.right = 'auto';
        e.style.left = `${Math.round(room * where)}px`;
        return;
      }
      if (s.display === 'inline') e.style.display = 'block';
      if (e.offsetWidth >= e.parentElement.clientWidth - num(parent.paddingLeft) - num(parent.paddingRight) - 1) e.style.width = 'fit-content';
      e.style.marginLeft = where ? 'auto' : '0';
      e.style.marginRight = where === 1 ? '0' : 'auto';
    });
    const alignY = (where) => change((e) => {
      if (/absolute|fixed/.test(computed(e).position)) {
        e.style.bottom = 'auto';
        e.style.top = `${Math.round(((e.offsetParent ?? e.parentElement).clientHeight - e.offsetHeight) * where)}px`;
        return;
      }
      e.style.marginTop = where ? 'auto' : '0';
      e.style.marginBottom = where === 1 ? '0' : 'auto';
    });
    const noY = !absolute && !flexible;
    const toggleAbsolute = () => change((e) => {
      if (absolute) {
        for (const p of ['position', 'left', 'top', 'right', 'bottom']) e.style.removeProperty(p);
        if (/absolute|fixed/.test(computed(e).position)) e.style.position = 'static';
        return;
      }
      const host = e.parentElement;
      if (computed(host).position === 'static') host.style.position = 'relative';
      const a = e.getBoundingClientRect(), b = host.getBoundingClientRect();
      const width = e.offsetWidth;
      Object.assign(e.style, { position: 'absolute', left: `${Math.round(a.left - b.left - host.clientLeft)}px`, top: `${Math.round(a.top - b.top - host.clientTop)}px`, margin: '0' });
      if (width && !VOID.has(e.localName)) setSize(e, 'width', `${width + 1}px`);
    });
    const at = (side) => (absolute ? px(side) : Math.round(el[side === 'left' ? 'offsetLeft' : 'offsetTop'] ?? 0));
    const flowNote = 'Set by the layout. Turn on free position to change it.';
    const place = (label, side, other) => numberBox(ctx, {
      key: side, label, title: absolute ? `${label} position` : flowNote, value: at(side), disabled: !absolute,
      apply: (v, live) => set({ [side]: v ?? '0px', [other]: 'auto' }, live),
    });
    out.push(section('Position', [iconButton('absolute', 'Free position (ignore layout)', toggleAbsolute, absolute)],
      two(
        segments([['left', 'Align left', false, () => alignX(0)], ['hcenter', 'Align center', false, () => alignX(0.5)], ['right', 'Align right', false, () => alignX(1)]].map(([a, b, , d]) => [a, b, undefined, d])),
        segments([['top', 'Align top', undefined, () => alignY(0), noY], ['vcenter', 'Align middle', undefined, () => alignY(0.5), noY], ['bottom', 'Align bottom', undefined, () => alignY(1), noY]])),
      two(place('X', 'left', 'right'), place('Y', 'top', 'bottom')),
      two(numberBox(ctx, {
        key: 'rotate', label: 'angle', title: 'Rotation', value: num(style.rotate === 'none' ? 0 : style.rotate), unit: 'deg',
        apply: (v, live) => set({ rotate: v && num(v) ? v : null }, live),
      }), numberBox(ctx, {
        key: 'z-index', label: 'Z', title: 'Stacking order (z-index)', value: style.zIndex === 'auto' ? '' : num(style.zIndex), placeholder: 'Auto', unit: '',
        apply: (v, live) => set({ 'z-index': v }, live),
      }))));
  }

  /* Layout */
  const layout = section('Layout', isBody ? null : [iconButton('wrap', 'Wrap in auto layout (Shift+A)', () => ctx.wrap(true))]);
  const canHold = !VOID.has(el.localName) && (el.children.length > 0 || ctx.isContainer(el));
  if (canHold) {
    const flex = /flex/.test(style.display), grid = /grid/.test(style.display);
    const row = flex && style.flexDirection.startsWith('row'), column = flex && !row;
    layout.append(segments([
      ['flow', 'Normal flow', !flex && !grid, () => set({ display: 'block', 'flex-direction': null })],
      ['column', 'Vertical', column, () => set({ display: 'flex', 'flex-direction': 'column' })],
      ['row', 'Horizontal', row, () => set({ display: 'flex', 'flex-direction': 'row' })],
      ['grid', 'Grid', grid, () => set({ display: 'grid', 'flex-direction': null, ...(style.gridTemplateColumns === 'none' ? { 'grid-template-columns': 'repeat(2, minmax(0, 1fr))' } : {}) })],
    ]));
    if (flex) {
      const ends = ['flex-start', 'center', 'flex-end'];
      const index = (v) => (v === 'center' ? 1 : /end/.test(v) ? 2 : 0);
      const spread = style.justifyContent === 'space-between';
      const main = index(style.justifyContent), cross = index(style.alignItems);
      const pad = h('div', { className: 'pad', role: 'group', ariaLabel: 'Alignment' });
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
          const [m, c] = row ? [x, y] : [y, x];
          const name = `${['Top', 'Middle', 'Bottom'][y]} ${['left', 'center', 'right'][x]}`;
          pad.append(h('button', {
            type: 'button', title: name, ariaLabel: name, dataset: { key: `pad-${x}${y}` }, ariaPressed: String(c === cross && (spread || m === main)),
            onclick: () => set({ 'align-items': ends[c], ...(spread ? {} : { 'justify-content': ends[m] }) }),
          }));
        }
      }
      layout.append(h('div', { className: 'two top' }, pad, h('div', { className: 'stack' },
        box('gap', 'Gap between items', ['row-gap', 'column-gap'], { min: 0, placeholder: '0' }),
        segments([
          ['spread', 'Space between', spread, () => set({ 'justify-content': spread ? 'flex-start' : 'space-between' })],
          ['flow', 'Wrap', style.flexWrap === 'wrap', () => set({ 'flex-wrap': style.flexWrap === 'wrap' ? 'nowrap' : 'wrap' })],
        ]))));
    }
    if (grid) {
      layout.append(two(numberBox(ctx, {
        key: 'columns', label: 'grid', title: 'Columns', unit: '', min: 1, max: 12,
        value: style.gridTemplateColumns === 'none' ? 1 : style.gridTemplateColumns.split(' ').filter((s) => /\d/.test(s)).length,
        apply: (v, live) => set({ 'grid-template-columns': v && `repeat(${Math.round(num(v))}, minmax(0, 1fr))` }, live),
      }), box('gap', 'Gap between items', ['row-gap', 'column-gap'], { min: 0, placeholder: '0' })));
    }
  }
  if (!isBody) {
    const size = (label, axis) => {
      const value = same((e) => sizeOf(e, axis)), mode = same((e) => sizeMode(e, axis));
      return h('div', { className: 'sized' },
        numberBox(ctx, {
          key: axis, label, title: axis === 'width' ? 'Width' : 'Height', value, placeholder: mixed(value), min: 0, words: ['auto', 'fit-content'],
          apply: (v, live) => change((e) => (v === null ? e.style.removeProperty(axis) : setSize(e, axis, v)), live),
        }),
        choice({
          key: `${axis}-mode`, title: `${axis === 'width' ? 'Width' : 'Height'} sizing`, value: mode ?? '',
          options: ['Auto', 'Fixed', 'Hug', 'Fill'], onpick: (m) => change((e) => setSizeMode(e, axis, m)),
        }));
    };
    const limit = (label, title, prop) => {
      const raw = get(prop);
      const none = raw === 'none' || raw === 'auto' || raw === '0px';
      return numberBox(ctx, { key: prop, label, title, value: none ? '' : px(prop), placeholder: raw === null ? 'Mixed' : 'None', min: 0, words: ['none'], apply: (v, live) => set({ [prop]: v }, live) });
    };
    layout.append(two(size('W', 'width'), size('H', 'height')),
      two(limit('Min', 'Minimum width', 'min-width'), limit('Max', 'Maximum width', 'max-width')));
  }
  const sided = (name, options) => {
    const [t, r, b, l] = ['top', 'right', 'bottom', 'left'].map((s) => `${name}-${s}`);
    const title = name === 'padding' ? 'Padding' : 'Margin';
    const toggle = iconButton('sides', `${title} per side`, () => { expanded[name] = !expanded[name]; ctx.update(); }, expanded[name]);
    const rows = expanded[name]
      ? [two(box('L', `${title} left`, l, options), box('T', `${title} top`, t, options)), two(box('R', `${title} right`, r, options), box('B', `${title} bottom`, b, options))]
      : [two(box('padh', `${title} left and right`, [l, r], options), box('padv', `${title} top and bottom`, [t, b], options))];
    return h('div', { className: 'sub' }, h('div', { className: 'subhead' }, h('span', { textContent: title }), toggle), ...rows);
  };
  layout.append(sided('padding', { min: 0 }));
  if (!isBody) layout.append(sided('margin', { words: ['auto'] }));
  if (canHold && !isBody) {
    layout.append(h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: /hidden|clip/.test(style.overflow), dataset: { key: 'clip' },
      onchange: (e) => set({ overflow: e.target.checked ? 'hidden' : 'visible' }),
    }), 'Clip content'));
  }
  out.push(layout);

  /* Appearance */
  if (!isBody) {
    const hidden = style.visibility === 'hidden';
    const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((c) => `border-${c}-radius`);
    out.push(section('Appearance', [iconButton(hidden ? 'eyeoff' : 'eye', hidden ? 'Show' : 'Hide', () => set({ visibility: hidden ? 'visible' : 'hidden' }))],
      two(numberBox(ctx, {
        key: 'opacity', label: 'opacity', title: 'Opacity', value: get('opacity') === null ? null : Math.round(num(style.opacity) * 100), placeholder: 'Mixed', unit: '%', min: 0, max: 100,
        apply: (v, live) => set({ opacity: v === null ? null : String(num(v) / 100) }, live),
      }), h('div', { className: 'with-button' }, box('radius', 'Corner radius', corners, { min: 0 }),
        iconButton('corners', 'Each corner', () => { expanded.radius = !expanded.radius; ctx.update(); }, expanded.radius))),
      ...(expanded.radius ? [
        two(box('TL', 'Top left radius', corners[0], { min: 0 }), box('TR', 'Top right radius', corners[1], { min: 0 })),
        two(box('BL', 'Bottom left radius', corners[2], { min: 0 }), box('BR', 'Bottom right radius', corners[3], { min: 0 })),
      ] : [])));
  }

  /* Typography */
  if (!VOID.has(el.localName) || el.localName === 'input') {
    const family = splitTop(style.fontFamily)[0]?.replace(/["']/g, '') ?? '';
    const pageFonts = [...new Set([family, ...[...el.ownerDocument.fonts].map((f) => f.family.replace(/["']/g, ''))])].filter((f) => f && !SYSTEM_FONTS.includes(f) && !GOOGLE_FONTS.includes(f));
    const options = (label, list) => (list.length ? h('optgroup', { label }, ...list.map((f) => h('option', { value: f, textContent: f, selected: f === family }))) : null);
    const fonts = h('select', {
      title: 'Font', ariaLabel: 'Font', dataset: { key: 'font-family' },
      onchange: (e) => {
        const name = e.target.value;
        const generic = SERIFS.has(name) ? 'serif' : MONOS.has(name) ? 'monospace' : 'sans-serif';
        for (const doc of new Set(targets.map((t) => t.el.ownerDocument))) loadFont(doc, name);
        set({ 'font-family': name === 'system-ui' ? 'system-ui, sans-serif' : `"${name}", ${generic}` });
      },
    }, options('This page', pageFonts), options('System', SYSTEM_FONTS), options('Google Fonts', GOOGLE_FONTS));
    const weights = [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold'], ['900', 'Black']];
    const size = num(style.fontSize);
    const line = style.lineHeight === 'normal' ? '' : +(num(style.lineHeight) / size).toFixed(2);
    const align = style.textAlign === 'start' ? 'left' : style.textAlign;
    const deco = style.textDecorationLine;
    const toggleDeco = (name) => set({ 'text-decoration-line': deco.includes(name) ? 'none' : name });
    out.push(section('Typography', null,
      fonts,
      two(choice({ key: 'font-weight', title: 'Weight', value: get('font-weight') ?? '', options: weights, onpick: (v) => set({ 'font-weight': v }) }),
        box('text', 'Font size', 'font-size', { min: 1 })),
      two(numberBox(ctx, {
        key: 'line-height', label: 'lineheight', title: 'Line height', value: line, placeholder: 'Auto', unit: '', step: 0.05, min: 0,
        apply: (v, live) => set({ 'line-height': v }, live),
      }), numberBox(ctx, {
        key: 'letter-spacing', label: 'spacing', title: 'Letter spacing', value: style.letterSpacing === 'normal' ? 0 : px('letter-spacing'), step: 0.1,
        apply: (v, live) => set({ 'letter-spacing': v }, live),
      })),
      two(segments(['left', 'center', 'right', 'justify'].map((a) => [`t${a}`, `Text ${a}`, align === a, () => set({ 'text-align': a })])),
        segments([
          ['italic', 'Italic', style.fontStyle === 'italic', () => set({ 'font-style': style.fontStyle === 'italic' ? 'normal' : 'italic' })],
          ['underline', 'Underline', deco.includes('underline'), () => toggleDeco('underline')],
          ['strike', 'Strikethrough', deco.includes('line-through'), () => toggleDeco('line-through')],
        ])),
      choice({
        key: 'text-transform', title: 'Letter case', value: get('text-transform') ?? '', options: [['none', 'As typed'], ['uppercase', 'UPPERCASE'], ['lowercase', 'lowercase'], ['capitalize', 'Title Case']],
        onpick: (v) => set({ 'text-transform': v }),
      }),
      h('div', { className: 'sub' }, h('div', { className: 'subhead' }, h('span', { textContent: 'Text color' })),
        colorRow(ctx, { key: 'color', value: style.color, apply: (v, live) => set({ color: v }, live) }))));
  }

  /* Drawings that take the text color, like the shapes drawn in a Web frame */
  if (targets.every((t) => t.el.localName === 'svg' && /currentcolor/i.test(t.el.innerHTML))) {
    const lines = [...el.querySelectorAll('[stroke="currentColor"][stroke-width]')];
    out.push(section('Shape', [],
      colorRow(ctx, { key: 'shape-color', value: style.color, apply: (v, live) => set({ color: v }, live) }),
      lines.length ? two(numberBox(ctx, { key: 'shape-weight', label: 'weight', title: 'Line weight', value: num(lines[0].getAttribute('stroke-width')), min: 0, apply: (v, live) => change((e) => e.querySelectorAll('[stroke="currentColor"][stroke-width]').forEach((line) => line.setAttribute('stroke-width', num(v ?? '1'))), live) })) : null));
  }

  /* Fill */
  const fills = [];
  const background = parseColor(style.backgroundColor);
  if (background?.a > 0 || el.style.backgroundColor) {
    fills.push(colorRow(ctx, {
      key: 'fill', value: style.backgroundColor, apply: (v, live) => set({ 'background-color': v }, live),
      remove: () => change((e) => { e.style.removeProperty('background-color'); if (parseColor(computed(e).backgroundColor)?.a) e.style.backgroundColor = 'transparent'; }),
    }));
  }
  const image = style.backgroundImage;
  if (image !== 'none') {
    const clear = iconButton('minus', 'Remove image fill', () => change((e) => { e.style.removeProperty('background-image'); if (computed(e).backgroundImage !== 'none') e.style.backgroundImage = 'none'; }));
    const inner = image.match(/^linear-gradient\((.*)\)$/s);
    const parts = inner && splitTop(inner[1]);
    const angled = parts && /^-?[\d.]+deg$/.test(parts[0]);
    const stops = parts && (angled ? parts.slice(1) : parts).map((s) => { const m = s.match(/^(.*?)(?:\s+(-?[\d.]+)%)?$/s); return { color: m[1], at: m[2] }; });
    if (stops && stops.length > 1 && stops.every((s) => parseColor(s.color))) {
      const angle = angled ? parts[0] : '180deg';
      const write = (a, list, live) => set({ 'background-image': `linear-gradient(${a}, ${list.map((s) => s.color + (s.at === undefined ? '' : ` ${s.at}%`)).join(', ')})` }, live);
      fills.push(h('div', { className: 'with-button' }, numberBox(ctx, { key: 'gradient-angle', label: 'angle', title: 'Gradient angle', value: num(angle), unit: 'deg', apply: (v, live) => write(v ?? '180deg', stops, live) }), clear),
        ...stops.map((s, i) => colorRow(ctx, { key: `stop-${i + 1}`, value: s.color, apply: (v, live) => write(angle, stops.map((o, j) => (j === i ? { ...o, color: v } : o)), live) })));
    } else {
      const url = image.match(/^url\("(.*)"\)$/s)?.[1];
      fills.push(h('div', { className: 'with-button' }, h('input', {
        type: 'text', value: (url === undefined ? image : (el.style.backgroundImage.match(/^url\("(.*)"\)$/s)?.[1] ?? url)), title: 'Image address', ariaLabel: 'Image address', spellcheck: false, dataset: { key: 'bg-image' },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => { const v = e.target.value.trim(); set({ 'background-image': url === undefined ? v : `url("${v.replace(/["\\\n]/g, encodeURIComponent)}")` }); },
      }), clear),
      choice({ key: 'bg-size', title: 'Image fit', value: get('background-size') ?? '', options: [['cover', 'Fill'], ['contain', 'Fit'], ['auto', 'Original size']], onpick: (v) => set({ 'background-size': v, 'background-position': 'center', 'background-repeat': v === 'auto' ? 'repeat' : 'no-repeat' }) }));
    }
  }
  const adder = (title, options, pick) => h('select', { className: 'adder', title, ariaLabel: title, dataset: { key: title }, onchange: (e) => pick(e.target.value) },
    h('option', { value: '', textContent: '+' }), ...options.map(([v, text]) => h('option', { value: v, textContent: text })));
  out.push(section('Fill', [adder('Add fill', [['solid', 'Solid'], ['gradient', 'Linear gradient'], ['image', 'Image']], (kind) => set(
    kind === 'solid' ? { 'background-color': '#d9d9d9' }
      : kind === 'gradient' ? { 'background-image': 'linear-gradient(180deg, #ffffff 0%, #9aa4ae 100%)' }
        : { 'background-image': 'url("../assets/image.jpg")', 'background-size': 'cover', 'background-position': 'center', 'background-repeat': 'no-repeat' }))], ...fills));

  /* Stroke */
  if (!isBody) {
    const names = ['top', 'right', 'bottom', 'left'];
    const used = names.filter((s) => num(style.getPropertyValue(`border-${s}-width`)) > 0 && style.getPropertyValue(`border-${s}-style`) !== 'none');
    const rows = [];
    if (used.length) {
      const now = { width: style.getPropertyValue(`border-${used[0]}-width`), style: style.getPropertyValue(`border-${used[0]}-style`), color: style.getPropertyValue(`border-${used[0]}-color`), sides: used };
      const write = (next, live) => {
        const b = { ...now, ...next };
        const text = `${b.width} ${b.style} ${b.color}`;
        change((e) => {
          e.style.removeProperty('border');
          if (b.sides.length === 4) e.style.border = text;
          else for (const s of names) e.style.setProperty(`border-${s}`, b.sides.includes(s) ? text : 'none');
        }, live);
      };
      rows.push(
        colorRow(ctx, { key: 'stroke', value: now.color, apply: (v, live) => write({ color: v }, live), remove: () => change((e) => { e.style.removeProperty('border'); if (names.some((s) => num(computed(e).getPropertyValue(`border-${s}-width`)))) e.style.border = 'none'; }) }),
        two(numberBox(ctx, { key: 'stroke-width', label: 'weight', title: 'Stroke weight', value: num(now.width), min: 0, apply: (v, live) => write({ width: v ?? '1px' }, live) }),
          choice({ key: 'stroke-style', title: 'Stroke style', value: now.style, options: [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], onpick: (v) => write({ style: v }) })),
        choice({
          key: 'stroke-sides', title: 'Stroke sides', value: used.length === 4 ? 'all' : used.join(' '),
          options: [['all', 'All sides'], ['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left'], ...(used.length > 1 && used.length < 4 ? [[used.join(' '), used.join(', ')]] : [])],
          onpick: (v) => write({ sides: v === 'all' ? names : v.split(' ') }),
        }));
    }
    out.push(section('Stroke', used.length ? null : [iconButton('plus', 'Add stroke', () => set({ border: '1px solid #000000' }))], ...rows));

    /* Effects */
    const shadows = style.boxShadow === 'none' ? [] : splitTop(style.boxShadow).map((text) => {
      const inset = /\binset\b/.test(text);
      const color = text.match(/^[a-z-]+\([^)]*\)|^#\w+/i)?.[0] ?? '#000000';
      const [x = 0, y = 0, blur = 0, spread = 0] = text.replace(color, '').replace('inset', '').trim().split(/\s+/).map(num);
      return { inset, color, x, y, blur, spread };
    });
    const writeShadows = (list, live) => set({ 'box-shadow': list.length ? list.map((s) => `${s.inset ? 'inset ' : ''}${s.x}px ${s.y}px ${s.blur}px ${s.spread}px ${s.color}`).join(', ') : 'none' }, live);
    const effects = shadows.map((s, i) => {
      const write = (next, live) => writeShadows(shadows.map((o, j) => (j === i ? { ...o, ...next } : o)), live);
      const part = (label, title, key, min) => numberBox(ctx, { key: `shadow-${i}-${key}`, label, title, value: s[key], min, apply: (v, live) => write({ [key]: num(v) }, live) });
      return h('div', { className: 'sub' },
        h('div', { className: 'with-button' }, choice({ key: `shadow-${i}`, title: 'Shadow type', value: s.inset ? 'in' : 'out', options: [['out', 'Drop shadow'], ['in', 'Inner shadow']], onpick: (v) => write({ inset: v === 'in' }) }),
          iconButton('minus', `Remove shadow ${i + 1}`, () => writeShadows(shadows.filter((_, j) => j !== i)))),
        two(part('X', 'Shadow X', 'x'), part('Y', 'Shadow Y', 'y')), two(part('B', 'Shadow blur', 'blur', 0), part('S', 'Shadow spread', 'spread')),
        colorRow(ctx, { key: `shadow-${i}-color`, value: s.color, apply: (v, live) => write({ color: v }, live) }));
    });
    for (const [prop, title] of [['filter', 'Layer blur'], ['backdrop-filter', 'Background blur']]) {
      const m = style.getPropertyValue(prop).match(/^blur\(([\d.]+)px\)$/);
      if (!m) continue;
      effects.push(h('div', { className: 'sub' }, h('div', { className: 'subhead' }, h('span', { textContent: title }), iconButton('minus', `Remove ${title.toLowerCase()}`, () => set({ [prop]: 'none' }))),
        numberBox(ctx, { key: prop, label: 'B', title, value: num(m[1]), min: 0, apply: (v, live) => set({ [prop]: `blur(${v ?? '0px'})` }, live) })));
    }
    out.push(section('Effects', [adder('Add effect', [['drop', 'Drop shadow'], ['inner', 'Inner shadow'], ['blur', 'Layer blur'], ['backdrop', 'Background blur']], (kind) => {
      if (kind === 'blur') return set({ filter: 'blur(4px)' });
      if (kind === 'backdrop') return set({ 'backdrop-filter': 'blur(8px)' });
      writeShadows([...shadows, { inset: kind === 'inner', x: 0, y: 4, blur: 12, spread: 0, color: 'rgba(0, 0, 0, 0.25)' }]);
    })], ...effects));
  }
  return out;
}

// Content and attributes: the parts HTML has and Figma does not.
export function contentSection(ctx, targets) {
  const { f, el } = targets[0];
  const single = targets.length === 1;
  const attr = (label, name) => h('label', { className: 'field' }, h('span', { textContent: label }), h('input', {
    type: 'text', value: el.getAttribute(name) ?? '', spellcheck: false, dataset: { key: `attr-${name}` },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onchange: (e) => {
      const value = e.target.value.trim();
      for (const t of targets) value ? t.el.setAttribute(name, value) : t.el.removeAttribute(name);
      new Set(targets.map((t) => t.f)).forEach(ctx.commit);
    },
  }));
  const rows = [];
  if (single && !el.children.length && !VOID.has(el.localName) && !(ctx.isContainer(el) && !hasOwnText(el))) {
    rows.push(h('textarea', {
      rows: 2, value: el.textContent.trim(), ariaLabel: 'Text', dataset: { key: 'text' },
      onfocus: ctx.hold, onblur: ctx.release,
      oninput: (e) => { el.textContent = e.target.value; ctx.measure(f); ctx.draw(); },
      onchange: () => ctx.commit(f),
    }));
  }
  if (el.localName === 'a') rows.push(attr('Link', 'href'));
  if (el.localName === 'img') rows.push(attr('Source', 'src'), attr('Alt text', 'alt'));
  rows.push(attr('Class', 'class'));
  return section('Content', null, ...rows);
}
