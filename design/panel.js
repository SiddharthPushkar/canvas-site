// The Design panel for layers of a Design frame.
import { h, iconButton, numberBox, choice, segments, colorRow, section, two, parseColor } from '../panel.js';
import { round, mirrorOf, hasIn, hasOut, at, mul, turn, centerOf, angleOf } from './path.js';
import * as L from './layers.js';
import * as A from './layout.js';
import * as C from './components.js';
import * as S from './styles.js';
import { styleButton, linkedStyle, fontSelect, WEIGHTS, CASES } from './stylepanel.js';
import { readPaints, writePaints, readEffects, writeEffects } from './paints.js';

const num = (v) => Number.parseFloat(v) || 0;
const text = (label, onclick) => h('button', { type: 'button', textContent: label, onclick });
let corners = false, sides = false, limits = false;

const KIND = { rect: 'Rectangle', ellipse: 'Ellipse', arc: 'Ellipse', polygon: 'Polygon', star: 'Star', vector: 'Vector', text: 'Text', image: 'Image', group: 'Group', frame: 'Frame', component: 'Component', instance: 'Instance', set: 'Component set', mask: 'Mask group', boolean: 'Boolean group' };
export const layerTitle = (els) => (els.length === 1 ? KIND[L.kindOf(els[0])] : `${els.length} layers`);

// What holds the paint: a group passes changes on to what is inside it, a frame has a background and an edge.
const painted = (els, prop = 'fill') => els.flatMap((el) => (L.isFrame(el) ? [prop === 'stroke' ? L.strokeHost(el) : L.fillHost(el)] : L.isGroup(el) && !L.booleanOf(el) ? painted(L.layersIn(el), prop) : el.localName === 'image' ? [] : [el]));

// The style all these layers use, if it is the same one.
const shared = (els, part) => { const s = els.length ? S.styleOf(els[0], part) : null; return s && els.every((el) => S.styleOf(el, part) === s) ? s : null; };

