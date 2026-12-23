// The Files menu in the top bar, and the Pages list in the left panel.
import { h, icon, iconButton } from './panel.js';
import { importFigma } from './import.js';
import { showMenu, closeMenu, item as menuItem, line } from './menu.js';

let tree = [], current = '', renaming = null, shown = '';

export function setupFiles({ call, openPage, renamed, toast, importHtml, copyPageLink }) {
  const root = document.getElementById('files'), place = document.getElementById('file');
  const input = h('input', { type: 'file', multiple: true, accept: '.html,.htm,text/html', hidden: true, onchange: () => { importHtml([...input.files]); input.value = ''; } });
  const fig = h('input', { type: 'file', accept: '.fig', hidden: true, onchange: () => { const [file] = fig.files; if (file) importFigma(file, (page) => openPage(page)); fig.value = ''; } });
  document.body.append(input, fig);

  const parts = () => current.split('/');
  const item = (label, fn, props) => menuItem(label, run(fn), props);
  const run = (fn) => async () => { closeMenu(); try { await fn(); } catch (error) { toast(error.message); } };
  // Asks twice in place, because deleting a whole page cannot be undone with Ctrl+Z.
  const remove = (label, fn, disabled) => {
    let sure = false;
    const button = h('button', {
      type: 'button', className: 'item danger', disabled,
      onclick: () => { if (sure) return run(fn)(); sure = true; button.lastChild.textContent = 'Click again to delete'; },
    }, h('span', { className: 'tick' }), h('span', { textContent: label }));
    return button;
  };

  const openMenu = (anchor, items) => { const a = anchor.getBoundingClientRect(); showMenu(a.left, a.bottom + 4, items); };

  const startRename = (what) => { renaming = what; draw(); };
  const newFile = async () => { openPage((await call('POST', '/api/files/create', { name: 'Untitled' })).page, { file: true }); };
  const newPage = async () => {
    const [file] = parts();
    const { page } = await call('POST', '/api/pages/create', { file, name: `Page ${(tree.find((f) => f.name === file)?.pages.length ?? 0) + 1}` });
    openPage(page, { page: page.split('/')[1] });
  };

  function fileMenu(anchor) {
    const [file] = parts();
    openMenu(anchor, [
      item('All files', () => { location.href = 'home.html'; }),
      line(),
      ...tree.map((f) => item(f.name, () => openPage(`${f.name}/${f.pages[0] ?? ''}`), { checked: f.name === file })),
      line(),
      item('New file', newFile),
      item('Import Figma file…', () => fig.click()),
      item('Import HTML files…', () => input.click()),
      line(),
      item('Rename this file', () => startRename({ file: true })),
      remove('Delete this file', async () => {
        const next = tree.find((f) => f.name !== file);
        await openPage(`${next.name}/${next.pages[0] ?? ''}`);
        await call('POST', '/api/files/delete', { name: file });
        toast(`${file} was moved to .canvas/trash`);
      }, tree.length < 2),
    ]);
  }

  function pageMenu(anchor, page) {
    const [file, open] = parts();
    const pages = tree.find((f) => f.name === file).pages;
    openMenu(anchor, [
      item('Copy link to page', () => copyPageLink(`${file}/${page}`)),
      item('Rename', () => startRename({ page })),
      item('Duplicate', async () => openPage((await call('POST', '/api/pages/duplicate', { file, name: page })).page)),
      remove('Delete', async () => {
        if (page === open) await openPage(`${file}/${pages.find((p) => p !== page)}`);
        await call('POST', '/api/pages/delete', { file, name: page });
        toast(`${page} was moved to .canvas/trash`);
      }, pages.length < 2),
    ]);
  }

  function nameInput(value, save) {
    let done = false;
    const finish = async (keep) => {
      if (done) return;
      done = true;
      renaming = null;
      const next = field.value.trim();
      try { if (keep && next && next !== value) await save(next); } catch (error) { toast(error.message); }
      draw();
    };
    const field = h('input', {
      type: 'text', value, ariaLabel: 'Name', spellcheck: false, maxLength: 60,
      onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); },
      onblur: () => finish(true),
    });
    setTimeout(() => { field.focus(); field.select(); });
    return field;
  }

  function draw() {
    const [file, open] = parts();
    const pages = tree.find((f) => f.name === file)?.pages ?? [];
    const top = renaming?.file
      ? nameInput(file, async (to) => { const { name } = await call('POST', '/api/files/rename', { from: file, to }); renamed(`${name}/${open}`); })
      : h('button', { type: 'button', className: 'file', title: 'Files', ariaHasPopup: 'menu', onclick: (e) => fileMenu(e.currentTarget), ondblclick: () => { closeMenu(); startRename({ file: true }); } },
        h('span', { textContent: file }), icon('down'));
    place.replaceChildren(top, h('span', { className: 'at', textContent: open }));
    root.replaceChildren(
      h('div', { className: 'bar' }, h('h2', { textContent: 'Pages' }), iconButton('plus', 'Add page', run(newPage))),
      h('div', { className: 'pages' }, ...pages.map((page) => (renaming?.page === page
        ? h('div', { className: 'page' }, nameInput(page, async (to) => {
          const { page: next } = await call('POST', '/api/pages/rename', { file, from: page, to });
          if (page === open) renamed(next);
        }))
        : h('div', { className: `page${page === open ? ' on' : ''}` },
          h('button', { type: 'button', className: 'name', ariaCurrent: page === open ? 'page' : undefined, textContent: page, onclick: () => openPage(`${file}/${page}`), ondblclick: () => startRename({ page }) }),
          iconButton('more', `Options for ${page}`, (e) => pageMenu(e.currentTarget, page)))))),
      h('div', { className: 'bar' }, h('h2', { textContent: 'Layers' })));
  }

  return {
    update(files, page, rename) {
      const key = JSON.stringify([files, page]);
      tree = files;
      current = page;
      if (rename) renaming = rename;
      else if (renaming || key === shown) return; // keep the name being typed
      shown = key;
      draw();
    },
  };
}
