// The main page and its parts. The main frame carries <meta name="canvas-main">, and each section that comes
// from another frame carries data-part="<frame>.html". The main file always holds the complete page.
import { sectionsOf, sectionNames, SKIPS, withoutSkips } from './versions.js';

const ALONE = 'style[data-canvas="alone"]'; // styles that only matter while a section is shown on its own
const isAlone = (style) => style.matches(ALONE) || /^\s*\/\*\s*This section on its own/i.test(style.textContent);
const tag = (attr, name) => `[${attr}="${name}"]`;
export const linked = (doc, name) => [...doc.querySelectorAll(name ? `body ${tag('data-part', name)}` : 'body [data-part]')];
export const isMainDoc = (doc) => !!doc.querySelector('meta[name="canvas-main"]');

// Links are bookkeeping, not design, so they are left out when looking for changes.
export function forgetLinks(doc) {
  setMain(doc, false);
  for (const attr of ['data-part', 'data-kept']) for (const el of doc.querySelectorAll(`body [${attr}]`)) el.removeAttribute(attr);
  setCss(baseStyles(doc), withoutSkips);
}
const baseStyles = (doc) => [...doc.querySelectorAll('style:not([data-part], [data-kept])')];
function setCss(styles, change) {
  for (const style of styles) { const text = change(style.textContent); if (text !== style.textContent) style.textContent = text; }
}

export function setMain(doc, on) {
  doc.querySelector('meta[name="canvas-main"]')?.remove();
  if (!on) return;
  const meta = doc.createElement('meta');
  meta.name = 'canvas-main';
  meta.content = 'yes';
  doc.head.append(meta);
}

// A part is a frame holding one section.
export const sectionOfPart = (doc) => { const list = sectionsOf(doc); return list.length === 1 ? list[0] : null; };

const words = (el) => new Set(el.textContent.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const heading = (el) => (el.querySelector('h1, h2, h3')?.textContent ?? el.getAttribute('aria-label') ?? '').trim().toLowerCase();
// 0 = nothing in common; 1 or more = very likely the same section.
export function alike(a, b) {
  const x = words(a), y = words(b), shared = [...x].filter((w) => y.has(w)).length;
  return 3 * (shared / Math.max(1, x.size + y.size - shared))
    + (heading(a) && heading(a) === heading(b) ? 1 : 0) + (a.id && a.id === b.id ? 1 : 0)
    + (a.className && a.className === b.className ? 0.25 : 0) + (a.localName === b.localName ? 0.1 : 0);
}

/* ---------- Styles ---------- */

// Every rule as { at: ['@media …'], rule, key }, in order.
const parsed = new Map(); // css text -> rules, since the same styles are read again and again
function flatRules(texts) {
  return texts.flatMap((text) => {
    let rules = parsed.get(text);
    if (!rules) { rules = readRules(text); parsed.set(text, rules); if (parsed.size > 3000) parsed.delete(parsed.keys().next().value); }
    return rules;
  });
}
function readRules(css) {
  const out = [];
  const visit = (rules, at) => {
    for (const rule of rules) {
      const nests = rule.cssRules && !rule.selectorText && !/^@(-webkit-)?keyframes/i.test(rule.cssText);
      if (nests) visit(rule.cssRules, [...at, rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()]);
      else out.push({ at, rule, key: `${at.join('|')}|${rule.cssText}` });
    }
  };
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(css); visit(sheet.cssRules, []); } catch { /* unreadable styles are left out */ }
  return out;
}

