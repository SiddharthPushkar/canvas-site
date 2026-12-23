import { h, icon, iconButton, section, designSections, contentSection, setSize, sizeOf, hasOwnText } from './panel.js';
import { setupFiles } from './files.js';
import { showMenu, item, line } from './menu.js';
import { linked, isMainDoc, forgetLinks, setMain, sectionOfPart, attach, detach, sameSection, pull, editedOnMain, putBack, bestPlace, alike } from './parts.js';
import { setupCursor } from './cursor.js';
import { textKey, textChange } from './textkeys.js';
import { setupDesign } from './design/editor.js';
import { importFigma, isFig, figmaCopy } from './import.js';
import { framesForFigma, layersForFigma, elementsForFigma } from './figma.js';
import { outerWorld } from './design/layers.js';
import { setupLoose } from './design/loose.js';
import { layerSections, frameSections, layerTitle } from './design/panel.js';
import { styleLists } from './design/stylepanel.js';
import { isInstance, isComponent, isSet, hostOf, settleDoc } from './design/components.js';
import { blankDesign, isDesignDoc, layoutOf, isFrame, layersIn, parentOf, nameOf, kindOf, isGroup, isHidden, isLocked, isLayer, canCombine, booleanOf, maskOf } from './design/layers.js';
import { PAGE, parse, serialize, sectionsOf, sectionNames, changedPart, isolate, findSection, describe, restoreInto } from './versions.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage'), world = $('world'), overlay = $('overlay'), tree = $('tree'), right = $('right');

const frames = new Map(); // name -> { name, hash, x, y, w, h, auto, box, iframe, doc, html }
let selection = [];       // [{ frame, path }]; path is null when the frame itself is selected
let hover = null;
let view = { x: 80, y: 80, z: 0.5 };
let tool = 'select';
let spaceHeld = false;
let drag = null;
let editing = null;
let drawBox = null;
let assetRev = 0;
let page = '';           // the open page, as "file/page"
let held = false;        // a panel control is mid-change, so do not reload frames
let dropLine = null;     // where a dragged element would land
let tab = 'design';
const opened = new Set();

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500);
}

/* ---------- Server ---------- */

async function call(method, url, data) {
  const res = await fetch(url, { method, body: data && JSON.stringify({ page, ...data }) });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.error), { status: res.status });
  return json;
}

// Writes go out in order; reloads from disk wait for them.
let pending = 0;
let chain = Promise.resolve();
function write(fn) {
  pending++;
  const run = chain.then(fn);
  chain = run.catch((error) => toast(`Not saved: ${error.message}`)).finally(() => {
    pending--;
    if (!pending && refreshWanted) refresh();
  });
  return run;
}

let refreshWanted = false;
let refreshing = false;
async function refresh() {
  refreshWanted = true;
  if (pending || refreshing || drag || editing || held) return;
  refreshing = true;
  refreshWanted = false;
  try {
    const asked = page;
    const state = await call('GET', `/api/state?page=${encodeURIComponent(asked)}`);
    if (asked !== page) refreshWanted = true; // another page was opened meanwhile
    else if (pending || drag || editing || held) refreshWanted = true;
    else applyState(state);
  } catch (error) {
    toast(`Could not load frames: ${error.message}`);
  } finally {
    refreshing = false;
  }
  if (refreshWanted && !pending && !drag && !editing && !held) refresh();
}

let firstLoad = true;
function applyState(state) {
  if (state.page !== page) { // first load, or the page was removed on disk
    if (page) leavePage();
    enterPage(state.page);
  }
  for (const key of visited.keys()) if (!state.files.some((f) => f.pages.some((p) => key === `${f.name}/${p}`))) visited.delete(key);
  allFiles = state.files;
  if (state.styles.hash !== styleHash) {
    styleHash = state.styles.hash;
    if (state.styles.data) { design.useStyles(state.styles.data); design.settleSoon(); }
    else toast('styles.json is not valid JSON, so the earlier styles are kept');
  }
  filesPanel.update(state.files, page, renameNext);
  renameNext = null;
  const names = new Set(state.frames.map((f) => f.name));
  for (const [name, f] of frames) if (!names.has(name)) { f.box.remove(); frames.delete(name); }
  const assetsChanged = state.assetRev !== assetRev;
  assetRev = state.assetRev;
  for (const data of state.frames) {
    let f = frames.get(data.name);
    const isNew = !f;
    if (isNew) {
      f = { name: data.name, box: h('div', { className: 'frame-box' }) };
      frames.set(data.name, f);
      world.append(f.box);
    }
    f.later = !!data.later;
    f.pictures = data.pictures;
    const reload = isNew || (!f.token && !f.later) || f.hash !== data.hash || f.w !== data.w || f.auto !== data.auto || assetsChanged;
    const before = !isNew && f.hash !== data.hash ? f.html : null;
    const { h: height, version, ...rest } = data;
    f.version = version;
    Object.assign(f, rest);
    if (isNew || !f.auto) f.h = height;
    place(f);
    if (reload && f.later && !f.token) { f.box.classList.add('later'); f.box.style.background = f.tone ?? ''; continue; }
    if (reload) {
      mount(f).then(() => {
        if (!before || frames.get(f.name) !== f) return;
        track(f, before, { outside: data.hash });
        if (f.html !== before) syncSoon(isMain(f) ? before : null, 1500); // another open tab may be doing the same
      });
    }
  }
  if (state.frames.length && caughtUp !== page) { // parts may have changed while the canvas was closed
    caughtUp = page;
    Promise.all([...frames.values()].map((f) => f.ready)).then(() => syncSoon(null, 300, true));
  }
  selection = selection.filter((s) => frames.has(s.frame));
  $('empty').hidden = frames.size > 0;
  if (frames.size) draw();
  if (firstLoad && frames.size) {
    firstLoad = false;
    Promise.all([...frames.values()].map((f) => f.ready)).then(() => fit([...frames.values()]));
  }
  update();
}

/* ---------- Files and pages ---------- */

const frameUrl = (f) => `/frames/${[...page.split('/'), f.name].map(encodeURIComponent).join('/')}`;
const pageHash = (name) => `#${name.split('/').map(encodeURIComponent).join('/')}`;
const pageFromHash = () => { try { return location.hash.slice(1).split('?')[0].split('/').map(decodeURIComponent).join('/'); } catch { return ''; } };
const visited = new Map(); // page -> { undo, redo, view }, so coming back feels the same
let renameNext = null;

function leavePage() {
  visited.set(page, { undo: undoStack.splice(0), redo: redoStack.splice(0), view });
  for (const f of frames.values()) { f.token = null; f.box.remove(); }
  loading.clear();
  shownPictures.clear();
  loadedCount = 0;
  design.leave();
  loose.leave();
  frames.clear();
  selection = [];
  hover = null;
}
function enterPage(name) {
  page = name;
  const before = visited.get(name);
  undoStack.push(...(before?.undo ?? []));
  redoStack.push(...(before?.redo ?? []));
  firstLoad = !before;
  if (before) view = before.view;
  enterName(name);
}

async function openPage(name, rename = null) {
  if (editing) stopEditing();
  if (right.contains(document.activeElement)) document.activeElement.blur();
  while (pending) await chain;
  if (name !== page) {
    leavePage();
    history.pushState(null, '', pageHash(name));
    enterPage(name);
  }
  renameNext = rename;
  held = false;
  update();
  await refresh();
}
window.addEventListener('popstate', async () => {
  const name = pageFromHash(), target = targetFromHash();
  if (name && name !== page) await openPage(name);
  if (target) goTo(target);
});

/* ---------- Links to a selection ---------- */

// #file/page?frame=home.html&at=main > section:nth-of-type(1) — one frame/at pair per selected item.
const linkTo = (items) => {
  const query = new URLSearchParams();
  for (const s of items) { const el = elementOf(s); query.append('frame', s.frame); query.append('at', el ? selectorOf(el) : ''); }
  return `${location.origin}/${pageHash(page)}${items.length ? `?${query}` : ''}`;
};
function targetFromHash() {
  const query = new URLSearchParams(location.hash.split('?')[1] ?? ''), at = query.getAll('at');
  const items = query.getAll('frame').map((frame, i) => ({ frame, at: at[i] ?? '' }));
  return items.length ? { page: pageFromHash(), items } : null;
}
async function goTo(target) {
  if (pageFromHash() === page) history.replaceState(null, '', pageHash(page));
  if (target.page !== page) return toast('That link points to a page that was renamed or deleted');
  const found = [];
  let missing = 0;
  for (const { frame, at } of target.items) {
    const f = frames.get(frame);
    if (!f) { missing++; continue; }
    await load(f);
    let el = null;
    try { el = at && f.doc?.querySelector(at); } catch { /* not a selector */ }
    if (at && !el) missing++;
    found.push(refTo(f, el));
  }
  if (missing) toast(found.length ? 'Part of that link has changed, so this is the closest match' : 'That link points to something that was renamed or deleted');
  if (!found.length) return;
  select(found[0]);
  selection = found;
  update();
  fit(found.map(areaOf));
}
function areaOf(s) {
  const f = frames.get(s.frame), r = elementOf(s)?.getBoundingClientRect();
  return r ? { x: f.x + r.left, y: f.y + r.top, w: Math.max(r.width, 1), h: Math.max(r.height, 1) } : f;
}

async function copyText(text, message) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch {
    const area = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
    document.body.append(area);
    area.select();
    ok = document.execCommand('copy');
    area.remove();
  }
  toast(ok ? message : 'The browser blocked copying');
}

// Puts the selection on the clipboard as a drawing that Figma pastes as layers.
async function copyForFigma() {
  const drawn = design.selected(), elements = selectedElements(), list = selectedFrames();
  if (!drawn && !elements.length && !list.length) return toast('Select something to copy for Figma first');
  const make = async () => {
    if (drawn) { const { list: els, box } = design.forCopy(drawn.els); return layersForFigma(els, box, outerWorld); }
    if (elements.length) { const { f } = elements[0], els = elements.filter((t) => t.f === f).map((t) => t.el); return elementsForFigma(els.filter((el) => !els.some((o) => o !== el && o.contains(el)))); }
    await Promise.all(list.map(load));
    return framesForFigma(list.filter((f) => f.doc).map((f) => ({ name: f.name.replace(/\.html$/i, ''), doc: f.doc, design: f.design, x: f.x, y: f.y, w: f.w, h: f.h })));
  };
  const made = make();
  try {
    // The browser only allows this right after a click, so it gets the promise and waits.
    try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': made.then((m) => new Blob([m.svg], { type: 'text/plain' })) })]); } catch { await made; await navigator.clipboard.writeText((await made).svg); }
    const { missed } = await made;
    toast(`Copied. Press Ctrl+V in Figma.${missed.length ? ` Left out: ${missed.join(', ')}.` : ''}`);
  } catch (error) { console.error(error); toast('This could not be copied for Figma'); }
}
const copyLink = () => copyText(linkTo(selection), selection.length ? 'Link to selection copied' : 'Link to page copied');

const filesPanel = setupFiles({
  call: (...args) => write(() => call(...args)).then((result) => { refresh(); return result; }),
  openPage,
  toast,
  importHtml,
  copyPageLink: (name) => copyText(`${location.origin}/${pageHash(name)}`, 'Link to page copied'),
  // The open page has a new name or its file does; the frames on it are the same.
  renamed: (name) => {
    const from = `${page.split('/')[0]}/`, to = `${name.split('/')[0]}/`;
    for (const [key, value] of [...visited]) if (from !== to && key.startsWith(from)) { visited.delete(key); visited.set(to + key.slice(from.length), value); }
    page = name; enterName(name);
    update();
    refresh();
  },
});
function enterName(name) {
  localStorage.setItem('canvas-page', name);
  document.title = `${name.replace('/', ' – ')} – Canvas`;
  history.replaceState(null, '', pageHash(name));
}

async function importHtml(files) {
  for (const file of files) {
    if (!/\.html?$/i.test(file.name)) { toast('Only HTML files can become frames'); continue; }
    const name = file.name.replace(/\.html?$/i, '').replace(/[^a-z0-9 _-]+/gi, '-').replace(/^[^a-z0-9]+/i, '') || 'frame';
    await addAndShow(`${name}.html`, await file.text()).catch(() => {});
  }
}

/* ---------- Frames ---------- */

const viewportHeight = (f) => (f.auto ? (f.w < 600 ? 844 : f.w < 1100 ? 1024 : 900) : f.h);

function place(f) {
  Object.assign(f.box.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
  if (f.iframe) f.iframe.style.height = `${f.h}px`;
}

// On a page with many frames, drawings load when they are in view and large enough to see (`later` comes from the server).
const loading = new Set();
let loadedCount = 0;
// How much picture (megapixels or megabytes) an overview may load. Frames past that load once they are larger on screen:
// too much at once keeps the browser busy moving picture data to disk, and drawing waits for that.
const PICTURES = 60, shownPictures = new Map();
function load(f) {
  if (!f.later || f.token) return f.ready;
  loading.add(f);
  loadedCount++;
  for (const [name, size] of Object.entries(f.pictures ?? {})) shownPictures.set(name, size);
  return mount(f).then(() => { f.box.classList.remove('later'); f.box.style.background = ''; loading.delete(f); draw(); });
}
// While many frames load one after the other, the lists beside the canvas follow once.
let soonTimer;
function updateSoon() { clearTimeout(soonTimer); soonTimer = setTimeout(update, 500); }
function loadNear() {
  if (loading.size >= 3 || gliding) return;
  const w = stage.clientWidth, height = stage.clientHeight, due = [], total = [...shownPictures.values()].reduce((a, b) => a + b, 0);
  for (const f of frames.values()) {
    if (!f.later || f.token) continue;
    const x = f.x * view.z + view.x, y = f.y * view.z + view.y, fw = f.w * view.z, fh = f.h * view.z;
    if (x > w * 1.25 || y > height * 1.25 || x + fw < -w * 0.25 || y + fh < -height * 0.25) continue;
    if (Math.max(fw, fh) < 90 && loadedCount > 60) continue;
    if (Math.max(fw, fh) < 500 && f.pictures) { const extra = Object.entries(f.pictures).reduce((sum, [name, size]) => sum + (shownPictures.has(name) ? 0 : size), 0); if (extra > 1 && extra + total > PICTURES) continue; }
    due.push([Math.hypot(x + fw / 2 - w / 2, y + fh / 2 - height / 2), f]);
  }
  due.sort((a, b) => a[0] - b[0]).slice(0, 3 - loading.size).forEach(([, f]) => load(f));
}

// Loads the new version behind the old one, then swaps, so edits do not flash.
function mount(f) {
  const token = (f.token = {});
  // No allow-scripts: the DOM stays identical to the file, so it can be saved back safely.
  const iframe = h('iframe', { sandbox: 'allow-same-origin', scrolling: 'no', tabIndex: -1, title: f.name });
  iframe.style.visibility = 'hidden';
  iframe.style.height = `${viewportHeight(f)}px`;
  f.ready = new Promise((resolve) => {
    iframe.addEventListener('load', () => {
      if (f.token !== token) { iframe.remove(); resolve(); return; }
      f.iframe?.remove();
      f.iframe = iframe;
      f.doc = iframe.contentDocument;
      design.mounted(f);
      if (f.design) fitDrawing(f);
      f.box.classList.toggle('clear', !!f.design && design.svgOf(f)?.style.background === 'transparent');
      f.html = serialize(f.doc);
      pinViewportUnits(f);
      measure(f);
      iframe.style.visibility = '';
      // Images that finish loading after an edit can change the height.
      f.doc.addEventListener('load', () => {
        measure(f);
        draw();
        f.doc.fonts?.ready.then(() => { if (f.iframe === iframe) { measure(f); draw(); } });
      }, true);
      f.doc.fonts?.ready.then(() => { if (f.iframe === iframe) { measure(f); draw(); } });
      selection = selection.filter((s) => s.frame !== f.name || !s.path || elementOf(s)?.localName === s.tag);
      if (f.later && !selection.some((s) => s.frame === f.name)) { draw(); updateSoon(); } else update();
      resolve();
    }, { once: true });
  });
  iframe.src = `${frameUrl(f)}?v=${f.hash}-${assetRev}`;
  f.box.append(iframe);
  return f.ready;
}

// A frame can be taller than a screen, so 100vh must mean the device height, not the frame height.
// This changes only the live style rules, never the saved HTML.
function pinViewportUnits(f) {
  const unit = viewportHeight(f) / 100;
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.style) {
        for (const prop of [...rule.style]) {
          const value = rule.style.getPropertyValue(prop);
          if (/\d[dsl]?vh\b/.test(value)) {
            const pinned = value.replace(/(\d*\.?\d+)[dsl]?vh\b/g, (_, n) => `${n * unit}px`);
            rule.style.setProperty(prop, pinned, rule.style.getPropertyPriority(prop));
          }
        }
      }
      if (rule.cssRules) visit(rule.cssRules);
    }
  };
  for (const sheet of f.doc.styleSheets) {
    try { visit(sheet.cssRules); } catch { /* stylesheet from another site */ }
  }
}

