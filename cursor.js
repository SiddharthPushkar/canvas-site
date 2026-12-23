// The mouse cursor over the canvas: its drawings, and the short animation when one turns into another.
// At rest it is a normal browser cursor, which never lags behind the hand. An animated copy takes over
// only while it changes, and while turning a layer, when it follows every degree.

const ORANGE = '#ee7027', INK = '#1e1e1e';
const HAND = 'M5 9.2V3.9a1 1 0 0 1 2 0V2.9a1 1 0 0 1 2 0V3.9a1 1 0 0 1 2 0V5.8a1 1 0 0 1 2 0v3.8c0 2.7-1.7 4.6-4.4 4.6-1.9 0-3.1-.8-4.1-2.4L2.9 9.7a1 1 0 0 1 1.6-1.2z';
const FIST = 'M5 8.3V6.9a1 1 0 0 1 2 0V6.3a1 1 0 0 1 2 0v.6a1 1 0 0 1 2 0v.8a1 1 0 0 1 2 0v2c0 2.7-1.7 4.5-4.4 4.5S4 12.500 4 10V9.300a1 1 0 0 1 1-1z';

// Drawn twice: a white edge, so it shows on every color, and the shape on top.
const solid = (d) => `<g stroke-linejoin="round" stroke-linecap="round"><path d="${d}" fill="#fff" stroke="#fff" stroke-width="4.200"/><path d="${d}" fill="${ORANGE}" stroke="${ORANGE}" stroke-width="1.200"/></g>`;
const lines = (d, color, width) => `<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${d}" stroke="#fff" stroke-width="${width + 2.6}"/><path d="${d}" stroke="${color}" stroke-width="${width}"/></g>`;
const hand = (d, folds) => `<g transform="translate(-13 -13) scale(1.620)" stroke-linejoin="round" stroke-linecap="round"><path d="${d}" fill="#fff" stroke="#fff" stroke-width="2.600"/><path d="${d}" fill="#fff" stroke="${INK}" stroke-width="1"/><path d="${folds}" fill="none" stroke="${INK}" stroke-width="1"/></g>`;
const badge = (inner) => (arrow) => `<g transform="translate(-14 -14)">${arrow}<circle cx="21" cy="21" r="5.500" fill="${INK}" stroke="#fff" stroke-width="1.300"/>${inner}</g>`;

const BENT = '<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="M-.8-8.300A10 10 0 0 1-.8 8.300" stroke="#fff" stroke-width="5"/><path d="M-6-10.900L.9-11.300L-2.300-5.200zM-6 10.900L.9 11.300L-2.300 5.200z" fill="#fff" stroke="#fff" stroke-width="4"/>'
  + `<path d="M-.8-8.300A10 10 0 0 1-.8 8.300" stroke="${ORANGE}" stroke-width="2.400"/><path d="M-6-10.900L.9-11.300L-2.300-5.200zM-6 10.900L.9 11.300L-2.300 5.200z" fill="${ORANGE}" stroke="${ORANGE}" stroke-width="1"/></g>`;

// Around their middle, in a square of 28. `turns` is after how many degrees it looks the same again.
const DRAWN = {
  resize: { art: solid('M-10 0L-5-4.500V-1.100H5V-4.500L10 0L5 4.500V1.100H-5V4.500z'), turns: 180, fallback: 'ew-resize' },
  rotate: { art: BENT, turns: 360, fallback: 'grab' },
  move: { art: solid('M0-10.500L3.300-6.800H1V-1H6.800V-3.300L10.500 0L6.800 3.300V1H1V6.800H3.300L0 10.500L-3.300 6.800H-1V1H-6.800V3.300L-10.500 0L-6.800-3.300V-1H-1V-6.800H-3.300z'), fallback: 'move' },
  radius: { art: lines('M-5.500 6V2.500A8 8 0 0 1 2.500-5.500H6', ORANGE, 2.600), fallback: 'pointer' },
  cross: { art: `${lines('M0-9.500V-3M0 3V9.500M-9.500 0H-3M3 0H9.500', INK, 1.4)}<circle r="1.300" fill="${ORANGE}" stroke="#fff" stroke-width=".8"/>`, fallback: 'crosshair' },
  text: { art: lines('M-3.500-9C-1.500-9 0-8.200 0-6.800V6.800C0 8.200-1.500 9-3.500 9M3.500-9C1.500-9 0-8.200 0-6.800M0 6.800C0 8.200 1.500 9 3.500 9M-2 2.500H2', INK, 1.4), fallback: 'text' },
  hand: { art: hand(HAND, 'M7 3.900V7.200M9 3.900V7.200M11 5.800V7.600'), fallback: 'grab' },
  fist: { art: hand(FIST, 'M7 6.900V8.300M9 6.900V8.300M11 7.700V8.600'), fallback: 'grabbing' },
  copy: { badge: badge('<path d="M21 18.300V23.700M18.300 21H23.700" stroke="#fff" stroke-width="1.500" stroke-linecap="round"/>'), fallback: 'copy' },
  point: { badge: badge('<rect x="19" y="19" width="4" height="4" fill="#fff"/>'), fallback: 'default' },
};

const SPRING = 'cubic-bezier(.34, 1.56, .64, 1)', LONG = 220, OVERLAP = 60;
const nearest = (by, turns) => { const left = ((by % turns) + turns) % turns; return left > turns / 2 ? left - turns : left; };

