const DOWNLOADS = {"app":"downloads/canvas-0.24.1.zip","plugin":"downloads/canvas-plugin-1.1.0.zip"};
// Remembers which folder the user chose, for the pages and the service worker: { root, kind: 'folder' | 'browser', designs }.
// `designs` is true when the folder holds the designs themselves, and not a folder "frames" with them.
function store(mode, use) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('canvas', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keep');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, work = db.transaction('keep', mode), request = use(work.objectStore('keep'));
      work.oncomplete = () => { db.close(); resolve(request.result); };
      work.onerror = work.onabort = () => { db.close(); reject(work.error); };
    };
  });
}
const readStore = async () => (await store('readonly', (s) => s.get('place'))) ?? {};
const writeStore = (place) => store('readwrite', (s) => s.put(place, 'place'));

// Starts the online version: asks where designs are saved, then loads the same app as on the desktop.
// build.mjs puts store.js in front of this, and names the app's script in data-app.
/* global readStore, writeStore, DOWNLOADS */

const app = document.querySelector('script[data-app]').dataset.app;
const canPick = 'showDirectoryPicker' in window;
const tabs = new BroadcastChannel('canvas');
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

/* ---------- Live updates ---------- */

// The service worker cannot hold a connection open, so it sends its updates on a channel.
window.EventSource = class {
  constructor() {
    this.channel = new BroadcastChannel('canvas');
    this.channel.onmessage = (e) => { if (e.data === 'changed') this.onmessage?.(e); };
    setTimeout(() => this.onopen?.());
  }
  close() { this.channel.close(); }
};
tabs.onmessage = (e) => { if (e.data === 'moved') location.reload(); }; // another tab chose another folder

const tell = (message) => navigator.serviceWorker.controller?.postMessage(message);

// Changes made by other programs, such as Claude or a code editor.
async function follow({ root, designs }) {
  const inCanvas = (path) => (designs && !path.startsWith('.canvas/') ? `frames/${path}` : path);
  if ('FileSystemObserver' in window) {
    try {
      const seen = new FileSystemObserver((records) => {
        const changed = records.map((r) => inCanvas(r.relativePathComponents.join('/'))).filter((p) => !p.endsWith('.crswap'));
        if (changed.length) tell({ changed });
      });
      await seen.observe(root, { recursive: true });
      return;
    } catch { /* not for this folder: look every few seconds instead */ }
  }
  let before = null;
  const look = async () => {
    const now = new Map();
    const walk = async (dir, at) => {
      for await (const entry of dir.values()) {
        if (entry.kind === 'directory') await walk(entry, `${at}/${entry.name}`);
        else if (/\.(html|css|json|svg)$/i.test(entry.name)) now.set(`${at}/${entry.name}`, (await entry.getFile()).lastModified);
      }
    };
    try {
      if (!document.hidden) {
        await walk(designs ? root : await root.getDirectoryHandle('frames'), 'frames');
        const changed = before ? [...new Set([...now.keys(), ...before.keys()])].filter((p) => now.get(p) !== before.get(p)) : [];
        before = now;
        if (changed.length) tell({ changed });
      }
    } catch { /* a file went away while looking */ }
    setTimeout(look, 3000);
  };
  look();
}

/* ---------- Downloads ---------- */

// The download starts at once, and a window says what to do next.
function nextSteps(kind) {
  const code = (text, className = '') => make('code', { textContent: text, className }), step = (...parts) => make('li', {}, ...parts);
  const link = (text, href) => make('a', { textContent: text, href, target: '_blank', rel: 'noopener' });
  const [title, note, ...steps] = kind === 'app' ? ['Set up the Canvas app', 'The app is for Windows. It works without the internet, can import .fig files, and connects to Claude.',
    step('Install ', link('Node.js', 'https://nodejs.org'), ', version 20 or newer, if you do not have it.'),
    step('Unzip the download, and keep the ', code('canvas'), ' folder where you like.'),
    step('Open ', code('Canvas.exe'), ' in it. If Windows does not know the app, choose More info, then Run anyway.')]
    : ['Set up the Claude plugin', 'Claude Code can then see what you select in the Canvas app and edit your frames. It does not work with Canvas in the browser, so get the app first.',
      step('Unzip the download, and keep the ', code('canvas-plugin'), ' folder. Claude reads the plugin from there.'),
      step('Open a terminal in that folder and run:', code('claude plugin marketplace add ./', 'command')),
      step('Then run this, with the folder of your Canvas app:', code('claude plugin install canvas@canvas-local --config canvas_folder="C:\\canvas"', 'command')),
      step('Start a new Claude session.')];
  const box = make('dialog', { className: 'start steps' }, make('h1', { textContent: title }), make('p', { textContent: note }), make('ol', {}, ...steps),
    make('div', { className: 'choices' }, make('button', { type: 'button', className: 'main', textContent: 'Done', onclick: () => box.close() }), make('a', { href: DOWNLOADS[kind], download: '', textContent: 'Download again' })));
  box.addEventListener('close', () => box.remove());
  box.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(box);
  box.showModal();
}
const downloadLink = (kind, text) => make('a', { href: DOWNLOADS[kind], download: '', textContent: text, onclick: () => nextSteps(kind) });