// A drawing with auto layout can set the size of its own frame.
function fitDrawing(f) {
  const size = design.sizeOf(f);
  if (size.w === Math.round(f.w) && size.h === Math.round(f.h)) return;
  Object.assign(f, size, { auto: false });
  write(() => call('PUT', '/api/layout', { boxes: { [f.name]: boxOf(f) } })).catch(() => {});
}
function measure(f) {
  if (f.auto && f.doc) {
    const min = f.version ? 1 : viewportHeight(f);
    f.iframe.style.height = `${min}px`;
    f.h = Math.max(min, f.doc.documentElement.scrollHeight);
  }
  place(f);
}

function save(f) {
  const html = f.html;
  return write(async () => {
    try {
      f.hash = (await call('PUT', '/api/frame', { name: f.name, html, base: f.hash })).hash;
    } catch (error) {
      if (error.status !== 409) throw error;
      toast(`${f.name} was changed elsewhere, so the newer version was loaded`);
      f.hash = null;
      refreshWanted = true;
    }
  });
}

let styleHash; // which styles.json the canvas has; undefined means it has to be read again
function saveStyles(styles) {
  return write(async () => {
    try {
      styleHash = (await call('PUT', '/api/styles', { styles, base: styleHash ?? null })).hash;
    } catch (error) {
      if (error.status !== 409) throw error;
      toast('The styles were changed elsewhere, so the newer ones were loaded');
      styleHash = undefined;
      refreshWanted = true;
    }
  });
}

/* ---------- History ---------- */

const undoStack = [], redoStack = [];
function record(undo, redo) {
  undoStack.push({ undo, redo });
  redoStack.length = 0;
}
let stepping = false;
async function step(from, to, action) {
  if (stepping || !from.length) return;
  stepping = true;
  await syncing;
  const entry = from.pop();
  try {
    await entry[action]();
    await syncing;
    to.push(entry);
  } catch (error) {
    toast(error.message);
  } finally {
    stepping = false;
    update();
  }
}
const undo = () => step(undoStack, redoStack, 'undo');
const redo = () => step(redoStack, undoStack, 'redo');

async function replaceHtml(name, html, expected) {
  const f = frames.get(name);
  if (!f) throw new Error(`${name} is no longer on the canvas`);
  if (expected != null && f.html !== expected) throw new Error(`${name} has changed since that step`);
  const before = f.html;
  f.html = html;
  await save(f);
  await mount(f);
  if (f.html !== before) syncSoon(isMain(f) ? before : null);
}

// Call after changing a frame's live DOM.
function commit(f) {
  const before = f.html, after = serialize(f.doc), name = f.name;
  if (before === after) return;
  f.html = after;
  record(() => replaceHtml(name, before, after), () => replaceHtml(name, after, before));
  measure(f);
  save(f);
  track(f, before);
  syncSoon(isMain(f) ? before : null);
  update();
}

// Saves a changed drawing, its size, and the drawings that changed with it, as one step.
// `boxes` has the size from before, when a drag already changed it.
// `styles` has the shared styles before and after, when they changed too.
function commitDesign(f, others = [], boxes = {}, styles) {
  const steps = [];
  for (const g of [f, ...others].filter(Boolean)) {
    const from = boxes[g.name] ?? boxOf(g), size = design.sizeOf(g), before = g.html, after = serialize(g.doc);
    if (size.w !== Math.round(g.w) || size.h !== Math.round(g.h)) Object.assign(g, size, { auto: false });
    const to = boxOf(g);
    if (before !== after || JSON.stringify(from) !== JSON.stringify(to)) steps.push({ name: g.name, before, after, from, to });
  }
  if (!steps.length && !styles) return;
  const saveBoxes = (key) => { const moved = steps.filter((s) => JSON.stringify(s.from) !== JSON.stringify(s.to)); if (moved.length) return write(() => call('PUT', '/api/layout', { boxes: Object.fromEntries(moved.map((s) => [s.name, s[key]])) })); };
  const go = async (html, box, now) => {
    if (styles && JSON.stringify(design.S.styles()) !== JSON.stringify(styles[box === 'from' ? 'to' : 'from'])) throw new Error('The styles have changed since that step');
    for (const s of steps) { const g = frames.get(s.name); if (!g) throw new Error(`${s.name} is no longer on the canvas`); if (g.html !== s[now]) throw new Error(`${s.name} has changed since that step`); }
    for (const s of steps) { const g = frames.get(s.name); Object.assign(g, s[box]); place(g); }
    saveBoxes(box);
    if (styles) { design.useStyles(styles[box]); saveStyles(styles[box]); design.settleSoon(); }
    for (const s of steps) await replaceHtml(s.name, s[html]);
  };
  record(() => go('before', 'from', 'after'), () => go('after', 'to', 'before'));
  saveBoxes('to');
  if (styles) saveStyles(styles.to);
  for (const s of steps) {
    const g = frames.get(s.name);
    g.html = s.after;
    measure(g);
    if (s.before !== s.after) { save(g); track(g, s.before); }
  }
  syncSoon();
  update();
}
// Drawings of the other pages of this file that hold components, loaded out of sight.
let allFiles = [];
const parked = new Map(); // "page/name" -> { hash, f }
const shelf = h('div', { ariaHidden: 'true', style: { position: 'fixed', left: '-20000px', top: '0', width: '1px', height: '1px', overflow: 'hidden', visibility: 'hidden' } });
document.body.append(shelf);
async function otherDesigns() {
  const file = page.split('/')[0], out = [], pages = allFiles.find((x) => x.name === file)?.pages ?? [];
  for (const own of pages) {
    const full = `${file}/${own}`;
    if (full === page) continue;
    let state;
    try { state = await call('GET', `/api/state?page=${encodeURIComponent(full)}`); } catch { continue; }
    if (state.page !== full) continue;
    await Promise.all(state.frames.filter((d) => !d.version).map(async (d) => {
      const key = `${full}/${d.name}`, old = parked.get(key);
      if (old?.hash === d.hash) { if (old.f) out.push(old.f); return; }
      old?.f?.iframe.remove();
      parked.set(key, { hash: d.hash, f: null });
      const src = `/frames/${[file, own, d.name].map(encodeURIComponent).join('/')}`, html = await fetch(src).then((x) => x.text()).catch(() => '');
      if (!html.includes('data-component')) return;
      const iframe = h('iframe', { sandbox: 'allow-same-origin', tabIndex: -1, title: d.name, style: { width: `${d.w}px`, height: `${d.h}px`, border: '0' } });
      await new Promise((resolve) => { iframe.addEventListener('load', resolve, { once: true }); iframe.src = src; shelf.append(iframe); });
      const f = { name: d.name, page: full, w: d.w, h: d.h, iframe, doc: iframe.contentDocument };
      if (!isDesignDoc(f.doc)) { iframe.remove(); return; }
      parked.set(key, { hash: d.hash, f });
      out.push(f);
    }));
  }
  return out;
}
async function showLayer(f, el) {
  const ref = refTo(f, el);
  if (frames.get(f.name) !== f) { await openPage(f.page); if (frames.has(f.name)) await load(frames.get(f.name)); }
  if (!frames.has(ref.frame)) return;
  select(ref);
  fit([areaOf(ref)]);
}

const boxOf = (f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, auto: f.auto });
function applyBoxes(boxes) {
  for (const [name, box] of Object.entries(boxes)) {
    const f = frames.get(name);
    if (!f) continue;
    const reload = f.w !== box.w || f.auto !== box.auto || (!box.auto && f.h !== box.h);
    Object.assign(f, box);
    place(f);
    if (reload) mount(f);
  }
  write(() => call('PUT', '/api/layout', { boxes }));
  update();
}
function changeBoxes(before, after) {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  record(() => applyBoxes(before), () => applyBoxes(after));
  applyBoxes(after);
}

/* ---------- Versions ---------- */

let autoVersions = localStorage.getItem('canvas-versions') !== 'off';
const versionsOf = (f) => [...frames.values()].filter((v) => v.version?.of === f.name);
const series = (f, section) => versionsOf(f).filter((v) => v.version.section === section).sort((a, b) => a.version.number - b.version.number);
const versionLabel = (v) => `${v.version.section} v${v.version.number}`;

// Versions line up in rows under their page, one row for each section.
function versionBox(f, section, height) {
  const row = series(f, section), others = [...frames.values()], gap = 100;
  const box = { x: f.x, y: f.y, w: f.w, h: Math.max(40, Math.round(height)), auto: !f.design };
  if (row.length) {
    box.x = Math.max(...row.map((v) => v.x + v.w)) + gap;
    box.y = row[0].y;
  } else box.y = Math.max(...[f, ...versionsOf(f)].map((v) => v.y + v.h)) + 260;
  const hit = () => others.find((o) => o.x < box.x + box.w && box.x < o.x + o.w && o.y < box.y + box.h && box.y < o.y + o.h);
  for (let o = hit(); o; o = hit()) { if (row.length) box.x = o.x + o.w + gap; else box.y = o.y + o.h + 260; }
  return box;
}

// Keeps what the changed section looked like before this round of edits.
async function track(f, beforeHtml, { force = false, outside, part } = {}) {
  if (f.version || ((f.design || !autoVersions) && !force)) return null; // drawings are saved as versions only on request
  const before = parse(beforeHtml);
  if (!part) {
    const from = parse(beforeHtml), to = parse(f.html), at = isMain(f) && !force ? sectionsOf(to) : [];
    forgetLinks(from);
    const linkedAt = at.map((el) => frames.has(el.getAttribute('data-part')));
    forgetLinks(to);
    part = changedPart(from, to);
    if (part && linkedAt[part.index]) return null; // the part keeps its own versions
  }
  if (!part) return null;
  const live = findSection(f.doc, part.name);
  const box = versionBox(f, part.name, part.name === PAGE || !live ? f.h : live.getBoundingClientRect().height);
  const html = serialize(isolate(before, part.index));
  try {
    const result = await write(() => call('POST', '/api/versions', { source: f.name, section: part.name, html, box, force, outside }));
    if (result.made) {
      toast(`Kept the earlier ${part.name} as v${result.number}. Your page now has v${result.number + 1}.`);
      refresh();
    }
    return result;
  } catch { return null; } // write() already showed the reason
}

// The section holding the selection, or the whole page.
function selectedPart(f) {
  if (f.design) return { name: PAGE };
  const list = sectionsOf(f.doc);
  const index = list.findIndex((s) => selectedElements().some((t) => s.contains(t.el)));
  return index < 0 ? { name: PAGE } : { name: sectionNames(list)[index], index };
}

async function saveVersion() {
  const f = frames.get(selection[0]?.frame);
  if (!f?.doc) return toast('Select a section or frame first');
  if (f.version) return toast('This is already a saved version');
  if (f.design ? !layersIn(design.svgOf(f)).length : !sectionsOf(f.doc).length) return toast('This frame is still empty');
  const part = selectedPart(f);
  const result = await track(f, f.html, { force: true, part });
  if (result?.made) toast(`Saved ${part.name} v${result.number}`);
  else if (result) toast(`Nothing has changed since ${part.name} v${result.number}`);
}

async function restoreVersion(v) {
  const f = frames.get(v.version.of);
  if (!f) return toast(`${v.version.of} is not on this page any more`);
  const { section } = v.version;
  const result = restoreInto(parse(f.html), parse(v.html), section);
  if (!result) return toast(`The page no longer has a section called ${section}`);
  const before = f.html;
  try {
    await replaceHtml(f.name, serialize(result.doc));
    const after = f.html;
    if (after === before) return toast(`The page already matches ${versionLabel(v)}`);
    record(() => replaceHtml(f.name, before, after), () => replaceHtml(f.name, after, before));
    const old = parse(before), index = section === PAGE ? undefined : sectionNames(sectionsOf(old)).indexOf(section);
    await track(f, before, { force: true, part: { name: section, index } });
    toast(result.sharedStyles ? `${versionLabel(v)} is back, but styles shared with other sections were left alone` : `${versionLabel(v)} is back on the page`);
    selection = [{ frame: f.name, path: null }];
  } catch { /* write() already showed the reason */ }
  update();
}

// What a version changed compared with the one before it. The page itself is compared with its latest version.
const notes = new Map();
function changesIn(a, b, section) {
  if (!a?.doc || !b?.doc) return [];
  const key = `${a.name}|${b.name}|${section}`, stamp = a.html + b.html;
  if (notes.get(key)?.stamp !== stamp) notes.set(key, { stamp, lines: describe(a.doc, b.doc, section) });
  return notes.get(key).lines;
}
function versionNotes(v) {
  const f = frames.get(v.version.of);
  if (!f) return [];
  const row = series(f, v.version.section), at = row.indexOf(v);
  return at === 0 ? ['First version'] : changesIn(row[at - 1], v, v.version.section);
}
// Sections of a page that have versions: [{ section, row, changes }]
function progress(f) {
  return [...new Set(versionsOf(f).map((v) => v.version.section))].map((section) => {
    const row = series(f, section);
    return { section, row, changes: changesIn(row.at(-1), f, section) };
  });
}

