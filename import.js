// Importing a Figma file: sends it to the Canvas server on this computer and shows how far it is.
import { h } from './panel.js';

export const isFig = (file) => /\.fig$/i.test(file?.name ?? '');
const some = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
let busy = false;

// `open` is called with the first page of the new file.
// Figma puts a whole drawing on the clipboard, hidden in a piece of HTML. Returns its bytes, or null.
export function figmaCopy(html) {
  const packed = /\(figma\)([A-Za-z0-9+/=\s]+)\(\/figma\)/.exec(html ?? '')?.[1];
  if (!packed) return null;
  try { return Uint8Array.from(atob(packed.replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { return null; }
}

export function importFigma(file, open) {
  if (busy) return;
  const title = h('h2', { textContent: 'Importing from Figma' }), text = h('p'), bar = h('progress', { max: 1, value: 0 }), body = h('div', { className: 'body' }, text, bar), foot = h('div', { className: 'foot' });
  const box = h('dialog', { className: 'import', ariaLabel: 'Importing from Figma' }, title, body, foot);
  document.body.append(box);
  const close = () => { box.close(); box.remove(); };
  const button = (label, fn, main = false) => h('button', { type: 'button', className: main ? 'main' : '', textContent: label, onclick: fn });
  const failed = (message) => { busy = false; title.textContent = 'This file was not imported'; text.textContent = message; bar.remove(); foot.replaceChildren(button('Close', close, true)); foot.firstChild.focus(); };
  box.addEventListener('keydown', (e) => e.stopPropagation()); // the canvas shortcuts wait
  box.addEventListener('cancel', (e) => { e.preventDefault(); foot.querySelector('button')?.click(); });
  if (!isFig(file)) { box.showModal(); return failed('Choose a .fig file. In Figma, open the menu and use File > Save local copy…'); }

  busy = true;
  const request = new XMLHttpRequest();
  let read = 0, done = false;
  text.textContent = `Reading ${file.name}…`;
  foot.append(button('Cancel', () => { done = true; busy = false; request.abort(); close(); }));
  box.showModal();
  const hear = () => {
    for (let end; (end = request.responseText.indexOf('\n', read)) >= 0; read = end + 1) {
      let m;
      try { m = JSON.parse(request.responseText.slice(read, end)); } catch { continue; }
      if (m.error) { done = true; return failed(m.error); }
      if (m.result) { done = true; busy = false; return finished(m.result); }
      const p = m.progress;
      if (p?.step === 'reading') { text.textContent = 'Reading the layers…'; bar.removeAttribute('value'); }
      if (p?.step === 'pictures') { text.textContent = `Pictures: ${p.done.toLocaleString()} of ${p.all.toLocaleString()}`; bar.value = 0.3 * (p.done / p.all); }
      if (p?.step === 'frames') { text.textContent = `Frames: ${p.done.toLocaleString()} of ${p.all.toLocaleString()}`; bar.value = 0.3 + 0.7 * (p.done / p.all); }
    }
  };
  function finished(r) {
    title.textContent = 'Import finished';
    const missed = Object.entries(r.missed ?? {}).sort((a, b) => b[1] - a[1]);
    body.replaceChildren(
      h('p', { textContent: `${some(r.frames, 'frame')} on ${some(r.pages, 'page')}, with ${some(r.pictures, 'picture')} and ${some(r.styles, 'shared style')}.` }),
      ...(missed.length ? [h('p', { textContent: 'Not the same as in Figma:' }), h('ul', {}, ...missed.map(([what, n]) => h('li', { textContent: `${what} (${n.toLocaleString()})` })))] : []),
      ...(r.fonts?.length ? [h('p', { textContent: `Fonts to have on this computer: ${r.fonts.slice(0, 8).join(', ')}${r.fonts.length > 8 ? ` and ${r.fonts.length - 8} more` : ''}. Without them, text looks different.` })] : []),
      h('p', { className: 'hint', textContent: 'Copies of components came in as ordinary frames, so they no longer follow their main component.' }));
    foot.replaceChildren(button('Close', () => { close(); dispatchEvent(new Event('files-changed')); }), button('Open file', () => { close(); open(r.page); }, true));
    foot.lastChild.focus();
  }
  request.upload.onprogress = (e) => { if (e.lengthComputable) bar.value = e.loaded / e.total; };
  request.onprogress = hear;
  request.onload = () => { if (request.status !== 200) { let message = 'Something went wrong'; try { message = JSON.parse(request.responseText).error; } catch { /* no reason given */ } done = true; return failed(request.status === 404 ? 'Restart the Canvas server first, then try again.' : message); } hear(); if (!done) failed('The import stopped early. Try again.'); };
  request.onerror = () => { if (!done) failed('The Canvas server did not answer. Is it still running?'); };
  request.open('POST', `/api/figma?${new URLSearchParams({ name: file.name })}`);
  request.send(file);
}