export function layerSections(ctx, design) {
  const editing = design.editing();
  if (editing) return pointSections(ctx, design, editing);
  const { f, els } = design.work(), [first] = els, one = els.length === 1;
  const out = [], inside = els.some(C.hostOf); // layers of an instance keep their place and size

  // Runs a change on the selected layers. fn may return a new element that takes the layer's place.
  const change = (fn, live = false) => {
    const next = els.map((el) => { const got = fn(el); const now = got?.nodeType === 1 ? got : el; L.refreshAround(now); return now; });
    els.splice(0, els.length, ...next);
    if (live) { ctx.setSelection(next.map((el) => ctx.refTo(f, el))); ctx.draw(); } else design.finish(f, next);
  };
  const paint = (fn, live = false, prop = 'fill') => {
    for (const el of painted(els, prop)) { fn(el); if (el.hasAttribute('data-stroke-align')) L.syncStroke(el); }
    if (live) ctx.draw(); else design.finish(f, els);
  };
  const same = (list, read) => { const values = list.map(read); return values.every((v) => v === values[0]) ? values[0] : null; };
  const field = (o) => numberBox(ctx, { placeholder: o.value === null ? 'Mixed' : '', ...o });

  out.push(...componentSections(ctx, design, f, els));

  /* Position */
  const cornerOf = (el) => at(L.worldOf(el), L.boxOf(el));
  const parentCorner = (el) => { const p = L.parentOf(el); return L.isRoot(p) ? { x: 0, y: 0 } : L.boundsOfLayer(p); };
  const place = (label, axis) => field({
    key: `v-${axis}`, label, title: `${label} position`, disabled: inside || els.some(A.inFlow), value: same(els, (el) => round(cornerOf(el)[axis] - parentCorner(el)[axis], 100)),
    apply: (v, live) => { if (v !== null) change((el) => { const d = num(v) - (cornerOf(el)[axis] - parentCorner(el)[axis]); design.shiftBy(el, axis === 'x' ? d : 0, axis === 'y' ? d : 0); }, live); },
  });
  const flowing = els.every(A.inFlow), inLayout = els.every((el) => A.layoutOf(L.parentOf(el)));
  const pins = els.every((el) => (L.isRoot(L.parentOf(el)) || L.isFrame(L.parentOf(el))) && !A.inFlow(el)) && !inside;
  const pinned = (axis, title, options) => choice({ key: `v-pin-${axis}`, title, value: same(els, (el) => A.pinOf(el, axis)) ?? '', options, onpick: (v) => change((el) => { v === 'start' ? el.removeAttribute(`data-pin-${axis}`) : el.setAttribute(`data-pin-${axis}`, v); }) });
  if (!inside) out.push(section('Position', [...(inLayout ? [iconButton('absolute', 'Ignore auto layout', () => change((el) => { flowing ? el.setAttribute('data-absolute', '') : el.removeAttribute('data-absolute'); for (const a of ['data-w', 'data-h']) if (el.getAttribute(a) === 'fill') el.removeAttribute(a); }), !flowing)] : []), ...(els.length > 2 ? [iconButton('spreadh', 'Space evenly across (Alt+Shift+H)', () => design.spread('x')), iconButton('spreadv', 'Space evenly down (Alt+Shift+V)', () => design.spread('y'))] : [])],
    flowing ? null : two(segments([['left', 'Align left (Alt+A)', undefined, () => design.align('x', 0)], ['hcenter', 'Align centers across (Alt+H)', undefined, () => design.align('x', 0.5)], ['right', 'Align right (Alt+D)', undefined, () => design.align('x', 1)]]),
      segments([['top', 'Align top (Alt+W)', undefined, () => design.align('y', 0)], ['vcenter', 'Align middles (Alt+V)', undefined, () => design.align('y', 0.5)], ['bottom', 'Align bottom (Alt+S)', undefined, () => design.align('y', 1)]])),
    two(place('X', 'x'), place('Y', 'y')),
    two(field({
      key: 'v-rotate', label: 'angle', title: 'Rotation', unit: 'deg', value: same(els, (el) => round(L.rotationOf(el), 100)),
      apply: (v, live) => change((el) => { const m = L.matrixOf(el), c = at(m, centerOf(L.boxOf(el))); L.setMatrix(el, mul(turn(num(v) - angleOf(m), c), m)); }, live),
    }), segments([['fliph', 'Flip across (Shift+H)', undefined, () => design.flip('x')], ['flipv', 'Flip down (Shift+V)', undefined, () => design.flip('y')]])),
    pins ? h('p', { className: 'hint', textContent: 'When the frame changes size, keep:' }) : null,
    pins ? two(pinned('x', 'Horizontal constraint', [['start', 'Left'], ['end', 'Right'], ['both', 'Left and right'], ['center', 'Center'], ['scale', 'Scale']]), pinned('y', 'Vertical constraint', [['start', 'Top'], ['end', 'Bottom'], ['both', 'Top and bottom'], ['center', 'Center'], ['scale', 'Scale']])) : null));

  /* Layout */
  const size = (label, axis) => field({
    key: `v-${axis}`, label, title: axis === 'w' ? 'Width' : 'Height', min: 0, value: same(els, (el) => round(L.boxOf(el)[axis], 100)),
    disabled: inside || (axis === 'h' && els.some((el) => el.localName === 'text')),
    apply: (v, live) => {
      if (v === null) return ctx.update();
      change((el) => {
        const b = L.boxOf(el), to = Math.max(num(v), b[axis] < 1e-6 ? 0 : 0.5);
        A.fixSize(el, axis);
        L.resizeTo(el, axis === 'w' ? to : b.w, axis === 'h' ? to : b.h);
      }, live);
    },
  });
  const sizing = (axis, title) => {
    const options = [['fixed', `Fixed ${title.toLowerCase()}`]];
    if (els.every((el) => (L.isFrame(el) && A.layoutOf(el)) || (el.localName === 'text' && axis === 'w'))) options.push(['hug', 'Hug contents']);
    if (els.every((el) => A.inFlow(el) && !el.hasAttribute('transform') && !(el.localName === 'text' && axis === 'h'))) options.push(['fill', 'Fill container']);
    if (axis === 'h' && els.every((el) => el.localName === 'text')) options.splice(0, 1, ['hug', 'Height follows text']);
    return options.length > 1 || options[0][0] === 'hug' ? choice({ key: `v-sizing-${axis}`, title: `${title} sizing`, value: same(els, (el) => A.sizingOf(el, axis)) ?? '', options, onpick: (v) => change((el) => A.setSizing(el, axis, v)) }) : h('span');
  };
  const sizable = els.every((el) => A.inFlow(el) || A.layoutOf(el));
  const limit = (attr, label, title) => field({ key: `v-${attr}`, label, title, min: 0, value: same(els, (el) => el.getAttribute(`data-${attr}`)) ?? '', placeholder: 'None', apply: (v, live) => change((el) => (v === null ? el.removeAttribute(`data-${attr}`) : el.setAttribute(`data-${attr}`, num(v))), live) });
  const frames = els.every(L.isFrame), sets = els.some(C.isSet);
  const layout = section('Layout', [
    ...(!inside && sizable ? [iconButton('minmax', 'Minimum and maximum size', () => { limits = !limits; ctx.update(); }, limits)] : []),
    ...(frames && !inside ? [iconButton('clip', 'Clip content', () => { const on = els.every((el) => el.hasAttribute('data-clip')); change((el) => { on ? el.removeAttribute('data-clip') : el.setAttribute('data-clip', ''); L.redraw(el); }); }, els.every((el) => el.hasAttribute('data-clip')))] : [])],
  two(size('W', 'w'), size('H', 'h')),
  !inside && (sizable || els.every((el) => el.localName === 'text')) ? two(sizing('w', 'Width'), sizing('h', 'Height')) : null,
  ...(limits && sizable && !inside ? [two(limit('min-w', 'min', 'Minimum width'), limit('max-w', 'max', 'Maximum width')), two(limit('min-h', 'min', 'Minimum height'), limit('max-h', 'max', 'Maximum height'))] : []));
  if (!inside && !frames && !els.every((el) => el.localName === 'text' || el.localName === 'image')) {
    const kind = same(els, L.booleanOf);
    const bool = (name, label, keys) => [name, `${label} (Alt+Shift+${keys})`, kind === name, () => design.combine(name), els.length < 2 && !L.booleanOf(first)];
    layout.append(h('div', { className: 'with-button' }, segments([bool('union', 'Union', 'U'), bool('subtract', 'Subtract', 'S'), bool('intersect', 'Intersect', 'I'), bool('exclude', 'Exclude', 'E')]),
      iconButton('mask', one && L.maskOf(first) ? 'Remove mask (Ctrl+Alt+M)' : 'Use as mask (Ctrl+Alt+M)', design.mask, one && !!L.maskOf(first), one && !L.maskOf(first))));
  }
  out.push(layout);
  if (one && L.isFrame(first) && !sets && !(inside && !A.layoutOf(first))) out.push(autoSection(ctx, first, (fn, live) => change(() => { fn(); }, live), { on: design.autoLayout, off: design.removeLayout, spacingOnly: inside || C.isInstance(first) }));
  else if (!inside && els.length > 1) layout.append(h('div', { className: 'actions' }, text('Add auto layout', design.autoLayout), text('Frame selection', design.frameSelection)));

  /* Shape */
  const kind = same(els, L.kindOf);
  const shape = [];
  const redrawn = (fn) => (el) => { fn(el); L.redraw(el); };
  if (!inside && (kind === 'polygon' || kind === 'star')) {
    shape.push(two(field({ key: 'v-count', label: kind, title: kind === 'star' ? 'Points' : 'Sides', unit: '', min: 3, max: 60, value: same(els, (el) => Number(el.getAttribute('data-count') ?? (kind === 'star' ? 5 : 3))), apply: (v, live) => change(redrawn((el) => el.setAttribute('data-count', Math.round(num(v ?? 3)))), live) }),
      kind === 'star' ? field({ key: 'v-ratio', label: '%', title: 'Inner size', unit: '%', min: 1, max: 100, value: same(els, (el) => round(Number(el.getAttribute('data-ratio') ?? 0.382) * 100, 10)), apply: (v, live) => change(redrawn((el) => el.setAttribute('data-ratio', round(num(v ?? '38.2') / 100))), live) }) : null));
  }
  if (!inside && (kind === 'ellipse' || kind === 'arc')) {
    const get = (el, a, other) => Number(el.getAttribute(`data-${a}`) ?? other);
    const arc = (a, k = 1) => (v, live) => change((el) => {
      const now = el.localName === 'ellipse' ? L.asShape(el, 'arc', { 'data-start': 0, 'data-sweep': 360, 'data-ratio': 0 }) : el;
      now.setAttribute(`data-${a}`, round(num(v ?? '0') * k));
      L.redraw(now);
      return now;
    }, live);
    shape.push(two(field({ key: 'v-start', label: 'angle', title: 'Arc start', unit: 'deg', value: same(els, (el) => get(el, 'start', 0)), apply: arc('start') }), field({ key: 'v-sweep', label: '%', title: 'Arc sweep', unit: '%', min: -100, max: 100, value: same(els, (el) => round(get(el, 'sweep', 360) / 3.6, 10)), apply: arc('sweep', 3.6) })),
      field({ key: 'v-hole', label: 'ellipse', title: 'Hole size (ratio)', unit: '%', min: 0, max: 99, value: same(els, (el) => round(get(el, 'ratio', 0) * 100, 10)), apply: arc('ratio', 0.01) }));
  }
  const actions = [];
  if (!inside && one && !L.isGroup(first) && !['text', 'image'].includes(first.localName)) actions.push(text('Edit points', () => design.startPoints(f, first)));
  if (!inside && els.every(L.canCombine) && (els.length > 1 || kind !== 'vector')) actions.push(text('Flatten', design.flatten));
  if (actions.length) shape.push(h('div', { className: 'actions' }, ...actions));
  if (shape.length) out.push(section('Shape', null, ...shape));

  /* Appearance */
  const hidden = els.every(L.isHidden), locked = els.every(L.isLocked), rounded = els.every((el) => L.isFrame(el) || (!['ellipse', 'text', 'image', 'g'].includes(el.localName) && kind !== 'arc'));
  const radius = same(els, (el) => [L.radiusOf(el)].flat().join(' ')), list = radius?.split(' ').map(Number), perCorner = kind === 'rect' || frames;
  const setRadius = (make) => (v, live) => change((el) => L.setRadius(el, make([L.radiusOf(el)].flat(), num(v ?? '0'))), live);
  const cornerBox = (label, title, i) => field({ key: `v-r${i}`, label, title, min: 0, value: list ? list[i] ?? list[0] : null, apply: setRadius((now, v) => [0, 1, 2, 3].map((j) => (j === i ? v : now[j] ?? now[0]))) });
  const opacity = field({ key: 'v-opacity', label: 'opacity', title: 'Opacity (keys 1 to 0)', unit: '%', min: 0, max: 100, value: same(els, (el) => Math.round(num(L.paintOf(el, 'opacity')) * 100)), apply: (v, live) => change((el) => L.setPaint(el, 'opacity', num(v ?? '100') >= 100 ? null : String(num(v) / 100)), live) });
  out.push(section('Appearance', [iconButton(locked ? 'lock' : 'unlock', locked ? 'Unlock (Ctrl+Shift+L)' : 'Lock (Ctrl+Shift+L)', () => design.toggle('data-locked', '')), iconButton(hidden ? 'eyeoff' : 'eye', hidden ? 'Show (Ctrl+Shift+H)' : 'Hide (Ctrl+Shift+H)', () => design.toggle('display', 'none'))],
    rounded ? two(opacity, h('div', { className: 'with-button' }, field({ key: 'v-radius', label: 'radius', title: 'Corner radius', min: 0, value: list && list.every((r) => r === list[0]) ? list[0] : null, apply: setRadius((_, v) => v) }), perCorner ? iconButton('corners', 'Each corner', () => { corners = !corners; ctx.update(); }, corners) : null)) : opacity,
    ...(rounded && perCorner && corners ? [two(cornerBox('TL', 'Top left radius', 0), cornerBox('TR', 'Top right radius', 1)), two(cornerBox('BL', 'Bottom left radius', 3), cornerBox('BR', 'Bottom right radius', 2))] : []),
    choice({
      key: 'v-blend', title: 'Blend mode', value: same(els, (el) => L.paintOf(el, 'mix-blend-mode')) ?? '',
      options: [['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Color dodge'], ['color-burn', 'Color burn'], ['hard-light', 'Hard light'], ['soft-light', 'Soft light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity']],
      onpick: (v) => change((el) => { v === 'normal' ? el.style.removeProperty('mix-blend-mode') : el.style.setProperty('mix-blend-mode', v); if (!el.getAttribute('style')) el.removeAttribute('style'); }),
    })));

  /* Text */
  const texts = painted(els).filter((el) => el.localName === 'text');
  if (texts.length) {
    const [t] = texts, css = (el, p) => L.paintOf(el, p), all = (p) => same(texts, (el) => css(el, p));
    const restyle = (fn, live) => { for (const el of texts) L.restyleText(el, () => fn(el)); if (live) ctx.draw(); else design.finish(f, els); };
    const family = (all('font-family') ?? '').split(',')[0].replace(/["']/g, '').trim();
    const deco = css(t, 'text-decoration-line'), italic = css(t, 'font-style') === 'italic', anchor = t.getAttribute('text-anchor') ?? 'start';
    const style = (prop, value) => restyle((el) => L.setPaint(el, prop, value));
    const linked = shared(texts, 'text'), pickText = (s) => design.linkStyle(f, els, texts, 'text', s);
    const words = one && first.localName === 'text' ? h('textarea', { rows: 2, value: L.textOf(first), ariaLabel: 'Text', dataset: { key: 'v-text' }, onchange: (e) => (e.target.value.trim() ? restyle((el) => L.setText(el, e.target.value)) : ctx.update()) }) : null;
    const anchors = segments([['tleft', 'Text left', anchor === 'start', () => { texts.forEach((el) => L.setAnchor(el, 'start')); design.finish(f, els); }], ['tcenter', 'Text center', anchor === 'middle', () => { texts.forEach((el) => L.setAnchor(el, 'middle')); design.finish(f, els); }], ['tright', 'Text right', anchor === 'end', () => { texts.forEach((el) => L.setAnchor(el, 'end')); design.finish(f, els); }]]);
    if (linked) out.push(section('Typography', null, words, linkedStyle(ctx, design, 'text', linked, { pick: pickText, detach: () => { texts.forEach((el) => S.unlink(el, 'text')); design.finish(f, els); } }), anchors));
    else out.push(section('Typography', [styleButton(ctx, design, 'text', null, { pick: pickText, make: () => ({ name: L.nameOf(t).slice(0, 40), ...S.lookOf(t) }) })], words,
      fontSelect('v-font', family, async (name) => {
        await S.fontReady(f.doc, name, Number(all('font-weight')) || 400); // wrapping depends on the real letters
        if (texts.every((el) => el.isConnected)) style('font-family', S.fontCss(name));
      }),
      two(choice({ key: 'v-weight', title: 'Weight', value: all('font-weight') ?? '', options: WEIGHTS, onpick: (v) => style('font-weight', v === '400' ? null : v) }),
        field({ key: 'v-size', label: 'text', title: 'Font size', min: 1, value: same(texts, (el) => round(num(css(el, 'font-size')), 100)), apply: (v, live) => restyle((el) => L.setPaint(el, 'font-size', num(v ?? '16')), live) })),
      two(field({ key: 'v-line', label: 'lineheight', title: 'Line height', unit: '', step: 0.05, min: 0.5, value: same(texts, L.lineHeightOf), apply: (v, live) => restyle((el) => (S.unlink(el, 'text'), v === null ? el.removeAttribute('data-line') : el.setAttribute('data-line', num(v))), live) }),
        field({ key: 'v-spacing', label: 'spacing', title: 'Letter spacing', step: 0.1, value: same(texts, (el) => round(num(css(el, 'letter-spacing')), 100)), apply: (v, live) => restyle((el) => L.setPaint(el, 'letter-spacing', v && num(v) ? num(v) : null), live) })),
      two(anchors,
        segments([['italic', 'Italic', italic, () => style('font-style', italic ? null : 'italic')], ['underline', 'Underline', deco.includes('underline'), () => style('text-decoration', deco.includes('underline') ? null : 'underline')], ['strike', 'Strikethrough', deco.includes('line-through'), () => style('text-decoration', deco.includes('line-through') ? null : 'line-through')]])),
      choice({ key: 'v-case', title: 'Letter case', value: all('text-transform') ?? '', options: CASES, onpick: (v) => restyle((el) => { S.unlink(el, 'text'); v === 'none' ? el.style.removeProperty('text-transform') : el.style.setProperty('text-transform', v); }) })));
  }

  /* Fill and stroke */
  const targets = painted(els, 'stroke');
  if (targets.length) {
    const pickPaint = (prop) => (s) => design.linkStyle(f, els, painted(els, prop), prop, s);
    const styleFor = (prop) => {
      const host = painted(els, prop)[0], linked = shared(painted(els, prop), prop);
      if (linked) return [];
      return [styleButton(ctx, design, 'colors', null, { pick: pickPaint(prop), make: () => { const list = readPaints(host, prop); return !list.length ? null : list.length === 1 && list[0].color && !list[0].hidden ? { name: 'Color', color: list[0].color } : { name: 'Color', paints: list }; } })];
    };
    const paintRows = (prop, label) => {
      const hosts = painted(els, prop), lists = hosts.map((el) => readPaints(el, prop)), alike = lists.every((l) => JSON.stringify(l) === JSON.stringify(lists[0]));
      if (alike && !lists[0].length) return null;
      const linked = shared(hosts, prop);
      if (linked) return [linkedStyle(ctx, design, 'colors', linked, { pick: pickPaint(prop), detach: () => { hosts.forEach((el) => S.unlink(el, prop)); design.finish(f, els); } })];
      const key = `v-${prop}`, write = (list, live) => paint((el) => writePaints(el, prop, list), live, prop);
      if (!alike) {
        const start = lists.flat().find((p) => p.color)?.color ?? '#d9d9d9';
        return [h('p', { className: 'hint', textContent: `These layers have different ${prop}s. Changing it sets them all.` }), colorRow(ctx, { key, value: start, apply: (v, live) => write([{ color: v }], live), remove: () => write([]) })];
      }
      const list = lists[0];
      return list.map((p, i) => {
        const set = (next, live) => write(list.map((o, j) => (j === i ? { ...o, ...next } : o)), live), k = i ? `${key}-${i}` : key, only = list.length === 1;
        const drop = () => write(list.filter((_, j) => j !== i));
        const kinds = choice({
          key: `${k}-kind`, title: `${label} type`, value: p.image ? 'image' : p.kind ?? 'solid', options: [['solid', 'Solid'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient'], ['image', 'Image']],
          onpick: async (v) => {
            const keep = p.hidden ? { hidden: true } : {}, color = p.color ?? p.stops?.[0]?.color ?? '#d9d9d9', swapIn = (next) => write(list.map((o, j) => (j === i ? { ...next, ...keep } : o)));
            if (v === 'solid') return swapIn({ color });
            if (v === 'image') { ctx.update(); return pickImage(design, (img) => { if (hosts.every((el) => el.isConnected)) swapIn(img); }); }
            swapIn({ kind: v, angle: p.angle ?? 90, stops: p.stops ?? [{ color, at: 0 }, { color: '#ffffff', at: 100 }] });
          },
        });
        const up = i < list.length - 1 ? iconButton('parent', `Move ${prop} ${i + 1} up`, () => { const next = [...list]; next.splice(i, 1); next.splice(i + 1, 0, p); write(next); }) : null;
        const head = h('div', { className: 'with-button' }, kinds, up, iconButton(p.hidden ? 'eyeoff' : 'eye', `${p.hidden ? 'Show' : 'Hide'} ${prop} ${only ? '' : i + 1}`.trim(), () => set({ hidden: p.hidden ? undefined : true })), p.color ? null : iconButton('minus', `Remove ${prop} ${only ? '' : i + 1}`.trim(), drop));
        if (p.color) return h('div', { className: 'sub' }, colorRow(ctx, { key: k, value: p.color, apply: (v, live) => set({ color: v }, live), remove: drop }), head);
        if (p.image) return h('div', { className: 'sub' }, head, h('div', { className: 'with-button' }, choice({ key: `${k}-fit`, title: 'Image fit', value: p.fit, options: [['fill', 'Fill'], ['fit', 'Fit'], ['stretch', 'Stretch'], ...(p.fit === 'crop' ? [['crop', 'Crop']] : [])], onpick: (v) => set({ fit: v }) }), iconButton('image', 'Choose another image', () => pickImage(design, (img) => { if (hosts.every((el) => el.isConnected)) set({ image: img.image, size: img.size }); }))));
        const { stops } = p;
        return h('div', { className: 'sub' }, head,
          p.kind === 'linear' ? field({ key: `${k}-angle`, label: 'angle', title: 'Gradient angle', unit: 'deg', value: p.angle, apply: (v, live) => set({ angle: num(v) }, live) }) : null,
          ...stops.map((s, n) => h('div', { className: 'stop' },
            field({ key: `${k}-at-${n}`, label: '%', title: `Stop ${n + 1} position`, unit: '%', min: 0, max: 100, value: round(s.at, 10), apply: (v, live) => set({ stops: stops.map((o, j) => (j === n ? { ...o, at: num(v) } : o)) }, live) }),
            colorRow(ctx, { key: `${k}-stop-${n}`, value: s.color, apply: (v, live) => set({ stops: stops.map((o, j) => (j === n ? { color: v, at: o.at } : o)) }, live), remove: stops.length > 2 ? () => set({ stops: stops.filter((_, j) => j !== n) }) : undefined }))),
          h('div', { className: 'actions' }, text('Add stop', () => { const a = stops.at(-2), b = stops.at(-1); set({ stops: [...stops.slice(0, -1), { color: b.color, at: round((a.at + b.at) / 2, 10) }, b] }); }), text('Reverse', () => set({ stops: [...stops].reverse().map((s) => ({ ...s, at: 100 - s.at })) }))));
      }).reverse(); // the top one first
    };
    const addPaint = (prop, first) => () => paint((el) => { const list = readPaints(el, prop); writePaints(el, prop, [...list, { color: list.length ? 'rgba(0, 0, 0, 0.2)' : first }]); if (prop === 'stroke' && !L.weightOf(el)) L.setWeight(el, 1); }, false, prop);
    const fill = paintRows('fill', 'Fill');
    out.push(section('Fill', [...styleFor('fill'), iconButton('plus', 'Add fill', addPaint('fill', '#d9d9d9'))], ...(fill ?? [])));

    const stroke = paintRows('stroke', 'Stroke'), more = [];
    if (stroke) {
      const align = same(targets, L.alignOf), dash = same(targets, (el) => L.paintOf(el, 'stroke-dasharray')) ?? '', dashed = dash && dash !== 'none', [d = 0, gap = d] = dashed ? dash.split(/[ ,]+/).map(num) : [];
      const outlined = targets.every((el) => el.localName !== 'text'), open = targets.every((el) => ['path', 'g'].includes(el.localName) && !el.hasAttribute('data-shape') && L.runsOf(el).some((r) => !r.closed));
      const attr = (prop, fallback) => ({ key: `v-${prop}`, value: same(targets, (el) => L.paintOf(el, prop)) ?? '', onpick: (v) => paint((el) => L.setPaint(el, prop, v === fallback ? null : v), false, 'stroke') });
      more.push(two(field({ key: 'v-weight-s', label: 'weight', title: 'Stroke weight', min: 0, step: 1, value: same(targets, (el) => round(L.weightOf(el), 100)), apply: (v, live) => paint((el) => L.setWeight(el, num(v ?? '1')), live, 'stroke') }),
        outlined ? choice({ key: 'v-align', title: 'Stroke position', value: align ?? '', options: open ? [['center', 'Center']] : [['center', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']], onpick: (v) => { if (v !== 'center' && targets.some((el) => el.style.filter)) ctx.toast('With an effect on this layer, part of the effect may be cut off'); paint((el) => L.setAlign(el, v), false, 'stroke'); } }) : null));
      more.push(two(choice({ ...attr('stroke-linejoin', 'miter'), title: 'Corners', options: [['miter', 'Sharp corners'], ['round', 'Round corners'], ['bevel', 'Bevel corners']] }), choice({ ...attr('stroke-linecap', 'butt'), title: 'Line ends', options: [['butt', 'Flat ends'], ['round', 'Round ends'], ['square', 'Square ends']] })));
      const setDash = (a, b, live) => paint((el) => L.setPaint(el, 'stroke-dasharray', a > 0 ? `${a} ${b}` : null), live, 'stroke');
      more.push(two(field({ key: 'v-dash', label: 'Dash', title: 'Dash length (0 for a solid line)', min: 0, value: d, apply: (v, live) => setDash(num(v), gap || num(v), live) }), field({ key: 'v-gap', label: 'Gap', title: 'Gap length', min: 0, value: gap, disabled: !d, apply: (v, live) => setDash(d, num(v), live) })));
      if (open) {
        const ends = [['none', 'No arrow'], ['arrow', 'Line arrow'], ['triangle', 'Triangle'], ['circle', 'Circle'], ['diamond', 'Diamond']];
        const end = (side, title) => choice({ key: `v-${side}`, title, value: same(targets, (el) => L.endOf(el, side)) ?? '', options: ends, onpick: (v) => paint((el) => L.setEnd(el, side, v), false, 'stroke') });
        more.push(two(end('start', 'Start point'), end('end', 'End point')));
      }
    }
    out.push(section('Stroke', [...styleFor('stroke'), iconButton('plus', 'Add stroke', addPaint('stroke', '#000000'))], ...(stroke ?? []), ...more));
    out.push(selectionColors(ctx, design, f, els));
  }

  /* Effects */
  const effects = readEffects(first);
  const write = (list, live) => change((el) => writeEffects(el, list), live);
  const adder = h('select', { className: 'adder', title: 'Add effect', ariaLabel: 'Add effect', dataset: { key: 'v-add-effect' }, onchange: (e) => write([...effects, e.target.value === 'blur' ? { kind: 'blur', blur: 4 } : { kind: e.target.value, x: 0, y: 4, blur: 4, spread: 0, color: 'rgba(0, 0, 0, 0.25)' }]) },
    h('option', { value: '', textContent: '+' }), h('option', { value: 'shadow', textContent: 'Drop shadow' }), h('option', { value: 'inner', textContent: 'Inner shadow' }), h('option', { value: 'blur', textContent: 'Layer blur' }));
  out.push(section('Effects', [adder], ...effects.map((s, i) => {
    const set = (next, live) => write(effects.map((o, j) => (j === i ? { ...o, ...next } : o)), live);
    const box = (label, title, k, min) => field({ key: `v-fx-${i}-${k}`, label, title, value: s[k], min, apply: (v, live) => set({ [k]: num(v) }, live) });
    const head = h('div', { className: 'subhead' }, h('span', { textContent: { blur: 'Layer blur', inner: 'Inner shadow', shadow: 'Drop shadow' }[s.kind] }), iconButton(s.hidden ? 'eyeoff' : 'eye', `${s.hidden ? 'Show' : 'Hide'} effect ${i + 1}`, () => set({ hidden: s.hidden ? undefined : true })), iconButton('minus', `Remove effect ${i + 1}`, () => write(effects.filter((_, j) => j !== i))));
    return s.kind === 'blur' ? h('div', { className: 'sub' }, head, box('B', 'Blur', 'blur', 0))
      : h('div', { className: 'sub' }, head, two(box('X', 'Shadow X', 'x'), box('Y', 'Shadow Y', 'y')), two(box('B', 'Shadow blur', 'blur', 0), field({ key: `v-fx-${i}-spread`, label: 'S', title: 'Shadow spread', value: s.spread ?? 0, apply: (v, live) => set({ spread: num(v) }, live) })), colorRow(ctx, { key: `v-fx-${i}-color`, value: s.color, apply: (v, live) => set({ color: v }, live) }));
  })));

  out.push(exportSection(ctx, design, 'Export', 'Copy as SVG', () => ctx.copyText(design.svgText(els, { plain: true }), 'SVG copied. You can paste it into a Web frame.')));
  return out;
}

function pickImage(design, use) {
  const input = h('input', { type: 'file', accept: 'image/*', onchange: async () => { const got = input.files[0] && await design.readImage(input.files[0]); if (got) use(got.paint); } });
  input.click();
}

/* ---------- Auto layout ---------- */

// For a frame inside a drawing, or for the drawing itself. change(fn, live) saves what fn does.
function autoSection(ctx, el, change, { on, off, spacingOnly = false }) {
  const kind = A.layoutOf(el);
  if (!kind) return spacingOnly ? '' : section('Auto layout', [iconButton('plus', 'Add auto layout (Shift+A)', on)]);
  const set = (attrs, live) => change(() => { for (const [k, v] of Object.entries(attrs)) v === null ? el.removeAttribute(`data-${k}`) : el.setAttribute(`data-${k}`, v); }, live);
  const gap = A.gapOf(el), pad = A.padOf(el), wrap = el.hasAttribute('data-wrap'), box = (o) => numberBox(ctx, { min: 0, ...o });
  const padding = (label, title, keys) => box({ key: `v-pad-${keys[0]}`, label, title, value: keys.every((k) => pad[k] === pad[keys[0]]) ? pad[keys[0]] : '', placeholder: 'Mixed', apply: (v, live) => change(() => A.setPad(el, { ...pad, ...Object.fromEntries(keys.map((k) => [k, num(v)])) }), live) });
  const flow = (layout, wraps = false) => () => set({ layout, wrap: wraps ? '' : null, ...(wraps && A.sizingOf(el, 'w') === 'hug' ? (L.isRoot(el) ? { w: null } : { w: 'fixed' }) : {}), ...(layout === 'grid' ? { cols: el.getAttribute('data-cols') ?? 2, ...(gap === 'auto' ? { gap: 10 } : {}) } : {}), ...(layout !== 'row' && el.getAttribute('data-align') === 'baseline' ? { align: null } : {}) });
  // Nine positions. Which attribute is across and which is down depends on the direction.
  const across = kind === 'column' ? 'align' : 'justify', down = kind === 'column' ? 'justify' : 'align', at = (name) => ({ center: 1, end: 2 })[el.getAttribute(`data-${name}`)] ?? 0, names = [null, 'center', 'end'];
  const word = [['Top', 'Middle', 'Bottom'], ['left', 'center', 'right']], spread = gap === 'auto' && kind !== 'grid', main = kind === 'column' ? 'y' : 'x';
  const pad9 = h('div', { className: 'pad', role: 'group', ariaLabel: 'Alignment' }, ...[0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => h('button', {
    type: 'button', title: `${word[0][y]} ${word[1][x]}`, ariaLabel: `Align ${word[0][y].toLowerCase()} ${word[1][x]}`, dataset: { key: `v-nine-${x}${y}` },
    ariaPressed: String((spread && main === 'x' ? true : at(across) === x) && (spread && main === 'y' ? true : at(down) === y) && el.getAttribute('data-align') !== 'baseline'),
    onclick: () => set({ [across]: names[x], [down]: names[y] }),
  }))));
  const gaps = (key, attr, label, title, value) => numberBox(ctx, { key, label, title, value, words: attr === 'gap' && kind !== 'grid' ? ['auto'] : [], apply: (v, live) => set({ [attr]: v === 'auto' ? 'auto' : attr === 'cross-gap' && v === null ? null : num(v) }, live) });
  const two2 = (wrap && kind === 'row') || kind === 'grid';
  return section('Auto layout', spacingOnly ? null : [iconButton('minus', 'Remove auto layout (Alt+Shift+A)', off)],
    spacingOnly ? null : segments([['column', 'Down', kind === 'column', flow('column')], ['row', 'Across', kind === 'row' && !wrap, flow('row')], ['wrap', 'Across, wrapping to new lines', kind === 'row' && wrap, flow('row', true)], ['grid', 'Grid', kind === 'grid', flow('grid')]]),
    kind === 'grid' && !spacingOnly ? box({ key: 'v-cols', label: 'grid', title: 'Columns', unit: '', min: 1, max: 50, value: Number(el.getAttribute('data-cols') ?? 2), apply: (v, live) => set({ cols: Math.max(1, Math.round(num(v ?? 2))) }, live) }) : null,
    two(spacingOnly ? h('span') : pad9, h('div', { className: 'sub' }, gaps('v-flow-gap', 'gap', 'gap', 'Gap between items (a number, or auto)', gap),
      two2 ? gaps('v-cross-gap', 'cross-gap', 'padv', 'Gap between lines', el.getAttribute('data-cross-gap') ?? (gap === 'auto' ? 0 : gap)) : null,
      kind === 'grid' || spacingOnly ? null : h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: spread, dataset: { key: 'v-spread' }, onchange: () => set({ gap: spread ? 10 : 'auto' }) }), 'Spread out'))),
    h('div', { className: 'with-button' }, two(padding('padh', 'Padding left and right', ['l', 'r']), padding('padv', 'Padding top and bottom', ['t', 'b'])), iconButton('sides', 'Each side', () => { sides = !sides; ctx.update(); }, sides)),
    ...(sides ? [two(padding('L', 'Padding left', ['l']), padding('T', 'Padding top', ['t'])), two(padding('R', 'Padding right', ['r']), padding('B', 'Padding bottom', ['b']))] : []),
    kind === 'row' && !spacingOnly ? h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: el.getAttribute('data-align') === 'baseline', dataset: { key: 'v-baseline' }, onchange: (e) => set({ align: e.target.checked ? 'baseline' : null }) }), 'Align text baselines') : null);
}

/* ---------- Components ---------- */

const labelled = (label, control) => h('label', { className: 'field' }, h('span', { textContent: label, title: label }), control);
const line = (key, label, value, use) => h('input', { type: 'text', value, ariaLabel: label, title: label, dataset: { key }, onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); }, onchange: (e) => use(e.target.value.trim()) });
const TYPES = { text: 'Text', visible: 'Show or hide', swap: 'Component' };

function componentSections(ctx, design, f, els) {
  const [el] = els, one = els.length === 1, save = (list = els) => design.finish(f, list);
  if (!one) return els.every((x) => C.isComponent(x) && !C.setOf(x)) ? [section('Components', null, h('div', { className: 'actions' }, text('Combine as variants', design.combineVariants)))] : [];
  const out = [], host = C.hostOf(el);
  if (host) {
    const key = C.keyOf(host, el), changed = key && C.changedKeys(host).some((k) => k === key || k.startsWith(`${key}/`));
    out.push(section('In an instance', null, h('p', { className: 'hint', textContent: 'Text, colors and visibility can change here. Place and size come from the main component.' }),
      h('div', { className: 'actions' }, text('Select instance', () => ctx.showLayer(f, host)), changed ? text('Reset this layer', () => design.resetInstance(host, key)) : null)));
  }
  if (C.isInstance(el)) out.push(instanceSection(ctx, design, f, el, host));
  if (C.isComponent(el)) {
    const set = C.setOf(el), rows = [];
    if (set) for (const [name, value] of Object.entries(C.variantOf(el))) rows.push(labelled(name, line(`v-variant-${name}`, `${name} value`, value, (v) => {
      const next = C.variantName({ ...C.variantOf(el), [name]: v.replace(/[=,]/g, ' ') });
      if (!v || C.variantsOf(set).some((o) => o !== el && L.nameOf(o) === next)) { ctx.toast(v ? 'Another variant already has these values' : 'Type a value'); return ctx.update(); }
      el.setAttribute('data-name', next); save();
    })));
    rows.push(h('textarea', { rows: 2, placeholder: 'Description', value: el.getAttribute('data-about') ?? '', ariaLabel: 'Description', dataset: { key: 'v-about' }, onchange: (e) => { const v = e.target.value.trim(); v ? el.setAttribute('data-about', v) : el.removeAttribute('data-about'); save(); } }));
    const props = C.definedProps(el), mains = set ? C.variantsOf(set) : [el];
    props.forEach((p, i) => rows.push(h('div', { className: 'with-button' }, labelled(TYPES[p.type], line(`v-prop-${i}`, 'Property name', p.name, (v) => { if (v) for (const m of mains) C.setDefined(m, C.definedProps(m).map((o) => (o.name === p.name ? { ...o, name: v } : o))); save(); })), iconButton('minus', `Remove property ${i + 1}`, () => { for (const m of mains) C.setDefined(m, C.definedProps(m).filter((o) => o.name !== p.name)); save(); }))));
    if (!props.length) rows.push(h('p', { className: 'hint', textContent: 'To add a property, select a layer inside this component.' }));
    rows.push(h('div', { className: 'actions' }, text('Insert instance', () => { const b = L.boundsOfLayer(set ?? el); ctx.setSelection([]); design.place(C.idOf(el), f, { x: b.x + b.w + 40 + L.boxOf(el).w / 2, y: b.y + L.boxOf(el).h / 2 }); }), text('Add variant', design.addVariant)));
    out.push(section(set ? 'Variant' : 'Main component', null, ...rows));
  }
  if (C.isSet(el)) {
    const options = C.variantOptions(el);
    out.push(section('Variants', null, ...Object.entries(options).map(([name, values]) => labelled(values.join(', '), line(`v-set-${name}`, 'Property name', name, (v) => {
      const to = v.replace(/[=,]/g, ' ').trim();
      if (!to || (to !== name && options[to])) return ctx.update();
      for (const m of C.variantsOf(el)) m.setAttribute('data-name', C.variantName(Object.fromEntries(Object.entries(C.variantOf(m)).map(([k, x]) => [k === name ? to : k, x]))));
      save();
    }))), h('div', { className: 'actions' }, text('Add variant', design.addVariant), text('Add property', () => { let name = 'Property 2'; for (let i = 2; options[name]; i++) name = `Property ${i}`; for (const m of C.variantsOf(el)) m.setAttribute('data-name', C.variantName({ ...C.variantOf(m), [name]: 'Default' })); save(); }))));
  }
  const main = host ? null : L.chainOf(el).find((c) => c !== el && C.isComponent(c));
  if (main) {
    const key = el.getAttribute('data-key'), have = C.definedProps(main).filter((p) => p.key === key), add = (type, name) => () => { const taken = new Set(C.definedProps(main).map((p) => p.name)); let n = name; for (let i = 2; taken.has(n); i++) n = `${name} ${i}`; C.defineProp(main, el, type, n); save(); };
    const can = [el.localName === 'text' && ['text', L.nameOf(el)], ['visible', `Show ${L.nameOf(el)}`], C.isInstance(el) && ['swap', L.nameOf(el)]].filter((c) => c && !have.some((p) => p.type === c[0]));
    out.push(section('Component property', null, ...have.map((p) => h('p', { className: 'hint', textContent: `${TYPES[p.type]}: “${p.name}”` })), can.length ? h('div', { className: 'actions' }, ...can.map(([type, name]) => text(`Add: ${TYPES[type].toLowerCase()}`, add(type, name)))) : null));
  }
  return out;
}

function instanceSection(ctx, design, f, inst, host) {
  const library = design.library(), found = library.get(C.usesOf(inst)), rows = [], refit = () => design.finish(f, [inst]);
  const list = design.catalog(), set = found && C.setOf(found.el), current = set ? C.idOf(design.firstVariant(set)) : C.usesOf(inst);
  const swapper = (key, value, use) => choice({ key, title: 'Swap component', value, options: list.map((c) => [c.id, c.name]), onpick: use });
  const idFor = (id) => { const e = library.get(id), s = e && C.setOf(e.el); return s ? C.idOf(design.firstVariant(s)) : id; };
  if (!found) rows.push(h('p', { className: 'hint', textContent: 'The main component was deleted or is in another file. This copy still works. Detach it, or choose another component.' }));
  rows.push(swapper('v-swap', current, (id) => design.swapTo(inst, id)));
  if (found) {
    if (set) for (const [name, values] of Object.entries(C.variantOptions(set))) if (values.length > 1) rows.push(labelled(name, choice({ key: `v-pick-${name}`, title: name, value: C.variantOf(found.el)[name] ?? '', options: values, onpick: (v) => { const to = C.pickVariant(set, found.el, name, v); if (to) design.swapTo(inst, C.idOf(to)); } })));
    C.definedProps(found.el).forEach((p, i) => {
      const el = C.layerFor(inst, p.key);
      if (!el) return;
      if (p.type === 'text') rows.push(labelled(p.name, line(`v-own-${i}`, p.name, L.textOf(el), (v) => { L.restyleText(el, () => L.setText(el, v)); L.refreshAround(el); refit(); })));
      if (p.type === 'visible') rows.push(h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: !L.isHidden(el), dataset: { key: `v-own-${i}` }, onchange: () => { L.isHidden(el) ? el.removeAttribute('display') : el.setAttribute('display', 'none'); refit(); } }), p.name));
      if (p.type === 'swap') rows.push(labelled(p.name, swapper(`v-own-${i}`, idFor(C.usesOf(el)), (id) => { design.swapTo(el, id); ctx.setSelection([ctx.refTo(f, inst)]); ctx.update(); })));
    });
    const about = found.el.getAttribute('data-about');
    if (about) rows.push(h('p', { className: 'hint', textContent: about }));
  }
  const changes = C.changedKeys(inst).length;
  rows.push(h('div', { className: 'actions' }, found ? text('Go to main', () => design.goToMain(inst)) : null, host ? null : text('Detach', design.detach), changes && !host ? text('Reset changes', () => design.resetInstance(inst)) : null, changes && found && !host ? text('Push to main', () => design.pushToMain(inst)) : null));
  return section('Instance', null, ...rows);
}