/* ---------- Where designs are saved ---------- */

async function has(dir, name) { try { await dir.getDirectoryHandle(name); return true; } catch { return false; } }

// Whether there are Canvas frames this many folders down: 2 is <file>/<page>/<frame>.html, seen from the designs folder.
async function holdsFrames(root, depth) {
  let looked = 0;
  const look = async (dir, down) => {
    for await (const entry of dir.values()) {
      if (++looked > 1000) return false;
      if (down) { if (entry.kind === 'directory' && !entry.name.startsWith('.') && await look(entry, down - 1)) return true; }
      else if (entry.kind === 'file' && /\.html$/i.test(entry.name) && /<meta[^>]*name=["']canvas["']/i.test(await (await entry.getFile()).slice(0, 5000).text())) return true;
    }
    return false;
  };
  return look(root, depth);
}

async function pickFolder() {
  let root = await window.showDirectoryPicker({ id: 'canvas', mode: 'readwrite' });
  if (root.name === '.canvas') throw new Error('“.canvas” holds what Canvas remembers, such as frame positions, and not your designs. Choose the folder your designs are in.');
  if (!await has(root, 'frames') && await holdsFrames(root, 2)) return { root, kind: 'folder', designs: true };
  if (!await has(root, 'frames')) for (const [depth, what] of [[1, 'one project'], [0, 'one page of a project']]) {
    if (await holdsFrames(root, depth)) throw new Error(`“${root.name}” is ${what}. Choose the folder that holds all your projects.`);
  }
  // Browsers do not follow links, and Canvas on Windows makes "frames" one when another folder is chosen for the files.
  if (!await has(root, 'frames') && await has(root, '.canvas')) throw new Error('The files of this Canvas are in another folder, which the browser cannot reach from here. Choose that folder instead. Canvas on your computer shows it on the home page, after “Saved in”.');
  // A Canvas folder has "frames" in it. In a folder with other things, Canvas makes a folder of its own.
  if (!await has(root, 'frames')) {
    let empty = true;
    for await (const _ of root.keys()) { empty = false; break; }
    if (!empty) root = await root.getDirectoryHandle('Canvas', { create: true });
  }
  return { root, kind: 'folder' };
}

async function useBrowser() {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('canvas', { create: true });
  navigator.storage.persist?.();
  if (!await has(root, 'frames')) { // the sample page, to have something to try
    for (const file of await (await fetch('/sample/files.json')).json()) {
      const parts = file.split('/'), name = parts.pop(), data = await (await fetch(`/sample/${parts.concat(name).map(encodeURIComponent).join('/')}`)).blob();
      let dir = await root.getDirectoryHandle('frames', { create: true });
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
      const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await out.write(data);
      await out.close();
    }
  }
  return { root, kind: 'browser' };
}

async function resetServer() {
  const { port1, port2 } = new MessageChannel(), done = new Promise((resolve) => { port1.onmessage = resolve; setTimeout(resolve, 3000); });
  navigator.serviceWorker.controller.postMessage('reset', [port2]);
  await done;
}

// Shows the choice and waits for it. `place` is what was chosen before, `change` is true from the home page.
function ask(place, change = false) {
  return new Promise((resolve) => {
    const error = make('p', { className: 'error', role: 'alert' });
    const act = (fn) => async (e) => {
      const button = e.currentTarget;
      error.textContent = '';
      button.disabled = true;
      try { const chosen = await fn(); if (chosen) { box.close(); box.remove(); resolve(chosen); } } catch (problem) {
        if (problem.name !== 'AbortError') error.textContent = problem.name === 'SecurityError' || problem.name === 'NotAllowedError' ? 'The browser did not allow that folder. Try another one.' : problem.message;
      }
      button.disabled = false;
    };
    const button = (text, fn, className = '') => make('button', { type: 'button', textContent: text, className, onclick: act(fn) });
    const again = !change && place.kind === 'folder';
    const buttons = [];
    if (again) buttons.push(button(`Open “${place.root.name}”`, async () => { if (await place.root.requestPermission({ mode: 'readwrite' }) === 'granted') return place; error.textContent = 'Canvas needs your permission to open this folder.'; return null; }, 'main'));
    if (canPick) buttons.push(button(again ? 'Choose another folder' : 'Choose a folder', pickFolder, again ? '' : 'main'));
    if (!change || place.kind !== 'browser') buttons.push(button(canPick ? 'Save in this browser instead' : 'Start designing', useBrowser, canPick ? '' : 'main'));
    if (change) buttons.push(make('button', { type: 'button', textContent: 'Cancel', onclick: () => { box.close(); box.remove(); resolve(null); } }));

    const title = again ? 'Open your designs again' : change ? 'Choose where designs are saved' : 'Design websites in real HTML';
    const text = again ? 'The browser may ask for your permission before Canvas can use the folder.'
      : canPick ? 'Choose a folder on your computer. Every frame is saved there as an ordinary HTML file, and nothing is uploaded.'
      : 'Your designs are saved in this browser, and nothing is uploaded. To save them as files in a folder, open this page in Chrome or Edge on a computer.';
    const box = make('dialog', { className: 'start' }, make('h1', { textContent: title }), make('p', { textContent: text }),
      ...(canPick && !again ? [make('p', { className: 'hint', textContent: 'Do you use Canvas on this computer already? Choose the folder your files are saved in to open them here. Designs saved in this browser are lost if you clear its data.' })] : []),
      make('div', { className: 'choices' }, ...buttons), error,
      ...(change ? [] : [make('p', { className: 'get' }, 'Or work on your computer: ', downloadLink('app', 'Download the app'), downloadLink('plugin', 'Claude plugin'))]));
    box.addEventListener('cancel', (e) => { e.preventDefault(); if (change) { box.close(); box.remove(); resolve(null); } });
    box.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(box);
    box.showModal();
  });
}

async function choose(place, change) {
  const chosen = await ask(place, change);
  if (!chosen) return null;
  await writeStore({ root: chosen.root, kind: chosen.kind, designs: !!chosen.designs });
  await resetServer();
  return chosen;
}

/* ---------- Start ---------- */

async function connect() {
  if (!('serviceWorker' in navigator) || !navigator.storage?.getDirectory) throw new Error('This browser cannot run Canvas. Use a recent version of Chrome, Edge, Firefox or Safari, and not a private window.');
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  const { active } = await navigator.serviceWorker.ready;
  if (navigator.serviceWorker.controller) return;
  const control = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(true), { once: true }));
  active.postMessage('claim');
  // A forced reload leaves the page without its worker, and an ordinary one brings it back.
  if (!await Promise.race([control, new Promise((resolve) => setTimeout(resolve, 4000))])) { location.reload(); await new Promise(() => {}); }
}