function versionsPanel(f) {
  const go = (v) => { select({ frame: v.name, path: null }); fit([v]); };
  const list = (lines) => h('ul', { className: 'changes' }, ...lines.slice(0, 8).map((text) => h('li', { textContent: text })), lines.length > 8 ? h('li', { textContent: `and ${lines.length - 8} more` }) : null);
  if (f.version) {
    const source = frames.get(f.version.of), at = new Date(f.version.at);
    return group(versionLabel(f),
      h('p', { className: 'hint', textContent: `Saved from ${f.version.of.replace(/\.html$/i, '')}${Number.isNaN(+at) ? '' : `, ${at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}` }),
      list(versionNotes(f)),
      h('div', { className: 'actions' }, action('Use this version', () => restoreVersion(f)), source ? action('Show current', () => go(source)) : null));
  }
  return group('Versions',
    ...progress(f).map(({ section, row, changes }) => h('div', { className: 'sub' },
      h('div', { className: 'subhead' }, h('span', { textContent: section }),
        ...row.slice(-4).map((v) => h('button', { type: 'button', className: 'chip', title: `Go to ${versionLabel(v)}`, textContent: `v${v.version.number}`, onclick: () => go(v) })),
        h('b', { className: 'chip now', title: 'What the page has now', textContent: changes.length ? `v${row.at(-1).version.number + 1}` : `= v${row.at(-1).version.number}` })),
      changes.length ? list(changes) : null)),
    f.design ? h('p', { className: 'hint', textContent: 'Save a version to keep this drawing as it is now.' }) : h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: autoVersions, dataset: { key: 'auto-versions' },
      onchange: (e) => { autoVersions = e.target.checked; localStorage.setItem('canvas-versions', autoVersions ? 'on' : 'off'); },
    }), 'Keep versions as I edit'),
    h('div', { className: 'actions' }, action('Save version (Ctrl+S)', saveVersion)));
}

/* ---------- Main page and its parts ---------- */

// Read from the frame's HTML once per change: { main, uses: [part names], section, sections }.
function facts(f) {
  if (!f.facts || f.factsFor !== f.html) {
    const doc = f.html ? parse(f.html) : null;
    f.factsFor = f.html;
    f.facts = doc && !isDesignDoc(doc) ? { main: isMainDoc(doc), uses: linked(doc).map((el) => el.getAttribute('data-part')), section: sectionOfPart(doc), sections: sectionsOf(doc) } : { main: false, uses: [], section: null, sections: [] };
  }
  return f.facts;
}
const mainFrame = () => [...frames.values()].find((f) => !f.version && facts(f).main);
const isMain = (f) => mainFrame() === f;
const baseName = (f) => f.name.replace(/\.html$/i, '');
// Headings say more than class names here: “Experience” rather than “About sec 3”.
const slotNames = (sections) => { const names = sectionNames(sections); return sections.map((el, i) => el.querySelector('h1, h2')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 28) || names[i]); };
const partLabel = (f) => (f.version ? `${versionLabel(f)} (${f.version.of.replace(/\.html$/i, '')})` : baseName(f));

// One update at a time. Undo waits for it, so the main page and its parts always step together.
let syncing = Promise.resolve(), syncTimer = null, syncDone = null, syncAt = 0, editsBefore = null, keepMain = false, caughtUp = '', syncBusy = false;
function syncSoon(before = null, delay = 120, keep = false) {
  editsBefore ??= before;
  keepMain ||= keep;
  if (!syncDone) syncing = new Promise((resolve) => { syncDone = resolve; });
  const at = Date.now() + delay;
  if (syncTimer && syncAt <= at) return;
  clearTimeout(syncTimer);
  syncAt = at;
  syncTimer = setTimeout(runSync, delay);
}
async function runSync() {
  if (drag || editing || held || syncBusy) { syncTimer = setTimeout(runSync, 200); return; }
  const before = editsBefore, keep = keepMain, done = syncDone;
  syncTimer = editsBefore = syncDone = null;
  keepMain = false;
  syncBusy = true;
  try {
    const m = mainFrame();
    if (m) {
      if (before) { // edits made on the main page go back to the part they belong to
        for (const { name, el } of editedOnMain(parse(before), parse(m.html))) {
          const f = frames.get(name), doc = f?.html && parse(f.html);
          const old = f?.html;
          if (doc && putBack(doc, el)) { await quietly(f, serialize(doc)); await track(f, old); }
        }
      }
      const doc = parse(m.html), was = serialize(doc);
      const changed = pull(doc, (name) => { const f = frames.get(name); return f?.html ? parse(f.html) : null; });
      const html = serialize(doc), old = m.html;
      if (html !== was && frames.get(m.name) === m) {
        await quietly(m, html);
        if (keep && changed.length) await track(m, old, { force: true });
      }
    }
  } catch { /* write() already showed the reason */ }
  syncBusy = false;
  done?.();
  update();
}
// Like replaceHtml, but does not start another update.
async function quietly(f, html) {
  f.html = html;
  await save(f);
  await mount(f);
}

// Applies one change to the main page, with undo. An earlier design that would be lost is kept as a version.
async function changeMain(m, change, message) {
  await syncing;
  const before = m.html, name = m.name, doc = parse(before);
  const lost = change(doc);
  const html = serialize(doc);
  if (html === serialize(parse(before))) return update();
  try {
    await replaceHtml(name, html);
    const after = m.html;
    record(() => replaceHtml(name, before, after), () => replaceHtml(name, after, before));
    if (lost) await track(m, before, { force: true, part: lost });
    if (message) toast(message);
  } catch { /* write() already showed the reason */ }
  update();
}

async function makeMain(f, on = true) {
  if (f.version) return toast('Use this version first, or duplicate it');
  const old = mainFrame();
  if (on && old && old !== f) await changeMain(old, (doc) => { setMain(doc, false); });
  await changeMain(f, (doc) => { setMain(doc, on); }, on ? `${baseName(f)} is now the main page` : `${baseName(f)} is no longer the main page`);
}

// index: a section number, or -1 for the end of the page.
function usePart(f, index) {
  const m = mainFrame();
  if (!m || !facts(f).section) return;
  const names = sectionNames(facts(m).sections);
  return changeMain(m, (doc) => {
    const old = sectionsOf(doc)[index], own = old && !old.hasAttribute('data-part') && !sameSection(old, facts(f).section);
    attach(doc, parse(f.html), f.name, index);
    return own ? { name: names[index], index } : null;
  }, index < 0 ? `${partLabel(f)} was added to the main page` : `${slotNames(facts(m).sections)[index]} on the main page now comes from ${partLabel(f)}`);
}
const dropPart = (name) => changeMain(mainFrame(), (doc) => { detach(doc, name); }, 'Unlinked. The main page keeps its current design.');

function matchParts() {
  const m = mainFrame(), { sections, uses } = facts(m);
  const taken = new Set(sections.flatMap((el, i) => (el.hasAttribute('data-part') ? [i] : [])));
  const pairs = candidates().filter((f) => !f.version && !uses.includes(f.name))
    .flatMap((f) => sections.map((el, index) => ({ f, index, score: taken.has(index) ? 0 : alike(el, facts(f).section) })))
    .filter((p) => p.score >= 1).sort((a, b) => b.score - a.score);
  const picks = [];
  for (const p of pairs) if (!picks.some((q) => q.f === p.f || q.index === p.index)) picks.push(p);
  if (!picks.length) return toast('No other frames match a section on this page');
  return changeMain(m, (doc) => {
    const list = sectionsOf(doc), lost = picks.some((p) => !sameSection(list[p.index], facts(p.f).section));
    for (const p of picks) attach(doc, parse(p.f.html), p.f.name, p.index);
    return lost ? { name: PAGE } : null;
  }, `Linked ${picks.length} ${picks.length === 1 ? 'part' : 'parts'} to the main page`);
}
const candidates = () => [...frames.values()].filter((f) => !isMain(f) && facts(f).section);
const goToFrame = (f) => { select({ frame: f.name, path: null }); fit([f]); };

// The preview follows later edits by itself, so it can open right away.
const previewUrl = (f) => `/preview.html?${new URLSearchParams({ page, frame: f.name })}`;
function previewMain() {
  const m = mainFrame(), win = m && window.open(previewUrl(m), '_blank');
  if (win) win.opener = null; else if (m && !window.canvasDesktop) toast('The browser blocked the preview tab. Allow pop-ups for this page.');
}

const select1 = (label, key, value, options, onpick) => h('select', {
  ariaLabel: label, title: label, dataset: { key }, onchange: (e) => onpick(e.target.value),
}, ...options.map(([v, text]) => h('option', { value: v, textContent: text, selected: v === value })));

function mainPanel(f) {
  if (f.design) return null;
  const m = mainFrame();
  if (m === f) {
    const { sections } = facts(f), names = slotNames(sections), parts = candidates();
    const rows = sections.map((el, i) => {
      const now = el.getAttribute('data-part') ?? '';
      const sorted = parts.map((p) => ({ p, score: alike(el, facts(p).section) })).sort((a, b) => b.score - a.score).map(({ p }) => [p.name, partLabel(p)]);
      if (now && !parts.some((p) => p.name === now)) sorted.unshift([now, `${now.replace(/\.html$/i, '')} (missing)`]);
      const pick = select1(`${names[i]} comes from`, `slot-${i}`, now, [['', 'This page'], ...sorted], (name) => (name ? usePart(frames.get(name), i) : dropPart(now)));
      if (now) pick.classList.add('linked');
      return h('div', { className: 'slot' }, h('span', { textContent: names[i], title: names[i] }), pick);
    });
    const spare = parts.filter((p) => !facts(f).uses.includes(p.name));
    return group('Main page',
      h('p', { className: 'hint', textContent: sections.length ? 'Choose the frame each section comes from. Linked sections follow every edit.' : 'Add a part to start building this page.' }),
      ...rows,
      spare.length ? h('div', { className: 'slot' }, h('span', { textContent: 'Add' }), select1('Add a part at the end', 'slot-add', '', [['', 'Choose a part'], ...spare.map((p) => [p.name, partLabel(p)])], (name) => name && usePart(frames.get(name), -1))) : null,
      h('div', { className: 'actions' }, action('Preview', previewMain), sections.length && spare.some((p) => !p.version) ? action('Link matching parts', matchParts) : null, action('Stop using as main', () => makeMain(f, false))));
  }
  const make = f.version ? null : action('Make this the main page', () => makeMain(f));
  if (!m) return make && group('Main page', h('p', { className: 'hint', textContent: 'Mark the full page as main, then link section frames to it.' }), h('div', { className: 'actions' }, make));
  const { section } = facts(f);
  if (!section) return make && group('Main page', h('p', { className: 'hint', textContent: `${baseName(m)} is the main page. Only frames with a single section can be linked to it.` }), h('div', { className: 'actions' }, make));
  const { sections, uses } = facts(m), names = slotNames(sections), used = uses.includes(f.name);
  const at = sections.findIndex((el) => el.getAttribute('data-part') === f.name);
  const best = bestPlace(sections, section), guess = used ? at : best.score >= 1 ? best.index : -1;
  return group('Main page',
    h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: used, dataset: { key: 'use-part' }, onchange: (e) => (e.target.checked ? usePart(f, guess) : dropPart(f.name)),
    }), `Use in ${baseName(m)}`),
    h('div', { className: 'slot' }, h('span', { textContent: 'Place' }), select1('Place on the main page', 'part-place', String(guess), [...names.map((n, i) => [String(i), n]), ['-1', 'End of page']], (v) => usePart(f, Number(v)))),
    h('div', { className: 'actions' }, action('Preview main page', previewMain), action('Show main page', () => goToFrame(m))));
}

/* ---------- Creating and removing frames ---------- */

const blank = (title, w) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="canvas" content="width=${w}">
  <title>${title}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; padding: 32px; font: 16px/1.5 system-ui, sans-serif; color: #1b1d1f; background: #fff; }
  </style>
</head>
<body>
</body>
</html>
`;

function freeSpot(w) {
  const all = [...frames.values()].filter((f) => !f.version);
  if (!all.length) return { x: 0, y: 0 };
  return { x: Math.max(...all.map((f) => f.x + f.w)) + 120, y: Math.min(...all.map((f) => f.y)) };
}

const addFrame = async (name, html, box) => (await addFrames([{ name, html, box }]))[0];
async function addFrames(list) { // one step to undo, however many there are
  const post = async ({ name, html, box }) => (await write(() => call('POST', '/api/frames', { name, html, box }))).name;
  const made = [], current = [];
  try { for (const one of list) current.push(await post(one)); } finally {
    made.push(...current);
    if (made.length) {
      record(
        async () => { for (const name of current) await write(() => call('POST', '/api/delete', { name })); refresh(); },
        async () => { for (const [i, name] of made.entries()) current[i] = await post({ ...list[i], name }); refresh(); },
      );
    }
  }
  // Another reload may already be running, so wait until the new frames have really arrived.
  await refresh();
  for (let i = 0; i < 40 && !made.every((name) => frames.has(name)); i++) { await new Promise((resolve) => setTimeout(resolve, 50)); await refresh(); }
  const here = made.filter((name) => frames.has(name));
  if (here.length) selection = here.map((name) => ({ frame: name, path: null }));
  update();
  return made;
}

const newDesign = (w, height, content) => blankDesign('Design', w, height, content);
async function addAndShow(name, html, box) {
  const made = await addFrame(name, html, box);
  const f = frames.get(made);
  if (f) { await load(f); fit([f]); }
}

async function removeFrames(names) {
  await Promise.all(names.map((name) => load(frames.get(name))));
  const saved = names.map((name) => ({ name, html: frames.get(name).html, box: boxOf(frames.get(name)) }));
  const remove = async () => {
    for (const { name } of saved) await write(() => call('POST', '/api/delete', { name }));
    refresh();
  };
  const restore = async () => {
    for (const s of saved) await write(() => call('POST', '/api/frames', s));
    refresh();
  };
  selection = [];
  await remove();
  record(restore, remove);
  update();
}

/* ---------- Selection ---------- */

function pathOf(el) {
  const path = [];
  for (let node = el; node.parentElement; node = node.parentElement) {
    path.unshift([...node.parentElement.children].indexOf(node));
  }
  return path;
}
function elementOf(s) {
  if (!s?.path) return null;
  let el = frames.get(s.frame)?.doc?.documentElement;
  for (const index of s.path) el = el?.children[index];
  return el ?? null;
}
const refTo = (f, el) => (
  !el || el === f.doc.body || el === f.doc.documentElement
    ? { frame: f.name, path: null }
    : { frame: f.name, path: pathOf(el), tag: el.localName }
);
const same = (a, b) => !!a && !!b && a.frame === b.frame && String(a.path) === String(b.path) && !a.path === !b.path;
const selectedFrames = () => selection.filter((s) => !s.path).map((s) => frames.get(s.frame)).filter(Boolean);
const selectedElements = () => selection.map((s) => ({ f: frames.get(s.frame), el: elementOf(s) })).filter((s) => s.el);

function select(ref, add = false) {
  if (add && ref) {
    const without = selection.filter((s) => !same(s, ref));
    selection = without.length < selection.length ? without : [...selection, ref];
  } else {
    selection = ref ? [ref] : [];
  }
  if (ref?.path) for (let i = 0; i <= ref.path.length; i++) opened.add(`${ref.frame}:${ref.path.slice(0, i)}`);
  update();
}

function selectorOf(el) {
  const parts = [];
  for (let node = el; node && node.localName !== 'html'; node = node.parentElement) {
    if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    const twins = node.parentElement ? [...node.parentElement.children].filter((c) => c.localName === node.localName) : [];
    parts.unshift(twins.length > 1 ? `${node.localName}:nth-of-type(${twins.indexOf(node) + 1})` : node.localName);
  }
  return parts.join(' > ');
}

// Claude reads this file to learn what "this" refers to.
let lastShared = '', shareTimer;
// With several tabs open, Claude sees the one in view.
document.addEventListener('visibilitychange', () => { if (!document.hidden && page) { lastShared = ''; shareSelection(); } });
let showClaude = localStorage.getItem('canvas-claude') !== 'off'; // whether Claude may see what is selected
function shareSelection() {
  clearTimeout(shareTimer);
  shareTimer = setTimeout(() => {
    const items = (showClaude ? selection : []).filter((s) => frames.has(s.frame)).map((s) => {
      const el = elementOf(s);
      const file = `frames/${page}/${s.frame}`;
      const { version, design: drawing } = frames.get(s.frame), type = drawing ? 'design' : 'web';
      const saved = version && { version: { of: version.of, section: version.section, number: version.number } };
      if (!el) return { file, kind: 'frame', type, ...saved };
      return {
        file, kind: drawing ? 'layer' : 'element', type, ...(drawing && isLayer(el) ? { name: nameOf(el), ...design.about(el) } : {}), ...saved, selector: selectorOf(el),
        text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 200),
        html: el.outerHTML.slice(0, 3000),
      };
    });
    if (!page) return;
    const json = JSON.stringify([page, items]);
    if (json === lastShared) return;
    lastShared = json;
    call('PUT', '/api/selection', { selected: items }).catch(() => { lastShared = ''; });
  }, 150);
}

/* ---------- View ---------- */

const toWorld = (p) => ({ x: (p.x - view.x) / view.z, y: (p.y - view.y) / view.z });
const pointer = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

function zoomAt(p, z) {
  z = Math.min(32, Math.max(0.03, z));
  const w = toWorld(p);
  view = { z, x: p.x - w.x * z, y: p.y - w.y * z };
  draw();
}
const zoomCenter = (factor) => zoomAt({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 }, view.z * factor);

function fit(list) {
  if (!list.length) return;
  const x1 = Math.min(...list.map((f) => f.x)), y1 = Math.min(...list.map((f) => f.y));
  const x2 = Math.max(...list.map((f) => f.x + f.w)), y2 = Math.max(...list.map((f) => f.y + f.h));
  const top = 44, bottom = 72, side = 40;
  const width = stage.clientWidth - side * 2, height = stage.clientHeight - top - bottom;
  const z = Math.min(1, Math.max(0.03, Math.min(width / (x2 - x1), height / (y2 - y1))));
  view = {
    z,
    x: side + (width - (x2 - x1) * z) / 2 - x1 * z,
    y: top + (height - (y2 - y1) * z) / 2 - y1 * z,
  };
  draw();
}

// Pans just enough to bring something on screen.
function reveal(ref) {
  const r = screenRect(ref);
  if (!r) return;
  const nudge = (start, size, room) => (start + Math.min(size, 60) > room ? room - Math.min(size, room) - start : start + size < 60 ? -start : 0);
  const side = 24, bottom = 80;
  view = { ...view, x: view.x + nudge(r.left - side, r.width, stage.clientWidth - side * 2), y: view.y + nudge(r.top - side, r.height, stage.clientHeight - side - bottom) };
  draw();
}

function togglePanels() {
  const before = stage.getBoundingClientRect().left;
  const solo = document.body.classList.toggle('solo');
  $('panels').setAttribute('aria-pressed', solo);
  view = { ...view, x: view.x + before - stage.getBoundingClientRect().left }; // keep the frames still
  draw();
}
// All shortcuts, in a window of their own.
const SHORTCUTS = {
  Select: [['Click', 'Select an element'], ['Shift+click', 'Select several'], ['Esc', 'Select the parent'], ['Enter', 'Edit text or points'], ['Double-click', 'Edit text'], ['Right-click', 'More actions']],
  Create: [['F', 'Web frame'], ['D', 'Design frame'], ['R', 'Rectangle'], ['O', 'Ellipse'], ['L', 'Line'], ['P', 'Pen'], ['Shift+P', 'Pencil'], ['T', 'Text']],
  Arrange: [['Drag', 'Move an element'], ['Drag from an empty spot', 'Select everything in the area'], ['Shift+drag', 'Add the area to the selection'], ['Space+drag', 'Move around the canvas'], ['Alt+drag', 'Duplicate'], ['Ctrl+drag', 'Drop inside another'], ['Arrows', 'Move or reorder'], ['Ctrl+D', 'Duplicate'], ['Shift+A', 'Auto layout'], ['Ctrl+G', 'Group layers'], ['Ctrl+Alt+G', 'Frame selection'], ['K', 'Scale (Design frames)']],
  Text: [['Ctrl+B', 'Bold'], ['Ctrl+I', 'Italic'], ['Ctrl+U', 'Underline'], ['Ctrl+Shift+X', 'Strikethrough'], ['Ctrl+Shift+>', 'Larger'], ['Ctrl+Shift+<', 'Smaller'], ['Ctrl+Alt+L / T / R', 'Align left, center, right'], ['Ctrl+Enter', 'Finish editing']],
  Components: [['Ctrl+Alt+K', 'Create component'], ['Shift+I', 'Insert component']],
  View: [['Scroll', 'Pan'], ['Ctrl+scroll', 'Zoom'], ['Shift+1', 'Fit everything'], ['Shift+2', 'Zoom to selection'], ['Ctrl+\\', 'Hide panels'], ['?', 'Show shortcuts']],
  Save: [['Ctrl+S', 'Save a version'], ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'], ['Ctrl+C', 'Copy HTML'], ['Ctrl+Shift+C', 'Copy for Figma'], ['Ctrl+V', 'Paste HTML, SVG, pictures, text or Figma frames'], ['Ctrl+L', 'Copy link to selection']],
};
const helpBox = h('dialog', { id: 'shortcuts', ariaLabel: 'Keyboard shortcuts' },
  h('header', {}, h('h2', { textContent: 'Keyboard shortcuts' }), h('button', { type: 'button', className: 'ib', textContent: '✕', title: 'Close (Esc)', ariaLabel: 'Close', onclick: () => helpBox.close() })),
  h('div', { className: 'columns' }, ...Object.entries(SHORTCUTS).map(([title, keys]) => h('section', {}, h('h3', { textContent: title }),
    h('dl', { className: 'keys' }, ...keys.flatMap(([k, v]) => [h('dt', { textContent: v }), h('dd', {}, h('kbd', { textContent: k }))]))))));
document.body.append(helpBox);
helpBox.addEventListener('keydown', (e) => e.stopPropagation()); // the canvas shortcuts wait
helpBox.addEventListener('click', (e) => { if (e.target === helpBox) helpBox.close(); });

async function toggleFullScreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  document.documentElement.requestFullscreen().catch(() => {});
  // Some embedded browsers ignore the request without an error.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  if (!document.fullscreenElement) toast('Full screen is not available here. Open localhost:4400 in your own browser.');
}

function hitTest(p) {
  const w = toWorld(p);
  for (const f of [...frames.values()].reverse()) {
    if (w.x < f.x || w.y < f.y || w.x >= f.x + f.w || w.y >= f.y + f.h) continue;
    return f.doc ? refTo(f, f.doc.elementFromPoint(w.x - f.x, w.y - f.y)) : { frame: f.name, path: null };
  }
  return null;
}

function screenRect(s) {
  const f = frames.get(s.frame);
  if (!f) return null;
  let r = { left: 0, top: 0, width: f.w, height: f.h };
  if (s.path) {
    const el = elementOf(s);
    if (!el) return null;
    r = el.getBoundingClientRect();
  }
  return screenBox(f, r);
}
function screenBox(f, r) {
  return {
    left: view.x + (f.x + r.left) * view.z, top: view.y + (f.y + r.top) * view.z,
    width: r.width * view.z, height: r.height * view.z,
  };
}
const px = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, `${v}px`]));

let drawQueued = false;
// #world holds the frames at `painted` size, and #glide moves that finished picture, so the browser does not paint
// every frame again on each step. They are painted at the new zoom when it stops, or has changed a lot.
// No will-change here: zoomed out, the browser would then prepare the whole page at full size.
let glideTimer, painted = 0, glided = '', gliding = false;
function glide() {
  const paint = () => { if (painted !== view.z) { painted = view.z; world.style.transform = `scale(${painted})`; world.style.setProperty('--z', painted); } };
  const to = () => `translate(${view.x}px, ${view.y}px) scale(${view.z / painted})`;
  if (!painted || view.z / painted > 2 || view.z / painted < 0.6) paint();
  if (glided === to()) return;
  $('glide').style.transform = glided = to();
  clearTimeout(glideTimer);
  gliding = true;
  glideTimer = setTimeout(() => { gliding = false; draw(); paint(); $('glide').style.transform = glided = to(); }, 180);
}

function draw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    glide();
    stage.style.backgroundPosition = `${view.x % 24}px ${view.y % 24}px`; // the dots move along
    $('zoom-fit').textContent = `${Math.round(view.z * 100)}%`;
    aim();
    loadNear();
    const nodes = [], wide = stage.clientWidth, tall = stage.clientHeight;
    for (const f of frames.values()) {
      const r = screenRect({ frame: f.name });
      const far = r.left > wide * 2 || r.top > tall * 2 || r.left + r.width < -wide || r.top + r.height < -tall;
      if (!gliding && far !== !!f.far) { f.far = far; f.box.style.visibility = far ? 'hidden' : ''; }
      if (r.left > wide || r.top - 22 > tall || r.left + Math.max(r.width, 40) < 0 || r.top + r.height + 120 < 0) continue;
      if (frames.size > 40 && Math.max(r.width, r.height) < 40 && hover?.frame !== f.name && !selection.some((s) => s.frame === f.name)) continue; // too small to read a name
      const on = selection.some((s) => s.frame === f.name);
      nodes.push(h('div', {
        className: `label${on ? ' on' : ''}`, dataset: { frame: f.name }, 
        style: { left: `${r.left}px`, top: `${r.top - 22}px`, maxWidth: `${Math.max(r.width, 40)}px` },
      }, f.mark ? h('span', { className: f.mark === 'Main' ? 'mark' : 'mark used', textContent: f.mark, title: f.mark === 'Main' ? 'The main page' : 'Used in the main page' }) : null,
      f.version ? versionLabel(f) : [f.name.replace(/\.html$/i, ''), f.status].filter(Boolean).join('  ·  ')));
      if (f.version && f.notes?.length && r.width > 240) {
        nodes.push(h('div', { className: 'notes', style: { left: `${r.left}px`, top: `${r.top + r.height + (on ? 28 : 6)}px`, width: `${r.width}px` } },
          ...f.notes.slice(0, 3).map((text) => h('div', { textContent: text })), f.notes.length > 3 ? h('div', { textContent: `+${f.notes.length - 3} more` }) : null));
      }
    }
    if (drag?.kind === 'area' && drag.box) nodes.push(h('div', { className: 'box draw', style: px(drag.box) }));
    if (!editing) nodes.push(...design.overlay(drag ? null : hover), ...loose.overlay());
    if (hover && !drag && !editing && !selection.some((s) => same(s, hover)) && !(hover.path && isDesign(hover.frame))) {
      const r = screenRect(hover);
      if (r) nodes.push(h('div', { className: 'box', style: px(r) }));
    }
    for (const s of selection) {
      if (s.path && isDesign(s.frame)) continue; // drawn by the design editor
      const r = screenRect(s);
      if (!r) continue;
      nodes.push(h('div', { className: 'box sel', style: px(r) }));
      const el = elementOf(s), f = frames.get(s.frame);
      if (!editing && drag?.kind !== 'element') {
        const w = el ? sizeOf(el, 'width') : f.w, height = el ? sizeOf(el, 'height') : f.h;
        nodes.push(h('div', { className: 'tag', textContent: `${w} × ${height}`, style: { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height + 6}px` } }));
      }
      if (selection.length === 1 && !editing && drag?.kind !== 'element') {
        const mid = { x: r.left + r.width, y: r.top + r.height };
        nodes.push(
          h('div', { className: 'handle', dataset: { dir: 'e' }, style: { left: `${mid.x}px`, top: `${r.top + r.height / 2}px` } }),
          h('div', { className: 'handle', dataset: { dir: 's' }, style: { left: `${r.left + r.width / 2}px`, top: `${mid.y}px` } }),
          h('div', { className: 'handle', dataset: { dir: 'se' }, style: { left: `${mid.x}px`, top: `${mid.y}px` } }),
        );
      }
    }
    if (dropLine) nodes.push(h('div', { className: dropLine.inside ? 'drop inside' : 'drop', style: px(screenBox(dropLine.f, dropLine.rect)) }));
    for (const box of [drawBox ?? []].flat()) nodes.push(h('div', { className: 'box draw', style: px(box) }));
    overlay.replaceChildren(...nodes);
  });
}

// Shapes drawn in a Web frame or on the empty canvas.
const loose = setupLoose({
  frames, view: () => view, tool: () => tool, setTool, draw,
  placed: (f, el) => { commit(f); select(refTo(f, el)); },
  newDrawing: async (name, html, box, kind) => {
    const f = frames.get(await addFrame(name, html, box));
    if (!f) return;
    await load(f);
    const [el] = layersIn(design.svgOf(f));
    if (kind === 'pencil' || !el) return;
    select(refTo(f, el));
    if (kind === 'text') design.editText(f, el);
  },
});

/* ---------- Cursor ---------- */

const cursor = setupCursor(stage);
const EDGE = { e: 0, s: 90, se: 45 };
let over = null;         // 'chrome' for the toolbar and labels, or the edge of a handle
let designCursor = null; // what the design editor asks for
function aim() {
  cursor.set(editing ? { kind: 'arrow' } : (drag ? cursorOfDrag(drag) : over === 'chrome' ? { kind: 'arrow' } : null) ?? cursorAtRest());
}
function cursorAtRest() {
  if (spaceHeld || tool === 'hand') return { kind: 'hand' };
  if (over in EDGE) return { kind: 'resize', angle: EDGE[over] };
  if (designCursor) return designCursor;
  return { kind: { select: 'arrow', scale: 'arrow', pen: 'pen', pencil: 'pencil', text: 'text' }[tool] ?? 'cross' };
}
function cursorOfDrag(d) {
  if (d.copy) return { kind: 'copy' };
  if (d.kind === 'pan') return spaceHeld || tool === 'hand' || d.moved ? { kind: 'fist' } : { kind: 'arrow' };
  if (d.kind === 'size' || d.kind === 'resize') return { kind: 'resize', angle: EDGE[d.dir] };
  if (d.spin && d.moved) return { kind: 'rotate', angle: (designCursor?.angle ?? 0) + d.spin.by, follow: true };
  if (d.moved && (d.copies || d.kind === 'move' || d.kind === 'element')) return { kind: 'move' };
  return null;
}

// Panels rebuild after the current event, so moving between fields with Tab keeps working.
let panelTimer;
function update() {
  draw();
  for (const s of selection) { const f = frames.get(s.frame); if (f?.later && !f.token) load(f).then(update); }
  shareSelection();
  $('undo').disabled = !undoStack.length;
  $('redo').disabled = !redoStack.length;
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => {
    const key = right.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const treeKey = tree.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const m = mainFrame(), uses = m ? facts(m).uses : [];
    $('preview').hidden = !m;
    for (const f of frames.values()) {
      f.mark = f === m ? 'Main' : uses.includes(f.name) ? 'In main' : '';
      f.notes = f.version ? versionNotes(f) : null;
      f.status = f.version ? '' : progress(f).filter((p) => p.changes.length).map((p) => `${p.section} v${p.row.at(-1).version.number + 1}`).join(', ');
    }
    draw();
    renderTree();
    renderPanel();
    if (key) right.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    if (treeKey) tree.querySelector(`[data-key="${CSS.escape(treeKey)}"]`)?.focus({ preventScroll: true });
  }, 0);
}

const isDesign = (name) => !!frames.get(name)?.design;
let lastShape = 'rect';
function setTool(next) {
  if (next !== 'pen') { tool = next; loose.stop(); }
  tool = next;
  hover = null;
  if (SHAPES.some(([kind]) => kind === tool)) {
    lastShape = tool;
    const [, label, keys] = SHAPES.find(([kind]) => kind === tool);
    Object.assign($('shape'), { title: `${label} (${keys})`, ariaLabel: label });
    $('shape').dataset.tool = tool;
    $('shape').replaceChildren(icon(tool));
  }
  designCursor = null;
  for (const button of document.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', button.dataset.tool === tool);
  draw();
}

const SHAPES = [['rect', 'Rectangle', 'R'], ['line', 'Line', 'L'], ['arrow', 'Arrow', 'Shift+L'], ['ellipse', 'Ellipse', 'O'], ['polygon', 'Polygon', ''], ['star', 'Star', '']];

/* ---------- Design frames ---------- */

let renamingLayer = null;
const design = setupDesign({
  frames, selection: () => selection, view: () => view, tool: () => tool, setTool, toWorld, elementOf, refTo, update, draw, toast, commitDesign, otherDesigns, showLayer,
  hold: () => { held = true; }, release: () => { held = false; if (refreshWanted) refresh(); },
  idle: () => !drag && !editing && !held && !syncBusy && !stepping && !design.editing() && !loose.isDrawing(),
  reread: (f) => { fitDrawing(f); f.html = serialize(f.doc); measure(f); update(); },
  saveQuiet: (list) => { for (const f of list) { fitDrawing(f); const html = serialize(f.doc); if (html === f.html) continue; f.html = html; measure(f); save(f); } update(); },
  setSelection: (refs) => { selection = refs; },
  select: (refs) => { select(refs[0] ?? null); selection = refs; for (const s of refs) if (s.path) for (let i = 0; i < s.path.length; i++) opened.add(`${s.frame}:${s.path.slice(0, i)}`); update(); },
  cursor: (value) => { designCursor = value; },
  rename: () => { renamingLayer = selection[0]; update(); },
  beginEdit: (f, field, finish, restyle) => {
    const onKey = (e) => {
      e.stopPropagation();
      if (editKey(e, restyle)) return;
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); stopEditing(); }
    };
    field.addEventListener('keydown', onKey);
    field.addEventListener('blur', stopEditing);
    editing = { f, el: field, finish, end: () => { field.removeEventListener('keydown', onKey); field.removeEventListener('blur', stopEditing); } };
    stage.classList.add('editing');
    f.iframe.contentWindow.focus();
    field.focus({ preventScroll: true });
    f.doc.defaultView.getSelection().selectAllChildren(field);
    draw();
  },
});

/* ---------- Layers ---------- */

const SKIP = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript']);

function layerIcon(f, el) {
  const style = f.doc.defaultView.getComputedStyle(el);
  if (/grid/.test(style.display)) return 'grid';
  if (/flex/.test(style.display)) return style.flexDirection.startsWith('row') ? 'row' : 'column';
  return el.children.length ? 'box' : 'rect';
}

const LAYER_ICONS = { rect: 'rect', ellipse: 'ellipse', arc: 'ellipse', polygon: 'polygon', star: 'star', vector: 'vector', text: 'text', image: 'image', group: 'group', mask: 'mask', frame: 'frame', component: 'component', instance: 'instance', set: 'set' };
const layerIconOf = (el) => (kindOf(el) === 'frame' && layoutOf(el) ? (el.hasAttribute('data-wrap') ? 'wrap' : layoutOf(el)) : booleanOf(el) ?? LAYER_ICONS[kindOf(el)] ?? 'group');
let draggedLayer = null;
// A row in the list for one layer of a Design frame: rename, reorder, hide and lock.
function dressLayer(row, f, el) {
  const pick = row.querySelector('.pick'), ref = refTo(f, el);
  pick.ondblclick = () => { renamingLayer = ref; update(); };
  if (same(renamingLayer, ref)) {
    const done = (save) => {
      if (!renamingLayer) return;
      renamingLayer = null;
      if (save && input.value.trim() && input.value.trim() !== nameOf(el)) { el.setAttribute('data-name', input.value.trim()); commit(f); }
      update();
    };
    const input = h('input', { type: 'text', value: nameOf(el), ariaLabel: 'Layer name', dataset: { key: 'layer-name' }, onblur: () => done(true), onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); } });
    pick.replaceWith(h('span', { className: 'pick' }, icon(layerIconOf(el)), input));
    setTimeout(() => { if (input.isConnected && document.activeElement !== input) { input.focus(); input.select(); } }, 0);
    return;
  }
  const hidden = isHidden(el), locked = isLocked(el), flip = (attr, value, on) => () => { on ? el.removeAttribute(attr) : el.setAttribute(attr, value); design.finish(f, design.selected()?.els ?? []); };
  if (hidden) row.classList.add('dim');
  if (isComponent(el) || isInstance(el) || isSet(el) || hostOf(el)) row.classList.add('comp');
  row.append(h('span', { className: `flags${hidden || locked ? ' keep' : ''}` }, iconButton(locked ? 'lock' : 'unlock', locked ? 'Unlock layer' : 'Lock layer', flip('data-locked', '', locked)), iconButton(hidden ? 'eyeoff' : 'eye', hidden ? 'Show layer' : 'Hide layer', flip('display', 'none', hidden))));
  const spot = (e) => { const r = row.getBoundingClientRect(), k = (e.clientY - r.top) / r.height; return isGroup(el) && k > 0.3 && k < 0.7 ? 'inside' : k < 0.5 ? 'before' : 'after'; };
  row.draggable = true;
  row.ondragstart = (e) => { draggedLayer = { f, el }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', nameOf(el)); };
  row.ondragend = () => { draggedLayer = null; };
  row.ondragover = (e) => { if (draggedLayer?.f !== f || draggedLayer.el.contains(el)) return; e.preventDefault(); row.dataset.drop = spot(e); };
  row.ondragleave = () => { delete row.dataset.drop; };
  row.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); delete row.dataset.drop; const d = draggedLayer; draggedLayer = null; if (d) design.reorder(f, d.el, el, spot(e)); };
}

function renderTree() {
  if (renamingLayer && tree.querySelector('input:focus')) return; // typing a layer name
  const rows = [];
  const visitLayers = (f, parent, depth) => {
    for (const el of layoutOf(parent) ? layersIn(parent) : layersIn(parent).reverse()) { // the front layer comes first; in auto layout the list follows the layout
      const ref = refTo(f, el), kids = isGroup(el), at = rows.length;
      const open = row(ref, layerIconOf(el), nameOf(el), depth, kids, `${f.name}:${ref.path}`, false);
      dressLayer(rows[at], f, el);
      if (kids && open) visitLayers(f, el, depth + 1);
    }
  };
  const row = (ref, kind, label, depth, hasChildren, key, hidden) => {
    const open = opened.has(key);
    const toggle = () => { open ? opened.delete(key) : opened.add(key); update(); };
    rows.push(h('div', {
      className: `row${ref.path ? '' : ' frame'}${hidden ? ' dim' : ''}${selection.some((s) => same(s, ref)) ? ' on' : ''}`,
      style: { paddingLeft: `${6 + depth * 12}px` },
      onpointerenter: () => { hover = ref; draw(); }, onpointerleave: () => { hover = null; draw(); },
      oncontextmenu: (e) => openContextMenu(e, ref),
    },
    h('button', { className: 'twist', onclick: toggle, tabIndex: hasChildren ? 0 : -1, ariaLabel: open ? 'Collapse' : 'Expand', ariaExpanded: hasChildren ? String(open) : undefined }, hasChildren ? icon('down') : null),
    h('button', {
      className: 'pick', dataset: { key },
      onclick: (e) => select(ref, e.shiftKey),
      ondblclick: () => fit([frames.get(ref.frame)]),
    }, icon(kind), h('span', { textContent: label }))));
    return open;
  };
  const visit = (f, el, depth) => {
    for (const child of el.children) {
      if (SKIP.has(child.localName)) continue;
      const kids = child.localName !== 'svg' && [...child.children].some((c) => !SKIP.has(c.localName));
      const text = child.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
      const own = hasOwnText(child);
      const kind = child.localName === 'img' || child.localName === 'svg' ? 'image' : child.localName === 'a' ? 'link' : own ? 'text' : layerIcon(f, child);
      const name = (own && text) || child.getAttribute('alt') || child.id || child.classList[0] || child.localName;
      const hidden = f.doc.defaultView.getComputedStyle(child).visibility === 'hidden';
      const ref = refTo(f, child);
      if (row(ref, kind, name, depth, kids, `${f.name}:${ref.path}`, hidden) && kids) visit(f, child, depth + 1);
    }
  };
  const pagesFirst = [...frames.values()].filter((f) => !frames.has(f.version?.of))
    .flatMap((f) => [f, ...versionsOf(f).sort((a, b) => a.version.section.localeCompare(b.version.section) || a.version.number - b.version.number)]);
  for (const f of pagesFirst) {
    const nested = frames.has(f.version?.of) ? 1 : 0, at = rows.length;
    const open = row({ frame: f.name, path: null }, f.version ? 'copy' : f.design ? 'design' : 'frame', f.version ? versionLabel(f) : f.name.replace(/\.html$/i, ''), nested, f.design ? layersIn(design.svgOf(f)).length > 0 : !!f.doc?.body?.children.length, `${f.name}:`);
    if (f.mark === 'Main') rows[at].append(h('span', { className: 'mark', textContent: 'Main' }));
    if (open && f.design) visitLayers(f, design.svgOf(f), nested + 1);
    else if (open && f.doc?.body) visit(f, f.doc.body, nested + 1);
  }
  const top = tree.parentElement.scrollTop;
  tree.replaceChildren(...rows);
  tree.parentElement.scrollTop = top;
}

/* ---------- Properties ---------- */

const group = (title, ...children) => h('section', { className: 'group' }, title ? h('div', { className: 'head' }, h('h2', { textContent: title })) : null, ...children);
const action = (label, onclick) => h('button', { type: 'button', textContent: label, onclick });

const ctx = {
  commit, measure, draw, update, toast, refTo, copyText, copyForFigma, showLayer,
  setSelection: (refs) => { selection = refs; }, tool: () => tool,
  wrap: (auto) => wrapSelected(auto),
  isContainer: (el) => CONTAINERS.has(el.localName),
  hold: () => { held = true; },
  release: () => { held = false; if (refreshWanted) refresh(); },
};

function codeBox(value, apply) {
  const area = h('textarea', {
    className: 'code', rows: 24, value, spellcheck: false, dataset: { key: 'code' }, ariaLabel: 'HTML',
    onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(area.value); } },
  });
  return group(null, area, h('div', { className: 'actions' }, action('Apply HTML', () => apply(area.value))));
}

function frameSection(f) {
  const number = (label, key) => h('div', { className: 'num' }, h('span', { className: 'still', textContent: label }), h('input', {
    type: 'text', inputMode: 'numeric', value: Math.round(f[key]), ariaLabel: `Frame ${label}`, dataset: { key: `box-${key}` },
    onfocus: (e) => e.target.select(),
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onchange: (e) => {
      const value = Math.round(Number(e.target.value));
      if (!Number.isFinite(value) || e.target.value.trim() === '' || ((key === 'w' || key === 'h') && value < 40)) return update();
      const before = boxOf(f), after = { ...before, [key]: value };
      if (f.design && (key === 'w' || key === 'h')) { design.frameDrag(f)(after.w, after.h); return design.store(f, [], null, { [f.name]: before }); }
      if (key === 'h') after.auto = false;
      changeBoxes({ [f.name]: before }, { [f.name]: after });
    },
  }));
  return group('Frame',
    h('input', {
      type: 'text', value: f.name.replace(/\.html$/i, ''), dataset: { key: 'name' }, ariaLabel: 'Frame name', title: 'Frame name', spellcheck: false,
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      onchange: async (e) => {
        try {
          const { name } = await write(() => call('POST', '/api/rename', { from: f.name, to: `${e.target.value.trim()}.html` }));
          undoStack.length = redoStack.length = 0; // earlier steps refer to the old name
          selection = [{ frame: name, path: null }];
          await refresh();
        } catch { /* write() already showed the reason */ }
        update();
      },
    }),
    h('div', { className: 'two' }, number('X', 'x'), number('Y', 'y')),
    h('div', { className: 'two' }, number('W', 'w'), number('H', 'h')),
    f.design ? null : h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: f.auto, dataset: { key: 'auto' },
      onchange: (e) => { const before = boxOf(f); changeBoxes({ [f.name]: before }, { [f.name]: { ...before, auto: e.target.checked } }); },
    }), 'Height follows content'),
    h('div', { className: 'actions' }, h('a', { href: previewUrl(f), target: '_blank', rel: 'noopener', textContent: 'Preview' })));
}

async function applySource(f, html) {
  const before = f.html, name = f.name;
  try {
    await replaceHtml(name, html);
    const after = f.html;
    if (after !== before) {
      record(() => replaceHtml(name, before, after), () => replaceHtml(name, after, before));
      track(f, before);
    }
  } catch { /* write() already showed the reason */ }
  update();
}

function applyElementHtml(f, el, html) {
  const holder = f.doc.createElement('template');
  holder.innerHTML = html.trim();
  const first = holder.content.firstElementChild;
  if (!first) return toast('That HTML has no element in it');
  el.replaceWith(holder.content);
  commit(f);
  select(refTo(f, first));
}

function applyLayerHtml(f, el, html) {
  const holder = f.doc.createElement('template');
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${html.trim()}</svg>`;
  const made = [...holder.content.firstElementChild.children];
  if (!made.length || !made.every(isLayer)) return toast('Use one or more of: rect, ellipse, path, text, image, g');
  el.replaceWith(...made);
  design.finish(f, made);
}

function panelHead(title, isElement) {
  const tabButton = (id, label) => h('button', { type: 'button', role: 'tab', ariaSelected: String(tab === id), textContent: id === 'html' && design.selected() ? 'SVG' : label, dataset: { key: `tab-${id}` }, onclick: () => { tab = id; update(); } });
  return h('div', { className: 'panel-head' },
    h('div', { className: 'tabs', role: 'tablist' }, tabButton('design', 'Design'), tabButton('html', 'HTML')),
    h('div', { className: 'head' }, h('h2', { className: 'what', textContent: title }),
      iconButton('link', 'Copy link to selection (Ctrl+L)', copyLink),
      isElement ? iconButton('parent', 'Select parent (Esc)', selectParent) : null,
      iconButton('copy', 'Duplicate (Ctrl+D)', () => duplicate().catch(() => {})), iconButton('trash', 'Delete', removeSelected)));
}

function typeName(el) {
  if (el.localName === 'img') return 'Image';
  if (el.localName === 'a') return 'Link';
  if (/^h[1-6]$/.test(el.localName)) return `Heading ${el.localName[1]}`;
  if (hasOwnText(el)) return 'Text';
  return el.localName[0].toUpperCase() + el.localName.slice(1);
}

function renderPanel() {
  held = false;
  const elements = selectedElements(), chosen = selectedFrames();
  let nodes;
  const drawn = design.selected();
  if (drawn) {
    const { f, els } = drawn;
    nodes = [panelHead(layerTitle(els), els.length === 1)];
    if (tab === 'design') nodes.push(...layerSections(ctx, design));
    else nodes.push(els.length === 1 ? codeBox(els[0].outerHTML, (html) => applyLayerHtml(f, els[0], html)) : h('p', { className: 'hint group', textContent: 'Select one layer to edit its SVG.' }));
  } else if (elements.length) {
    const { f, el } = elements[0];
    nodes = [panelHead(elements.length === 1 ? typeName(el) : `${elements.length} elements`, elements.length === 1)];
    if (tab === 'design') nodes.push(...(f.version ? [versionsPanel(f)] : []), ...designSections(ctx, elements), contentSection(ctx, elements), ...(f.version ? [] : [mainPanel(f), versionsPanel(f)].filter(Boolean)));
    else nodes.push(elements.length === 1 ? codeBox(el.outerHTML, (html) => applyElementHtml(f, el, html)) : h('p', { className: 'hint group', textContent: 'Select one element to edit its HTML.' }));
  } else if (chosen.length === 1) {
    const [f] = chosen;
    nodes = [panelHead(f.version ? versionLabel(f) : f.name.replace(/\.html$/i, ''))];
    if (tab === 'html') nodes.push(codeBox(f.html ?? '', (html) => applySource(f, html)));
    else nodes.push(...[mainPanel(f), versionsPanel(f)].filter(Boolean), frameSection(f), ...(f.design ? frameSections(ctx, design, f) : f.doc?.body ? designSections(ctx, [{ f, el: f.doc.body }]) : []));
  } else if (chosen.length) {
    nodes = [panelHead(`${chosen.length} frames`)];
  } else {
    const drawings = [...frames.values()].some((f) => f.design), any = design.S.styles().colors.length + design.S.styles().text.length;
    nodes = [
      ...(drawings || any ? styleLists(ctx, design) : []),
      section('Working with Claude', [h('input', {
        type: 'checkbox', className: 'switch', role: 'switch', checked: showClaude, title: 'Let Claude see what is selected', ariaLabel: 'Let Claude see what is selected', dataset: { key: 'claude' },
        onchange: (e) => { showClaude = e.target.checked; localStorage.setItem('canvas-claude', showClaude ? 'on' : 'off'); update(); },
      })], h('p', { className: 'hint', textContent: showClaude ? 'Select something, then tell Claude what to change. Claude can see what is selected here, and its edits appear on the canvas.' : 'Off. Claude cannot see what you select.' })),
    ];
  }
  const top = right.scrollTop;
  right.replaceChildren(...nodes);
  right.scrollTop = top;
}

/* ---------- Actions ---------- */

function removeSelected() {
  if (design.selected()) return design.remove();
  const elements = selectedElements();
  if (elements.length) {
    const parent = elements.length === 1 ? refTo(elements[0].f, elements[0].el.parentElement) : null;
    for (const { el } of elements) el.remove();
    selection = parent ? [parent] : [];
    for (const f of new Set(elements.map((t) => t.f))) commit(f);
  } else if (selection.length) {
    removeFrames(selection.map((s) => s.frame)).catch(() => {});
  }
}

async function duplicate() {
  if (design.selected()) return design.duplicate();
  const elements = selectedElements();
  if (elements.length) {
    const copies = elements.map(({ f, el }) => {
      const copy = el.cloneNode(true);
      copy.removeAttribute('id');
      for (const child of copy.querySelectorAll('[id]')) child.removeAttribute('id');
      el.after(copy);
      return { f, copy };
    });
    selection = copies.map(({ f, copy }) => refTo(f, copy));
    for (const f of new Set(copies.map((c) => c.f))) commit(f);
    return;
  }
  await duplicateFrames(selectedFrames(), () => freeSpot());
}

async function duplicateFrames(list, spotFor) {
  const made = [];
  try {
    for (const f of list) {
      await load(f);
      const doc = parse(f.html);
      doc.querySelector('meta[name="canvas-version"]')?.remove(); // a copy of a version is an ordinary frame
      setMain(doc, false);
      if (f.design) settleDoc(doc.querySelector('body > svg')); // copies of components are instances
      made.push(await addFrame(f.name, serialize(doc), { ...boxOf(f), ...spotFor(f) }));
    }
  } catch { /* write() already showed the reason */ }
  selection = made.filter((name) => frames.has(name)).map((name) => ({ frame: name, path: null }));
  update();
}

function moveElement(direction) {
  const [target] = selectedElements();
  if (!target) return;
  const { f, el } = target;
  const sibling = direction < 0 ? el.previousElementSibling : el.nextElementSibling;
  if (!sibling) return;
  direction < 0 ? sibling.before(el) : sibling.after(el);
  selection = [refTo(f, el)];
  commit(f);
}

// The page's own rules for an element plus its inline styles, as text.
function cssOf(el) {
  const out = [];
  const visit = (rules, wrap) => {
    for (const rule of rules) {
      if (rule.selectorText) { let hit = false; try { hit = el.matches(rule.selectorText); } catch { /* unsupported selector */ } if (hit) out.push(wrap(rule.cssText)); }
      else if (rule.cssRules && rule.conditionText) visit(rule.cssRules, (text) => wrap(`${rule.cssText.split('{')[0].trim()} { ${text} }`));
    }
  };
  for (const style of el.ownerDocument.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(style.textContent); visit(sheet.cssRules, (text) => text); } catch { /* unreadable styles */ }
  }
  if (el.getAttribute('style')) out.push(`/* on the element */ ${el.localName} { ${el.getAttribute('style')} }`);
  return out.join('\n').replace(/ \{ /g, ' {\n  ').replace(/; (?=[a-z-]+:)/g, ';\n  ').replace(/; \}/g, ';\n}');
}

const LOOK = ['color', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'opacity', 'box-shadow',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'text-decoration-line',
  ...['top', 'right', 'bottom', 'left'].flatMap((s) => [`padding-${s}`, `border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
  ...['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((c) => `border-${c}-radius`)];
let copiedLook = null;
function copyLook() {
  const [target] = selectedElements();
  if (!target) return toast('Select an element first');
  const style = target.f.doc.defaultView.getComputedStyle(target.el);
  copiedLook = Object.fromEntries(LOOK.map((p) => [p, style.getPropertyValue(p)]));
  toast('Style copied. Select something else and paste the style.');
}
function pasteLook() {
  const targets = selectedElements();
  if (!copiedLook) return toast('Copy a style first');
  if (!targets.length) return toast('Select an element first');
  for (const { f, el } of targets) {
    const now = f.doc.defaultView.getComputedStyle(el);
    for (const [prop, value] of Object.entries(copiedLook)) if (now.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
  }
  for (const f of new Set(targets.map((t) => t.f))) commit(f);
  update();
}
function toggleHidden() {
  if (design.selected()) return design.toggle('display', 'none');
  const targets = selectedElements();
  if (!targets.length) return;
  const hide = targets.some(({ f, el }) => f.doc.defaultView.getComputedStyle(el).visibility !== 'hidden');
  for (const { el } of targets) el.style.visibility = hide ? 'hidden' : 'visible';
  for (const f of new Set(targets.map((t) => t.f))) commit(f);
  update();
}

function openContextMenu(e, ref) {
  e.preventDefault();
  if (editing) stopEditing();
  if (!ref) select(null);
  else if (!selection.some((s) => same(s, ref))) select(ref);
  const elements = selectedElements(), [f] = selectedFrames();
  const copyHtml = () => copyText(elements.length ? elements.map((t) => t.el.outerHTML).join('\n') : f.html, 'HTML copied');
  const link = item(selection.length ? 'Copy link to selection' : 'Copy link to page', copyLink, { keys: 'Ctrl+L' });
  const zoom = item('Zoom to selection', () => fit(selection.map(areaOf)), { keys: 'Shift+2' });
  let items;
  const drawn = design.selected();
  if (drawn) {
    const { els } = drawn, [el] = els, one = els.length === 1, shapes = els.every(canCombine);
    items = [
      link, item('Copy for Figma', copyForFigma, { keys: 'Ctrl+Shift+C' }), item('Copy as SVG', () => copyText(design.svgText(els, { plain: true }), 'SVG copied. You can paste it into a Web frame.')), item('Export as PNG', () => design.exportAs('png', 2)), line(),
      zoom, one && item('Select parent', selectParent, { keys: 'Esc' }), one && item('Rename', () => { renamingLayer = selection[0]; update(); }, { keys: 'F2' }), line(),
      item('Bring to front', () => design.order('front'), { keys: ']' }), item('Send to back', () => design.order('back'), { keys: '[' }), line(),
      one && isInstance(el) && !hostOf(el) && item('Go to main component', () => design.goToMain(el)), one && isInstance(el) && !hostOf(el) && item('Push changes to main component', () => design.pushToMain(el)),
      one && isInstance(el) && !hostOf(el) && item('Reset all changes', () => design.resetInstance(el)), els.some((x) => isInstance(x) && !hostOf(x)) && item('Detach instance', design.detach, { keys: 'Ctrl+Alt+B' }),
      !els.some((x) => hostOf(x) || isInstance(x) || isComponent(x) || isSet(x)) && item('Create component', design.component, { keys: 'Ctrl+Alt+K' }),
      one && (isComponent(el) || isSet(el)) && item('Add variant', design.addVariant), !one && els.every(isComponent) && item('Combine as variants', design.combineVariants), line(),
      !els.some(hostOf) && (one && layoutOf(el) ? !isInstance(el) && item('Remove auto layout', design.removeLayout, { keys: 'Alt+Shift+A' }) : item('Add auto layout', design.autoLayout, { keys: 'Shift+A' })),
      !els.some(hostOf) && item('Frame selection', design.frameSelection, { keys: 'Ctrl+Alt+G' }), one && isFrame(el) && !layoutOf(el) && !hostOf(el) && !isInstance(el) && item('Resize to fit', design.fitFrame, { keys: 'Alt+Shift+Ctrl+R' }),
      item('Group', design.group, { keys: 'Ctrl+G' }), els.some(isGroup) && item('Ungroup', design.ungroup, { keys: 'Ctrl+Shift+G' }),
      one && maskOf(el) ? item('Remove mask', design.mask) : els.length > 1 && item('Use as mask', design.mask, { keys: 'Ctrl+Alt+M' }),
      shapes && els.length > 1 && item('Union', () => design.combine('union'), { keys: 'Alt+Shift+U' }), shapes && els.length > 1 && item('Subtract', () => design.combine('subtract'), { keys: 'Alt+Shift+S' }),
      shapes && els.length > 1 && item('Intersect', () => design.combine('intersect'), { keys: 'Alt+Shift+I' }), shapes && els.length > 1 && item('Exclude', () => design.combine('exclude'), { keys: 'Alt+Shift+E' }),
      shapes && item('Flatten', design.flatten, { keys: 'Ctrl+E' }), one && shapes && !isGroup(el) && item('Edit points', () => design.enter(drawn.f, el), { keys: 'Enter' }), line(),
      item('Flip across', () => design.flip('x'), { keys: 'Shift+H' }), item('Flip down', () => design.flip('y'), { keys: 'Shift+V' }), line(),
      item('Show or hide', toggleHidden, { keys: 'Ctrl+Shift+H' }), item('Lock or unlock', () => design.toggle('data-locked', ''), { keys: 'Ctrl+Shift+L' }), line(),
      item('Duplicate', () => design.duplicate(), { keys: 'Ctrl+D' }), item('Delete', removeSelected, { keys: 'Del' }),
    ];
  } else if (elements.length) {
    const one = elements.length === 1, { el } = elements[0];
    items = [
      link, item('Copy for Figma', copyForFigma, { keys: 'Ctrl+Shift+C' }), item('Copy HTML', copyHtml, { keys: 'Ctrl+C' }), one && item('Copy CSS', () => copyText(cssOf(el), 'CSS copied')),
      item('Copy text', () => copyText(elements.map((t) => t.el.innerText.trim()).join('\n'), 'Text copied')), line(),
      one && item('Copy style', copyLook, { keys: 'Ctrl+Alt+C' }), item('Paste style', pasteLook, { keys: 'Ctrl+Alt+V', disabled: !copiedLook }), line(),
      zoom, one && item('Select parent', selectParent, { keys: 'Esc' }),
      item('Wrap in auto layout', () => wrapSelected(true), { keys: 'Shift+A' }),
      one && item('Move earlier', () => moveElement(-1), { keys: '↑', disabled: !el.previousElementSibling }),
      one && item('Move later', () => moveElement(1), { keys: '↓', disabled: !el.nextElementSibling }),
      item('Show or hide', toggleHidden, { keys: 'Ctrl+Shift+H' }), line(),
      !elements[0].f.version && item('Save version', saveVersion, { keys: 'Ctrl+S' }),
      item('Duplicate', () => duplicate().catch(() => {}), { keys: 'Ctrl+D' }), item('Delete', removeSelected, { keys: 'Del' }),
    ];
  } else if (f) {
    items = [
      link, item('Copy for Figma', copyForFigma, { keys: 'Ctrl+Shift+C' }), selection.length === 1 && item('Copy HTML', copyHtml, { keys: 'Ctrl+C' }), line(), zoom,
      selection.length === 1 && item('Preview in new tab', () => window.open(previewUrl(f), '_blank', 'noopener')), line(),
      selection.length === 1 && f.design && item('Copy as SVG', () => copyText(design.frameSvg(f), 'SVG copied. You can paste it into a Web frame.')),
      selection.length === 1 && !f.version && !f.design && (isMain(f) ? item('Stop using as main', () => makeMain(f, false)) : item('Make this the main page', () => makeMain(f))),
      selection.length === 1 && !isMain(f) && mainFrame() && facts(f).section && (facts(mainFrame()).uses.includes(f.name) ? item('Unlink from main page', () => dropPart(f.name))
        : item('Use in main page', () => { const best = bestPlace(facts(mainFrame()).sections, facts(f).section); usePart(f, best.score >= 1 ? best.index : -1); })),
      selection.length === 1 && (f.version ? item('Use this version', () => restoreVersion(f)) : item('Save version', saveVersion, { keys: 'Ctrl+S' })),
      selection.length === 1 && f.design && !f.version && item(layoutOf(design.svgOf(f)) ? 'Remove auto layout' : 'Add auto layout', layoutOf(design.svgOf(f)) ? design.removeLayout : design.autoLayout, { keys: 'Shift+A' }),
      item('Duplicate', () => duplicate().catch(() => {}), { keys: 'Ctrl+D' }), item('Delete', removeSelected, { keys: 'Del' }),
    ];
  } else {
    items = [link, line(), item('Fit everything', () => fit([...frames.values()]), { keys: 'Shift+1' }), item('Hide or show panels', togglePanels, { keys: 'Ctrl+\\' })];
  }
  showMenu(e.clientX, e.clientY, items);
}

function selectParent() {
  const [target] = selectedElements();
  if (target && design.selected()) { design.stopPoints(); const up = parentOf(target.el); return select(isLayer(up) ? refTo(target.f, up) : { frame: target.f.name, path: null }); }
  select(target ? refTo(target.f, target.el.parentElement) : null);
}

function wrapSelected(auto) {
  if (design.selected()) return design.autoLayout();
  const elements = selectedElements();
  if (!elements.length) return toast('Select one or more elements first');
  const { f, el } = elements[0];
  if (elements.some((t) => t.el.parentElement !== el.parentElement)) return toast('Select elements that sit next to each other');
  const list = elements.map((t) => t.el).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  const boxes = list.map((e) => e.getBoundingClientRect());
  const sideBySide = boxes.length > 1 && boxes[1].left >= boxes[0].right - 1;
  const holder = f.doc.createElement('div');
  if (auto) holder.setAttribute('style', `display: flex; flex-direction: ${sideBySide ? 'row' : 'column'}; gap: 16px;`);
  list[0].before(holder);
  holder.append(...list);
  selection = [refTo(f, holder)];
  commit(f);
}

const SNIPPETS = {
  heading: '<h2>New heading</h2>',
  text: '<p>New text</p>',
  button: '<a href="#" style="display: inline-block; padding: 10px 18px; border-radius: 6px; background-color: #1b1d1f; color: #ffffff; text-decoration: none;">Button</a>',
  image: `<img alt="" style="display: block; width: 320px; max-width: 100%; aspect-ratio: 8 / 5;" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#d9dcdf"/><path d="M0 200l100-90 60 50 60-70 100 110z" fill="#b4babf"/></svg>')}">`,
  section: '<section style="padding: 64px 32px;"><h2>Section title</h2><p>Section text</p></section>',
};
const CONTAINERS = new Set(['body', 'div', 'section', 'main', 'header', 'footer', 'nav', 'article', 'aside', 'form', 'li', 'figure', 'ul', 'ol', 'fieldset']);

function insert(kind) {
  const [target] = selectedElements();
  const f = target?.f ?? selectedFrames()[0];
  if (!f?.doc) return toast('Select a frame or element first');
  if (f.design) return toast('Insert adds web elements. In a Design frame, use the drawing tools.');
  const holder = f.doc.createElement('template');
  holder.innerHTML = SNIPPETS[kind];
  const made = holder.content.firstElementChild;
  const at = target?.el ?? f.doc.body;
  CONTAINERS.has(at.localName) ? at.append(made) : at.after(made);
  commit(f);
  select(refTo(f, made));
  // A fixed-height frame grows so the new element is not cut off.
  const needed = f.doc.documentElement.scrollHeight;
  if (!f.auto && needed > f.h) changeBoxes({ [f.name]: boxOf(f) }, { [f.name]: { ...boxOf(f), h: needed } });
}

/* ---------- Editing text in place ---------- */

function startEditing(ref) {
  const f = frames.get(ref.frame), el = elementOf(ref);
  const hasText = el && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
  if (!el || (!hasText && (el.children.length || ['img', 'input', 'video', 'hr', 'br', 'svg'].includes(el.localName)))) return;
  const sheet = new f.doc.defaultView.CSSStyleSheet();
  sheet.replaceSync('[contenteditable]:focus { outline: none; }');
  f.doc.adoptedStyleSheets = [sheet];
  el.setAttribute('contenteditable', 'plaintext-only');
  const onKey = (e) => {
    e.stopPropagation();
    if (editKey(e, (key) => restyleWords(f, el, key))) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); stopEditing(); }
  };
  const onInput = () => { measure(f); draw(); };
  editing = { f, el, end: () => { el.removeEventListener('keydown', onKey); el.removeEventListener('input', onInput); el.removeEventListener('blur', stopEditing); } };
  el.addEventListener('keydown', onKey);
  el.addEventListener('input', onInput);
  el.addEventListener('blur', stopEditing);
  stage.classList.add('editing');
  f.iframe.contentWindow.focus();
  el.focus({ preventScroll: true });
  reveal(ref);
  f.doc.defaultView.getSelection().selectAllChildren(el);
  draw();
}

// Shortcuts while typing. Returns true when the key was used.
function editKey(e, restyle) {
  const key = textKey(e);
  if (key) { e.preventDefault(); restyle(key); draw(); return true; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); stopEditing(); saveVersion(); return true; }
  return false;
}

const TAGS = { bold: 'bold', italic: 'italic', underline: 'underline', 'line-through': 'strikeThrough' };
// In a web page part of a text can look different, and then only the selected words change.
function restyleWords(f, el, key) {
  const picked = f.doc.defaultView.getSelection(), words = picked.toString().trim(), tag = TAGS[key.line ?? key.kind];
  if (!tag || !words || words === el.innerText.trim()) { restylePage([el], key); measure(f); return; }
  el.setAttribute('contenteditable', 'true'); // plain text does not allow it
  f.doc.execCommand('styleWithCSS', false, false);
  f.doc.execCommand(tag);
  el.setAttribute('contenteditable', 'plaintext-only');
  measure(f);
}
function restylePage(els, key) {
  const looks = els.map((el) => ({ ...pickLook(el.ownerDocument.defaultView.getComputedStyle(el)) })), change = textChange(key, looks);
  els.forEach((el, i) => { for (const [prop, value] of Object.entries(change(looks[i]))) el.style.setProperty(prop, value); });
}
const pickLook = ({ fontWeight, fontStyle, fontSize, textDecorationLine }) => ({ fontWeight, fontStyle, fontSize, textDecorationLine });

// The same shortcuts for selected text that is not being edited. Returns false when there is no text in the selection.
function restyleSelected(key) {
  if (design.selected()) return design.restyleTexts(key);
  const targets = selectedElements(), texts = [];
  const look = (el) => { if (hasOwnText(el)) texts.push(el); else for (const kid of el.children) look(kid); };
  targets.forEach(({ el }) => look(el));
  if (!texts.length) return false;
  restylePage(texts, key);
  for (const f of new Set(targets.map((t) => t.f))) commit(f);
  return true;
}

function stopEditing() {
  if (!editing) return;
  const { f, el, end } = editing;
  end();
  const { finish } = editing;
  editing = null;
  if (finish) {
    f.doc.defaultView.getSelection().removeAllRanges();
    stage.classList.remove('editing');
    window.focus();
    finish();
    if (refreshWanted) refresh();
    return;
  }
  el.removeAttribute('contenteditable');
  f.doc.adoptedStyleSheets = [];
  f.doc.defaultView.getSelection().removeAllRanges();
  stage.classList.remove('editing');
  window.focus();
  commit(f);
  update();
  if (refreshWanted) refresh();
}

/* ---------- Dropping elements into the page ---------- */

// Finds where something dropped at p would land in the frame's normal layout.
function dropTarget(f, moving, p, nest, copying = false) {
  const w = toWorld(p), x = w.x - f.x, y = w.y - f.y;
  if (!f.doc || x < 0 || y < 0 || x >= f.w || y >= f.h) return null;
  const { body, documentElement: root } = f.doc;
  const style = (el) => f.doc.defaultView.getComputedStyle(el);
  const inMoving = (el) => !copying && moving.some((m) => m.contains(el)); // a copied element stays where it is
  let box = f.doc.elementsFromPoint(x, y).find((el) => !inMoving(el)) ?? body;
  if (box === root) box = body;
  // Over a sibling, reorder next to it. Ctrl drops inside it instead.
  const home = moving[0]?.parentElement;
  for (let el = box; home && !nest && el !== body && el.parentElement; el = el.parentElement) if (el.parentElement === home) { box = home; break; }
  while (box !== body && !CONTAINERS.has(box.localName)) box = box.parentElement;

  const items = [...box.children].filter((c) => !SKIP.has(c.localName) && !inMoving(c)).map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width || r.height);
  const br = box.getBoundingClientRect();
  if (!items.length) return { f, box, before: null, inside: true, rect: br };
  const distance = ({ r }) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  const near = items.reduce((a, b) => (distance(b) < distance(a) ? b : a));
  const s = style(box);
  const sideways = (/flex/.test(s.display) && s.flexDirection.startsWith('row'))
    || (/grid/.test(s.display) && s.gridTemplateColumns.split(' ').length > 1) || style(near.el).display.startsWith('inline');
  const { r } = near;
  const after = sideways ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
  let before = after ? near.el.nextElementSibling : near.el;
  while (before && inMoving(before)) before = before.nextElementSibling;
  const thick = 2 / view.z;
  const rect = sideways
    ? { left: (after ? r.right : r.left) - thick / 2, top: r.top, width: thick, height: r.height }
    : { left: r.left, top: (after ? r.bottom : r.top) - thick / 2, width: r.width, height: thick };
  return { f, box, before, rect };
}

function placeNew(kind, d, p) {
  const f = frames.get(d.ref?.frame);
  const spot = f && dropTarget(f, [], d.p, true);
  if (!spot) return toast(`Use this inside a frame. Press F to draw one.`);
  const el = f.doc.createElement(kind === 'text' ? 'p' : 'div');
  if (kind === 'text') el.textContent = 'Text';
  else {
    const w = d.moved ? Math.abs(p.x - d.p.x) / view.z : 160, height = d.moved ? Math.abs(p.y - d.p.y) / view.z : 100;
    el.setAttribute('style', `width: ${Math.round(Math.max(4, w))}px; max-width: 100%; height: ${Math.round(Math.max(4, height))}px; background-color: #d9d9d9;`);
  }
  spot.box.insertBefore(el, spot.before);
  commit(f);
  const ref = refTo(f, el);
  select(ref);
  if (kind === 'text') startEditing(ref);
}

/* ---------- Pointer ---------- */

const isAbsolute = (f, el) => /absolute|fixed/.test(f.doc.defaultView.getComputedStyle(el).position);

stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('#toolbar')) return;
  if (editing) stopEditing();
  if (document.activeElement !== document.body) document.activeElement?.blur();
  const p = pointer(e);
  e.preventDefault();
  stage.setPointerCapture(e.pointerId);
  hover = null;

  if (e.button === 1 || (e.button === 0 && (spaceHeld || tool === 'hand'))) {
    drag = { kind: 'pan', p, view: { ...view } };
    return draw();
  }
  if (e.button !== 0) return;
  if (!e.target.closest('.label')) {
    const made = design.down(e, p);
    if (made) { drag = made === true ? null : made; return draw(); }
    const free = loose.down(e, toWorld(p), design.frameAt(p));
    if (free) { drag = free === true ? null : { kind: 'loose', p, ...free }; return draw(); }
  } else design.stopPoints();
  if (tool !== 'select') { drag = { kind: 'draw', p, ref: hitTest(p) }; return; }

  const handle = e.target.closest('.handle');
  if (handle) {
    const [target] = selectedElements();
    if (target) drag = { kind: 'size', p, dir: handle.dataset.dir, ...target, w: sizeOf(target.el, 'width'), h: sizeOf(target.el, 'height') };
    else { const f = selectedFrames()[0]; drag = { kind: 'resize', p, dir: handle.dataset.dir, f, before: boxOf(f), fit: f.design && design.frameDrag(f) }; }
    return;
  }
  const label = e.target.closest('.label');
  const ref = label ? { frame: label.dataset.frame, path: null } : hitTest(p);
  if (!ref) {
    const before = e.shiftKey ? [...selection] : [];
    if (!e.shiftKey) select(null);
    drag = { kind: 'area', p, from: toWorld(p), before, pick: areaPicker() };
    return draw();
  }
  // The background of a web page is not something to move, so dragging from it selects as well.
  const web = !label && !isDesign(ref.frame) && frames.get(ref.frame)?.doc;
  if (web && web.body.children.length && !ref.path) {
    drag = { kind: 'area', p, from: toWorld(p), before: e.shiftKey ? selection.filter((s) => s.frame === ref.frame && s.path) : [], pick: areaPicker(frames.get(ref.frame)), ref, add: e.shiftKey };
    return draw();
  }
  const frameSelected = selection.some((s) => !s.path && s.frame === ref.frame);
  // Pressing inside an already selected parent drags the parent; a plain click goes deeper.
  const pressed = elementOf(ref);
  const inside = pressed && selectedElements().some((t) => t.el.contains(pressed));
  if (e.shiftKey || (!frameSelected && !inside)) select(ref, e.shiftKey);
  if (e.shiftKey) return;
  if (selection.some((s) => !s.path && s.frame === ref.frame)) {
    const moving = selectedFrames();
    drag = { kind: 'move', p, ref, moving, before: Object.fromEntries(moving.map((f) => [f.name, boxOf(f)])) };
  } else {
    const f = frames.get(ref.frame);
    const els = selectedElements().filter((t) => t.f === f).map((t) => t.el);
    const free = els.every((el) => isAbsolute(f, el));
    const start = els.map((el) => { const s = f.doc.defaultView.getComputedStyle(el); return { x: Number.parseFloat(s.left) || 0, y: Number.parseFloat(s.top) || 0 }; });
    drag = { kind: 'element', p, ref, f, els, free, start, styles: els.map((el) => el.getAttribute('style')) };
  }
});