// Every color used in the selection, each changed in all places at once.
function selectionColors(ctx, design, f, els) {
  const deep = (list) => list.flatMap((el) => (L.isFrame(el) ? [L.fillHost(el), L.strokeHost(el), ...deep(L.layersIn(el))] : L.isGroup(el) && !L.booleanOf(el) ? deep(L.layersIn(el)) : el.localName === 'image' ? [] : [el])), targets = deep(els);
  const used = new Map();
  for (const el of targets) for (const prop of ['fill', 'stroke']) { if (S.styleOf(el, prop)) continue; const v = L.gradientOf(el, prop) ? null : L.paintOf(el, prop); if (!v || v === 'none' || /^url/.test(v)) continue; const c = parseColor(v), id = c && `${c.hex}${c.a}`; if (id) used.set(id, [...(used.get(id) ?? []), { el, prop, v }]); }
  if (targets.length < 2 || used.size < 2) return '';
  return section('Selection colors', null, ...[...used.values()].slice(0, 12).map((places, i) => colorRow(ctx, { key: `v-used-${i}`, value: places[0].v, apply: (v, live) => { for (const { el, prop } of places) L.setPaint(el, prop, v); if (live) ctx.draw(); else design.finish(f, els); } })));
}

const exportSection = (ctx, design, title, label, copy) => section(title, null, h('div', { className: 'actions' }, text('SVG', () => design.exportAs('svg')), text('PNG', () => design.exportAs('png')), text('PNG 2x', () => design.exportAs('png', 2)), text(label, copy), text('Copy for Figma', ctx.copyForFigma)));