// Where each top-level or @-nested style rule sits in the source text: { from, to, end, at }.
function findRules(css) {
  const out = [], open = [];
  let start = 0, depth = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\\') { i++; continue; }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) break;
      if (!css.slice(start, i).trim()) start = end + 2;
      i = end + 1;
    } else if (c === '"' || c === "'") { for (i++; i < css.length && css[i] !== c; i++) if (css[i] === '\\') i++; }
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth) continue;
    else if (c === ';') start = i + 1;
    else if (c === '{') {
      const prelude = css.slice(start, i).trim(), inside = open.at(-1);
      if (inside && inside.kind !== 'at') open.push({ kind: 'skip' });
      else if (prelude.startsWith('@')) open.push({ kind: /^@(media|supports|layer|container|scope|starting-style)/i.test(prelude) ? 'at' : 'skip', prelude });
      else { const rule = { from: start + css.slice(start, i).search(/\S|$/), to: i, end: 0, at: open.map((o) => o.prelude) }; out.push(rule); open.push({ kind: 'style', rule }); }
      start = i + 1;
    } else if (c === '}') {
      const closed = open.pop();
      if (closed?.rule) closed.rule.end = i + 1;
      start = i + 1;
    }
  }
  return out.filter((rule) => rule.end);
}

function splitTop(text, mark) { // splits on a mark that is outside brackets and quotes
  const out = [''];
  let depth = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { out[out.length - 1] += c + (text[++i] ?? ''); continue; }
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    if (!depth && !quote && text.startsWith(mark, i)) { out.push(''); i += mark.length - 1; } else out[out.length - 1] += c;
  }
  return out;
}

const STATES = /::?(before|after|hover|focus|active|focus-visible|focus-within|visited|link|disabled|checked|marker|placeholder|selection|backdrop|first-letter|first-line|-webkit-[\w-]+|-moz-[\w-]+)\b/g;
function hits(selector, el) {
  const plain = selector.replace(STATES, '').replace(/([>+~\s]|^)(?=$|[>+~]|\s)/g, '$1').trim() || '*';
  try { return el.matches(plain) || !!el.querySelector(`:scope ${plain}, ${plain}`); } catch { return false; }
}
const isPage = (selector) => /^(html|body|:root|:host)$/.test(selector.trim());
const INHERITED = /^(--.*|color|font(-.*)?|line-height|letter-spacing|word-spacing|text-align|text-wrap.*)$/;

// Adds a condition to every selector in a list, in front of any pseudo-element.
const limit = (selectors, condition) => selectors.map((s) => { const [head, ...rest] = splitTop(s, '::'); return [head.trimEnd() + condition, ...rest].join('::'); }).join(', ');
const partCss = (part) => [...part.querySelectorAll('style')].filter((s) => !isAlone(s)).map((s) => s.textContent);

// Page rules that the part does not have must leave its section alone, or an older design would get newer styles.
function skipSection(css, name, section, partKeys) {
  let out = '', last = 0;
  for (const { from, to, end, at } of findRules(css)) {
    const written = css.slice(from, to), names = new Set([...written.matchAll(SKIPS)].map((m) => m[1])), had = names.delete(name);
    const selectors = splitTop(withoutSkips(written), ',').map((s) => s.trim());
    if (selectors.some((s) => !isPage(s) && hits(s, section))) {
      const [rule] = flatRules([at.map((x) => `${x} {`).join('') + withoutSkips(css.slice(from, end)) + '}'.repeat(at.length)]);
      if (rule && !partKeys.has(rule.key)) names.add(name);
    }
    if (!had && !names.has(name)) continue;
    const kept = (n) => [...written.matchAll(SKIPS)].some((m) => m[1] === n && m[0].includes('data-kept'));
    const condition = [...names].sort().map((n) => { const t = tag(kept(n) && n !== name ? 'data-kept' : 'data-part', n); return `:not(:where(${t}, ${t} *))`; }).join('');
    out += css.slice(last, from) + (condition ? limit(selectors, condition) : selectors.join(', ')) + css.slice(from, to).match(/\s*$/)[0];
    last = to;
  }
  return out + css.slice(last);
}

