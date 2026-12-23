// Canvas 0.24.1, online version. Made by web/build.mjs.
const VERSION = "0.24.1";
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

// Stand-ins for the parts of Node.js that server.mjs uses, on top of a folder the browser may write to.
// build.mjs puts this file and server.mjs together into sw.js. Paths look like /canvas/frames/<file>/…

// With `designs`, the folder holds the designs themselves: it stands for /canvas/frames, and has .canvas in it.
function nodeFor(root, designs, version, onwrite) {
  const ROOT = '/canvas';

  /* path */
  const clean = (text) => {
    const out = [];
    for (const part of text.split(/[\\/]+/)) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); }
    return `/${out.join('/')}`;
  };
  const path = {
    sep: '/',
    join: (...parts) => clean(parts.join('/')),
    resolve: (dir, ...rest) => rest.reduce((from, to) => clean(to.startsWith('/') ? to : `${from}/${to}`), clean(dir)),
    dirname: (p) => clean(p.slice(0, p.lastIndexOf('/'))),
    basename: (p) => p.slice(p.lastIndexOf('/') + 1),
    extname: (p) => /[^.]?(\.[^.]*)$/.exec(p.slice(p.lastIndexOf('/') + 1).replace(/^\.+/, ''))?.[1] ?? '',
  };

  /* Buffer: only what is needed to read text and the first bytes of pictures */
  class Buffer extends Uint8Array {
    static alloc(size) { return new Buffer(size); }
    static concat(list) {
      const all = new Buffer(list.reduce((n, b) => n + b.length, 0));
      let at = 0;
      for (const b of list) { all.set(b, at); at += b.length; }
      return all;
    }
    toString(kind = 'utf8', from = 0, to = this.length) {
      const part = this.subarray(from, to);
      return kind === 'latin1' ? String.fromCharCode(...part) : new TextDecoder().decode(part);
    }
    readUIntLE(at, size) { let n = 0; for (let i = size - 1; i >= 0; i--) n = n * 256 + this[at + i]; return n; }
    readUIntBE(at, size) { let n = 0; for (let i = 0; i < size; i++) n = n * 256 + this[at + i]; return n; }
    readUInt16LE(at) { return this.readUIntLE(at, 2); }
    readUInt32LE(at) { return this.readUIntLE(at, 4); }
    readUInt16BE(at) { return this.readUIntBE(at, 2); }
    readUInt32BE(at) { return this.readUIntBE(at, 4); }
  }

  /* fs */
  const partsOf = (p) => clean(p).split('/').slice(designs && clean(p).startsWith(`${ROOT}/frames`) ? 3 : 2);
  // The browser's errors get the codes that Node.js would give.
  const coded = (error) => {
    if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') return Object.assign(new Error('That no longer exists'), { code: 'ENOENT' });
    if (error.name === 'NotAllowedError') return Object.assign(new Error('Canvas may no longer use this folder. Reload the page to allow it again.'), { status: 403 });
    if (error.name === 'QuotaExceededError') return Object.assign(new Error('There is no space left to save this'), { status: 507 });
    return error;
  };
  const guard = (fn) => async (...args) => { try { return await fn(...args); } catch (error) { throw coded(error); } };
  async function dirOf(parts, create = false) {
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }
  async function parentOf(p, create = false) {
    const parts = partsOf(p), name = parts.pop();
    return [await dirOf(parts, create), name];
  }
  async function find(p) {
    const [dir, name] = await parentOf(p);
    try { return await dir.getFileHandle(name); } catch (error) { if (error.name !== 'TypeMismatchError') throw error; }
    return dir.getDirectoryHandle(name);
  }
  async function put(dir, name, data) {
    const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
    try { await out.write(data); } catch (error) { await out.abort().catch(() => {}); throw error; }
    await out.close();
  }
  async function copyInto(from, dir, name) {
    if (from.kind === 'file') return put(dir, name, await from.getFile());
    const to = await dir.getDirectoryHandle(name, { create: true });
    for await (const child of from.values()) await copyInto(child, to, child.name);
  }

  const watchers = [];
  const changed = (p) => {
    const at = clean(p);
    for (const w of watchers) {
      if (!at.startsWith(`${w.dir}/`)) continue;
      const rest = at.slice(w.dir.length + 1);
      if (w.deep || !rest.includes('/')) w.tell('change', rest);
    }
  };

  const fsp = {
    readFile: guard(async (p, kind) => {
      const [dir, name] = await parentOf(p), file = await (await dir.getFileHandle(name)).getFile();
      return kind ? file.text() : file;
    }),
    writeFile: guard(async (p, data) => { await put(...await parentOf(p), data); changed(p); }),
    readdir: guard(async (p, options) => {
      const list = [];
      for await (const entry of (await dirOf(partsOf(p))).values()) list.push(options?.withFileTypes ? { name: entry.name, isDirectory: () => entry.kind === 'directory' } : entry.name);
      return list;
    }),
    mkdir: guard(async (p, options) => { if (options?.recursive) await dirOf(partsOf(p), true); else { const [dir, name] = await parentOf(p); await dir.getDirectoryHandle(name, { create: true }); } changed(p); }),
    rm: guard(async (p, options) => {
      try { const [dir, name] = await parentOf(p); await dir.removeEntry(name, { recursive: !!options?.recursive }); } catch (error) { if (!options?.force || error.name !== 'NotFoundError') throw error; }
      changed(p);
    }),
    cp: guard(async (from, to) => { const source = await find(from); await copyInto(source, ...await parentOf(to, true)); changed(to); }),
    // Browsers cannot move folders, so this copies everything first and only then removes the original.
    rename: guard(async (from, to) => {
      if (clean(from) === clean(to)) return;
      const source = await find(from), [oldDir, oldName] = await parentOf(from), [newDir, newName] = await parentOf(to);
      if (clean(from).toLowerCase() === clean(to).toLowerCase()) { // On Windows both names are the same file, so go through a third
        const between = `${newName}.renaming`;
        await copyInto(source, newDir, between);
        await oldDir.removeEntry(oldName, { recursive: true });
        await copyInto(await find(`${path.dirname(to)}/${between}`), newDir, newName);
        await newDir.removeEntry(between, { recursive: true });
      } else {
        await copyInto(source, newDir, newName);
        await oldDir.removeEntry(oldName, { recursive: true });
      }
      changed(from);
      changed(to);
    }),
    open: guard(async (p) => {
      const file = await fsp.readFile(p);
      return {
        stat: async () => ({ size: file.size, mtimeMs: file.lastModified }),
        read: async (into, offset, length, at) => { const got = new Uint8Array(await file.slice(at, at + length).arrayBuffer()); into.set(got, offset); return { bytesRead: got.length, buffer: into }; },
        close: async () => {},
      };
    }),
  };
  const fs = {
    mkdirSync() {}, // sw.js makes these folders before the server starts
    readFileSync: () => JSON.stringify({ version }),
    existsSync: (p) => find(p).then(() => true, () => false), // build.mjs puts an `await` in front
    watch: (dir, ...rest) => { watchers.push({ dir: clean(dir), tell: rest.at(-1), deep: rest.length > 1 }); },
  };

  /* crypto: SHA-1, which has to answer at once */
  function sha1(bytes) {
    const size = bytes.length, words = new Uint32Array((((size + 8) >> 6) + 1) * 16), w = new Uint32Array(80);
    for (let i = 0; i < size; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    words[size >> 2] |= 0x80 << (24 - (size % 4) * 8);
    words[words.length - 2] = Math.floor(size / 0x20000000);
    words[words.length - 1] = size << 3;
    const roll = (n, by) => (n << by) | (n >>> (32 - by));
    let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    for (let at = 0; at < words.length; at += 16) {
      let [a, b, c, d, e] = h;
      for (let i = 0; i < 80; i++) {
        w[i] = i < 16 ? words[at + i] : roll(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
        const t = (roll(a, 5) + f + e + k + w[i]) | 0;
        e = d; d = c; c = roll(b, 30); b = a; a = t;
      }
      h = [h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e].map((n) => n | 0);
    }
    return h.map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }
  const crypto = {
    randomUUID: () => self.crypto.randomUUID(),
    createHash: () => { let data; return { update(d) { data = typeof d === 'string' ? new TextEncoder().encode(d) : d; return this; }, digest: () => sha1(data) }; },
  };

  /* http: server.mjs hands over its request handler, and sw.js calls it */
  let handler;
  const http = { createServer(fn) { handler = fn; return { on() {}, listen() {} }; } };
  async function answer(request) {
    const url = new URL(request.url), sent = request.body === null && request.method === 'GET' ? null : new Buffer(await request.arrayBuffer());
    return new Promise((resolve, reject) => {
      let status = 200, headers = {};
      const chunks = [];
      const res = {
        headersSent: false, writableEnded: false, on() {},
        writeHead(code, more) { status = code; headers = more; this.headersSent = true; },
        write(chunk) { chunks.push(chunk); },
        end(chunk) { if (chunk !== undefined) chunks.push(chunk); this.writableEnded = true; resolve(new Response(new Blob(chunks), { status, headers })); },
      };
      const req = { method: request.method, url: url.pathname + url.search, headers: { host: 'localhost:4400' }, on() {}, async* [Symbol.asyncIterator]() { if (sent) yield sent; } };
      handler(req, res).catch(reject);
    });
  }
  // The server's live updates go to every open tab.
  const listen = () => handler({ method: 'GET', url: '/api/events', headers: { host: 'localhost:4400' }, on() {} }, { on() {}, writeHead() {}, write(text) { if (text.startsWith('data:')) onwrite(); } });

  return {
    answer, listen, changed,
    modules: {
      http, fs, fsp, path, crypto, Buffer,
      fileURLToPath: () => `${ROOT}/server.mjs`,
      pipeline: null, Worker: null, process: { env: {}, exit() {} },
      setInterval: () => ({ unref() {} }), // only keeps connections open, and there are none
    },
  };
}

// The kind and size of a picture, from its first bytes.
function imageType(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { ext: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: 'jpg', ...jpgSize(b) };
  if (b.toString('latin1', 0, 3) === 'GIF') return { ext: 'gif', w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.toString('latin1', 8, 12) === 'WEBP') return { ext: 'webp', ...webpSize(b) };
  if (b.toString('latin1', 4, 8) === 'ftyp') return { ext: 'avif' };
  return null;
}
function jpgSize(b) {
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const kind = b[i + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return {};
}
function webpSize(b) {
  const kind = b.toString('latin1', 12, 16);
  if (b.length < 30) return {};
  if (kind === 'VP8X') return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
  return kind === 'VP8 ' ? { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff } : {};
}

async function startServer({ http, fs, fsp, path, crypto, pipeline, Worker, fileURLToPath, Buffer, process, setInterval }) {
// Canvas server: no dependencies. Frames are plain HTML files in ./frames/<file>/<page>/.










const ROOT = path.dirname(fileURLToPath('file:///canvas/server.mjs'));
const APP = path.join(ROOT, 'app');
const FRAMES = path.join(ROOT, 'frames');
const DATA = path.join(ROOT, '.canvas');
const TRASH = path.join(DATA, 'trash');
const LAYOUT = path.join(DATA, 'layout.json');
const ORDER = path.join(DATA, 'order.json');
const SELECTION = path.join(DATA, 'selection.json');
const PORT = Number(process.env.PORT) || 4400;
const GAP = 120;
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; // of the running server; the desktop app compares it with the file

const PLACES = path.join(DATA, 'folders'); // positions and order for design folders that are not in use now

for (const dir of [DATA, TRASH]) fs.mkdirSync(dir, { recursive: true });
try { fs.mkdirSync(FRAMES, { recursive: true }); } catch { /* a link to a folder that is away, see readTree() */ }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

const hashOf = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
const fail = (status, message) => Object.assign(new Error(message), { status });

function checkName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9 _.-]*\.html$/i.test(name) || name.includes('..')) {
    throw fail(400, 'Frame names can use letters, numbers, spaces, dashes and dots');
  }
  return name;
}

