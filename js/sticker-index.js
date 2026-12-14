/* Project navigation for the 3D pole and the flat sticker index. */
function createStickerIndex({ projects, current, step, open, blocked, onChange, reduceMotion }) {
  const panel = document.querySelector('.app-panel-works');
  const board = panel.querySelector('.board-page');
  const page = panel.querySelector('.sticker-index');
  const row = page.querySelector('.index-scroll');
  const prev = page.querySelector('.index-prev');
  const next = page.querySelector('.index-next');
  const back = page.querySelector('.index-return');
  const enter = board.querySelector('.index-enter');
  const last = projects.length - 1;
  let active = false;
  let bottom = false;
  let onlyIndex = false;
  let transitionUntil = 0;

  let burst;
  let lastButton;
  let peel;
  let dragging;
  let cancelClick = false;

  const buttons = projects.map(project => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'index-sticker';
    button.dataset.id = project.id;
    button.dataset.name = project.name;
    button.setAttribute('aria-label', '查看' + project.name);
    const sheet = document.createElement('span');
    const image = document.createElement('img');
    image.src = project.sticker;
    image.alt = '';
    image.decoding = 'async';
    image.draggable = false;
    sheet.append(image);
    button.append(sheet);
    button.addEventListener('click', event => {
      if (!active || bridge.busy || peel?.busy || blocked() || (cancelClick && event.detail !== 0)) return;
      loop.stop();
      lastButton = button;
      if (!peel || reduceMotion()) return open(project);
      peel.play(button, image, event, () => {
        if (active && !blocked()) open(project);
        else peel.restore();
      });
    });
    row.append(button);
    return button;
  });

  const loop = createStickerLoop(row, buttons, reduceMotion);
  const bridge = createStickerBridge(panel, board, buttons);
  function updateEnd() {
    // The feather already follows the camera before the stop is reached.
    enter.disabled = active || !bottom || last < 0;
  }
  function suspend() {
    loop.stop();
    bridge.finish();
    peel?.cancel();
    burst = null;
    dragging = null;
    row.classList.remove('is-grabbing');
  }
  function show(value, { instant = false, route = true } = {}) {
    if (active === value || (!value && onlyIndex)) return;
    suspend();
    const room = window.__room;
    const duration = instant || reduceMotion() || onlyIndex ? 0 : value ? 720 : 540;
    const canMeasure = typeof board.animate === 'function' && !!panel.getBoundingClientRect;
    const pose = duration && canMeasure ? room?.captureIndexPose?.() : null;
    const anchor = bottom ? projects[last]?.id : pose?.nearest || projects[current()]?.id;
    const moveFocus = (value ? board : page).contains?.(document.activeElement);
    active = value;
    transitionUntil = performance.now() + (pose ? duration : 175);
    if (route) {
      try { history.replaceState({}, '', value ? '#stickers' : '#works'); }
      catch (_) { /* file previews may restrict history writes */ }
    }
    panel.classList.toggle('show-index', active);
    board.inert = page.inert = true;
    updateEnd();
    if (active) {
      loop.align(anchor);
      onChange(true);
    }
    const settle = () => {
      board.inert = active;
      page.inert = !active;
      if (active) room?.pause();
      else {
        onChange(false);
        if (!blocked()) room?.resume();
      }
      if (moveFocus) (active ? back : enter.disabled ? null : enter)?.focus({preventScroll:true});
    };
    if (pose) bridge.run(active, pose, anchor, duration, settle);
    else settle();
  }
  const showIndex = () => show(true);
  row.addEventListener('pointerenter', () => peel?.preload());
  row.addEventListener('focusin', () => peel?.preload());
  window.addEventListener('room:detailclosed', () => peel?.restore());
  const showPole = () => show(false);
  window.addEventListener('resize', bridge.finish);
  enter.addEventListener('click', showIndex);
  back.addEventListener('click', showPole);
  window.addEventListener('room:bottom', event => {
    bottom = event.detail;
    updateEnd();
  });
  window.addEventListener('room:openindex', () => {
    if (!blocked() && !active) showIndex();
  });

  // Only a fresh gesture that *starts* at the physical stop may leave the
  // pole. A reversal always moves the camera, even within one trackpad burst.
  function wheel(e) {
    if (e.ctrlKey || e.metaKey || blocked() || document.querySelector('.room-loader')) return;
    if (!e.deltaX && !e.deltaY) return;
    e.preventDefault();
    if (peel?.busy || (!active && window.__room?.isPoleBusy?.())) return;
    const now = performance.now();
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
    const isX = Math.abs(dx) > Math.abs(dy);
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? innerHeight : 1;
    if (!burst || now - burst.time > 175) {
      burst = {
        time:now, x:isX, pixels:0, sign:Math.sign(isX ? dx : dy),
        locked:bridge.busy || now < transitionUntil, atEnd:bottom && dy > 0
      };
    }
    burst.time = now;
    if (burst.locked || bridge.busy) return;
    if (burst.x) {
      if (active && !dragging) loop.pan(dx * unit);
      return;
    }
    if (!dy || isX) return;
    const pixels = dy * unit;
    if (active) {
      if (burst.sign < 0 && pixels < 0 && !onlyIndex) {
        burst.pixels -= pixels;
        if (burst.pixels >= 50) showPole();
      }
      return;
    }
    if (burst.atEnd && bottom && pixels > 0) {
      burst.pixels += pixels;
      if (burst.pixels >= 45) showIndex();
      return;
    }
    burst.atEnd = false;
    window.__room?.panPole(pixels);
  }
  document.addEventListener('wheel', wheel, { passive: false });

  function shift(dir, keyboard = false) {
    if (!active || bridge.busy || peel?.busy || blocked() || dragging) return;
    loop.shift(dir, keyboard);
  }
  prev.addEventListener('click', () => shift(-1));
  next.addEventListener('click', () => shift(1));
  prev.disabled = next.disabled = buttons.length < 2;

  // Decide the axis once. A horizontal fling cannot return to the pole,
  // and dragging from a sticker must not turn into a click on release.
  page.addEventListener('pointerdown', e => {
    if (!active || bridge.busy || peel?.busy || blocked()) return;
    if (!e.isPrimary || e.button !== 0) return;
    const touch = e.pointerType === 'touch';
    if (!row.contains(e.target) && (!touch || e.target.closest('button'))) return;
    loop.stop();
    cancelClick = false;
    dragging = {
      id: e.pointerId, x: e.clientX, y: e.clientY, touch, axis: null,
      lastX: e.clientX, time: performance.now(), velocity: 0
    };
  });
  window.addEventListener('pointermove', e => {
    const drag = dragging;
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.axis) {
      if (Math.hypot(dx, dy) < (drag.touch ? 9 : 6)) return;
      cancelClick = true;
      drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (drag.axis === 'x') {
        row.setPointerCapture(e.pointerId);
        row.classList.add('is-grabbing');
      }
    }
    if (drag.axis !== 'x') return;
    const now = performance.now();
    const delta = drag.lastX - e.clientX;
    const dt = Math.max(8, now - drag.time);
    drag.velocity += (delta / dt - drag.velocity) * (1 - Math.exp(-dt / 36));
    drag.time = now;
    drag.lastX = e.clientX;
    loop.pan(delta);
  });
  function stopDrag(e) {
    const drag = dragging;
    if (!drag || e.pointerId !== drag.id) return;
    dragging = null;
    row.classList.remove('is-grabbing');
    if (e.type !== 'pointerup' || !drag.touch || blocked() || bridge.busy || peel?.busy) return;
    const now = performance.now();
    if (drag.axis === 'x') {
      loop.coast(drag.velocity * Math.exp(-(now - drag.time) / 75));
    } else {
      const dy = e.clientY - drag.y;
      if (dy > 56 && dy > Math.abs(e.clientX - drag.x) * 1.4 && now >= transitionUntil) showPole();
    }
  }
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
  row.addEventListener('lostpointercapture', e => {
    if (e.target === row) stopDrag(e);
  });
  window.addEventListener('blur', suspend);

  document.addEventListener('keydown', e => {
    if (blocked() || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey ||
        e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const dir = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (bridge.busy || (!active && window.__room?.isPoleBusy?.())) return;
    if (active) {
      if (peel?.busy) {
        if (e.key === 'Escape') peel.cancel();
        if (dir || e.key === 'Escape') e.preventDefault();
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Escape') {
        e.preventDefault();
        if (!e.repeat) showPole();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && buttons.length) {
        e.preventDefault();
        shift(dir, true);
      }
    } else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      const down = e.key.endsWith('Down');
      if (down && bottom) {
        if (!e.repeat) showIndex();
      } else {
        const distance = e.key.startsWith('Page') ? innerHeight * .78 : Math.min(96, innerHeight * .12);
        window.__room?.panPole(down ? distance : -distance);
      }
    } else if (dir && last >= 0) {
      e.preventDefault();
      step(Math.max(0, Math.min(last, current() + dir)));
    } else if (e.key === 'End') {
      e.preventDefault();
      if (!e.repeat) showIndex();
    }
  });

  if (location.hash === '#stickers' || (location.hash.startsWith('#project=') && history.state?.fromIndex)) {
    document.getElementById('room-loader')?.remove();
    show(true, { instant: true, route: false });
  }
  return {
    get active() { return active; },
    show, updateEnd, suspend,
    setPeel(create) { peel = create(page, row); },
    restoreFocus() { loop.focus(lastButton); },
    onlyIndex() {
      onlyIndex = true;
      back.hidden = true;
      show(true, { instant: true, route: false });
    }
  };
}