// What a dragged area selects: the frames that are all inside it, or else what it touches inside one frame.
// In a web page an element counts when it is all inside, or when it is touched and holds no others.
function areaPicker(only) {
  const layers = new Map();
  const inPage = (f, a) => {
    const found = [], look = (el) => {
      for (const kid of el.children) {
        const r = kid.getBoundingClientRect();
        if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(kid.tagName)) continue;
        if (r.width && r.height && r.left >= a.x && r.top >= a.y && r.right <= a.x + a.w && r.bottom <= a.y + a.h) { found.push(kid); continue; }
        const held = found.length;
        if (kid.localName !== 'svg') look(kid);
        const words = [...kid.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
        if (found.length === held && (words || !kid.children.length || kid.localName === 'svg') && r.width && r.height && r.left <= a.x + a.w && r.right >= a.x && r.top <= a.y + a.h && r.bottom >= a.y) found.push(kid);
      }
    };
    look(f.doc.body);
    return found;
  };
  return (b) => {
    const near = only ? [only] : [...frames.values()].reverse().filter((f) => f.x <= b.x + b.w && f.x + f.w >= b.x && f.y <= b.y + b.h && f.y + f.h >= b.y);
    const whole = only ? [] : near.filter((f) => f.x >= b.x && f.y >= b.y && f.x + f.w <= b.x + b.w && f.y + f.h <= b.y + b.h);
    if (whole.length) return whole.map((f) => ({ frame: f.name, path: null }));
    for (const f of near) {
      if (!f.doc) continue;
      const a = { x: b.x - f.x, y: b.y - f.y, w: b.w, h: b.h };
      if (f.design && !layers.has(f)) layers.set(f, design.svgOf(f) ? design.layersAt(f) : () => []);
      const found = f.design ? layers.get(f)(a) : inPage(f, a);
      if (found.length) return found.map((el) => refTo(f, el));
    }
    return [];
  };
}

