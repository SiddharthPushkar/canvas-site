// Shows a page as visitors see it, and lets you try other versions of each section before keeping them.
import { h, icon } from './panel.js';
import { PAGE, parse, serialize, sectionsOf, sectionNames, isolate } from './versions.js';
import { attach, alike, isMainDoc, sectionOfPart, sameSection } from './parts.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search), page = query.get('page') ?? '';
let name = query.get('frame') ?? '';
let frames = new Map(); // name -> { name, hash, version, html, doc, section }
let picks = {};         // section number -> the frame tried there
let width = 0, iframe = null, saving = false;

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}
async function call(method, url, data) {
  const res = await fetch(url, { method, body: data && JSON.stringify({ page, ...data }) });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.error), { status: res.status });
  return json;
}
const folder = `/frames/${page.split('/').map(encodeURIComponent).join('/')}/`;
const plain = (n) => n.replace(/\.html$/i, '');

/* ---------- Loading ---------- */

let assetRev = null, loading = null, again = false;
function load() {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    do {
      again = false;
      const state = await call('GET', `/api/state?page=${encodeURIComponent(page)}`);
      if (state.page !== page) throw new Error('That page was renamed or deleted');
      const next = new Map();
      let changed = state.assetRev !== assetRev || state.frames.length !== frames.size;
      assetRev = state.assetRev;
      await Promise.all(state.frames.map(async (data) => {
        const old = frames.get(data.name);
        if (old?.hash === data.hash) return next.set(data.name, { ...old, ...data });
        changed = true;
        const html = await (await fetch(`${folder}${encodeURIComponent(data.name)}`, { cache: 'no-store' })).text(), doc = parse(html);
        next.set(data.name, { ...data, html, doc, section: sectionOfPart(doc) });
      }));
      frames = new Map(state.frames.map((f) => [f.name, next.get(f.name)]));
      if (!frames.has(name)) name = ([...frames.values()].find((f) => !f.version && isMainDoc(f.doc)) ?? frames.values().next().value)?.name ?? '';
      for (const [i, pick] of Object.entries(picks)) if (!frames.has(pick)) delete picks[i];
      if (changed) { render(); show(); }
    } while (again);
  })().catch((error) => toast(error.message)).finally(() => { loading = null; });
  return loading;
}

/* ---------- Versions of a section ---------- */

