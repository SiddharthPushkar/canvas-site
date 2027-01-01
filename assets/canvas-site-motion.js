(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ease = 'cubic-bezier(.2,.7,.25,1)';
  const activeAnimations = new WeakMap();

  function move(element, frames, duration, delay = 0) {
    if (!element || reduced.matches) return;
    activeAnimations.get(element)?.cancel();
    const animation = element.animate(frames, { duration, delay, easing: ease });
    activeAnimations.set(element, animation);
  }

  function enter(element, duration = 280, distance = 7, delay = 0) {
    move(element, [{ opacity: .45, translate: `0 ${distance}px` }, { opacity: 1, translate: 'none' }], duration, delay);
  }

  function onceVisible(element, play) {
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      play();
    }, { threshold: .25 });
    observer.observe(element);
  }

  const hero = document.querySelector('.intro.dotted');
  if (hero) {
    onceVisible(hero.querySelector('.pitch'), () => {
      enter(hero.querySelector('#promise'), 440, 10);
      enter(hero.querySelector('.pitch > p'), 290, 5, 55);
    });
    const lesson = hero.querySelector('.lesson');
    hero.addEventListener('click', event => {
      if (event.target.closest('#tour, .lesson .next') && lesson && !lesson.hidden) {
        enter(lesson.querySelector('[aria-live]'), 200, 4);
      }
      const panel = event.target.closest('[data-view]')?.dataset.view;
      if (panel) enter(hero.querySelector(panel === 'code' ? '.source' : '.settings'), 170, 3);
    });
  }

  const overview = document.querySelector('.overview');
  onceVisible(overview?.querySelector('.steps'), () => {
    overview.querySelectorAll('.drawing img').forEach((picture, index) => {
      enter(picture, [350, 300, 270][index], [9, 6, 4][index], [0, 68, 115][index]);
    });
  });
  const parcel = document.querySelector('#download .delivery');
  // The kitten floats down and swings out, as on a parachute.
  onceVisible(parcel, () => move(parcel, [
    { opacity: .4, translate: '0 -34px', rotate: '-4deg' },
    { opacity: 1, translate: '0 -8px', rotate: '3deg', offset: .4 },
    { translate: '0 2px', rotate: '-1.5deg', offset: .7 },
    { opacity: 1, translate: 'none', rotate: '0deg' },
  ], 1500));

  const packages = document.querySelector('#download .packages');
  if (packages) {
    const news = document.createElement('p');
    news.setAttribute('role', 'status');
    news.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
    packages.after(news);
    packages.querySelectorAll('.button').forEach(button => {
      const label = button.querySelector('.label');
      const original = label.textContent;
      let back;
      button.addEventListener('click', () => {
        clearTimeout(back);
        label.textContent = news.textContent = 'Starting download…';
        enter(label, 220, 6);
        move(button.querySelector('svg'), [{ translate: 'none' }, { translate: '0 5px', offset: .4 }, { translate: 'none' }], 480);
        move(parcel, [{ translate: 'none', rotate: '0deg' }, { translate: '0 12px', rotate: '2deg', offset: .35 }, { translate: '0 -3px', rotate: '-1deg', offset: .7 }, { translate: 'none', rotate: '0deg' }], 900);
        back = setTimeout(() => {
          label.textContent = original;
          news.textContent = '';
          enter(label, 220, 6);
        }, 2600);
      });
    });
  }
  const illustration = document.querySelector('#start .finale-art');
  onceVisible(illustration, () => move(illustration, [
    { opacity: .65, transform: 'translateX(-14px)' },
    { opacity: 1, transform: 'none' },
  ], 390));

  document.querySelectorAll('#download details, .faq details').forEach(details => {
    details.addEventListener('toggle', () => {
      if (details.open) enter(details.querySelector(':scope > :not(summary)'), 180, 4);
    });
  });

  const history = document.querySelector('#features .history');
  if (history) {
    const headline = history.querySelector('.picked .display');
    const badge = history.querySelector('.picked .mini-badge');
    const figures = [...history.querySelectorAll('.older .item')];
    if (headline && badge && figures.length) {
      const examples = [
        { label: 'Current', text: headline.textContent },
        ...figures.map(item => ({ label: item.dataset.name, text: item.querySelector('.display').textContent })),
      ];
      const controls = document.createElement('div');
      controls.className = 'version-preview-controls';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', 'Preview a saved headline');
      const buttons = examples.map((example, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = example.label;
        button.setAttribute('aria-pressed', String(index === 0));
        button.addEventListener('click', () => {
          if (button.getAttribute('aria-pressed') === 'true') return;
          buttons.forEach((item, position) => item.setAttribute('aria-pressed', String(position === index)));
          headline.textContent = example.text;
          badge.textContent = index === 0 ? 'Current' : example.label;
          history.setAttribute('aria-label', `${example.label} headline preview: ${example.text}`);
          enter(headline, 190, 3);
        });
        controls.append(button);
        return button;
      });
      history.after(controls);
    }
  }

  document.querySelectorAll('.ways .example:is(.select-ask, .side-by-side, .ask-inside)').forEach(example => {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'workflow-playback';
    control.hidden = reduced.matches;
    example.setAttribute('role', 'group');
    for (const child of example.children) child.setAttribute('aria-hidden', 'true');
    example.append(control);
    const labels = { ready: 'Play demo', playing: 'Pause demo', paused: 'Resume demo', complete: 'Replay demo' };

    function playback(state) {
      example.dataset.motionPlayback = state;
      control.textContent = labels[state];
    }

    playback(reduced.matches ? 'complete' : 'ready');
    control.addEventListener('click', () => {
      const state = example.dataset.motionPlayback;
      if (state === 'complete') {
        example.classList.add('motion-restart');
        example.getBoundingClientRect();
        example.classList.remove('motion-restart');
      }
      playback(state === 'playing' ? 'paused' : 'playing');
    });
    example.addEventListener('animationstart', event => {
      if (event.animationName !== 'example-progress' || example.dataset.motionPlayback !== 'complete') return;
      for (const animation of example.getAnimations({ subtree: true })) {
        if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
      }
    });
    example.addEventListener('animationend', event => {
      if (event.animationName === 'example-progress' && event.target === example) playback('complete');
    });
    reduced.addEventListener('change', () => {
      control.hidden = reduced.matches;
      playback('complete');
    });
    onceVisible(example, () => {
      if (example.dataset.motionPlayback === 'ready') playback('playing');
    });
  });
  // A click or radio key selects the workflow, so moving across choices cannot interrupt playback.
  document.querySelectorAll('.ways .choices').forEach(choices => {
    choices.addEventListener('change', () => {
      if (matchMedia('(max-width:850px)').matches) return;
      choices.querySelectorAll('label:has(input:not(:checked)) + .example[data-motion-playback="playing"]').forEach(example => {
        example.dataset.motionPlayback = 'complete';
        example.querySelector('.workflow-playback').textContent = 'Replay demo';
      });
    });
  });

  const problem = document.querySelector('.problem');
  const toggle = problem?.querySelector('button.try');
  if (!toggle) return;

  const panel = problem.querySelector('#mini');
  const artwork = problem.querySelector('#artwork');
  const cover = panel.querySelector('.cover');
  const title = cover.querySelector('.movable');
  const leftOutput = panel.querySelector('#headline-left');
  const topOutput = panel.querySelector('#headline-top');
  const vertical = cover.querySelector('.vertical');
  const horizontal = cover.querySelector('.horizontal');
  const status = panel.querySelector('.status');
  const label = toggle.querySelector('span');
  let drag = null;
  toggle.hidden = false;

  function reset() {
    cover.classList.remove('dragging', 'moved');
    title.style.removeProperty('left');
    title.style.removeProperty('top');
    leftOutput.textContent = '6%';
    topOutput.textContent = '56%';
    status.textContent = 'Headline reset.';
  }

  function place(x, y) {
    const width = cover.clientWidth;
    const height = cover.clientHeight;
    if (!width || !height) return;
    x = Math.max(0, Math.min(x, width - title.offsetWidth));
    y = Math.max(0, Math.min(y, height - title.offsetHeight));
    title.style.left = `${x / width * 100}%`;
    title.style.top = `${y / height * 100}%`;
    leftOutput.textContent = `${Number((x / width * 100).toFixed(1))}%`;
    topOutput.textContent = `${Number((y / height * 100).toFixed(1))}%`;
    vertical.style.left = `${x + title.offsetWidth / 2}px`;
    horizontal.style.top = `${y + title.offsetHeight / 2}px`;
    cover.classList.add('moved');
  }

  function announce() {
    status.textContent = `Headline at ${leftOutput.textContent} from the left and ${topOutput.textContent} from the top.`;
  }

  function openDemo(open) {
    panel.hidden = !open;
    artwork.hidden = open;
    toggle.setAttribute('aria-expanded', String(open));
    label.textContent = open ? 'Back to the illustration' : 'Try moving the headline';
    enter(open ? panel : artwork, 220, 5);
    if (open) {
      reset();
      if (matchMedia('(max-width:970px)').matches) panel.scrollIntoView({ block: 'center' });
      title.focus({ preventScroll: true });
    } else {
      toggle.focus();
    }
  }

  toggle.addEventListener('click', () => openDemo(panel.hidden));
  panel.querySelector('.dismiss-art').addEventListener('click', () => openDemo(false));
  panel.querySelector('.reset').addEventListener('click', () => {
    reset();
    enter(panel.querySelector('.source'), 200, 2);
  });
  title.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    const box = title.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
    title.setPointerCapture(event.pointerId);
    cover.classList.add('dragging');
  });
  title.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const box = cover.getBoundingClientRect();
    place((event.clientX - box.left - drag.x) * cover.clientWidth / box.width,
      (event.clientY - box.top - drag.y) * cover.clientHeight / box.height);
  });
  title.addEventListener('lostpointercapture', () => {
    drag = null;
    cover.classList.remove('dragging');
    announce();
  });
  title.addEventListener('keydown', event => {
    const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (event.key === 'Escape') {
      reset();
    } else if (movement) {
      event.preventDefault();
      const step = event.shiftKey ? 20 : 4;
      place(title.offsetLeft + step * movement[0], title.offsetTop + step * movement[1]);
      announce();
    }
  });
  new ResizeObserver(() => {
    if (cover.classList.contains('moved')) place(title.offsetLeft, title.offsetTop);
  }).observe(cover);
})();