// Files and pages are folders: frames/<file>/<page>/<frame>.html. "assets" folders hold images and shared CSS.
function checkFolder(name) {
  name = String(name ?? '').trim();
  if (!name || name.length > 60 || /[<>:"/\\|?*\x00-\x1f]|^\.|\.$/.test(name) || /^(assets|con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) {
    throw fail(400, 'That name cannot be used. Avoid / \\ : * ? " < > |');
  }
  return name;
}
function splitPage(page) {
  const parts = String(page ?? '').split('/');
  if (parts.length !== 2) throw fail(400, 'Unknown page');
  return parts.map(checkFolder);
}
const pageDir = (page) => path.join(FRAMES, ...splitPage(page));
const framePath = (page, name) => path.join(pageDir(page), checkName(name));

const foldersIn = async (dir) => (await fsp.readdir(dir, { withFileTypes: true }))
  .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name.toLowerCase() !== 'assets').map((d) => d.name)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

async function uniqueFolder(dir, wanted, except) {
  const base = checkFolder(wanted);
  const taken = new Set((await foldersIn(dir)).filter((n) => n !== except).map((n) => n.toLowerCase()));
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}

// Windows can briefly lock a folder that was just read.
async function move(from, to) {
  for (let tries = 0; ; tries++) {
    try { return await fsp.rename(from, to); } catch (error) {
      if (error.code === 'ENOENT') throw fail(404, 'That no longer exists');
      if (error.code === 'EXDEV') { // the designs can be on another drive than .canvas
        try { await fsp.cp(from, to, { recursive: true, preserveTimestamps: true }); } catch (problem) { await fsp.rm(to, { recursive: true, force: true }).catch(() => {}); throw problem; }
        return await fsp.rm(from, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
      }
      if (tries > 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
}

async function readOrder() {
  try { return JSON.parse(await fsp.readFile(ORDER, 'utf8')); } catch { return {}; }
}

// Everything on disk, in the order it was added. Shape: { file: [page, …] }
async function readTree() {
  const known = await readOrder();
  const arrange = (names, order) => [...order.filter((n) => names.includes(n)), ...names.filter((n) => !order.includes(n))];
  const tree = {};
  let names;
  try { names = await foldersIn(FRAMES); } catch { throw fail(503, 'The folder with your files was not found. Connect its drive, or choose another folder on the home page.'); }
  watchFrames();
  for (const file of arrange(names, Object.keys(known))) {
    tree[file] = arrange(await foldersIn(path.join(FRAMES, file)), known[file] ?? []);
  }
  if (JSON.stringify(tree) !== JSON.stringify(known)) await fsp.writeFile(ORDER, JSON.stringify(tree, null, 2) + '\n');
  return tree;
}

const renameKeys = (object, change) => Object.fromEntries(Object.entries(object).map(([k, v]) => [change(k), v]));
const movePrefix = (from, to) => (key) => (key.startsWith(`${from}/`) ? `${to}/${key.slice(from.length + 1)}` : key);

// Shared styles of a file: named colors and text looks for its Design frames.
const stylesPath = (page) => path.join(FRAMES, splitPage(page)[0], 'styles.json');
async function readStyles(page) {
  let text;
  try { text = await fsp.readFile(stylesPath(page), 'utf8'); } catch { return { hash: null, data: {} }; }
  try { return { hash: hashOf(text), data: JSON.parse(text) }; } catch { return { hash: hashOf(text), data: null }; }
}

async function readLayout() {
  let text;
  try { text = await fsp.readFile(LAYOUT, 'utf8'); } catch { return {}; }
  try { return JSON.parse(text); } catch { throw fail(500, '.canvas/layout.json is not valid JSON'); }
}
const writeLayout = (layout) => fsp.writeFile(LAYOUT, JSON.stringify(layout, null, 2) + '\n');

// Requests that read and then write files run one at a time.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

// Optional size hint inside a frame: <meta name="canvas" content="width=390, height=auto">
function sizeHint(html) {
  const tag = html.match(/<meta[^>]*name=["']canvas["'][^>]*>/i)?.[0] ?? '';
  const w = Number(tag.match(/width=(\d+)/i)?.[1]) || 1440;
  const h = Number(tag.match(/height=(\d+)/i)?.[1]);
  return { w, h: h || 900, auto: !h };
}

// A version is a frame that carries <meta name="canvas-version" content="home.html" data-section="Hero" data-number="1" …>.
const escapeAttr = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const unescapeAttr = (text) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
const VERSION_TAG = /[ \t]*<meta name="canvas-version"[^>]*>\n?/;
function versionOf(html) {
  const tag = html.match(VERSION_TAG)?.[0];
  if (!tag) return undefined;
  const attr = (name) => unescapeAttr(tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? '');
  return { of: attr('content'), section: attr('data-section'), number: Number(attr('data-number')) || 1, at: attr('data-at') };
}
const clients = new Set(); // open tabs, waiting for changes
let timer;
const VERSION_PAUSE = 3 * 60 * 1000; // a break this long starts a new version
const rounds = new Map();   // "page/frame/section" -> { by, last }: the round of edits in progress
const savedHere = new Set(); // content hashes written by the editor, to tell them from outside edits

let assetRev = 0, watcher = null;

// On a page with many frames, plain drawings load when they come into view. Web frames, versions and
// components are needed for links between frames, so those always load.
const MANY = 40;
const weights = new Map(); // how heavy each picture from Figma is: megapixels or megabytes, whichever is more. The names follow the content.
async function weigh(file, name) {
  if (!weights.has(name)) {
    let size = null, bytes = 0;
    try {
      const open = await fsp.open(path.join(FRAMES, file, 'assets', name));
      try { bytes = (await open.stat()).size; const head = Buffer.alloc(65536), { bytesRead } = await open.read(head, 0, head.length, 0); size = imageType(head.subarray(0, bytesRead)); } finally { await open.close(); }
    } catch { /* missing, or not a known kind */ }
    weights.set(name, Math.round(Math.max((size?.w ?? 0) * (size?.h ?? 0), bytes) / 1e5) / 10);
  }
  return weights.get(name);
}
async function later(html, file) {
  if (!/<meta name="canvas-type" content="design">/.test(html) || VERSION_TAG.test(html) || html.includes('data-component=') || html.includes('data-instance=')) return {};
  const pictures = {};
  for (const [, name] of html.matchAll(/"\.\.\/assets\/([0-9a-f]{40}\.\w+)"/g)) { const size = await weigh(file, name); if (size >= 0.3) pictures[name.slice(0, 12)] = size; }
  return { later: true, pictures, tone: html.match(/<svg[^>]*?background:\s*([^;"]+)/)?.[1] };
}

async function getState(asked) {
  let tree = await readTree();
  let [file, page] = String(asked ?? '').split('/');
  if (!tree[file]) [file] = Object.keys(tree);
  file ??= 'My website';
  if (!tree[file]?.length) {
    await fsp.mkdir(path.join(FRAMES, file, 'Page 1'), { recursive: true });
    tree = await readTree();
  }
  if (!tree[file].includes(page)) [page] = tree[file];
  const current = `${file}/${page}`;
  const dir = pageDir(current);

  const names = (await fsp.readdir(dir)).filter((n) => /\.html$/i.test(n) && !n.startsWith('.')).sort();
  const layout = await readLayout();
  const boxOf = (name) => layout[`${current}/${name}`];
  const frames = [];
  let changed = false;
  for (const name of names) {
    let html;
    try { html = await fsp.readFile(path.join(dir, name), 'utf8'); } catch { continue; }
    if (!boxOf(name)) {
      const placed = names.filter((n) => !/ - .+ v\d+\.html$/i.test(n)).map(boxOf).filter(Boolean);
      const x = placed.length ? Math.max(...placed.map((p) => p.x + p.w)) + GAP : 0;
      const y = placed.length ? Math.min(...placed.map((p) => p.y)) : 0;
      layout[`${current}/${name}`] = { x, y, ...sizeHint(html) };
      changed = true;
    }
    frames.push({ name, hash: hashOf(html), version: versionOf(html), ...(names.length > MANY ? await later(html, current.split('/')[0]) : {}), ...boxOf(name) });
  }
  if (changed) await writeLayout(layout);
  return { files: Object.entries(tree).map(([name, pages]) => ({ name, pages })), page: current, frames, assetRev, styles: await readStyles(current) };
}

// Earlier versions kept every frame directly in ./frames. Move those into a first file and page.
async function upgrade() {
  const loose = (await fsp.readdir(FRAMES).catch(() => [])).filter((n) => /\.html$/i.test(n));
  if (!loose.length) return;
  const { page } = await getState();
  const layout = await readLayout();
  for (const old of loose) {
    const name = await uniqueName(pageDir(page), old);
    await move(path.join(FRAMES, old), path.join(pageDir(page), name));
    if (layout[old]) layout[`${page}/${name}`] = layout[old];
    delete layout[old];
  }
  // Images were linked as assets/…, next to the frames.
  const assets = path.join(FRAMES, 'assets');
  if (await fs.existsSync(assets)) await fsp.cp(assets, path.join(pageDir(page), 'assets'), { recursive: true });
  await writeLayout(layout);
  console.log(`Moved ${loose.length} frame(s) into frames/${page}`);
}
await upgrade();
for (const name of await fsp.readdir(DATA)) if (/^import-[0-9a-f-]{36}(\.fig)?$/.test(name)) await fsp.rm(path.join(DATA, name), { recursive: true, force: true }).catch(() => {}); // an import that was cut off

/* The home page */

// One card per file: its pages, when it was last edited, and the frame shown on the card.
async function getHome() {
  let tree;
  try { tree = await readTree(); } catch (error) { if (error.status !== 503) throw error; return { version: VERSION, files: [], problem: error.message }; }
  const layout = await readLayout(), files = [];
  for (const [name, pages] of Object.entries(tree)) {
    let edited = 0, count = 0, cover = null;
    for (const page of pages) {
      const dir = path.join(FRAMES, name, page), list = [];
      for (const frame of (await fsp.readdir(dir)).filter((n) => /\.html$/i.test(n) && !n.startsWith('.'))) {
        let info, head = '';
        try {
          const file = await fsp.open(path.join(dir, frame));
          try { info = await file.stat(); if (!cover) head = (await file.read(Buffer.alloc(3000), 0, 3000, 0)).buffer.toString('utf8'); } finally { await file.close(); }
        } catch { continue; }
        edited = Math.max(edited, info.mtimeMs);
        if (/ - .+ v\d+\.html$/i.test(frame)) continue;
        count++;
        const box = layout[`${name}/${page}/${frame}`] ?? sizeHint(head);
        if (!cover) list.push({ page, frame, w: box.w, h: box.h, x: box.x ?? 0, y: box.y ?? 0, at: Math.round(info.mtimeMs), size: info.size, design: /name="canvas-type" content="design"/.test(head), main: /name="canvas-main"/.test(head) });
      }
      // The main page, or else the first frame that is not tiny or nearly empty.
      const fair = list.filter((f) => f.w >= 200 && f.h >= 120 && f.size > 1500);
      cover ??= list.find((f) => f.main) ?? (fair.length ? fair : list).sort((a, b) => a.y - b.y || a.x - b.x)[0] ?? null;
    }
    files.push({ name, pages, frames: count, edited, cover });
  }
  return { version: VERSION, files };
}

/* Importing Figma files */

const HUGE = 4e9;
const keep = (req, target, most) => { // writes a request to a file
  let size = 0;
  return pipeline(req, async function* limit(chunks) { for await (const chunk of chunks) { size += chunk.length; if (size > most) throw fail(413, 'That is too large'); yield chunk; } }, fs.createWriteStream(target));
};
// Runs the converter next to the server, so the canvas stays quick. `started` gets the worker, to stop it.
const convertFigma = (options, res, started, onprogress) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./figma/convert.mjs', 'file:///canvas/server.mjs'), { workerData: options, resourceLimits: { maxOldGenerationSizeMb: 6000 } });
  started(worker);
  res.on('close', () => reject(fail(499, 'Stopped')));
  worker.on('message', (m) => { if (m.progress) onprogress(m); else if (m.result) resolve(m.result); else { if (m.status === 500) console.error(m.stack); reject(fail(m.status, m.status === 500 ? 'Something in this file could not be read' : m.error)); } });
  worker.on('error', (error) => { console.error(error); reject(fail(500, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'This file needs more memory than is available' : 'This file could not be read')); });
  worker.on('exit', () => reject(fail(500, 'The import stopped early')));
});

// What was copied in Figma, as frames for the canvas to add. Nothing is kept here.
async function pasteFigma(req, res, url) {
  const id = crypto.randomUUID(), source = path.join(DATA, `import-${id}.fig`), out = path.join(DATA, `import-${id}`);
  let worker;
  try {
    await keep(req, source, 3e8);
    await fsp.mkdir(out);
    const { layout, absent, missed, fonts } = await convertFigma({ source, out, copied: true, asLayers: url.searchParams.has('layers') }, res, (w) => { worker = w; }, () => {});
    // Shared styles and main components keep their look, but get no link to ones of the same name here.
    const frames = await Promise.all(Object.entries(layout).map(async ([key, box]) => ({
      name: key.slice(key.indexOf('/') + 1), box,
      html: (await fsp.readFile(path.join(out, key), 'utf8')).replace(/ data-(?:fill|stroke|text)-style="[^"]*"/g, '').replace(/ data-component="c-[^"]*/g, `$&-${id.slice(0, 8)}`),
    })));
    res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
    res.end(JSON.stringify({ frames, absent, missed, fonts }));
  } finally {
    await worker?.terminate();
    await fsp.rm(source, { force: true, maxRetries: 5 }).catch(() => {});
    await fsp.rm(out, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

// A picture for a web page goes into the assets folder of its file. The same picture is kept once.
async function addPicture(req, res, url) {
  const dir = path.join(FRAMES, splitPage(url.searchParams.get('page'))[0]), parts = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 3e7) throw fail(413, 'That image is over 30 MB. Use a smaller one.'); parts.push(chunk); }
  const data = Buffer.concat(parts), kind = data.length > 24 ? imageType(data) : null;
  if (!kind) throw fail(400, 'That image could not be read');
  if (!await fs.existsSync(dir)) throw fail(404, 'That file no longer exists');
  const name = `${crypto.createHash('sha1').update(data).digest('hex')}.${kind.ext}`; // named after what is in it, like pictures from Figma
  await fsp.mkdir(path.join(dir, 'assets'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'assets', name), data);
  res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify({ src: `../assets/${name}` }));
}

async function importFigma(req, res, url) {
  const id = crypto.randomUUID(), source = path.join(DATA, `import-${id}.fig`), out = path.join(DATA, `import-${id}`);
  const say = (message) => { if (!res.writableEnded) res.write(`${JSON.stringify(message)}\n`); };
  let worker;
  try {
    await keep(req, source, HUGE);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    say({ progress: { step: 'reading' } });
    await fsp.mkdir(out);
    const result = await convertFigma({ source, out }, res, (w) => { worker = w; }, say);
    // Everything is ready, so the new file appears at once.
    const { layout: boxes, order, absent, ...report } = result;
    const page = await exclusive(async () => {
      const wanted = String(url.searchParams.get('name') ?? '').replace(/\.fig$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 55).trim();
      let name;
      try { name = await uniqueFolder(FRAMES, wanted); } catch { name = await uniqueFolder(FRAMES, 'Figma import'); }
      const layout = await readLayout(), tree = await readTree();
      for (const [key, box] of Object.entries(boxes)) layout[`${name}/${key}`] = cleanBox(box);
      await move(out, path.join(FRAMES, name));
      await writeLayout(layout);
      await fsp.writeFile(ORDER, JSON.stringify({ ...tree, [name]: order }, null, 2) + '\n');
      return `${name}/${order[0]}`;
    });
    say({ result: { ...report, page, pages: order.length } });
    res.end();
  } catch (error) {
    if (!res.headersSent) throw error;
    say({ error: error.message });
    res.end();
  } finally {
    await worker?.terminate();
    await fsp.rm(source, { force: true, maxRetries: 5 }).catch(() => {});
    await fsp.rm(out, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

// Live updates
function announce() {
  clearTimeout(timer);
  timer = setTimeout(() => { for (const res of clients) res.write('data: changed\n\n'); }, 80);
}
// Starts again by itself after the folder was changed or its drive was away.
function watchFrames() {
  if (watcher) return;
  watcher = fs.watch(FRAMES, { recursive: true }, (_event, file) => {
    if (file && !/\.html$/i.test(file) && path.extname(file) && path.basename(file) !== 'styles.json' && !/[0-9a-f]{40}\.\w+$/.test(file)) assetRev++;
    announce();
  }) ?? {};
  watcher.on?.('error', stopWatching);
}
function stopWatching() { watcher?.close?.(); watcher = null; }
await readTree().catch(() => {});
fs.watch(DATA, (_event, file) => { if (file === 'layout.json') announce(); });
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000).unref();

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20e6) throw fail(413, 'Too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON'); }
}

async function uniqueName(dir, wanted) {
  const base = checkName(wanted).replace(/\.html$/i, '');
  const taken = new Set((await fsp.readdir(dir)).map((n) => n.toLowerCase()));
  let name = `${base}.html`;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}-${i}.html`;
  return name;
}

/* The folder with the designs (folder.mjs). The online version has its own choice of folder. */

const canMove = process.platform === 'win32';
const placeFile = (folder) => path.join(PLACES, `${hashOf(folder.toLowerCase())}.json`);
const folderTools = async () => {
  if (!canMove) throw fail(404, 'The folder can only be changed on Windows');
  return { ...await import('./folder.mjs'), about: { frames: FRAMES, root: ROOT, known: (folder) => fs.statSync(placeFile(folder), { throwIfNoEntry: false }) } };
};

async function changeFolder({ folder: wanted, move }) {
  const { checkFolder: check, useFolder, about } = await folderTools();
  const { folder, kind } = await check(wanted, about);
  if (kind === 'current') return { folder };
  if (move && kind !== 'empty') throw fail(400, 'That folder is no longer empty');
  const layout = await readLayout(), order = await readOrder();
  stopWatching();
  try {
    const { from, left } = await useFolder(folder, { ...about, move });
    if (!move) { // each folder keeps its own positions
      await fsp.mkdir(PLACES, { recursive: true });
      await fsp.writeFile(placeFile(from), JSON.stringify({ folder: from, layout, order }, null, 2) + '\n');
      let kept = {};
      try { kept = JSON.parse(await fsp.readFile(placeFile(folder), 'utf8')); } catch { /* not used before */ }
      await writeLayout(kept.layout ?? {});
      await fsp.writeFile(ORDER, JSON.stringify(kept.order ?? {}, null, 2) + '\n');
    }
    await fsp.rm(placeFile(folder), { force: true });
    await fsp.rm(SELECTION, { force: true });
    return { folder, from, left };
  } finally {
    assetRev++;
    await readTree().catch(() => {});
    announce();
  }
}

const cleanBox = (b) => {
  const box = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), auto: !!b.auto };
  if (![box.x, box.y, box.w, box.h].every(Number.isFinite)) throw fail(400, 'Invalid frame size');
  return box;
};

const api = {
  'GET /api/home': () => getHome(),
  'GET /api/state': (_data, url) => getState(url.searchParams.get('page')),

  'GET /api/folder': async () => {
    if (!canMove) return {};
    const { folderOf } = await folderTools();
    return { folder: folderOf(FRAMES) };
  },
  'POST /api/folder/check': async ({ folder }) => { const { checkFolder: check, about } = await folderTools(); return check(folder, about); },
  'POST /api/folder': changeFolder,

  'PUT /api/layout': async ({ page, boxes }) => {
    splitPage(page);
    const layout = await readLayout();
    for (const [name, box] of Object.entries(boxes)) layout[`${page}/${checkName(name)}`] = cleanBox(box);
    await writeLayout(layout);
    return {};
  },

  'POST /api/frames': async ({ page, name, html, box }) => {
    const finalName = await uniqueName(pageDir(page), name);
    if (box) {
      const layout = await readLayout();
      layout[`${page}/${finalName}`] = cleanBox(box);
      await writeLayout(layout);
    }
    await fsp.writeFile(framePath(page, finalName), String(html));
    return { name: finalName };
  },

  // Saves only if the file is still the version the editor loaded.
  'PUT /api/frame': async ({ page, name, html, base }) => {
    const file = framePath(page, name);
    let current;
    try { current = await fsp.readFile(file, 'utf8'); } catch { throw fail(404, 'That frame no longer exists'); }
    if (hashOf(current) !== base) throw fail(409, 'The file changed on disk');
    await fsp.writeFile(file, String(html));
    const hash = hashOf(String(html));
    savedHere.add(hash);
    return { hash };
  },

  'PUT /api/styles': async ({ page, styles, base }) => {
    if (!Array.isArray(styles?.colors) || !Array.isArray(styles?.text)) throw fail(400, 'Invalid styles');
    if ((await readStyles(page)).hash !== base) throw fail(409, 'The styles changed on disk');
    const text = JSON.stringify(styles, null, 2) + '\n';
    await fsp.writeFile(stylesPath(page), text);
    return { hash: hashOf(text) };
  },

  // Keeps the state a section had before a round of edits. Edits in the same round share one version.
  'POST /api/versions': async ({ page, source, section, html, box, force, outside }) => {
    const dir = pageDir(page);
    checkName(source);
    if (!/^[a-z0-9 ]{1,40}$/i.test(section)) throw fail(400, 'Invalid section name');
    if (outside && savedHere.has(outside)) return { made: false }; // saved from another open tab
    const key = `${page}/${source}/${section}`, by = outside ? 'outside' : 'canvas', round = rounds.get(key);
    const going = round?.by === by && Date.now() - round.last < VERSION_PAUSE;
    rounds.set(key, { by, last: Date.now() });
    if (going && !force) return { made: false };

    let number = 0, latest = '';
    for (const name of (await fsp.readdir(dir)).filter((n) => /\.html$/i.test(n))) {
      const text = await fsp.readFile(path.join(dir, name), 'utf8');
      const v = versionOf(text);
      if (v?.of === source && v.section === section && v.number > number) { number = v.number; latest = text; }
    }
    if (number && latest.replace(VERSION_TAG, '') === html) return { made: false, number, same: true };
    number++;
    const tag = `  <meta name="canvas-version" content="${escapeAttr(source)}" data-section="${escapeAttr(section)}" data-number="${number}" data-at="${new Date().toISOString()}">\n`;
    if (!/<head[^>]*>/i.test(html)) throw fail(400, 'Invalid version');
    const text = html.replace(/<head[^>]*>\n?/i, (head) => head + tag);
    const name = await uniqueName(dir, `${source.replace(/\.html$/i, '')} - ${section} v${number}.html`);
    const layout = await readLayout();
    layout[`${page}/${name}`] = cleanBox(box);
    await writeLayout(layout);
    await fsp.writeFile(path.join(dir, name), text);
    return { made: true, number, name };
  },

  'POST /api/rename': async ({ page, from, to }) => {
    checkName(from);
    const name = from.toLowerCase() === String(to).toLowerCase() ? checkName(to) : await uniqueName(pageDir(page), to);
    const layout = await readLayout();
    const box = layout[`${page}/${from}`];
    delete layout[`${page}/${from}`];
    if (box) layout[`${page}/${name}`] = box;
    await move(framePath(page, from), framePath(page, name));
    await writeLayout(layout);
    for (const other of (await fsp.readdir(pageDir(page))).filter((n) => /\.html$/i.test(n))) { // versions follow their frame
      const file = path.join(pageDir(page), other), text = await fsp.readFile(file, 'utf8');
      if (versionOf(text)?.of === from) await fsp.writeFile(file, text.replace(VERSION_TAG, (tag) => tag.replace(/content="[^"]*"/, () => `content="${escapeAttr(name)}"`)));
      else if (text.includes(`data-part="${from}"`)) await fsp.writeFile(file, text.replaceAll(`data-part="${from}"`, () => `data-part="${name}"`)); // so do links from the main page
    }
    return { name };
  },

  // Deleted frames, pages and files move to .canvas/trash.
  'POST /api/delete': async ({ page, name }) => {
    await move(framePath(page, name), path.join(TRASH, `${Date.now()}-${name}`));
    const layout = await readLayout();
    delete layout[`${page}/${name}`];
    await writeLayout(layout);
    return {};
  },

  'POST /api/files/create': async ({ name }) => {
    const file = await uniqueFolder(FRAMES, name);
    await fsp.mkdir(path.join(FRAMES, file, 'Page 1'), { recursive: true });
    await readTree();
    return { page: `${file}/Page 1` };
  },
  'POST /api/files/rename': async ({ from, to }) => {
    const name = await uniqueFolder(FRAMES, to, checkFolder(from));
    if (name !== from) {
      await move(path.join(FRAMES, from), path.join(FRAMES, name));
      await writeLayout(renameKeys(await readLayout(), movePrefix(from, name)));
      await fsp.writeFile(ORDER, JSON.stringify(renameKeys(await readOrder(), (k) => (k === from ? name : k))));
    }
    return { name };
  },
  'POST /api/files/duplicate': async ({ name }) => {
    const copy = await uniqueFolder(FRAMES, `${checkFolder(name).slice(0, 52)} copy`), tree = await readTree();
    if (!tree[name]) throw fail(404, 'That no longer exists');
    await fsp.cp(path.join(FRAMES, name), path.join(FRAMES, copy), { recursive: true });
    const layout = await readLayout();
    for (const key of Object.keys(layout)) if (key.startsWith(`${name}/`)) layout[`${copy}/${key.slice(name.length + 1)}`] = layout[key];
    await writeLayout(layout);
    await fsp.writeFile(ORDER, JSON.stringify({ ...tree, [copy]: tree[name] }, null, 2) + '\n');
    return { name: copy };
  },
  'POST /api/files/delete': async ({ name }) => {
    if ((await foldersIn(FRAMES)).length < 2) throw fail(400, 'You need at least one file');
    await move(path.join(FRAMES, checkFolder(name)), path.join(TRASH, `${Date.now()}-${name}`));
    await writeLayout(Object.fromEntries(Object.entries(await readLayout()).filter(([k]) => !k.startsWith(`${name}/`))));
    return {};
  },

  'POST /api/pages/create': async ({ file, name }) => {
    const dir = path.join(FRAMES, checkFolder(file));
    const page = await uniqueFolder(dir, name);
    await fsp.mkdir(path.join(dir, page));
    await readTree();
    return { page: `${file}/${page}` };
  },
  'POST /api/pages/rename': async ({ file, from, to }) => {
    const dir = path.join(FRAMES, checkFolder(file));
    const name = await uniqueFolder(dir, to, checkFolder(from));
    if (name !== from) {
      await move(path.join(dir, from), path.join(dir, name));
      await writeLayout(renameKeys(await readLayout(), movePrefix(`${file}/${from}`, `${file}/${name}`)));
      const order = await readOrder();
      if (order[file]) order[file] = order[file].map((p) => (p === from ? name : p));
      await fsp.writeFile(ORDER, JSON.stringify(order));
    }
    return { page: `${file}/${name}` };
  },
  'POST /api/pages/duplicate': async ({ file, name }) => {
    const dir = path.join(FRAMES, checkFolder(file));
    const copy = await uniqueFolder(dir, name);
    await fsp.cp(path.join(dir, checkFolder(name)), path.join(dir, copy), { recursive: true });
    const layout = await readLayout(), from = `${file}/${name}/`;
    for (const key of Object.keys(layout)) if (key.startsWith(from)) layout[`${file}/${copy}/${key.slice(from.length)}`] = layout[key];
    await writeLayout(layout);
    return { page: `${file}/${copy}` };
  },
  'POST /api/pages/delete': async ({ file, name }) => {
    const dir = path.join(FRAMES, checkFolder(file));
    if ((await foldersIn(dir)).length < 2) throw fail(400, 'A file needs at least one page');
    await move(path.join(dir, checkFolder(name)), path.join(TRASH, `${Date.now()}-${name}`));
    const gone = `${file}/${name}/`;
    await writeLayout(Object.fromEntries(Object.entries(await readLayout()).filter(([k]) => !k.startsWith(gone))));
    return {};
  },

  'PUT /api/selection': async ({ page, selected }) => {
    const [file, name] = splitPage(page);
    const open = { file, page: name, folder: `frames/${page}` };
    await fsp.writeFile(SELECTION, JSON.stringify({ open, selected }, null, 2) + '\n');
    return {};
  },
};

async function sendFile(res, dir, relative) {
  const file = path.resolve(dir, relative);
  if (!file.startsWith(dir + path.sep)) throw fail(403, 'Forbidden');
  let data;
  try { data = await fsp.readFile(file); } catch { throw fail(404, 'Not found'); }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': /[\\/]assets[\\/][0-9a-f]{40}\.\w+$/.test(file) ? 'max-age=31536000, immutable' : 'no-store', // pictures from Figma are named after what is in them
  });
  res.end(data);
}

const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

const server = http.createServer(async (req, res) => {
  try {
    // Keep other websites from reaching this local server.
    if (!HOSTS.has(req.headers.host)) throw fail(403, 'Forbidden host');
    const origin = req.headers.origin;
    if (origin && !HOSTS.has(origin.replace(/^http:\/\//, ''))) throw fail(403, 'Forbidden origin');

    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': hello\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (route === 'POST /api/figma') return await importFigma(req, res, url);
    if (route === 'POST /api/figma/paste') return await pasteFigma(req, res, url);
    if (route === 'POST /api/pictures') return await addPicture(req, res, url);
    if (route === 'POST /api/folder/pick') { // not in the queue: it waits for the user
      const { pickFolder, folderOf } = await folderTools(), folder = await pickFolder(folderOf(FRAMES));
      res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
      res.end(JSON.stringify({ folder }));
      return;
    }
    if (Object.hasOwn(api, route)) {
      const data = req.method === 'GET' ? undefined : await body(req);
      const result = await exclusive(() => api[route](data, url));
      res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
      res.end(JSON.stringify(result));
      return;
    }
    if (req.method !== 'GET') throw fail(404, 'Not found');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/frames/')) await sendFile(res, FRAMES, pathname.slice(8));
    else await sendFile(res, APP, pathname === '/' ? 'index.html' : pathname.slice(1));
  } catch (error) {
    if (!error.status) console.error(error);
    if (res.headersSent) return res.end();
    res.writeHead(error.status ?? 500, { 'content-type': MIME['.json'] });
    res.end(JSON.stringify({ error: error.message }));
  }
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Is Canvas already running?` : error);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`Canvas is running at http://localhost:${PORT}`));

}
// The service worker of the online version. It runs the Canvas server inside the browser: requests for /api/ and
// /frames/ are answered here, from the folder the user chose. Nothing is sent to the internet.
// build.mjs puts node.js, store.js and the server (as `startServer`) in front of this.
/* global nodeFor, startServer, readStore, VERSION */

const tabs = new BroadcastChannel('canvas');
let running = null;

async function start() {
  const { root, designs } = await readStore();
  if (!root) throw Object.assign(new Error('Choose a folder first'), { status: 503 });
  if (root.queryPermission && await root.queryPermission({ mode: 'readwrite' }) !== 'granted') throw Object.assign(new Error('Reload the page to open your folder again'), { status: 503 });
  for (const parts of [...(designs ? [] : [['frames']]), ['.canvas', 'trash']]) { let dir = root; for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true }); }
  const node = nodeFor(root, designs, VERSION, () => tabs.postMessage('changed'));
  await startServer(node.modules);
  node.listen();
  return node;
}
function server() {
  running ??= start().catch((error) => { running = null; throw error; });
  return running;
}

async function respond(request) {
  const { pathname } = new URL(request.url);
  const no = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });
  if (pathname.startsWith('/api/figma')) return no(501, 'Figma files can only be read by Canvas on your computer, not by the online version');
  try { return await (await server()).answer(request); } catch (error) { return no(error.status ?? 500, error.message); }
}

addEventListener('install', () => skipWaiting());
addEventListener('activate', (e) => e.waitUntil(clients.claim()));
addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && /^\/(api|frames)\//.test(url.pathname)) e.respondWith(respond(e.request));
});
addEventListener('message', (e) => {
  if (e.data === 'claim') e.waitUntil(clients.claim());
  if (e.data === 'reset') { running = null; e.ports[0]?.postMessage('done'); }
  if (Array.isArray(e.data?.changed)) e.waitUntil(server().then((node) => { for (const path of e.data.changed) node.changed(`/canvas/${path}`); }).catch(() => {}));
  // 'awake' needs no answer: any message keeps the worker, and the version rounds it remembers, going.
});