// Freely placed elements move live, so with Alt held a stand-in keeps the original's place.
function keepOriginals(d, on) {
  if (on && !d.standIns) {
    d.standIns = d.els.map((el, i) => {
      const twin = el.cloneNode(true);
      d.styles[i] === null ? twin.removeAttribute('style') : twin.setAttribute('style', d.styles[i]);
      el.before(twin);
      return twin;
    });
  } else if (!on && d.standIns) {
    for (const twin of d.standIns) twin.remove();
    d.standIns = null;
  }
}
const withoutIds = (el) => { for (const node of [el, ...el.querySelectorAll('[id]')]) node.removeAttribute('id'); return el; };

let lastMove = null;
stage.addEventListener('pointermove', (e) => {
  if (!drag) over = e.target.closest?.('.label, #toolbar') ? 'chrome' : e.target.closest?.('.handle')?.dataset.dir ?? null;
  onMove(e);
  aim();
});
// Pressing or releasing Alt or Ctrl in the middle of a drag takes effect at once.
for (const type of ['keydown', 'keyup']) {
  window.addEventListener(type, (e) => {
    if (!drag || !['Alt', 'Control', 'Meta', 'Shift'].includes(e.key)) return;
    e.preventDefault();
    if (drag.moved && lastMove) onMove({ clientX: lastMove.clientX, clientY: lastMove.clientY, target: stage, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey });
  });
}