/* One real button per project. Work in fractional tiles, so a resize keeps
   the same spot. An item wraps only after its entire shadow leaves the mask. */
function createStickerLoop(row, buttons, reduceMotion) {
  const count = buttons.length;
  const cursor = { position: 0 };
  let pitch = 1;
  let moving = false;
  let stepTarget = null;
  let focusing = false;
  const wrap = n => n - count * Math.floor(n / count);
  const offset = i => wrap(i - cursor.position + count / 2) - count / 2;

  function paint() {
    buttons.forEach((button, i) => {
      button.style.transform = 'translate3d(' + offset(i) * pitch + 'px,0,0)';
    });
  }
  function measure() {
    if (!count || !row.clientWidth) return;
    const width = buttons[0].getBoundingClientRect().width;
    pitch = Math.max(width * 1.1, (row.clientWidth + width * 1.9) / count);
    paint();
  }
  function stop() {
    if (moving) window.gsap.killTweensOf(cursor);
    moving = false;
    stepTarget = null;
  }
  function set(position) {
    stop();
    if (!count) return;
    cursor.position = wrap(position);
    paint();
  }
  function glide(to, duration, step = false) {
    stop();
    if (reduceMotion()) return set(to);
    moving = true;
    if (step) stepTarget = to;
    window.gsap.to(cursor, {
      position: to, duration, ease: 'power2.out',
      onUpdate: paint,
      onComplete() {
        moving = false;
        stepTarget = null;
        cursor.position = wrap(to);
        paint();
      }
    });
  }
  function focus(button) {
    focusing = true;
    button?.focus({ preventScroll: true });
    focusing = false;
  }
  row.addEventListener('focusin', event => {
    if (focusing || !event.target.matches(':focus-visible')) return;
    const i = buttons.indexOf(event.target);
    if (i < 0) return;
    const delta = offset(i);
    if ((Math.abs(delta) + .55) * pitch > row.clientWidth / 2) {
      glide(cursor.position + delta, .28);
    }
  });
  function shift(dir, keyboard) {
    if (count < 2) return;
    const i = keyboard ? buttons.indexOf(document.activeElement) : -1;
    const delta = i < 0 ? 0 : offset(i);
    const at = Math.abs(delta) * pitch < row.clientWidth / 2
      ? Math.round(cursor.position + delta) : Math.round(cursor.position);
    // A rapid succession of arrows advances one slot per press, including
    // the short step between the last and first stickers.
    const target = (stepTarget ?? at) + dir;
    if (keyboard) focus(buttons[wrap(target)]);
    glide(target, .34, true);
  }
  function pan(dx) {
    if (count > 1 && dx) set(cursor.position + dx / pitch);
  }
  function coast(velocity) {
    if (count < 2 || reduceMotion()) return;
    const distance = Math.max(-2.5, Math.min(2.5, velocity * 170 / pitch));
    if (Math.abs(distance) > .025) glide(cursor.position + distance, .51);
  }
  function align(id) {
    const i = buttons.findIndex(b => b.dataset.id === id);
    if (i >= 0) set(i);
  }
  window.addEventListener('resize', measure);
  measure();
  return { align, pan, coast, shift, stop, focus };
}