// The panel for the frame itself.
export function frameSections(ctx, design, f) {
  const svg = design.svgOf(f), color = L.paintOf(svg, 'background-color');
  const set = (v, live) => { S.unlink(svg, 'fill'); svg.style.background = v; if (live) ctx.draw(); else design.store(f, []); };
  const change = (fn, live) => { fn(); A.arrangeAll(svg); if (live) ctx.draw(); else design.store(f, []); };
  const sizing = (axis, title) => choice({ key: `v-root-${axis}`, title: `${title} sizing`, value: A.sizingOf(svg, axis), options: [['fixed', `Fixed ${title.toLowerCase()}`], ['hug', 'Hug contents']], onpick: (v) => change(() => A.setSizing(svg, axis, v)) });
  const clear = !parseColor(color)?.a, linked = S.styleOf(svg, 'fill'), pick = (s) => design.linkStyle(f, [], [svg], 'fill', s);
  return [
    ...(f.version ? [] : [autoSection(ctx, svg, change, { on: design.autoLayout, off: design.removeLayout }), A.layoutOf(svg) ? section('Frame size', null, two(sizing('w', 'Width'), sizing('h', 'Height'))) : '']),
    linked ? section('Fill', null, linkedStyle(ctx, design, 'colors', linked, { pick, plain: true, detach: () => { S.unlink(svg, 'fill'); design.store(f, []); } }))
      : section('Fill', [f.version ? null : styleButton(ctx, design, 'colors', null, { pick, plain: true, make: () => (clear ? null : { name: 'Color', color }) }), clear ? iconButton('plus', 'Add fill', () => set('#ffffff')) : null].filter(Boolean), clear ? null : colorRow(ctx, { key: 'v-back', value: color, apply: set, remove: () => set('transparent') })),
    exportSection(ctx, design, 'Export', 'Copy as SVG', () => ctx.copyText(design.frameSvg(f), 'SVG copied. You can paste it into a Web frame.')),
  ];
}