function onMove(e) {
  lastMove = e;
  const p = pointer(e);
  if (!drag) {
    if (editing) return;
    const label = e.target.closest?.('.label');
    loose.hover(e, toWorld(p));
    const drawn = spaceHeld || label || e.target.closest?.('#toolbar') ? undefined : design.hover(e, p);
    if (drawn !== undefined) { if (!same(drawn, hover) && (drawn || hover)) { hover = drawn; draw(); } else if (e.altKey) draw(); return; }
    const next = tool !== 'select' || spaceHeld || e.target.closest?.('#toolbar') ? null : label ? { frame: label.dataset.frame, path: null } : hitTest(p);
    if (!same(next, hover) && (next || hover)) { hover = next; draw(); }
    return;
  }
  const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
  if (!drag.moved && Math.hypot(dx, dy) < (drag.kind === 'design' ? 3 : 4)) return;
  drag.moved = true;
  if (drag.kind === 'design') { drag.copy = drag.copies && e.altKey; return design.move(drag, e, p); }
  if (drag.kind === 'loose') { drag.drag(toWorld(p), e); return draw(); }
  drag.copy = e.altKey && (drag.kind === 'move' || drag.kind === 'element');
  if (drag.kind === 'area') {
    const to = toWorld(p), { from } = drag, z = view.z, b = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
    drag.box = { left: b.x * z + view.x, top: b.y * z + view.y, width: b.w * z, height: b.h * z };
    const found = drag.pick(b);
    selection = [...drag.before, ...found.filter((r) => !drag.before.some((s) => same(s, r)))];
  }
  if (drag.kind === 'pan') view = { ...view, x: drag.view.x + dx, y: drag.view.y + dy };
  if (drag.kind === 'draw' && tool !== 'text') drawBox = { left: Math.min(p.x, drag.p.x), top: Math.min(p.y, drag.p.y), width: Math.abs(dx), height: Math.abs(dy) };
  if (drag.kind === 'move') {
    drawBox = drag.copy ? [] : null;
    for (const f of drag.moving) {
      const { x, y } = drag.before[f.name], to = { x: Math.round(x + dx / view.z), y: Math.round(y + dy / view.z) };
      Object.assign(f, drag.copy ? { x, y } : to);
      place(f);
      if (drag.copy) drawBox.push(screenBox(f, { left: to.x - x, top: to.y - y, width: f.w, height: f.h }));
    }
  }
  if (drag.kind === 'element') {
    if (drag.free) {
      keepOriginals(drag, drag.copy);
      drag.els.forEach((el, i) => Object.assign(el.style, {
        left: `${Math.round(drag.start[i].x + dx / view.z)}px`, top: `${Math.round(drag.start[i].y + dy / view.z)}px`, right: 'auto', bottom: 'auto',
      }));
    } else {
      dropLine = dropTarget(drag.f, drag.els, p, e.ctrlKey || e.metaKey, drag.copy);
      const r = screenBox(drag.f, drag.els[0].getBoundingClientRect());
      drawBox = { ...r, left: r.left + dx, top: r.top + dy };
    }
  }
  if (drag.kind === 'size') {
    if (drag.dir !== 's') setSize(drag.el, 'width', `${Math.max(1, Math.round(drag.w + dx / view.z))}px`);
    if (drag.dir !== 'e') setSize(drag.el, 'height', `${Math.max(1, Math.round(drag.h + dy / view.z))}px`);
    measure(drag.f);
  }
  if (drag.kind === 'resize') {
    const { f, before, dir } = drag;
    if (drag.fit) Object.assign(f, drag.fit(dir === 's' ? before.w : Math.max(40, Math.round(before.w + dx / view.z)), dir === 'e' ? before.h : Math.max(40, Math.round(before.h + dy / view.z)), e.ctrlKey || e.metaKey), { auto: false });
    else if (dir !== 's') f.w = Math.max(40, Math.round(before.w + dx / view.z));
    if (!drag.fit && dir !== 'e') { f.h = Math.max(40, Math.round(before.h + dy / view.z)); f.auto = false; }
    measure(f);
  }
  draw();
}