/* Use the real artwork as the bridge from cylinder coordinates to the flat row.
   The page itself stays still. Only the stickers move and the scenery fades. */
function createStickerBridge(panel, board, buttons) {
  let stop = null;
  function run(entering, source, id, duration, finish) {
    stop?.();
    const { frames, restore } = source;
    const animations = [];
    const layer = document.createElement('div');
    layer.className = 'bridge-sheets';
    layer.setAttribute('aria-hidden', 'true');
    panel.classList.add('is-bridging');
    panel.append(layer);
    let ended = false;
    const complete = stop = () => {
      if (ended) return;
      ended = true;
      stop = null;
      for (const animation of animations) animation.cancel();
      layer.remove();
      restore();
      panel.classList.remove('is-bridging');
      finish();
    };
    const animate = (el, keys, options) => {
      const anim = el.animate(keys, { duration, fill: 'both',
        direction: entering ? 'normal' : 'reverse', ...options });
      animations.push(anim);
      return anim.finished;
    };
    try {
      const frame = panel.getBoundingClientRect();
      const center = frame.width / 2;
      const promises = [animate(board, [
        {opacity:1,transform:'translateY(0)'},
        {opacity:0,transform:'translateY(-4%)',offset:.79},
        {opacity:0,transform:'translateY(-4%)'}
      ], {easing:'cubic-bezier(.44,0,.24,1)'})];
      const measured = buttons.map(button => {
        const image = button.querySelector('img');
        const rect = image.getBoundingClientRect();
        return { image, rect, key: button.dataset.id };
      });
      for (const { image, rect, key } of measured) {
        const x = rect.left - frame.left + rect.width/2;
        const y = rect.top - frame.top + rect.height/2;
        const src = frames.get(key);
        const visible = x > -rect.width * .47 && x < frame.width + rect.width * .47;
        if ((!src && !visible) || !rect.width) continue;
        const near = Math.min(1, Math.abs(x-center) / center);
        const from = src || {x:center + (x-center)*.14, y:frame.height*.56,
                             width:rect.width*.56, height:rect.height*.56};
        const node = image.cloneNode(false);
        node.alt = '';
        Object.assign(node.style, {
          left:(x-rect.width/2)+'px', top:(y-rect.height/2)+'px',
          width:rect.width+'px', height:rect.height+'px', zIndex:key===id?'3':src?'2':'1'
        });
        layer.append(node);
        const start = 'translate3d('+(from.x-x)+'px,'+(from.y-y)+'px,0) scale('+
          from.width/rect.width+','+from.height/rect.height+')';
        const end = 'translate3d(0,0,0) scale(1,1)';
        const wait = src ? 0 : .09 + .12*near;
        const settle = .84 + .16*near;
        const travel = [
          { transform:start, offset:0 },
          { transform:start, offset:wait, easing:'cubic-bezier(.36,0,.17,1)' },
          { transform:end, offset:settle }, { transform:end, offset:1 }
        ];
        promises.push(animate(node, travel, {}));
        if (!src || !visible) promises.push(animate(node, src ?
          [{opacity:1,offset:0},{opacity:0,offset:.35},{opacity:0,offset:1}] :
          [{opacity:0,offset:0},{opacity:0,offset:wait},{opacity:1,offset:wait+.32},{opacity:1,offset:1}], {}));
      }
      Promise.all(promises).then(complete, complete);
    } catch (error) {
      console.warn('[portfolio] Skipping index transition.', error);
      complete();
    }
  }
  return { run, finish() { stop?.(); }, get busy() { return !!stop; } };
}
