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
  let touch;
  let cancelClick = false;
  const motion = () => reduceMotion() ? 'instant' : 'smooth';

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

  const bridge = createStickerBridge(panel, board, row, buttons);
  const atEnd = () => bottom || (!window.__room?.reachPoleEnd && current() === last);
  function updateArrows() {
    prev.disabled = row.scrollLeft <= 1;
    next.disabled = row.scrollLeft >= row.scrollWidth - row.clientWidth - 1;
  }
  function updateEnd() {
    // Leave the feather attached to the scene through both directions of
    // the transition. Only the little text cue belongs to the active page.
    const edge = last >= 0 && atEnd();
    board.classList.toggle('is-at-end', edge);
    enter.disabled = active || !edge;
  }
  function suspend() {
    bridge.finish();
    peel?.cancel();
    burst = null;
    dragging = null;
    touch = null;
    row.classList.remove('is-grabbing');
  }
  function show(value, { instant = false, route = true } = {}) {
    if (active === value || (!value && onlyIndex)) return;
    suspend();
    const room = window.__room;
    const duration = instant || reduceMotion() || onlyIndex ? 0 : value ? 720 : 540;
    const canMeasure = typeof board.animate === 'function' && !!panel.getBoundingClientRect;
    const pose = duration && canMeasure ? room?.captureIndexPose?.() : null;
    const anchor = projects[bottom ? last : current()]?.id;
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
    if (active) onChange(true);
    const settle = () => {
      board.inert = active;
      page.inert = !active;
      if (active) room?.pause();
      else {
        onChange(false);
        if (!blocked()) room?.resume();
      }
      if (moveFocus) (active ? back : enter.disabled ? null : enter)?.focus({preventScroll:true});
      updateArrows();
    };
    if (pose) bridge.run(active, pose, anchor, duration, settle);
    else {
      if (value && !instant && canMeasure && !onlyIndex) bridge.align(anchor);
      settle();
    }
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

  function advance(delta, canLeave = true) {
    if (last < 0 || blocked() || active || bridge.busy) return;
    if (delta > 0 && atEnd()) {
      if (canLeave) showIndex();
      return;
    }
    if (delta > 0 && current() === last) return window.__room?.reachPoleEnd?.();
    const from = bottom && delta < 0 ? last : current();
    const target = Math.max(0, Math.min(last, from + delta));
    if (target !== current() || bottom) step(target);
  }
  window.addEventListener('room:projectstep', e => advance(e.detail));

  // Lock the axis and edge at the start of a gesture. A trackpad's inertial
  // tail must never turn a project step into a page change or reverse it.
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
        time:now, x:isX, pixels:0, used:0, sign:Math.sign(isX ? dx : dy),
        locked:bridge.busy || now < transitionUntil, atEnd:atEnd()
      };
    }
    burst.time = now;
    if (burst.locked || bridge.busy) return;
    if (burst.x) {
      if (active) row.scrollLeft += dx*unit;
      return;
    }
    if (!dy || Math.sign(dy) !== burst.sign || Math.abs(dx) > Math.abs(dy)) return;
    burst.pixels += Math.abs(dy*unit);
    if (active) {
      if (burst.sign < 0 && burst.pixels >= 50 && !onlyIndex) showPole();
      return;
    }
    if (burst.atEnd && burst.sign > 0) {
      if (burst.pixels >= 45) showIndex();
      return;
    }
    const count = Math.floor((burst.pixels + 60) / 100);
    if (count > burst.used) {
      const move = Math.min(3, count - burst.used);
      burst.used = count;
      advance(burst.sign * move, false);
    }
  }
  document.addEventListener('wheel', wheel, { passive: false });

  function shift(dir) {
    if (peel?.busy) return;
    const width = buttons[1] ? buttons[1].offsetLeft - buttons[0].offsetLeft : row.clientWidth;
    row.scrollBy({ left: dir * width, behavior: motion() });
  }
  prev.addEventListener('click', () => shift(-1));
  next.addEventListener('click', () => shift(1));
  row.addEventListener('scroll', updateArrows, { passive: true });
  window.addEventListener('resize', updateArrows);
  updateArrows();

  // Native pan-x on phones. For a mouse, capture only after movement exceeds
  // click slop so a normal press and release still opens its own project.
  row.addEventListener('pointerdown', e => {
    if (peel?.busy) return;
    cancelClick = false;
    if (e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return;
    dragging = { id: e.pointerId, x: e.clientX, scroll: row.scrollLeft };
  });
  window.addEventListener('pointermove', e => {
    if (!dragging || e.pointerId !== dragging.id) return;
    const dx = e.clientX - dragging.x;
    if (!cancelClick && Math.abs(dx) < 6) return;
    if (!cancelClick) {
      cancelClick = true;
      row.setPointerCapture(e.pointerId);
      row.classList.add('is-grabbing');
    }
    row.scrollLeft = dragging.scroll - dx;
  });
  function stopDrag(e) {
    if (dragging && e.pointerId === dragging.id) {
      dragging = null;
      row.classList.remove('is-grabbing');
    }
  }
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
  row.addEventListener('lostpointercapture', stopDrag);
  window.addEventListener('blur', suspend);
  page.addEventListener('touchstart', e => {
    touch = e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  page.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
  page.addEventListener('touchend', e => {
    if (!touch || blocked() || bridge.busy || peel?.busy) return;
    const dy = e.changedTouches[0].clientY - touch.clientY;
    const dx = e.changedTouches[0].clientX - touch.clientX;
    touch = null;
    if (Math.hypot(dx, dy) > 10) cancelClick = true;
    if (dy > 56 && dy > Math.abs(dx) * 1.4 && performance.now() >= transitionUntil) showPole();
  }, { passive: true });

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
        let i = buttons.indexOf(document.activeElement);
        if (i < 0 && row.getBoundingClientRect) {
          const mid = row.scrollLeft + row.clientWidth/2;
          const distance = b => Math.abs(b.offsetLeft + b.offsetWidth/2 - mid);
          i = buttons.indexOf(buttons.reduce((a,b) => distance(a) <= distance(b) ? a : b));
        }
        const target = i < 0 ? (dir === 1 ? 0 : last) : Math.max(0, Math.min(last, i + dir));
        buttons[target].focus({ preventScroll: true });
        buttons[target].scrollIntoView({ inline: 'center', block: 'nearest', behavior: motion() });
      }
    } else if (dir) {
      e.preventDefault();
      advance(dir, !e.repeat);
    } else if (e.key === 'PageDown' || e.key === 'End') {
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
    restoreFocus() { lastButton?.focus({ preventScroll: true }); },
    onlyIndex() {
      onlyIndex = true;
      back.hidden = true;
      show(true, { instant: true, route: false });
    }
  };
}

/* Use the real artwork as the bridge from cylinder coordinates to the flat row.
   The page itself stays still. Only the stickers move and the scenery fades. */
function createStickerBridge(panel, board, row, buttons) {
  const original = buttons.slice();
  let stop = null;
  function align(id) {
    const index = original.findIndex(button => button.dataset.id === id);
    if (index < 0 || !row.clientWidth) return;
    const middle = Math.floor(original.length / 2);
    const start = (index - middle + original.length) % original.length;
    // Rotate the existing nodes once, keeping all projects in their cyclic
    // order. No clones in the focus order and no horizontal dead end at #9.
    buttons.splice(0, buttons.length, ...original.slice(start), ...original.slice(0, start));
    row.append(...buttons);
    const item = buttons[middle].getBoundingClientRect();
    const track = row.getBoundingClientRect();
    row.scrollLeft += item.left + item.width / 2 - track.left - track.width / 2;
  }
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
      if (entering) align(id);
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
  return { align, run, finish() { stop?.(); }, get busy() { return !!stop; } };
}