// The part's rules that the main page is missing, limited to the part's own section.
function stylesFor(main, part, section, name) {
  const base = new Set(flatRules(baseStyles(main).map((s) => withoutSkips(s.textContent))).map((r) => r.key));
  const all = flatRules(partCss(part));
  const inside = tag('data-part', name), picked = [];
  let missing = false;
  for (const { at, rule, key } of all) {
    const isNew = !base.has(key);
    if (!rule.selectorText) {
      if (isNew && /^@(-webkit-)?(keyframes|font-face|property)/i.test(rule.cssText)) { picked.push({ at, text: rule.cssText }); missing = true; }
      continue;
    }
    const selectors = splitTop(rule.selectorText, ',').map((s) => s.trim());
    if (isNew && selectors.some(isPage)) { // page-wide colors and fonts reach the section by inheritance
      const own = [...rule.style].filter((p) => INHERITED.test(p)).map((p) => `${p}: ${rule.style.getPropertyValue(p)};`);
      if (own.length) { picked.push({ at, text: `:where(${inside}) { ${own.join(' ')} }` }); missing = true; }
    }
    const used = selectors.filter((s) => !isPage(s) && hits(s, section));
    if (!used.length) continue;
    if (isNew) missing = true;
    picked.push({ at, text: limit(used, `:where(${inside}, ${inside} *)`) + rule.cssText.slice(rule.selectorText.length) });
  }
  // All matching rules go along, not only the new ones, so they keep overriding each other in the same order.
  if (!missing) return '';
  let css = '', open = [];
  for (const { at, text } of picked) {
    if (at.join('|') !== open.join('|')) { css += '}'.repeat(open.length) + (open.length ? '\n' : '') + at.map((a) => `${a} {`).join(' ') + (at.length ? '\n' : ''); open = at; }
    css += `${text}\n`;
  }
  return css + '}'.repeat(open.length);
}

/* ---------- Linking ---------- */

function putStyles(main, part, section, name) {
  const old = section.getAttribute('data-part') ?? section.getAttribute('data-kept');
  if (old) { // a saved version of the main page, whose section was itself linked
    for (const attr of ['data-part', 'data-kept']) { setCss(part.querySelectorAll('style'), (css) => css.replaceAll(tag(attr, old), tag('data-part', name))); section.removeAttribute(attr); }
    section.setAttribute('data-part', name);
  }
  const own = partCss(part), same = own.join('\n') === baseStyles(main).map((s) => withoutSkips(s.textContent)).join('\n');
  const keys = new Set(flatRules(own).map((r) => r.key)), [here] = linked(main, name);
  setCss(baseStyles(main), (css) => (same ? css.replace(SKIPS, (m, n) => (n === name ? '' : m)) : skipSection(css, name, here, keys)));
  const css = same ? '' : stylesFor(main, part, section, name);
  let style = main.head.querySelector(`style${tag('data-part', name)}`);
  if (!css) { style?.remove(); return; }
  if (!style) { style = main.createElement('style'); style.setAttribute('data-part', name); main.head.append(style); }
  const text = `\n${css}\n`;
  if (style.textContent !== text) style.textContent = text;
}

function copyOf(main, section, name) {
  const copy = main.importNode(section, true);
  copy.removeAttribute('data-kept');
  copy.setAttribute('data-part', name);
  return copy;
}

function tidyStyles(main) {
  for (const attr of ['data-part', 'data-kept']) {
    for (const style of main.head.querySelectorAll(`style[${attr}]`)) if (!main.querySelector(`body ${tag(attr, style.getAttribute(attr))}`)) style.remove();
  }
  const used = new Set([...main.querySelectorAll('body [data-part], body [data-kept]')].map((el) => el.getAttribute('data-part') ?? el.getAttribute('data-kept')));
  setCss(baseStyles(main), (css) => css.replace(SKIPS, (m, n) => (used.has(n) ? m : '')));
}