// The panel while editing points.
function pointSections(ctx, design, s) {
  const keys = [...s.points].map((k) => k.split('.').map(Number)), nodes = keys.map(([r, i]) => s.runs[r].nodes[i]), tool = ctx.tool();
  const same = (list) => (list.length && list.every((v) => v === list[0]) ? list[0] : null);
  const at = (label, axis) => numberBox(ctx, {
    key: `p-${axis}`, label, title: `Point ${label}`, value: same(nodes.map((n) => round(n[axis], 100))), placeholder: nodes.length ? 'Mixed' : '', disabled: !nodes.length,
    apply: (v, live) => { if (live || v === null) return; design.changePoints((runs, list) => { for (const [r, i] of list) { const n = runs[r].nodes[i], d = num(v) - n[axis]; n[axis] += d; for (const side of ['i', 'o']) if (n[side + axis] !== undefined) n[side + axis] += d; } }); },
  });
  const kind = nodes.length ? same(nodes.map((n) => (!hasIn(n) && !hasOut(n) ? 'corner' : mirrorOf(n)))) : null;
  return [
    section('Edit points', [iconButton('parent', 'Done (Esc)', design.stopPoints)],
      segments([['select', 'Move points (V)', tool === 'select', () => design.setPointsTool('select')], ['pen', 'Pen: add points and paths (P)', tool === 'pen', () => design.setPointsTool('pen')], ['bend', 'Bend a side or point (B, or hold Ctrl)', tool === 'bend', () => design.setPointsTool('bend')], ['cut', 'Cut a path (X)', tool === 'cut', () => design.setPointsTool('cut')]]),
      h('p', { className: 'hint', textContent: tool === 'pen' ? 'Click to add points. Drag to curve. Click the first point to close, or press Esc to stop.' : tool === 'bend' ? 'Drag a side to curve it. Click a point to make it smooth or sharp.' : tool === 'cut' ? 'Click a point or a side to cut the path there.' : 'Click or box-select points, then drag. Double-click a side to add a point.' }),
      h('div', { className: 'actions' }, text('Done', design.stopPoints))),
    section(nodes.length > 1 ? `${nodes.length} points` : 'Point', null, two(at('X', 'x'), at('Y', 'y')),
      segments([['mcorner', 'Sharp corner', kind === 'corner', () => design.setMirror('corner'), !nodes.length], ['mnone', 'Handles move separately', kind === 0, () => design.setMirror(0), !nodes.length], ['mangle', 'Handles share an angle', kind === 1, () => design.setMirror(1), !nodes.length], ['mboth', 'Handles mirror angle and length', kind === 2, () => design.setMirror(2), !nodes.length]]),
      nodes.length ? h('div', { className: 'actions' }, text('Delete', () => design.deletePoints(false)), text('Delete and heal', () => design.deletePoints(true)), nodes.length === 2 ? text('Join ends', design.joinPoints) : null) : h('p', { className: 'hint', textContent: 'Select a point to change it.' })),
  ];
}
