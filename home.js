// The home page: every file as a card, with a live picture of one of its frames.
import { h, icon, iconButton } from './panel.js';
import { showMenu, closeMenu, item, line } from './menu.js';
import { importFigma, isFig } from './import.js';

const $ = (id) => document.getElementById(id);
const cards = $('cards'), search = $('search'), sort = $('sort');
let files = [], renaming = null, shown = '';
document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));

const pageUrl = (file, page) => `/#${encodeURIComponent(file)}/${encodeURIComponent(page ?? '')}`;
const open = (page) => { location.href = pageUrl(...page.split('/')); };
let toastTimer;
function toast(text) { const t = $('toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4000); }
async function call(method, url, data) {
  const res = await fetch(url, { method, headers: data ? { 'content-type': 'application/json' } : {}, body: data && JSON.stringify(data) }), result = await res.json();
  if (!res.ok) throw new Error(res.status === 404 && url === '/api/home' ? 'Restart the Canvas server to see your files here' : result.error);
  return result;
}
const run = (fn) => async () => { try { await fn(); } catch (error) { toast(error.message); } };

function ago(time) {
  if (!time) return 'Empty';
  const s = (Date.now() - time) / 1000, words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (s < 60) return 'Edited just now';
  for (const [unit, size, most] of [['minute', 60, 60], ['hour', 3600, 24], ['day', 86400, 7], ['week', 604800, 5]]) if (s / size < most) return `Edited ${words.format(-Math.floor(s / size), unit)}`;
  return `Edited ${new Date(time).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/* ---------- Cards ---------- */

function cover(file) {
  const c = file.cover, box = h('div', { className: 'cover' });
  if (!c) { box.append(h('span', { className: 'blank' }, icon('frame'))); return box; }
  // Scripts stay off, as on the canvas.
  const frame = h('iframe', { sandbox: 'allow-same-origin', loading: 'lazy', tabIndex: -1, scrolling: 'no', src: `/frames/${[file.name, c.page, c.frame].map(encodeURIComponent).join('/')}?v=${c.at}` });
  frame.setAttribute('aria-hidden', 'true');
  frame.style.width = `${c.w}px`;
  frame.style.height = `${Math.min(c.h, c.w * 3)}px`;
  const paper = h('div', { className: 'paper' }, frame);
  box.append(paper);
  const fit = () => {
    const w = box.clientWidth, height = box.clientHeight, tall = c.h / c.w > 0.62, k = tall ? (w * (c.w < 600 ? 0.4 : 0.76)) / c.w : Math.min((w * 0.84) / c.w, (height * 0.8) / c.h);
    Object.assign(paper.style, { width: `${c.w * k}px`, height: `${Math.min(c.h, c.w * 3) * k}px`, left: `${(w - c.w * k) / 2}px`, top: `${tall ? height * 0.12 : (height - c.h * k) / 2}px` });
    frame.style.transform = `scale(${k})`;
  };
  new ResizeObserver(fit).observe(box);
  return box;
}

function menuFor(file, x, y) {
  let sure = false;
  const remove = h('button', {
    type: 'button', className: 'item danger', disabled: files.length < 2,
    onclick: () => {
      if (!sure) { sure = true; remove.lastChild.textContent = 'Click again to delete'; return; }
      closeMenu();
      run(async () => { await call('POST', '/api/files/delete', { name: file.name }); toast(`${file.name} was moved to .canvas/trash`); await refresh(); })();
    },
  }, h('span', { className: 'tick' }), h('span', { textContent: 'Delete' }));
  showMenu(x, y, [
    item('Open', () => open(`${file.name}/${file.pages[0] ?? ''}`)), item('Open in a new tab', () => window.open(pageUrl(file.name, file.pages[0]))), line(),
    item('Rename', () => { renaming = file.name; draw(true); }), item('Duplicate', run(async () => { await call('POST', '/api/files/duplicate', { name: file.name }); await refresh(); })), line(), remove,
  ]);
}

function nameField(file) {
  let done = false;
  const finish = async (keep) => {
    if (done) return;
    done = true;
    renaming = null;
    const to = field.value.trim();
    try { if (keep && to && to !== file.name) await call('POST', '/api/files/rename', { from: file.name, to }); } catch (error) { toast(error.message); }
    await refresh(true);
  };
  const field = h('input', { type: 'text', value: file.name, ariaLabel: 'File name', maxLength: 60, spellcheck: false, onblur: () => finish(true), onkeydown: (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); } });
  setTimeout(() => { field.focus(); field.select(); });
  return field;
}

function draw(force = false) {
  const words = search.value.trim().toLowerCase(), has = (text) => text.toLowerCase().includes(words);
  const list = files.map((f) => ({ ...f, hit: words && !has(f.name) ? f.pages.find(has) : null })).filter((f) => !words || has(f.name) || f.hit)
    .sort((a, b) => (sort.value === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.edited - a.edited));
  const key = JSON.stringify([list, renaming]);
  if (key === shown && !force) return;
  shown = key;
  $('count').textContent = words ? `${list.length} of ${files.length} files` : `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  $('none').hidden = list.length > 0;
  $('none').textContent = words ? `Nothing matches “${search.value.trim()}”.` : 'No files yet. Make one with New file, or drop a .fig file here.';
  const old = new Map([...cards.children].map((el) => [el.dataset.key, el.querySelector('.cover')]));
  cards.replaceChildren(...list.map((f) => {
    const id = JSON.stringify([f.name, f.cover]), facts = `${f.pages.length} ${f.pages.length === 1 ? 'page' : 'pages'} · ${f.frames} ${f.frames === 1 ? 'frame' : 'frames'}`;
    const link = h('a', { className: 'open', href: pageUrl(f.name, f.hit ?? f.pages[0]) }, old.get(id) ?? cover(f));
    link.setAttribute('aria-label', `Open ${f.name}`);
    return h('article', { className: 'card', dataset: { key: id }, oncontextmenu: (e) => { e.preventDefault(); menuFor(f, e.clientX, e.clientY); } },
      link,
      h('div', { className: 'info' },
        h('div', { className: 'text' }, renaming === f.name ? nameField(f) : h('h2', { textContent: f.name, title: f.name, ondblclick: () => { renaming = f.name; draw(true); } }),
          h('p', { textContent: f.hit ? `Page: ${f.hit}` : `${ago(f.edited)} · ${facts}` })),
        iconButton('more', `Options for ${f.name}`, (e) => { const b = e.currentTarget.getBoundingClientRect(); menuFor(f, b.left, b.bottom + 4); })));
  }));
}

async function refresh(force = false) {
  if (renaming) return;
  try { const home = await call('GET', '/api/home'); if (home.problem) { files = []; draw(true); return problem(new Error(home.problem)); } files = home.files; draw(force); } catch (error) { if (files.length) toast(error.message); else problem(error); }
}
// Stays on the page, so an empty list is never a mystery. The page tries again by itself.
let retry;
function problem(error) {
  const away = error instanceof TypeError;
  $('none').hidden = false;
  $('none').textContent = away ? 'The Canvas server is not running. Start Canvas again, and your files appear here.' : /Restart/.test(error.message) ? 'An older Canvas server is still running, so your files cannot be listed. They are safe. Open Canvas.exe, which can replace that server, or stop it and start Canvas again.' : error.message;
  clearTimeout(retry);
  retry = setTimeout(refresh, 2000);
}

/* ---------- The folder with the files ---------- */

// The online version has its own line and choice (web/boot.js); there the server gives no folder.
const place = $('place'), dialog = $('folder');
async function showPlace() {
  const { folder } = await call('GET', '/api/folder').catch(() => ({}));
  place.hidden = !folder;
  place.firstChild.textContent = place.firstChild.title = folder ? `Saved in ${folder}` : '';
  return folder;
}
{
  const path = dialog.querySelector('input'), browse = dialog.querySelector('.path button'), status = dialog.querySelector('p'), choices = dialog.querySelector('.choices'), cancel = choices.firstElementChild;
  let asked = 0, timer, busy = false;
  const count = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
  const offer = (text, ...buttons) => { status.textContent = text; choices.replaceChildren(cancel, ...buttons); };
  const work = (on) => { busy = on; dialog.querySelectorAll('button, input').forEach((el) => { el.disabled = on; }); };
  const use = (label, folder, move, main) => h('button', {
    type: 'button', className: main ? 'main' : '', textContent: label,
    onclick: async () => {
      work(true);
      status.textContent = move ? 'Moving your files. This can take a while if there are many pictures.' : 'Opening the folder…';
      try {
        const { from, left } = await call('POST', '/api/folder', { folder, move });
        dialog.close();
        toast(left ? `Your files are now in ${folder}. Some could not be removed from ${from}.` : move ? `Your files are now in ${folder}` : `Now using ${folder}`);
        await showPlace();
        await refresh(true);
      } catch (error) { status.textContent = error.message; } finally { work(false); }
    },
  });
  const check = async () => {
    const turn = ++asked;
    try {
      const { folder, kind, nested, files: there } = await call('POST', '/api/folder/check', { folder: path.value });
      if (turn !== asked) return;
      const into = nested ? `That folder has other things in it, so Canvas uses ${folder}. ` : '';
      if (kind === 'current') offer('Your files are saved here now. Choose another folder to change it.');
      else if (kind === 'canvas') offer(`${into}There ${there === 1 ? 'is' : 'are'} already ${count(there)} in it. Your current files stay where they are.`, use('Open this folder', folder, false, true));
      else if (!files.length) offer(`${into}The folder is empty.`, use('Use this folder', folder, false, true));
      else offer(`${into}Move your ${count(files.length)} there, or leave them and start with an empty folder?`, use('Start empty', folder, false), use(`Move ${files.length === 1 ? 'file' : 'files'}`, folder, true, true));
    } catch (error) { if (turn === asked) offer(error.message); }
  };
  place.lastElementChild.onclick = async () => { path.value = await showPlace() ?? ''; offer(''); dialog.showModal(); path.select(); check(); };
  path.oninput = () => { asked++; offer(''); clearTimeout(timer); timer = setTimeout(check, 350); };
  path.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); check(); } };
  browse.onclick = async () => {
    work(true);
    offer('Choose a folder in the window that opens.');
    let folder = null, wrong = '';
    try { ({ folder } = await call('POST', '/api/folder/pick', {})); } catch (error) { wrong = error.message; }
    work(false);
    if (folder) path.value = folder;
    if (wrong) offer(wrong); else check();
  };
  dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  showPlace();
}