// Adds a section inside the same wrapper elements it has in its own frame. Headers go first and footers last.
function addAtEnd(main, copy, section) {
  const put = (parent, el) => {
    if (el.localName === 'header') parent.prepend(el);
    else if (el.localName !== 'footer' && parent.lastElementChild?.localName === 'footer') parent.lastElementChild.before(el);
    else parent.append(el);
  };
  const wrappers = [];
  for (let el = section.parentElement; el && el.localName !== 'body'; el = el.parentElement) wrappers.unshift(el);
  let parent = main.body;
  for (const wrapper of wrappers) {
    let next = [...parent.children].findLast((el) => el.localName === wrapper.localName && el.id === wrapper.id && el.className === wrapper.className);
    if (!next) { next = main.importNode(wrapper, false); put(parent, next); }
    parent = next;
  }
  put(parent, copy);
}

// Puts a part in the place of section number `index`, or at the end of the page. Both documents are copies.
export function attach(main, part, name, index) {
  const section = sectionOfPart(part), list = sectionsOf(main);
  if (!section) return;
  if (!list.length) { // an empty main page takes over the part's page structure and styles
    section.setAttribute('data-part', name);
    for (const el of [...part.head.children]) if (el.matches('title, meta') || (el.localName === 'style' && isAlone(el))) el.remove();
    main.head.querySelectorAll('style').forEach((s) => s.remove());
    main.head.append(...[...part.head.children].map((el) => main.importNode(el, true)));
    main.body.replaceWith(main.importNode(part.body, true));
    return;
  }
  for (const el of linked(main, name)) if (el !== list[index]) el.removeAttribute('data-part'); // it moved from another place
  const copy = copyOf(main, section, name);
  if (list[index]) list[index].replaceWith(copy);
  else addAtEnd(main, copy, section);
  tidyStyles(main);
  putStyles(main, part, section, name);
}

// Keeps what is on the main page, and stops following the part.
export function detach(main, name) {
  for (const el of linked(main, name)) { el.removeAttribute('data-part'); el.setAttribute('data-kept', name); }
  main.head.querySelector(`style${tag('data-kept', name)}`)?.remove();
  const style = main.head.querySelector(`style${tag('data-part', name)}`), skips = baseStyles(main).some((s) => s.textContent.includes(tag('data-part', name)));
  setCss(baseStyles(main), (css) => css.replaceAll(tag('data-part', name), tag('data-kept', name)));
  if (style) {
    style.removeAttribute('data-part');
    style.setAttribute('data-kept', name);
    style.textContent = style.textContent.replaceAll(tag('data-part', name), tag('data-kept', name));
  } else if (!skips) for (const el of main.querySelectorAll(`body ${tag('data-kept', name)}`)) el.removeAttribute('data-kept');
}

const bare = (el) => { const copy = el.cloneNode(true); copy.removeAttribute('data-part'); copy.removeAttribute('data-kept'); return copy.outerHTML; };
export const sameSection = (a, b) => bare(a) === bare(b);

// Brings every linked section up to date. partOf(name) returns a parsed document or null. Returns the names that changed.
export function pull(main, partOf) {
  const changed = [];
  for (const el of linked(main)) {
    const name = el.getAttribute('data-part'), part = partOf(name), section = part && sectionOfPart(part);
    if (!section) continue;
    if (!sameSection(el, section)) { el.replaceWith(copyOf(main, section, name)); changed.push(name); }
    putStyles(main, part, section, name);
  }
  tidyStyles(main);
  return changed;
}

// Linked sections that were edited on the main page itself: [{ name, el }].
export function editedOnMain(before, after) {
  return linked(after).map((el) => ({ name: el.getAttribute('data-part'), el }))
    .filter(({ name, el }) => { const old = linked(before, name); return old.length && !old.some((o) => sameSection(o, el)); });
}
export function putBack(part, el) {
  const section = sectionOfPart(part);
  if (!section || sameSection(section, el)) return false;
  const copy = part.importNode(el, true);
  copy.removeAttribute('data-part');
  section.replaceWith(copy);
  return true;
}

// Best place for a part: { index, score }.
export function bestPlace(sections, section, taken = new Set()) {
  let best = { index: -1, score: 0 };
  sections.forEach((el, index) => { if (!taken.has(index)) { const score = alike(el, section); if (score > best.score) best = { index, score }; } });
  return best;
}
export { sectionsOf, sectionNames };