function endDrag(e) {
  if (!drag) return;
  const d = drag;
  drag = null;
  drawBox = null;
  if (d.spin && designCursor) designCursor = { ...designCursor, angle: designCursor.angle + d.spin.by };
  if (d.kind === 'design') {
    design.up(d, e, e.type === 'pointercancel');
    if (refreshWanted) refresh();
    return;
  }
  if (d.kind === 'loose') { if (e.type === 'pointercancel') d.cancel(); else Promise.resolve(d.moved ? d.drop() : d.click()).catch(() => {}); }
  if (d.kind === 'area') { if (d.moved) update(); else if (d.ref) select(d.ref, d.add); }
  if (d.kind === 'move') {
    if (d.copy) {
      if (e.type !== 'pointercancel') {
        const w = toWorld(pointer(e)), from = toWorld(d.p);
        duplicateFrames(d.moving, (f) => ({ x: d.before[f.name].x + w.x - from.x, y: d.before[f.name].y + w.y - from.y }));
      }
    } else if (d.moved) changeBoxes(d.before, Object.fromEntries(d.moving.map((f) => [f.name, boxOf(f)])));
    else if (selection.length > 1 || d.ref.path) select(d.ref);
  }
  if (d.kind === 'element') {
    const spot = dropLine;
    dropLine = null;
    if (!d.moved) { if (selection.length > 1 || !same(selection[0], d.ref)) select(d.ref); }
    else {
      if (d.standIns) {
        d.els.forEach(withoutIds);
        selection = d.els.map((el) => refTo(d.f, el));
      } else if (d.copy && !d.free) {
        if (spot && e.type !== 'pointercancel') {
          const copies = d.els.map((el) => withoutIds(el.cloneNode(true)));
          for (const el of copies) spot.box.insertBefore(el, spot.before);
          selection = copies.map((el) => refTo(d.f, el));
        }
      } else if (!d.free && spot && e.type !== 'pointercancel') {
        for (const el of d.els) spot.box.insertBefore(el, spot.before);
        selection = d.els.map((el) => refTo(d.f, el));
      }
      commit(d.f);
      update();
    }
  }
  if (d.kind === 'size' && d.moved) { commit(d.f); update(); }
  if (d.kind === 'resize' && d.moved && d.fit) design.store(d.f, [], null, { [d.f.name]: d.before });
  else if (d.kind === 'resize' && d.moved) {
    changeBoxes({ [d.f.name]: d.before }, { [d.f.name]: boxOf(d.f) });
    mount(d.f);
  }
  if (d.kind === 'draw') {
    const kind = tool, p = pointer(e);
    setTool('select');
    const a = toWorld(d.p), b = toWorld(p);
    if (kind !== 'frame' && kind !== 'design') placeNew(kind, d, p);
    else if (d.moved && Math.abs(b.x - a.x) >= 40 && Math.abs(b.y - a.y) >= 40) {
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), auto: false };
      if (kind === 'design') addFrame('design.html', newDesign(Math.round(box.w), Math.round(box.h)), box).catch(() => {});
      else addFrame('frame.html', blank('Frame', Math.round(box.w)), box).catch(() => {});
    } else toast('Drag to draw a frame');
  }
  draw();
  if (refreshWanted) refresh();
}
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('pointerleave', () => { if (!drag && hover) { hover = null; draw(); } });

stage.addEventListener('contextmenu', (e) => {
  if (e.target.closest('#toolbar')) return;
  const label = e.target.closest('.label'), ref = label ? { frame: label.dataset.frame, path: null } : hitTest(pointer(e));
  const f = !label && ref && frames.get(ref.frame);
  if (f?.design) { const el = design.hit(f, pointer(e)); return openContextMenu(e, el ? refTo(f, el) : { frame: f.name, path: null }); }
  // Right-clicking inside a selected parent keeps the parent, like dragging does.
  const pressed = elementOf(ref), within = pressed && selection.find((s) => elementOf(s)?.contains(pressed));
  openContextMenu(e, within ?? ref);
});

stage.addEventListener('dblclick', (e) => {
  if (e.target.closest('#toolbar, .label')) return;
  if (design.dblclick(pointer(e)) || tool !== 'select') return;
  const ref = hitTest(pointer(e));
  if (ref?.path) { select(ref); startEditing(ref); }
});

