// Works out which section of a page changed, copies it out as a version, and describes the change.
import { parseColor, hasOwnText } from './panel.js';

const SKIP = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'title', 'base']);
const SECTIONS = 'section, header, footer, nav, article, main, aside';
export const PAGE = 'Page';

export const parse = (html) => new DOMParser().parseFromString(html, 'text/html');

export function serialize(doc) {
  const html = doc.documentElement.outerHTML
    .replace(/^(<html[^>]*>)<head>/, '$1\n<head>')
    .replace(/\s*<\/body>\s*<\/html>\s*$/, '\n</body>\n</html>\n');
  return (doc.doctype ? '<!doctype html>\n' : '') + html;
}

// The page's top-level sections, looking through <main> and wrapper elements.
export function sectionsOf(doc) {
  const out = [];
  const visit = (parent) => {
    for (const el of parent.children) {
      if (SKIP.has(el.localName)) continue;
      const wrapper = el.localName === 'main' || (el.localName === 'div' && [...el.children].some((c) => c.matches(SECTIONS)));
      if (wrapper && el.children.length) visit(el); else out.push(el);
    }
  };
  if (doc.body) visit(doc.body);
  return out;
}

const tidy = (text) => text.replace(/[-_]+/g, ' ').replace(/[^a-z0-9 ]+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 28).trim();
export function sectionNames(list) {
  const seen = new Map();
  return list.map((el) => {
    const heading = el.querySelector('h1, h2, h3')?.textContent ?? '';
    let name = tidy(el.getAttribute('aria-label') ?? '') || tidy(el.classList[0] ?? '') || tidy(el.id) || tidy(heading) || el.localName;
    name = name[0].toUpperCase() + name.slice(1);
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count > 1 ? `${name} ${count}` : name;
  });
}

/* ---------- Style rules ---------- */

// Styles that came along with a linked part are that part's business.
const ownStyles = (doc) => doc.querySelectorAll('style:not([data-part])');

// Page rules skip linked sections that have their own version of them. The marker is not part of the design.
export const SKIPS = /:not\(:where\(\[data-(?:part|kept)="([^"]*)"\], \[data-(?:part|kept)="[^"]*"\] \*\)\)/g;
export const withoutSkips = (css) => css.replace(SKIPS, '');

function rulesOf(doc) {
  const rules = new Map(); // "media|selector" -> { selector, props }
  const visit = (list, context) => {
    for (const rule of list) {
      if (rule.selectorText) {
        const key = `${context}|${rule.selectorText}`;
        const entry = rules.get(key) ?? { selector: rule.selectorText, props: {} };
        for (const prop of rule.style) entry.props[prop] = rule.style.getPropertyValue(prop);
        rules.set(key, entry);
      } else if (rule.cssRules) visit(rule.cssRules, `${context}${rule.conditionText ?? rule.name ?? ''}`);
    }
  };
  for (const style of ownStyles(doc)) {
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(withoutSkips(style.textContent)); visit(sheet.cssRules, ''); } catch { /* unreadable styles count as unchanged */ }
  }
  return rules;
}
const styleText = (doc) => [...ownStyles(doc)].map((s) => withoutSkips(s.textContent)).join('\n');

function changedRules(a, b) {
  if (styleText(a) === styleText(b)) return [];
  const from = rulesOf(a), to = rulesOf(b), out = [];
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const x = from.get(key), y = to.get(key);
    const before = x?.props ?? {}, after = y?.props ?? {};
    const props = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]);
    if (props.length) out.push({ selector: (x ?? y).selector, props, before, after });
  }
  return out;
}
function touches(selector, el) {
  const plain = selector.replace(/::?(before|after|hover|focus|active|focus-visible|focus-within|visited|marker|placeholder|selection)\b/g, '') || '*';
  try { return el.matches(plain) || !!el.querySelector(plain); } catch { return false; }
}
const isGlobal = (selector) => /(^|,)\s*(\*|html|body|:root)\s*(,|$)/.test(selector);

/* ---------- What changed ---------- */