try {
  await connect();
  let place = await readStore();
  // A folder that was deleted or renamed: ask again.
  if (place.root) try { await place.root.keys().next(); } catch (error) { if (error.name === 'NotFoundError') place = {}; }
  const ready = place.root && (place.kind === 'browser' || await place.root.queryPermission({ mode: 'readwrite' }) === 'granted');
  if (!ready) place = await choose(place);
  setInterval(() => tell('awake'), 20000);
  if (place.kind === 'folder') follow(place);
  document.querySelector('.home #top')?.append(make('nav', { className: 'downloads', ariaLabel: 'Downloads' }, downloadLink('plugin', 'Claude plugin'), downloadLink('app', 'Download app')));
  const tools = document.querySelector('.home .tools');
  if (tools) {
    tools.after(make('p', { className: 'place' }, make('span', { textContent: place.kind === 'folder' ? `Saved on this computer, in “${place.root.name}”` : 'Saved in this browser' }),
      ...(canPick || place.kind === 'folder' ? [make('button', { type: 'button', textContent: 'Change', onclick: async () => { if (await choose(place, true)) { tabs.postMessage('moved'); location.reload(); } } })] : [])));
  }
  await import(`./${app}`);
} catch (error) {
  console.error(error);
  document.body.append(make('div', { className: 'start failed', role: 'alert' }, make('h1', { textContent: 'Canvas could not start' }), make('p', { textContent: error.message })));
}
