// Shared styles: named colors and text looks that every drawing of a file can use.
//
// They are kept in frames/<file>/styles.json. A layer names its style in data-fill-style, data-stroke-style or
// data-text-style, and also carries the plain values, so the drawing looks right without the list.
import { SERIFS, MONOS, GOOGLE_FONTS, loadFont } from '../panel.js';
import * as L from './layers.js';
import { readPaints, writePaints } from './paints.js';

let all = { colors: [], text: [] };
const LINKS = { fill: 'data-fill-style', stroke: 'data-stroke-style', text: 'data-text-style' };
const listFor = (part) => (part === 'text' ? all.text : all.colors);
const byId = (list, id) => list.find((s) => s.id === id) ?? null;

export const styles = () => all;
// People and Claude also write this file by hand, so only usable entries are taken.
export function useStyles(data) {
  const usable = (list, ok) => (Array.isArray(list) ? list : []).filter((s) => s && typeof s === 'object' && (s.id || s.name) && ok(s)).map((s) => ({ ...s, id: String(s.id ?? s.name), name: String(s.name ?? s.id) }));
  all = { colors: usable(data?.colors, (s) => typeof s.color === 'string' || (Array.isArray(s.paints) && s.paints.length)), text: usable(data?.text, (s) => s.font || s.size) };
}
export const newId = () => `s-${Math.random().toString(36).slice(2, 8)}`;
export const paintsOf = (s) => s.paints ?? [{ color: s.color }];

// The style a part of a layer uses. A link to a style that was deleted counts as none.
export const styleOf = (el, part) => byId(listFor(part), el?.getAttribute(LINKS[part]));
export const unlink = (el, part) => el.removeAttribute(LINKS[part]);

/* ---------- Text ---------- */

export const fontCss = (name) => (name === 'system-ui' ? 'system-ui, sans-serif' : `'${name}', ${SERIFS.has(name) ? 'serif' : MONOS.has(name) ? 'monospace' : 'sans-serif'}`);
const num = (v) => Math.round((Number.parseFloat(v) || 0) * 100) / 100;
// What a text style says, read from a text layer.
export function lookOf(el) {
  const css = (p) => L.paintOf(el, p), out = { font: css('font-family').split(',')[0].replace(/["']/g, '').trim(), size: num(css('font-size')), weight: num(css('font-weight')) || 400, line: L.lineHeightOf(el) };
  if (num(css('letter-spacing'))) out.spacing = num(css('letter-spacing'));
  if (css('font-style') === 'italic') out.italic = true;
  if (css('text-decoration-line') !== 'none') out.decoration = css('text-decoration-line');
  if (css('text-transform') !== 'none') out.case = css('text-transform');
  return out;
}
const same = (el, s) => { const now = lookOf(el); return now.font === (s.font ?? 'Arial') && now.size === (s.size ?? 16) && now.weight === (s.weight ?? 400) && now.line === (s.line ?? 1.3) && (now.spacing ?? 0) === (s.spacing ?? 0) && !!now.italic === !!s.italic && (now.decoration ?? '') === (s.decoration ?? '') && (now.case ?? '') === (s.case ?? ''); };

// Text is measured when it is written, so its font has to be there first.
export async function fontReady(doc, name, weight = 400) {
  if (GOOGLE_FONTS.includes(name)) {
    const before = doc.querySelectorAll('link').length;
    loadFont(doc, name);
    const link = [...doc.querySelectorAll('link')].at(-1);
    if (doc.querySelectorAll('link').length > before) await new Promise((done) => { link.onload = link.onerror = done; setTimeout(done, 4000); });
  }
  await Promise.race([doc.fonts?.load(`${weight} 16px '${name}'`), new Promise((done) => { setTimeout(done, 4000); })]).catch(() => {});
}
export const fontsReady = (svg) => Promise.all([...new Set([...svg.querySelectorAll(`[${LINKS.text}]`)].map((el) => styleOf(el, 'text')).filter(Boolean))].map((s) => fontReady(svg.ownerDocument, s.font ?? 'Arial', s.weight)));

/* ---------- Putting styles on layers ---------- */

export function link(el, part, s) {
  if (part === 'text') {
    L.restyleText(el, () => {
      const set = { 'font-family': fontCss(s.font ?? 'Arial'), 'font-size': s.size ?? 16, 'font-weight': (s.weight ?? 400) === 400 ? null : s.weight, 'font-style': s.italic ? 'italic' : null, 'letter-spacing': s.spacing || null, 'text-decoration': s.decoration || null };
      for (const [prop, v] of Object.entries(set)) L.setPaint(el, prop, v);
      s.line ? el.setAttribute('data-line', s.line) : el.removeAttribute('data-line');
      s.case ? el.style.setProperty('text-transform', s.case) : el.style.removeProperty('text-transform');
      if (!el.getAttribute('style')) el.removeAttribute('style');
    });
  } else {
    writePaints(el, part, paintsOf(s));
    if (part === 'stroke' && !L.weightOf(el)) L.setWeight(el, 1);
    if (el.hasAttribute('data-stroke-align')) L.syncStroke(el);
  }
  el.setAttribute(LINKS[part], s.id);
}
// A drawing's own background takes one plain color.
export function linkRoot(svg, s) { svg.style.background = s.color; svg.setAttribute(LINKS.fill, s.id); }

// Brings everything inside `root` in line with the styles. Returns whether anything looked different.
export function applyStyles(root) {
  let changed = false;
  const nodes = [root, ...root.querySelectorAll(Object.values(LINKS).map((a) => `[${a}]`).join(','))];
  for (const el of nodes) for (const part of Object.keys(LINKS)) {
    const s = styleOf(el, part);
    if (!s) continue;
    if (L.isRoot(el)) { if (part === 'fill' && s.color) { const was = el.style.background; linkRoot(el, s); changed ||= el.style.background !== was; } continue; }
    if (part === 'text' ? el.localName !== 'text' || same(el, s) : JSON.stringify(readPaints(el, part)) === JSON.stringify(paintsOf(s))) continue;
    link(el, part, s);
    changed = true;
  }
  return changed;
}