// Returns null (nothing), { name: PAGE } or { name, index } for a single section.
export function changedPart(a, b) {
  const from = sectionsOf(a), to = sectionsOf(b);
  if (!from.length) return null; // still an empty frame
  const rules = changedRules(a, b);
  if (from.length !== to.length || a.body.getAttribute('style') !== b.body.getAttribute('style') || rules.some((r) => isGlobal(r.selector))) return { name: PAGE };
  const changed = from.map((el, i) => i).filter((i) => !from[i].isEqualNode(to[i]) || rules.some((r) => touches(r.selector, from[i]) || touches(r.selector, to[i])));
  if (!changed.length) return null;
  return changed.length > 1 ? { name: PAGE } : { name: sectionNames(from)[changed[0]], index: changed[0] };
}

// A page holding only one section, with all of the page's styles.
export function isolate(doc, index) {
  if (index === undefined) return doc;
  const keep = sectionsOf(doc)[index];
  for (let el = keep; el !== doc.body; el = el.parentElement) {
    for (const other of [...el.parentElement.children]) if (other !== el && !SKIP.has(other.localName)) other.remove();
  }
  return doc;
}

export function findSection(doc, name) {
  const list = sectionsOf(doc);
  return name === PAGE ? doc.body : list[sectionNames(list).indexOf(name)] ?? null;
}

/* ---------- Describing a change ---------- */