const current = () => frames.get(name);
const when = (v) => { const at = new Date(v.at); return Number.isNaN(+at) ? '' : at.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
const titles = (sections) => { const names = sectionNames(sections); return sections.map((el, i) => el.querySelector('h1, h2')?.textContent.replace(/\s+/g, ' ').trim() || names[i]); };

// Everything that can stand in for a section: [{ value, text }]. The value '' is what the page has now.
function choicesFor(f, el, i) {
  const now = el.getAttribute('data-part'), section = sectionNames(sectionsOf(f.doc))[i], source = frames.get(now), root = source?.version?.of ?? now;
  const single = !!frames.get(root)?.section; // versions of a full page belong to different sections
  const others = [];
  for (const o of frames.values()) {
    if (o === f || !o.section || o.name === now) continue;
    const family = o.name === root || (o.version && ((single && o.version.of === root) || (o.version.of === f.name && o.version.section === section)));
    // A frame of its own only counts if it is close to this section. Versions of other sections never do.
    if (!family && (o.version && o.version.of !== f.name && frames.has(o.version.of) ? alike(el, o.section) < 2 : alike(el, o.section) < 1.5)) continue;
    if (o.version && sameSection(o.section, el) && o.version.of === f.name) continue; // the same design again
    others.push(o);
  }
  others.sort((a, b) => !!a.version - !!b.version || (a.version && b.version ? b.version.at.localeCompare(a.version.at) : a.name.localeCompare(b.name)));
  const text = (o) => (o.version ? `v${o.version.number} of ${plain(o.version.of)}${when(o.version) ? `, ${when(o.version)}` : ''}` : plain(o.name));
  return [{ value: '', text: source ? `Now: ${text(source)}` : 'Now' }, ...others.map((o) => ({ value: o.name, text: text(o) }))];
}

/* ---------- Showing the page ---------- */

function composed() {
  const f = current(), doc = parse(f.html);
  for (const [i, pick] of Object.entries(picks)) attach(doc, parse(frames.get(pick).html), pick, Number(i));
  return doc;
}

// A drawing is shown at its own size. Pages follow the chosen screen width.
function sizeTo(el) {
  const html = current()?.html ?? '', size = /<meta name="canvas-type" content="design"/.test(html) && html.match(/<meta name="canvas" content="width=(\d+), *height=(\d+)/);
  $('sizes').hidden = !!size;
  el.classList.toggle('drawing', !!size);
  el.style.width = size ? `${size[1]}px` : width ? `${width}px` : '';
  el.style.height = size ? `${size[2]}px` : '';
  el.style.margin = size ? `max(0px, 50vh - ${size[2] / 2}px) max(0px, 50% - ${size[1] / 2}px)` : '';
}

let turn = 0;
function show(jumpTo) {
  const f = current(), mine = ++turn, old = iframe;
  if (!f) { $('view').replaceChildren(); return; }
  const next = h('iframe', { title: `${plain(f.name)} preview` });
  sizeTo(next);
  next.style.visibility = 'hidden';
  if (Object.keys(picks).length) {
    const doc = composed();
    if (!doc.querySelector('base')) { const base = doc.createElement('base'); base.href = `${location.origin}${folder}`; doc.head.prepend(base); }
    next.srcdoc = serialize(doc);
  } else next.src = `${folder}${encodeURIComponent(f.name)}?v=${f.hash}-${assetRev}`;
  let done = false;
  const swap = () => {
    if (done) return;
    done = true;
    if (mine !== turn) { next.remove(); return; }
    const doc = next.contentDocument, top = old?.contentWindow?.scrollY ?? 0;
    next.contentWindow.scrollTo({ top, behavior: 'instant' });
    next.style.visibility = '';
    iframe = next;
    for (const other of [...$('view').children]) if (other !== next) other.remove();
    // Links to a place on the page stay on the page, even when the page names another site as its base.
    doc.addEventListener('click', (e) => {
      const link = e.target.closest?.('a[href]'), href = link?.getAttribute('href');
      if (!link || e.defaultPrevented) return;
      if (href.startsWith('#')) { e.preventDefault(); (href === '#' ? doc.documentElement : doc.getElementById(decodeURIComponent(href.slice(1))))?.scrollIntoView({ behavior: 'smooth' }); }
      else if (link.origin !== location.origin && /^https?:/.test(link.href) && !link.target) { link.target = '_blank'; link.rel = 'noopener'; }
    });
    if (jumpTo !== undefined) jump(jumpTo);
  };
  next.addEventListener('load', swap, { once: true });
  $('view').append(next);
  setTimeout(() => { if (next.contentDocument?.readyState !== 'loading' && next.contentDocument?.body?.children.length) swap(); }, 1500); // do not wait for slow images
}

const liveSection = (i) => (iframe?.contentDocument ? sectionsOf(iframe.contentDocument)[i] : null);
function jump(i) {
  const el = liveSection(i), win = iframe?.contentWindow;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.top > win.innerHeight * 0.6) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function mark(i, on) { // only in this preview, never saved
  const el = liveSection(i);
  if (el) { el.style.outline = on ? '2px solid #0d99ff' : ''; el.style.outlineOffset = on ? '-2px' : ''; }
}

/* ---------- Panel ---------- */

function pick(i, value) {
  if (value) {
    for (const [other, v] of Object.entries(picks)) if (v === value && other !== String(i)) delete picks[other]; // one place per frame
    picks[i] = value;
  } else delete picks[i];
  render();
  show(i);
}

function render() {
  const f = current(), focus = document.activeElement?.dataset?.key;
  document.title = f ? `${plain(f.name)} – Preview` : 'Preview';
  if (!f) { $('rows').replaceChildren(h('p', { className: 'hint', textContent: 'This page has no frames to preview.' })); $('keep').replaceChildren(); $('which').replaceChildren(); return; }
  const main = isMainDoc(f.doc) && !f.version;
  const pages = [...frames.values()].filter((o) => o === f || !o.section).filter((o) => sectionsOf(o.doc).length || o === f);
  $('which').replaceChildren(...pages.map((o) => h('option', { value: o.name, selected: o === f, textContent: o.version ? `${plain(o.version.of)}: ${o.version.section} v${o.version.number}` : `${plain(o.name)}${isMainDoc(o.doc) ? ' (Main)' : ''}` })));

  const sections = sectionsOf(f.doc), names = titles(sections);
  const rows = sections.map((el, i) => {
    const list = choicesFor(f, el, i), value = picks[i] ?? '';
    if (value && !list.some((c) => c.value === value)) list.push({ value, text: plain(value) });
    const at = list.findIndex((c) => c.value === value), many = list.length > 1;
    const step = (by) => pick(i, list[(at + by + list.length) % list.length].value);
    return h('div', { className: `part${value ? ' changed' : ''}`, onpointerenter: () => mark(i, true), onpointerleave: () => mark(i, false) },
      h('button', { type: 'button', className: 'jump', title: 'Scroll to this section', onclick: () => jump(i) },
        h('span', { textContent: names[i] }), h('small', { textContent: many ? `${at + 1} of ${list.length}` : 'One version' })),
      many ? h('div', { className: 'flip' },
        h('button', { type: 'button', ariaLabel: `Previous version of ${names[i]}`, textContent: '‹', dataset: { key: `prev-${i}` }, onclick: () => step(-1) }),
        h('select', { ariaLabel: `Version of ${names[i]}`, dataset: { key: `pick-${i}` }, onchange: (e) => pick(i, e.target.value) },
          ...list.map((c) => h('option', { value: c.value, textContent: c.text, selected: c.value === value }))),
        h('button', { type: 'button', ariaLabel: `Next version of ${names[i]}`, textContent: '›', dataset: { key: `next-${i}` }, onclick: () => step(1) })) : null);
  });
  const top = $('rows').scrollTop;
  $('rows').replaceChildren(...rows);
  $('rows').scrollTop = top;

  const count = Object.keys(picks).length;
  $('keep').replaceChildren(...(count ? [
    h('p', { textContent: f.version ? 'This is a saved version, so changes here are only for looking.' : `${count} ${count === 1 ? 'section' : 'sections'} changed in this preview only.` }),
    h('div', {}, f.version ? null : h('button', { type: 'button', className: 'main', disabled: saving, dataset: { key: 'keep' }, textContent: main ? 'Use on main page' : `Use in ${plain(f.name)}`, onclick: keep }),
      h('button', { type: 'button', textContent: 'Reset', dataset: { key: 'reset' }, onclick: () => { picks = {}; render(); show(); } })),
  ] : [h('p', { textContent: 'Try other versions here. Nothing changes until you choose to use them.' })]));
  $('toggle').replaceChildren(icon('copy'), ...(count ? [h('b', { textContent: count, title: 'Sections changed in this preview' })] : []));
  if (focus) document.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

// Writes the tried versions into the page. A design found nowhere else is kept as a version first.
async function keep() {
  const f = current();
  saving = true;
  render();
  try {
    const sections = sectionsOf(f.doc);
    const lost = Object.entries(picks).filter(([i, v]) => !sections[i].hasAttribute('data-part') && !sameSection(sections[i], frames.get(v).section)).map(([i]) => Number(i));
    const html = serialize(composed());
    if (lost.length) {
      const index = lost.length === 1 ? lost[0] : undefined, all = [...frames.values()];
      const box = { x: f.x, y: Math.max(...all.map((o) => o.y + o.h)) + 260, w: f.w, h: 600, auto: true };
      await call('POST', '/api/versions', { source: f.name, section: index === undefined ? PAGE : sectionNames(sections)[index], html: serialize(isolate(parse(f.html), index)), box, force: true });
    }
    await call('PUT', '/api/frame', { name: f.name, html, base: f.hash });
    const count = Object.keys(picks).length;
    picks = {};
    toast(`${plain(f.name)} now uses ${count === 1 ? 'that version' : 'those versions'}`);
  } catch (error) {
    toast(error.status === 409 ? 'The page changed meanwhile, so the latest was loaded. Your choices are still here, so try again.' : `Not saved: ${error.message}`);
  }
  saving = false;
  await load();
  render();
}

/* ---------- Controls ---------- */

$('which').onchange = (e) => {
  name = e.target.value;
  picks = {};
  query.set('frame', name);
  history.replaceState(null, '', `?${query}`);
  render();
  show();
};
function setWidth(value) {
  width = value;
  for (const b of $('sizes').children) b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width));
  for (const el of $('view').children) sizeTo(el); // also the one that is still loading
}
for (const b of $('sizes').children) b.onclick = () => setWidth(Number(b.dataset.width));
function setPanel(open) {
  document.body.classList.toggle('wide', !open);
  $('toggle').hidden = open;
}
$('toggle').onclick = () => { setPanel(true); $('close').focus({ preventScroll: true }); };
$('close').onclick = () => { setPanel(false); $('toggle').focus({ preventScroll: true }); };
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.body.classList.contains('wide')) $('close').click(); });
setPanel(false);

// Follow edits made on the canvas. Hidden tabs let go of the connection, since browsers allow only a few.
let events = null;
function follow() {
  events?.close();
  events = null;
  if (document.hidden) return;
  events = new EventSource('/api/events');
  events.onmessage = load;
  events.onopen = load;
}
document.addEventListener('visibilitychange', follow);
await load();
const w = current()?.w ?? 0;
setWidth(w && w <= 480 ? 390 : w && w <= 900 ? 768 : 0);
follow();