export function setupCursor(stage) {
  const root = document.documentElement, styles = getComputedStyle(root), calm = matchMedia('(prefers-reduced-motion: reduce)');
  const kinds = {};
  for (const [kind, name] of [['arrow', '--cursor'], ['pen', '--cursor-pen'], ['pencil', '--cursor-pencil']]) {
    const [, src, x, y, fallback] = styles.getPropertyValue(name).match(/url\("(.*?)"\)\s+(\d+)\s+(\d+),\s*([\w-]+)/);
    kinds[kind] = { src: () => src, x: Number(x), y: Number(y), fallback };
  }
  const arrow = decodeURIComponent(kinds.arrow.src()).replace(/^[^<]*/, '');
  const pack = (art, angle) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="-14 -14 28 28"><g transform="rotate(${angle})">${art}</g></svg>`)}`;
  for (const [kind, { art, badge: add, ...rest }] of Object.entries(DRAWN)) {
    const full = art ?? add(arrow);
    kinds[kind] = { ...rest, src: (angle) => pack(full, angle), x: add ? kinds.arrow.x : 14, y: add ? kinds.arrow.y : 14 };
  }

  const made = new Map();
  const native = ({ kind, angle }) => { // steps of 5 degrees, so there are few to keep
    const k = kinds[kind], step = k.turns ? ((Math.round(angle / 5) * 5) % k.turns + k.turns) % k.turns : 0, id = `${kind} ${step}`;
    if (!made.has(id)) made.set(id, `url("${k.src(step)}") ${k.x} ${k.y}, ${k.fallback}`);
    return made.get(id);
  };
  root.style.setProperty('--cursor-ew', native({ kind: 'resize', angle: 0 }));

  const box = document.createElement('div');
  box.id = 'cursor';
  box.hidden = true;
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);

  let now = { kind: 'arrow', angle: 0 }, at = null, timer = 0, live = null;
  const place = () => { box.style.transform = `translate(${at.x}px, ${at.y}px)`; };
  const layer = ({ kind }) => {
    const k = kinds[kind], img = new Image();
    img.src = k.src(0);
    img.draggable = false;
    Object.assign(img.style, { left: `${-k.x}px`, top: `${-k.y}px`, transformOrigin: `${k.x}px ${k.y}px` });
    return img;
  };
  const takeOver = (...layers) => {
    clearTimeout(timer);
    box.replaceChildren(...layers);
    place();
    box.hidden = false;
    stage.classList.add('swapping');
  };
  const giveBack = () => { // both show for a moment, so there is never no cursor
    clearTimeout(timer);
    stage.classList.remove('swapping');
    timer = setTimeout(() => { box.hidden = true; box.replaceChildren(); }, box.hidden ? 0 : OVERLAP);
  };
  const drop = () => { clearTimeout(timer); stage.classList.remove('swapping'); box.hidden = true; box.replaceChildren(); at = null; live = null; };

  function animate(from, to) {
    const next = layer(to), k = kinds[to.kind], angle = k.turns ? to.angle : 0, same = from.kind === to.kind, grip = [from.kind, to.kind].every((x) => x === 'hand' || x === 'fist');
    const old = same || grip ? null : layer(from), wasAngle = kinds[from.kind].turns ? from.angle : 0;
    takeOver(...(old ? [old] : []), next);
    old?.animate([{ transform: `rotate(${wasAngle}deg)`, opacity: 1 }, { transform: `rotate(${wasAngle}deg) scale(.5)`, opacity: 0 }], { duration: 100, easing: 'ease-out', fill: 'forwards' });
    // It turns the short way from where the last one pointed. The arrow points along 45 degrees.
    const start = same ? angle - nearest(angle - from.angle, k.turns) : k.turns === 180 ? angle - nearest(angle - 45, 180) : k.turns ? angle - 50 : ['pen', 'pencil'].includes(to.kind) ? -25 : 0;
    const size = same ? 1 : grip ? (to.kind === 'fist' ? 1.18 : .84) : .5;
    next.animate([{ transform: `rotate(${start}deg) scale(${size})` }, { transform: `rotate(${angle}deg) scale(1)` }], { duration: LONG, easing: SPRING, fill: 'both' });
    if (old) next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80, fill: 'backwards' });
    timer = setTimeout(giveBack, LONG);
  }

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return drop();
    if (!stage.contains(e.target)) { if (at) drop(); return; }
    at = { x: e.clientX, y: e.clientY };
    if (!box.hidden) place();
  }, { capture: true, passive: true });
  stage.addEventListener('pointerleave', drop);

  // `follow` keeps the drawn one, for a cursor that turns along with the hand.
  function set({ kind, angle = 0, follow = false }) {
    const to = { kind, angle }, from = now, still = from.kind === kind && from.angle === angle;
    const canMove = at && !calm.matches;
    if (follow && canMove) {
      now = to;
      if (!live) { live = layer(to); takeOver(live); }
      live.style.transform = `rotate(${angle}deg)`;
      return;
    }
    if (still && !live) return;
    now = to;
    stage.style.cursor = native(to);
    if (live) { live = null; if (from.kind === kind) return giveBack(); }
    if (native(from) === native(to)) return;
    if (canMove) animate(from, to); else giveBack();
  }
  stage.style.cursor = native(now);
  return { set };
}