const short = (text, n = 24) => { const t = text.trim().replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
function nameOf(el) {
  if (/^h[1-6]$/.test(el.localName)) return 'Heading';
  if (el.localName === 'img') return 'Image';
  if (el.localName === 'a') return `Link “${short(el.textContent, 16)}”`;
  if (hasOwnText(el)) return `Text “${short(el.textContent, 16)}”`;
  const name = tidy(el.classList[0] ?? '') || tidy(el.id) || el.localName;
  return name[0].toUpperCase() + name.slice(1);
}
const show = (value) => {
  if (!value) return 'none';
  const color = /^(#|rgb|hsl|[a-z]+$)/i.test(value) ? parseColor(value) : null;
  if (color) return color.a === 0 ? 'none' : color.hex.toUpperCase() + (color.a < 1 ? ` ${Math.round(color.a * 100)}%` : '');
  return short(value.replace(/(\d+\.\d\d)\d+/g, '$1'), 28);
};

function describeProps(props, before, after) {
  const groups = new Map();
  for (const prop of props) {
    if (/^border-image|^background-(position|repeat|origin|clip|attachment|size)|^flex-(grow|shrink|basis)|^text-decoration-(style|color|thickness)|^transition|^animation/.test(prop)) continue;
    const base = prop.replace(/^(margin|padding)-.*/, '$1').replace(/^border-.*radius$/, 'radius').replace(/^border-.*/, 'border').replace(/^(row|column)-gap$/, 'gap')
      .replace(/^background-(color|image)$/, 'fill').replace(/^font-size$/, 'size').replace(/^font-family$/, 'font').replace(/^font-weight$/, 'weight').replaceAll('-', ' ');
    const change = `${show(before(prop))} → ${show(after(prop))}`;
    groups.set(base, groups.has(base) && groups.get(base) !== change ? 'changed' : change);
  }
  return [...groups].filter(([, change]) => { const [a, b] = change.split(' → '); return a !== b; }).map(([name, change]) => `${name} ${change}`);
}

// A drawing is described by its layers: what was added, removed, moved, resized or restyled.
const KINDS = { rect: 'Rectangle', ellipse: 'Ellipse', path: 'Vector', text: 'Text', image: 'Image', g: 'Group' };
const PLACE = /^(x|y|cx|cy|d|transform|data-box|data-d|points)$/, SIZE = /^(width|height|rx|ry|r|data-width)$/;
const LAYOUT = /^data-(layout|gap|cross-gap|pad|align|justify|wrap|cols|w|h|absolute)$/;
const PAINT = { fill: 'fill', stroke: 'stroke', 'stroke-width': 'stroke width', opacity: 'opacity', 'font-size': 'size', 'font-family': 'font', 'font-weight': 'weight' };
function describeDrawing(a, b) {
  const from = a.querySelector('body > svg'), to = b.querySelector('body > svg'), lines = [];
  if (!from || !to) return ['Drawing was replaced'];
  if (from.isEqualNode(to)) return ['No changes yet'];
  const layers = (el) => [...(el.querySelector(':scope > [data-kids]') ?? el).children].filter((c) => KINDS[c.localName] && !['data-back', 'data-edge'].some((a) => c.hasAttribute(a)));
  const kind = (el) => (el.hasAttribute('data-component') ? 'Component' : el.hasAttribute('data-instance') ? 'Instance' : el.hasAttribute('data-box') && el.localName === 'g' ? 'Frame' : KINDS[el.localName]);
  const title = (el) => short(el.getAttribute('data-name') || (el.localName === 'text' ? `Text “${short(el.textContent, 16)}”` : kind(el)), 28);
  if (from.style.background !== to.style.background) lines.push(`Frame fill ${show(from.style.background)} → ${show(to.style.background)}`);
  const setup = (x, y) => [...new Set([...x.getAttributeNames(), ...y.getAttributeNames()])].filter((n) => LAYOUT.test(n) && x.getAttribute(n) !== y.getAttribute(n));
  if (setup(from, to).length) lines.push('Frame: auto layout changed');
  const compare = (one, two) => {
    const left = layers(one), right = layers(two), pairs = [];
    const take = (same) => { for (const x of [...left]) { const i = right.findIndex((y) => same(x, y)); if (i >= 0) { pairs.push([x, right.splice(i, 1)[0]]); left.splice(left.indexOf(x), 1); } } };
    take((x, y) => x.isEqualNode(y));
    take((x, y) => x.localName === y.localName && title(x) === title(y));
    take((x, y) => x.localName === y.localName && (x.localName === 'text' || x.getAttribute('data-name') === y.getAttribute('data-name')));
    for (const [x, y] of pairs) {
      if (x.isEqualNode(y)) continue;
      const parts = [], names = [...new Set([...x.getAttributeNames(), ...y.getAttributeNames()])].filter((n) => x.getAttribute(n) !== y.getAttribute(n));
      if (y.localName === 'text' && x.textContent !== y.textContent) parts.push(`now says “${short(y.textContent, 32)}”`);
      for (const [host, props] of [[':scope > [data-back]', ['fill']], [':scope > [data-edge]', ['stroke', 'stroke-width']]]) { const p = x.querySelector(host), q = y.querySelector(host); if (p && q) for (const n of props) if (p.getAttribute(n) !== q.getAttribute(n)) parts.push(/url\(/.test(`${p.getAttribute(n)}${q.getAttribute(n)}`) ? `new ${PAINT[n]}` : `${PAINT[n]} ${show(p.getAttribute(n))} → ${show(q.getAttribute(n))}`); }
      for (const n of names) if (PAINT[n]) parts.push(/url\(/.test(`${x.getAttribute(n)}${y.getAttribute(n)}`) ? `new ${PAINT[n]}` : `${PAINT[n]} ${show(x.getAttribute(n))} → ${show(y.getAttribute(n))}`);
      const [a, b] = [x, y].map((el) => (el.getAttribute('data-box') ?? '').split(/[ ,]+/)), boxed = names.includes('data-box') && (a[2] !== b[2] || a[3] !== b[3]);
      if (boxed || names.some((n) => SIZE.test(n))) parts.push('resized'); else if (names.some((n) => PLACE.test(n))) parts.push(y.localName === 'path' && names.includes('d') ? 'moved or reshaped' : 'moved');
      if (setup(x, y).length) parts.push('auto layout changed');
      if (names.includes('data-instance')) parts.push('another component');
      if (names.includes('display')) parts.push(y.getAttribute('display') === 'none' ? 'hidden' : 'shown');
      const deeper = lines.length;
      if (y.localName === 'g' && !y.hasAttribute('data-boolean')) compare(x, y);
      if (parts.length || lines.length === deeper) lines.push(`${title(y)}: ${parts.length ? parts.join(', ') : 'changed'}`);
    }
    for (const el of left) lines.push(`Removed ${title(el)}`);
    for (const el of right) lines.push(`Added ${title(el)}`);
  };
  compare(from, to);
  const order = (svg) => layers(svg).map(title).join('\n');
  return lines.length ? lines : [order(from) === order(to) ? 'A gradient or effect changed' : 'Layers were reordered'];
}

export function describe(a, b, name) {
  if (b.querySelector('meta[name="canvas-type"][content="design"]')) return describeDrawing(a, b);
  const from = findSection(a, name), to = findSection(b, name);
  if (!from || !to) return ['Section was renamed or removed'];
  const lines = [];
  const css = (el, prop) => el.style.getPropertyValue(prop) || el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue(prop) || '';
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(' ');
  const visit = (x, y) => {
    if (x.isEqualNode(y)) return;
    const label = nameOf(y);
    if (own(x) !== own(y)) lines.push(`${label.split(' “')[0]} now says “${short(own(y), 32)}”`);
    const props = [...new Set([...(x.style ?? []), ...(y.style ?? [])])].filter((p) => x.style.getPropertyValue(p) !== y.style.getPropertyValue(p));
    const styles = describeProps(props, (p) => css(x, p), (p) => css(y, p));
    if (styles.length) lines.push(`${label}: ${styles.join(', ')}`);
    for (const [attr, text] of [['src', 'new image'], ['href', 'new link'], ['class', 'new class']]) if (x.getAttribute(attr) !== y.getAttribute(attr)) lines.push(`${label}: ${text}`);
    let left = [...x.children].filter((c) => !SKIP.has(c.localName)), right = [...y.children].filter((c) => !SKIP.has(c.localName));
    const order = right.length === left.length && right.some((c, i) => !c.isEqualNode(left[i])) && right.every((c) => left.some((d) => d.isEqualNode(c)));
    if (order) { lines.push(`${label}: reordered`); return; }
    left = left.filter((c) => { const i = right.findIndex((d) => d.isEqualNode(c)); if (i < 0) return true; right.splice(i, 1); return false; });
    for (const old of left) {
      let i = right.findIndex((d) => d.localName === old.localName && d.className === old.className);
      if (i < 0 && left.length === right.length) i = right.findIndex((d) => d.localName === old.localName);
      if (i < 0) lines.push(`Removed ${nameOf(old)}`);
      else visit(old, right.splice(i, 1)[0]);
    }
    for (const made of right) lines.push(`Added ${nameOf(made)}`);
  };
  visit(from, to);
  for (const rule of changedRules(a, b)) {
    if (name !== PAGE && !touches(rule.selector, to) && !touches(rule.selector, from)) continue;
    const styles = describeProps(rule.props, (p) => rule.before[p], (p) => rule.after[p]);
    if (styles.length) lines.push(`${short(rule.selector, 24)}: ${styles.join(', ')}`);
  }
  return lines;
}

/* ---------- Restoring ---------- */

// Puts a version back into a copy of the current page. Returns { doc, sharedStyles }.
export function restoreInto(current, version, name) {
  if (name === PAGE) {
    version.querySelector('meta[name="canvas-version"]')?.remove();
    version.title = current.title;
    version.querySelector('meta[name="canvas-main"]')?.remove();
    const main = current.querySelector('meta[name="canvas-main"]');
    if (main) version.head.append(version.importNode(main, true));
    return { doc: version, sharedStyles: false };
  }
  const target = findSection(current, name), source = findSection(version, name) ?? sectionsOf(version)[0];
  if (!target || !source) return null;
  const rules = changedRules(version, current);
  const others = sectionsOf(current).filter((el) => el !== target);
  const shared = rules.some((r) => isGlobal(r.selector) || others.some((el) => touches(r.selector, el)));
  const a = ownStyles(version), b = ownStyles(current);
  // Only bring the old styles back when they affect nothing else on the page.
  if (rules.length && !shared && a.length === b.length) b.forEach((style, i) => { style.textContent = a[i].textContent; });
  target.replaceWith(current.importNode(source, true));
  return { doc: current, sharedStyles: rules.length > 0 && (shared || a.length !== b.length) };
}
