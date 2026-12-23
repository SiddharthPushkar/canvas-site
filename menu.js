// One pop-up menu, shared by the Files panel and the right-click menu.
import { h } from './panel.js';

const menu = h('div', { className: 'menu', popover: 'auto' });
document.body.append(menu);

export const closeMenu = () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
export const line = () => h('div', { className: 'line' });
export const item = (label, fn, { keys, checked, disabled = false } = {}) => h('button', {
  type: 'button', className: 'item', disabled, ariaCurrent: checked ? 'true' : undefined,
  onclick: () => { closeMenu(); fn(); },
}, h('span', { className: 'tick', textContent: checked ? '✓' : '' }), h('span', { className: 'what', textContent: label }), keys ? h('span', { className: 'keys', textContent: keys }) : null);

export function showMenu(x, y, items) {
  closeMenu();
  menu.replaceChildren(...items.filter(Boolean));
  menu.showPopover();
  const m = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - m.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - m.height - 8))}px`;
  menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}

menu.addEventListener('contextmenu', (e) => e.preventDefault());
menu.addEventListener('keydown', (e) => {
  e.stopPropagation();
  const items = [...menu.querySelectorAll('button:not(:disabled)')], at = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % items.length)?.focus(); }
  if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
});