/* ---------- Actions ---------- */

const pick = h('input', { type: 'file', accept: '.fig', hidden: true, onchange: () => { const [file] = pick.files; if (file) importFigma(file, open); pick.value = ''; } });
document.body.append(pick);
$('import').onclick = () => pick.click();
$('new').onclick = run(async () => open((await call('POST', '/api/files/create', { name: 'Untitled' })).page));
search.oninput = () => draw();
sort.value = localStorage.getItem('canvas-sort') === 'name' ? 'name' : 'edited';
sort.onchange = () => { localStorage.setItem('canvas-sort', sort.value); draw(); };
addEventListener('keydown', (e) => { if (e.key === '/' && !e.target.closest('input, select, dialog')) { e.preventDefault(); search.focus(); } if (e.key === 'Escape' && e.target === search) { search.value = ''; draw(); } });
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.toggle('drop', [...e.dataTransfer.items].some((i) => i.kind === 'file')); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); const list = [...e.dataTransfer.files], file = list.find(isFig) ?? list[0]; if (file) importFigma(file, open); });
addEventListener('files-changed', () => refresh());
addEventListener('pageshow', (e) => { if (e.persisted) refresh(); });

refresh();
let timer;
new EventSource('/api/events').onmessage = () => { clearTimeout(timer); timer = setTimeout(() => { refresh(); showPlace(); }, 600); };