stage.addEventListener('wheel', (e) => {
  if (e.target.closest('#toolbar')) return;
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 24 : 1;
  if (e.ctrlKey || e.metaKey) return zoomAt(pointer(e), view.z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * scale)) * 0.006));
  const sideways = e.shiftKey && !e.deltaX;
  view = { ...view, x: view.x - (sideways ? e.deltaY : e.deltaX) * scale, y: view.y - (sideways ? 0 : e.deltaY) * scale };
  draw();
}, { passive: false });

/* ---------- Keyboard, clipboard, toolbar ---------- */

const typing = (target) => target.closest?.('input, textarea, select, [contenteditable]');

window.addEventListener('keydown', (e) => {
  if (typing(e.target)) { if (e.key === 'Escape') e.target.blur(); return; }
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const run = (fn) => { e.preventDefault(); fn(); };
  if (drag && key === 'escape' && drag.kind === 'design') return run(() => { const d = drag; drag = null; if (d.moved) design.up(d, e, true); else design.up({ ...d, click() {} }, e, false); });
  if (drag && key === 'escape' && drag.kind === 'loose') return run(() => { const d = drag; drag = null; d.cancel(); draw(); });
  const look = !drag && !e.target.closest?.('dialog') && textKey(e);
  if (look && selection.some((s) => s.path)) { if (restyleSelected(look)) return e.preventDefault(); if (key === 'u' || key === 'i' || key === 'b') return e.preventDefault(); }
  if (!drag && (loose.key(key, ctrl) || design.key(e, key, ctrl))) return e.preventDefault();
  if (ctrl && key === 'z') return run(e.shiftKey ? redo : undo);
  if (ctrl && key === 'y') return run(redo);
  if (ctrl && e.code === 'Backslash') return run(togglePanels);
  if (ctrl && e.altKey && e.code === 'KeyC') return run(copyLook);
  if (ctrl && e.shiftKey && !e.altKey && key === 'c') return run(copyForFigma);
  if (ctrl && e.altKey && e.code === 'KeyV') return run(pasteLook);
  if (ctrl && e.shiftKey && key === 'h') return run(toggleHidden);
  if (ctrl && key === 'l') return run(copyLink);
  if (ctrl && key === 's') return run(saveVersion);
  if (ctrl && key === 'd') return run(() => duplicate().catch(() => {}));
  if (ctrl && (key === '=' || key === '+')) return run(() => zoomCenter(1.25));
  if (ctrl && key === '-') return run(() => zoomCenter(0.8));
  if (ctrl && key === '0') return run(() => zoomCenter(1 / view.z));
  if (ctrl) return;
  if (e.code === 'Space' && !e.target.closest?.('button, a')) return run(() => { spaceHeld = true; hover = null; draw(); });
  if (e.shiftKey && e.code === 'Digit1') return run(() => fit([...frames.values()]));
  if (e.shiftKey && e.code === 'Digit2') return run(() => fit(selection.map(areaOf)));
  if (e.key === '?') return run(() => helpBox.showModal());
  if (key === 'v') return setTool('select');
  if (key === 'h') return setTool('hand');
  if (key === 'f') return setTool('frame');
  if (key === 'd') return setTool('design');
  if (key === 'r') return setTool('rect');
  if (key === 't') return setTool('text');
  if (e.shiftKey && key === 'a') return run(() => wrapSelected(true));
  if (e.shiftKey && key === 'i') return run(componentMenu);
  if (key === 'delete' || key === 'backspace') return run(removeSelected);
  if (key === 'escape') {
    if (tool !== 'select') return setTool('select');
    return selectParent();
  }
  if (key === 'enter' && !e.target.closest?.('button, a') && selection.length === 1 && selection[0].path) return run(() => startEditing(selection[0]));
  if (key.startsWith('arrow') && selectedElements().length) {
    return run(() => {
      const [{ f, el }] = selectedElements();
      const back = key === 'arrowup' || key === 'arrowleft', by = (e.shiftKey ? 10 : 1) * (back ? -1 : 1);
      if (!isAbsolute(f, el)) return moveElement(back ? -1 : 1);
      const side = key === 'arrowup' || key === 'arrowdown' ? 'top' : 'left';
      el.style[side] = `${Math.round((Number.parseFloat(f.doc.defaultView.getComputedStyle(el)[side]) || 0) + by)}px`;
      commit(f);
    });
  }
  if (key.startsWith('arrow') && selectedFrames().length) {
    return run(() => {
      const by = e.shiftKey ? 10 : 1;
      const dx = key === 'arrowleft' ? -by : key === 'arrowright' ? by : 0, dy = key === 'arrowup' ? -by : key === 'arrowdown' ? by : 0;
      const list = selectedFrames();
      changeBoxes(
        Object.fromEntries(list.map((f) => [f.name, boxOf(f)])),
        Object.fromEntries(list.map((f) => [f.name, { ...boxOf(f), x: f.x + dx, y: f.y + dy }])));
    });
  }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceHeld = false; draw(); } });
window.addEventListener('blur', () => { spaceHeld = false; });

function copy(e) {
  if (typing(e.target) || !selection.length || String(window.getSelection())) return false;
  const elements = selectedElements(), drawn = design.selected();
  if (design.editing()) return false;
  const text = drawn ? design.svgText(drawn.els) : elements.length ? elements.map((t) => t.el.outerHTML).join('\n') : selectedFrames()[0]?.html;
  if (!text) return false;
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
  return true;
}
window.addEventListener('copy', copy);
window.addEventListener('cut', (e) => { if (copy(e)) removeSelected(); });

const SVG = /^(<\?xml[^>]*>\s*|<!--[^]*?-->\s*|<!doctype svg[^>]*>\s*)*<svg[\s>]/i, isPicture = (file) => /^image\//.test(file.type), isSvg = (file) => file.type === 'image/svg+xml';

// Paste goes into what is selected. With nothing selected it becomes a frame of its own.
window.addEventListener('paste', (e) => {
  if (typing(e.target)) return;
  const text = e.clipboardData.getData('text/plain').trim(), files = [...e.clipboardData.files], copied = figmaCopy(e.clipboardData.getData('text/html'));
  const [target] = selectedElements(), f = target?.f ?? selectedFrames()[0], drawing = f?.design && design.svgOf(f) ? f : null;
  e.preventDefault();
  if (copied) return void pasteFigma(copied, drawing);
  if (files.length) return void pasteFiles(files, f?.doc ? f : null, target?.el);
  if (SVG.test(text) && (drawing || !f?.doc)) return void (drawing ? design.paste(drawing, text) : openSvg('graphic.svg', text));
  if (!text) return toast('There is nothing here that Canvas can paste');
  const isHtml = /^<[!a-z]/i.test(text);
  if (drawing && !isHtml) return design.pasteText(drawing, text);
  // With something selected, a piece of HTML goes into that frame. Whole pages become new frames.
  if (f?.doc && !drawing && !/^<(!doctype|html|head|body)\b/i.test(text)) {
    const holder = f.doc.createElement('template');
    if (isHtml) holder.innerHTML = text;
    else for (const part of text.split(/\n\s*\n/)) { const p = f.doc.createElement('p'); p.textContent = part.trim(); holder.content.append(p); }
    holder.content.querySelectorAll('svg[data-canvas]').forEach((svg) => svg.removeAttribute('data-canvas')); // copied from a Design frame
    return putInPage(f, target?.el, holder.content);
  }
  if (!isHtml) return toast('Select a frame first, then paste the text into it');
  addAndShow('pasted.html', text).catch(() => {});
});

function putInPage(f, after, content) {
  const made = [...content.children];
  if (!made.length) return;
  after && after !== f.doc.body ? after.after(content) : f.doc.body.append(content);
  selection = made.map((el) => refTo(f, el));
  commit(f);
}

async function pasteFiles(files, f, after) {
  const figma = files.find(isFig);
  if (figma) return void importFigma(figma, (name) => openPage(name));
  for (const file of files.filter(isPicture)) {
    if (isSvg(file)) { const text = await file.text(); if (f?.design) design.paste(f, text); else if (f) { const holder = f.doc.createElement('template'); holder.innerHTML = text.slice(Math.max(0, text.search(/<svg[\s>]/i))); putInPage(f, after, holder.content); } else await openSvg(file.name, text); } else if (f?.design) await design.placeImage(f, file);
    else if (f) await pictureInPage(f, after, file);
    else await openPicture(file);
  }
  const rest = files.filter((file) => !isPicture(file));
  if (rest.length) await importHtml(rest);
}

// In a web page a picture is an <img>, with its file in the assets folder.
async function pictureInPage(f, after, file) {
  try {
    const answer = await fetch(`/api/pictures?${new URLSearchParams({ page })}`, { method: 'POST', body: file }), got = await answer.json(), size = await createImageBitmap(file).catch(() => null);
    if (!answer.ok) return toast(got.error);
    if (!f.doc) return;
    const holder = f.doc.createElement('template'), img = f.doc.createElement('img');
    img.setAttribute('src', got.src);
    img.setAttribute('alt', '');
    if (size) { img.setAttribute('width', size.width); img.setAttribute('height', size.height); size.close(); }
    img.setAttribute('style', 'max-width: 100%; height: auto;');
    img.addEventListener('load', () => measure(f), { once: true });
    holder.content.append(img);
    putInPage(f, after?.isConnected ? after : null, holder.content);
  } catch { toast('The picture could not be saved. Is the Canvas server still running?'); }
}

// With nothing selected a picture becomes a Design frame of its own size.
async function openPicture(file) {
  const size = await createImageBitmap(file).catch(() => null);
  if (!size) return toast('That image could not be read');
  const { width: w, height } = size, name = file.name.replace(/\.\w+$/, '').replace(/[^a-z0-9 _-]+/gi, '-').replace(/^[^a-z0-9]+/i, '') || 'picture';
  size.close();
  if (file.size > 8e6) return toast('That image is over 8 MB. Use a smaller one.');
  try {
    const f = frames.get(await addFrame(`${name}.html`, newDesign(w, height), { ...freeSpot(), w, h: height, auto: false }));
    if (!f) return;
    await load(f);
    await design.placeImage(f, file, undefined, true);
    fit([f]);
  } catch { /* write() already showed the reason */ }
}

let pasting = false;
async function pasteFigma(bytes, into) {
  if (pasting) return;
  pasting = true;
  toast('Pasting from Figma…');
  try {
    const answer = await fetch(`/api/figma/paste${into ? '?layers' : ''}`, { method: 'POST', body: bytes });
    if (answer.status === 404) return toast('Restart the Canvas server, then paste again');
    const got = await answer.json();
    if (!answer.ok) return toast(got.error);
    if (!got.frames.length) return toast('There is nothing in that copy to show');
    if (into) {
      if (!design.svgOf(into)) return;
      for (const one of got.frames) {
        const doc = parse(one.html), fonts = [...doc.querySelectorAll('link[href*="fonts.googleapis.com"]')].flatMap((l) => new URL(l.href).searchParams.getAll('family').map((v) => v.split(':')[0]));
        design.paste(into, doc.querySelector('body > svg').outerHTML.replace('<svg', '<svg data-canvas="layers"'), undefined, { middle: true, fonts });
      }
    } else {
      const spot = freeSpot(), left = Math.min(...got.frames.map((one) => one.box.x)), top = Math.min(...got.frames.map((one) => one.box.y));
      const made = await addFrames(got.frames.map((one) => ({ ...one, box: { ...one.box, x: spot.x + one.box.x - left, y: spot.y + one.box.y - top } })));
      const list = made.map((name) => frames.get(name)).filter(Boolean);
      await Promise.all(list.map(load));
      if (list.length) fit(list);
    }
    toast(got.absent ? 'Pasted. Figma does not copy pictures along, so those places are grey. Import the .fig file to get them.' : 'Pasted from Figma');
  } catch { toast('That could not be pasted'); } finally { pasting = false; }
}
stage.addEventListener('dragover', (e) => e.preventDefault());
stage.addEventListener('drop', async (e) => {
  e.preventDefault();
  const files = [...e.dataTransfer.files].filter((f) => !isFig(f)), figma = [...e.dataTransfer.files].find(isFig);
  if (figma) return void importFigma(figma, (name) => openPage(name));
  const pictures = files.filter(isPicture), over = design.frameAt(pointer(e)), spot = over && design.inFrame(over, pointer(e));
  for (const file of pictures) {
    if (!over?.design) await pasteFiles([file], over?.doc ? over : null);
    else if (isSvg(file)) design.paste(over, await file.text(), spot);
    else await design.placeImage(over, file, spot);
  }
  if (files.length > pictures.length) await importHtml(files.filter((f) => !pictures.includes(f)));
});

// An SVG dropped on the canvas becomes a Design frame of its own size.
async function openSvg(fileName, text) {
  const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  const [, , vw, vh] = (svg.getAttribute('viewBox') ?? '').split(/[ ,]+/).map(Number), size = (a, v) => Math.round(Number.parseFloat(/%/.test(svg.getAttribute(a) ?? '') ? '' : svg.getAttribute(a)) || v || 400);
  const w = Math.max(40, size('width', vw)), height = Math.max(40, size('height', vh)), name = fileName.replace(/\.svg$/i, '').replace(/[^a-z0-9 _-]+/gi, '-').replace(/^[^a-z0-9]+/i, '') || 'design';
  try {
    const made = await addFrame(`${name}.html`, newDesign(w, height), { ...freeSpot(), w, h: height, auto: false }), f = frames.get(made);
    if (!f) return;
    await load(f);
    design.paste(f, text);
    fit([f]);
  } catch { /* write() already showed the reason */ }
}

for (const button of document.querySelectorAll('[data-tool]')) button.addEventListener('click', () => setTool(button.dataset.tool));
$('undo').addEventListener('click', undo);
$('redo').addEventListener('click', redo);
$('help').addEventListener('click', () => helpBox.showModal());
$('panels').addEventListener('click', togglePanels);
$('full').addEventListener('click', toggleFullScreen);
document.addEventListener('fullscreenchange', () => $('full').setAttribute('aria-pressed', !!document.fullscreenElement));
$('zoom-in').addEventListener('click', () => zoomCenter(1.25));
$('zoom-out').addEventListener('click', () => zoomCenter(0.8));
$('zoom-fit').addEventListener('click', () => fit([...frames.values()]));
$('shape-more').addEventListener('click', () => {
  const r = $('shape').getBoundingClientRect();
  showMenu(r.left, r.top - 40 - SHAPES.length * 28, SHAPES.map(([kind, label, keys]) => item(label, () => setTool(kind), { keys, checked: kind === lastShape })));
});
async function componentMenu() {
  const f = design.selected()?.f ?? selectedFrames().find((x) => x.design && !x.version) ?? ([...frames.values()].filter((x) => x.design && !x.version).length === 1 ? [...frames.values()].find((x) => x.design && !x.version) : null), r = $('components').getBoundingClientRect();
  await design.loadElsewhere();
  const list = design.catalog();
  const items = list.length ? list.map(({ id, name, place }) => item(name, () => (f ? design.place(id, f) : toast('Select the Design frame to put it in first')), { keys: place }))
    : [item('No components yet. Select layers in a Design frame and press Ctrl+Alt+K.', () => {}, { disabled: true })];
  showMenu(r.left, r.top - 24 - items.length * 28, items);
}
$('components').addEventListener('click', componentMenu);
$('preset').addEventListener('change', (e) => {
  const drawing = e.target.value.startsWith('d'), [w, height] = e.target.value.replace(/^d/, '').split('x').map(Number);
  const label = w < 600 ? 'phone' : w < 1100 ? 'tablet' : 'desktop';
  e.target.value = '';
  e.target.blur();
  if (drawing) return void addAndShow('design.html', newDesign(w, height), { ...freeSpot(), w, h: height, auto: false }).catch(() => {});
  addAndShow(`${label}.html`, blank(label[0].toUpperCase() + label.slice(1), w), { ...freeSpot(), w, h: height, auto: true }).catch(() => {});
});
$('insert').addEventListener('change', (e) => { const kind = e.target.value; e.target.value = ''; e.target.blur(); insert(kind); });
new ResizeObserver(draw).observe(stage);

$('preview').onclick = previewMain;
for (const el of document.querySelectorAll('[data-icon]')) el.replaceChildren(icon(el.dataset.icon));
setTool('select');
const linkTarget = targetFromHash();
page = pageFromHash() || localStorage.getItem('canvas-page') || '';
if (page) enterPage(page);
const events = new EventSource('/api/events');
events.onmessage = refresh;
let arrived = false;
events.onopen = async () => {
  await refresh();
  if (arrived) return;
  arrived = true;
  await Promise.all([...frames.values()].map((f) => f.ready)); // let the first fit finish
  if (linkTarget) goTo(linkTarget);
};
events.onerror = () => toast('Lost connection to the Canvas server. Is it still running?');
