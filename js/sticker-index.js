/* Project navigation for the 3D pole and the flat sticker index. */
const sideLightStart=Math.random()*Math.PI*2;
const sideLightEnd=sideLightStart+1.96+Math.random()*.76;
function placeSideLights(element) {
  // Keep both accents close to their starting positions in the flat views.
  for(const [name,anchor] of [['b',sideLightStart],['c',sideLightEnd]]) {
    const angle=anchor+(Math.random()-.5)*.17;
    const radius=33+Math.random()*3;
    element.style.setProperty('--side-'+name,
      (50+radius*Math.cos(angle))+'% '+(50+radius*Math.sin(angle))+'%');
  }
}

function createStickerIndex({ projects, current, step, open, blocked, onChange, reduceMotion, formatPeriod = text => text }) {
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
  let returnMomentumUntil = 0;

  let burst;
  let lastButton;
  let peel;
  let dragging;
  let cancelClick = false;

  const groups = {
    product: projects.filter(p => p.category !== 'vibe'),
    illustration: [],
    vibe: projects.filter(p => p.category === 'vibe')
  };
  const positions = new Map();
  let category = 'product';
  let illustrations = [];
  function getProject(id) {
    return projects.find(p => p.id === id) || illustrations.find(p => p.id === id);
  }
  function categoryFor(id) {
    const project = getProject(id);
    if (project) return project.ipName ? 'illustration' : project.category === 'vibe' ? 'vibe' : 'product';
  }
  const captions = {
    'kanshan': '在知乎搜到答案后，可以接着问看山。',
    'zhihu-circle-ai': '给每个圈子配一位懂规矩的 AI 管理员。',
    'ikea-aigc': '从脚本到成片，给宜家商品拍一条 AI 短片。',
    'ikea-guide': '在宜家挑锅，问完区别就能找到货架。',
    'hci-studio': '人群聚拢又散开，头顶的装置随之开合。',
    'sixteen': '把今天的一点进步，贴进打卡日历。',
    'ciji': '有些说不出口的小情绪，让刺吉替我说。',
    'tianjin': '把天津大爷跳水的精气神画进表情包。',
    'keaitianqi': '白天还在生气的小云，晚上就睡着了。',
    'shenghuoyin': '收集街头招牌上的字母，拼成一首诗。',
    'vibe-ppj': '集气、发波，课间的手势对战又开局了。',
    'vibe-twelve': '挑出十二件小事，把这一年折成一本小刊。',
    'vibe-qz': '青稚忙着围堵，白小纯忙着攒公主抱。'
  };
  function makeButton(project) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'index-sticker';
    button.dataset.id = project.id;
    const label = project.indexName || project.name;
    button.dataset.name = label;
    button.dataset.caption = captions[project.ipName || project.id] || project.feature?.subtitle || project.subtitle || '';
    button.dataset.period = project.period && project.period !== '—' ? formatPeriod(project.period) : '';
    button.setAttribute('aria-label', '查看' + label);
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
  }
  const buttons = groups.product.map(makeButton);
  // Keep the cone outside the scroll mask, and behind the sheets and labels.
  const beam = document.createElement('div');
  beam.className = 'stage-beam index-beam';
  beam.setAttribute('aria-hidden', 'true');
  page.append(beam);
  const loop = createStickerLoop(row, buttons, reduceMotion, beam);
  const bridge = createStickerBridge(panel, board, buttons);
  const filters = document.createElement('div');
  filters.className = 'index-categories';
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', '作品分类');
  const tabs = [['product', '产品设计'], ['illustration', '插画'], ['vibe', 'Vibe Coding']].map(([key, label]) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'index-category';
    tab.dataset.key = key;
    tab.textContent = label;
    tab.addEventListener('click', () => {
      if (active && !blocked()) setCategory(key);
    });
    filters.append(tab);
    return tab;
  });
  if (page.insertBefore) page.insertBefore(filters, page.querySelector('.index-row'));
  else page.append(filters);
  filters.addEventListener('keydown', e => {
    if (document.querySelector('.room-loader')) return;
    const choices = tabs.filter(tab => !tab.disabled);
    const i = choices.indexOf(e.target);
    if (i < 0 || e.metaKey || e.altKey || e.ctrlKey || blocked()) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      loop.focus(loop.center());
      return;
    }
    const index = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: choices.length - 1 }[e.key];
    if (index == null) return;
    e.preventDefault();
    const tab = choices[(index + choices.length) % choices.length];
    if (setCategory(tab.dataset.key)) tab.focus({preventScroll:true});
  });
  function updateFilters() {
    page.dataset.category = category;
    for (const tab of tabs) {
      const key = tab.dataset.key;
      tab.disabled = !groups[key].length;
      tab.setAttribute('aria-pressed', String(key === category));
    }
    prev.disabled = next.disabled = buttons.length < 2;
  }
  function setCategory(key, id) {
    if (!Object.hasOwn(groups, key) || !groups[key].length || bridge.busy || peel?.busy || dragging) return false;
    const group = groups[key];
    // All teasers for one IP share its single collection in the overview.
    const target = id && (key === 'illustration'
      ? group.find(p => p.ipName === getProject(id)?.ipName)?.id : id);
    if (category === key) {
      if (target) loop.align(target);
      return true;
    }
    positions.set(category, loop.center()?.dataset.id);
    category = key;
    lastButton = null;
    cancelClick = false;
    for (const button of buttons) button.remove();
    // Keep one live array shared by the bridge, drag loop, and keyboard handler.
    buttons.length = 0;
    buttons.push(...group.map(makeButton));
    updateFilters();
    loop.reset();
    const first = key === 'illustration' ? group[Math.floor(group.length / 2)] : group[0];
    loop.align(target || (key === 'product' ? first.id : positions.get(category) || first.id));
    return true;
  }
  function setIllustrations(items) {
    illustrations = items || [];
    groups.illustration = illustrations.filter((item, i) =>
      illustrations.findIndex(p => p.ipName === item.ipName) === i);
    updateFilters();
  }
  setIllustrations(window.__illustrationItems);
  function updateEnd() {
    // The feather already follows the camera before the stop is reached.
    enter.disabled = active || !bottom || last < 0;
  }
  function suspend() {
    loop.stop();
    bridge.finish();
    peel?.cancel();
    clearWheelIntent();
    dragging = null;
    row.classList.remove('is-grabbing');
  }
  function show(value, { instant = false, route = true } = {}) {
    if (active === value || (!value && onlyIndex)) return;
    suspend();
    const fromCover = value && window.__leaveIntro?.();
    const room = window.__room;
    const duration = instant || fromCover || reduceMotion() || onlyIndex ? 0 : value ? 720 : 540;
    const canMeasure = typeof board.animate === 'function' && !!panel.getBoundingClientRect;
    const visibleIds = new Set(buttons.map(button => button.dataset.id));
    const pose = duration && canMeasure ? room?.captureIndexPose?.(visibleIds) : null;
    // On entry the apex always starts with the first product, even
    // after the last sticker at the foot of the pole was selected.
    const anchor = value && category === 'product'
      ? groups.product[0]?.id : pose?.nearest || projects[current()]?.id;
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
      if (category === 'product') loop.align(anchor);
      onChange(true);
    }
    const settle = () => {
      board.inert = active;
      page.inert = !active;
      if (active) room?.pause();
      else {
        if (category !== 'product') setCategory('product');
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
  function swipeTab(dx, dy) {
    if (active || Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4 ||
        blocked() || bridge.busy || peel?.busy || board.classList.contains('is-welcome') ||
        window.__room?.isPoleBusy?.() || document.getElementById('room-loader')) return;
    window.dispatchEvent(new CustomEvent('room:swipe', {detail:dx > 0 ? 'home' : 'cv'}));
  }

  // Capture touches across the whole board, including the preview and the
  // real buttons used in print mode. A second finger takes ownership before
  // either renderer can mistake it for a new sticker tap or camera drag.
  const frame = board.querySelector('.pole-frame');
  function outsidePole(e) {
    if (!Number.isFinite(e.clientX) || e.target.closest?.('button, a')) return false;
    const rect = frame.getBoundingClientRect();
    return rect.width > 0 && (e.clientX < rect.left || e.clientX > rect.left + rect.width);
  }
  const fingers = new Map();
  let pinch = null, blank = null;
  const cancelDrag = () => window.dispatchEvent(new CustomEvent('room:cancelpointer'));
  function separation() {
    const [a,b] = fingers.values();
    return Math.hypot(a.x-b.x, a.y-b.y);
  }
  function clearTouches() {
    fingers.clear();
    blank = pinch = null;
  }
  board.addEventListener('pointerdown', e => {
    if (e.button > 0 || active || blocked() || bridge.busy ||
        board.classList.contains('is-welcome') || document.getElementById('room-loader')) return;
    if (e.pointerType !== 'touch' && (fingers.size || !outsidePole(e))) return;
    if (e.isPrimary && fingers.size) clearTouches();
    if (e.isPrimary === false && !fingers.size) return;
    const x = e.clientX, y = e.clientY;
    fingers.set(e.pointerId, {x,y});
    if (fingers.size === 1) {
      // The CSS frame is also the projection reference for the 3D camera.
      // Decide from the starting point, even if the swipe crosses the pole.
      if (outsidePole(e)) blank = {x,y, horizontal:false};
      return;
    }
    blank = null;
    pinch = fingers.size === 2 && pinch === null ? separation() : 0;
    cancelDrag();
    e.preventDefault();
    e.stopPropagation();
  }, true);
  function trackTouches(e) {
    const point = fingers.get(e.pointerId);
    if (!point) return;
    point.x = e.clientX;
    point.y = e.clientY;
    const end = e.type !== 'pointermove';
    if (pinch !== null) {
      if (e.type !== 'pointercancel' && pinch && fingers.size === 2 &&
          pinch - separation() >= Math.max(24, pinch * .22) &&
          !active && !blocked() && !bridge.busy && !board.classList.contains('is-welcome') &&
          !window.__room?.isPoleBusy?.()) {
        showIndex();
      }
      // Keep consuming the remaining finger, even after a cancelled pinch.
      if (end || active) pinch = 0;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    } else if (blank && e.type !== 'pointercancel') {
      const dx = point.x - blank.x, dy = point.y - blank.y;
      if (!blank.horizontal && Math.hypot(dx,dy) > 5) {
        if (Math.abs(dy) > Math.abs(dx)) blank = null;
        else {
          blank.horizontal = true;
          cancelDrag();
        }
      }
      if (blank?.horizontal && end) swipeTab(dx,dy);
    }
    if (end) {
      fingers.delete(e.pointerId);
      if (!fingers.size) clearTouches();
    }
  }
  for (const type of ['pointermove','pointerup','pointercancel']) {
    window.addEventListener(type, trackTouches, {capture:true, passive:false});
  }
  window.addEventListener('blur', clearTouches);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTouches(); });

  // These controls sit over the canvas. Pass swipes through to the same
  // camera while leaving an unmoved tap (and keyboard activation) alone.
  for (const control of [enter, board.querySelector('#feature-preview'), board.querySelector('#feature-open')]) {
    if (!control) continue;
    let drag, swiped = false;
    control.addEventListener('pointerdown', e => {
      if (control.disabled || e.isPrimary === false || e.button > 0 || blocked() || active) return;
      swiped = false;
      drag = { id:e.pointerId, x:e.clientX, y:e.clientY, last:0, over:0,
        atEnd:bottom, atStart:window.__room?.atPoleStart?.() };
      control.setPointerCapture?.(e.pointerId);
    });
    const move = e => {
      if (!drag || drag.id !== e.pointerId || blocked() || active || bridge.busy) return;
      const dx = drag.x - e.clientX, dy = drag.y - e.clientY;
      if (!swiped) {
        if (Math.hypot(dx, dy) <= 8) return;
        swiped = true;
        drag.xAxis = Math.abs(dx) > Math.abs(dy);
      }
      const distance = drag.xAxis ? dx : dy;
      const pixels = distance - drag.last;
      drag.last = distance;
      if (!pixels) return;
      if (drag.xAxis) window.__room?.rotatePole?.(pixels, e.pointerType === 'touch');
      else {
        const unused = window.__room?.panPole(pixels) || 0;
        drag.over = unused ? drag.over + unused : 0;
      }
    };
    control.addEventListener('pointermove', move);
    const cancel = () => { drag = null; swiped = true; };
    control.addEventListener('pointercancel', cancel);
    window.addEventListener('room:cancelpointer', cancel);
    control.addEventListener('lostpointercapture', () => { drag = null; });
    control.addEventListener('pointerup', e => {
      if (!drag || drag.id !== e.pointerId) return;
      move(e);
      const end = drag;
      drag = null;
      if (!swiped || end.xAxis || blocked() || active || bridge.busy) return;
      if (end.atStart && end.last <= -52) window.dispatchEvent(new CustomEvent('room:intro'));
      if (end.over >= (end.atEnd ? 26 : 46)) {
        if (bottom) showIndex();
        else burst = { pending:true, time:performance.now() };
      }
    });
    control.addEventListener('click', e => {
      if (swiped && e.detail) e.preventDefault();
    }, true);
  }
  enter.addEventListener('click', e => { if (!e.defaultPrevented) showIndex(); });
  back.addEventListener('click', showPole);
  window.addEventListener('room:bottom', event => {
    bottom = event.detail;
    updateEnd();
    if (!bottom) return;
    // The wheel can be ahead of the damped camera. Wait until its last
    // frame has been rendered before measuring the real sticker positions.
    const intent = burst;
    if (intent?.pending) Promise.resolve().then(() => {
      if (intent !== burst || !bottom || active || blocked() || bridge.busy ||
          window.__room?.isPoleBusy?.() || performance.now() - intent.time > 800) return;
      showIndex();
    });
  });
  window.addEventListener('room:openindex', () => {
    if (!blocked() && !active) showIndex();
  });

  // Safari reports an absolute scale. Chromium encodes trackpad pinches
  // as pixel-mode Ctrl+wheel events, with scale = exp(-sum(deltaY) / 100).
  const pinchScale = .78;
  let safariAt = null, wheelPinch = null, controlHeld = false;
  function canPinch() {
    return !blocked() && !document.hidden && !board.classList.contains('is-welcome') &&
      !document.getElementById('room-loader') && !fingers.size && !peel?.busy &&
      (active || (!bridge.busy && performance.now() >= transitionUntil && !window.__room?.isPoleBusy?.()));
  }
  function resetPinch() {
    controlHeld = false;
    safariAt = wheelPinch = null;
  }
  window.addEventListener('blur', resetPinch);
  document.addEventListener('visibilitychange', resetPinch);
  // Preserve explicit keyboard zoom and ignore isolated mouse-wheel detents.
  window.addEventListener('keydown', e => { if (e.key === 'Control') controlHeld = true; });
  window.addEventListener('keyup', e => { if (e.key === 'Control') controlHeld = false; });
  function gesture(e) {
    if (!canPinch() || (e.type === 'gesturestart' ? active : safariAt === null)) {
      safariAt = null;
      return;
    }
    safariAt = e.type === 'gestureend' ? null : performance.now();
    e.preventDefault();
    burst = null;
    if (!active && e.scale > 0 && e.scale <= pinchScale) showIndex();
  }
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, gesture, { passive:false });
  }
  function pinchWheel(e) {
    const now = performance.now();
    // Never lock scrolling if WebKit drops gestureend during the transition.
    if (safariAt !== null && now - safariAt < 180 && canPinch()) {
      e.preventDefault();
      return true;
    }
    if (!e.ctrlKey || controlHeld || e.metaKey || e.altKey || e.shiftKey ||
        e.deltaMode !== 0 || !e.deltaY || !canPinch()) {
      wheelPinch = null;
      return false;
    }
    if (!wheelPinch || now - wheelPinch.time > 180) {
      // Only consume the tail of our own pinch after the overview opens.
      if (active) return false;
      wheelPinch = { pixels:0, samples:0 };
    }
    e.preventDefault();
    burst = null;
    wheelPinch.time = now;
    wheelPinch.pixels += e.deltaY;
    if (!active && ++wheelPinch.samples > 1 && Math.exp(-wheelPinch.pixels / 100) <= pinchScale) showIndex();
    return true;
  }

  // A new pointer or key interaction supersedes any wheel intent that's
  // still waiting for camera easing to settle.
  function clearWheelIntent() {
    burst = null;
    returnMomentumUntil = 0;
  }
  document.addEventListener('pointerdown', clearWheelIntent, { capture:true, passive:true });
  function wheel(e) {
    if (pinchWheel(e) || e.ctrlKey || e.metaKey) return;
    if (window.__panelWheel?.(e)) return;
    if (blocked() || document.querySelector('.room-loader')) return;
    if (!e.deltaX && !e.deltaY) return;
    const now = performance.now();
    // Closing the gallery makes the pole active before its transition ends.
    // Drain that same Mac trackpad gesture before the cover checks the top
    // edge, including momentum and diagonal drift after the animation.
    if (!board.classList.contains('is-welcome') &&
        (bridge.busy || now < transitionUntil || now < returnMomentumUntil)) {
      if (!active) returnMomentumUntil = now + 180;
      burst = null;
      e.preventDefault();
      return;
    }
    const dx = e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    const dy = e.shiftKey ? 0 : e.deltaY;
    // A trackpad often sends a few mixed-axis samples in the middle of a
    // sweep. Resist those without making the user stop before changing axes.
    const recent = burst && now - burst.time < 85;
    const bias = recent ? (burst.x ? .72 : 1.38) : 1;
    // A horizontal sweep owns the whole gallery, including its empty space
    // and any small vertical tail the trackpad sends as the fingers lift.
    const isX = (active && burst?.x && now - burst.time < 145) || Math.abs(dx) > Math.abs(dy) * bias;
    if (!active && (!isX || board.classList.contains('is-welcome')) && window.__introGate?.(e)) {
      burst = null;
      return;
    }
    e.preventDefault();
    if (peel?.busy || (!active && window.__room?.isPoleBusy?.())) return;
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? (isX ? innerWidth : innerHeight) : 1;
    const sign = Math.sign(isX ? dx : dy);
    const fresh = !burst || now - burst.time > 145 || burst.x !== isX || burst.sign !== sign;
    if (fresh) burst = { x:isX, sign, pixels:0, pending:false, atEnd:bottom };
    burst.time = now;
    if (isX) {
      if (fresh) burst.margin = !active && !e.shiftKey && outsidePole(e);
      if (burst.margin) {
        burst.pixels += dx * unit;
        if (Math.abs(burst.pixels) >= 74) swipeTab(-burst.pixels,0);
        return;
      }
      if (!active) window.__room?.rotatePole?.(dx * unit);
      else if (!dragging) loop.pan(dx * unit);
      return;
    }
    if (!dy) return;
    const pixels = dy * unit;
    if (active) {
      if (burst.sign < 0 && pixels < 0 && !onlyIndex) {
        burst.pixels -= pixels;
        if (burst.pixels >= 50) showPole();
      }
      return;
    }
    if (pixels < 0) {
      window.__room?.panPole(pixels);
      return;
    }
    // A detent that *reaches* the last project must still show it. Count
    // further downward input in this same gesture, including pixels the
    // camera target couldn't consume while its displayed pose catches up.
    if (!bottom) {
      const unused = window.__room?.panPole(pixels);
      if (!(unused > 0) || unused < pixels - .001) return;
      if (fresh) burst.atEnd = true;
    }
    burst.pixels += pixels;
    burst.pending = burst.pixels >= (burst.atEnd ? 14 : 40);
    if (bottom && burst.pending) showIndex();
  }
  document.addEventListener('wheel', wheel, { passive: false });

  function shift(dir, keyboard = false) {
    if (!active || bridge.busy || peel?.busy || blocked() || dragging) return;
    loop.shift(dir, keyboard);
  }
  prev.addEventListener('click', () => shift(-1));
  next.addEventListener('click', () => shift(1));

  // Decide the axis once. A horizontal fling cannot return to the pole,
  // and dragging from a sticker must not turn into a click on release.
  page.addEventListener('pointerdown', e => {
    if (!active || bridge.busy || peel?.busy || blocked()) return;
    if (!e.isPrimary || e.button !== 0) return;
    const touch = e.pointerType === 'touch';
    if (!row.contains(e.target) && e.target.closest('button, a')) return;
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
    if (e.type !== 'pointerup' || blocked() || bridge.busy || peel?.busy) return;
    const now = performance.now();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.axis && Math.abs(dx) > Math.max(drag.touch ? 9 : 6, Math.abs(dy))) {
      // A very fast flick may only deliver its final position on pointerup.
      cancelClick = true;
      loop.pan(-dx);
      return;
    }
    if (!drag.touch) return;
    if (drag.axis === 'x') {
      loop.coast(drag.velocity * Math.exp(-(now - drag.time) / 75));
    } else if (dy > 56 && dy > Math.abs(dx) * 1.4 && now >= transitionUntil) showPole();
  }
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
  row.addEventListener('lostpointercapture', e => {
    if (e.target === row) stopDrag(e);
  });
  window.addEventListener('blur', suspend);

  document.addEventListener('keydown', e => {
    if (blocked() || document.querySelector('.room-loader') ||
        e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey ||
        e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    clearWheelIntent();
    if (!active && window.__introGate?.(e)) return;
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
    show(true, { instant: true, route: false });
  }
  return {
    get active() { return active; },
    get category() { return category; },
    getProject, categoryFor, setCategory, setIllustrations,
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
function createStickerLoop(row, buttons, reduceMotion, beam) {
  let count = buttons.length;
  const cursor = { position: 0 };
  let pitch = 1;
  let radius = 1, arcLength = 0;
  // Arc length, position and orientation come from the same polar angle.
  // Neither the viewport width nor the project count changes the radius.
  function point(delta) {
    const angle = delta * pitch / radius;
    return { angle, x: radius * Math.sin(angle), y: radius * (1 - Math.cos(angle)) };
  }
  let moving = false;
  let stepTarget = null;
  let focusing = false;
  const wrap = n => n - count * Math.floor(n / count);
  // With only the public illustration manifest the pair straddles center.
  const offset = i => wrap(i - cursor.position + count / 2 - (count === 2 ? .5 : 0)) - count / 2;
  const nearest = () => wrap(count === 2 ? Math.ceil(cursor.position) : Math.round(cursor.position));

  // A single source of focus drives the caption, paper and light. Read the
  // loop coordinates directly so inertial motion never needs a layout read.
  const touch = window.matchMedia?.('(hover: none), (pointer: coarse)');
  let autoLight = !!touch?.matches;
  let hovered = null, keyFocus = null, lit = null;
  const caption = document.getElementById('index-caption');
  const period = document.getElementById('index-period');
  let described = null, captionFade;
  function aim() {
    if (!beam) return;
    const target = keyFocus || hovered || (autoLight && count ? buttons[nearest()] : null);
    const current = target || buttons[nearest()];
    if (caption && current && described !== current) {
      described = current;
      beam.dataset.project = current.dataset.id;
      placeSideLights(beam);
      caption.textContent = current.dataset.caption;
      if (period) period.textContent = current.dataset.period;
      captionFade?.cancel();
      if (!reduceMotion()) captionFade = (period?.parentElement || caption).animate?.([{opacity:.45}, {opacity:1}], {
        duration:180, easing:'ease-out'
      });
    }
    if (lit !== target) {
      lit?.classList.remove('is-lit');
      lit = target;
      lit?.classList.add('is-lit');
      beam.classList.toggle('is-on', !!lit);
    }
    if (current) {
      const {x, y} = point(offset(buttons.indexOf(current)));
      beam.style.setProperty('--beam-x', 'calc(50% + ' + x + 'px)');
      beam.style.setProperty('--drop', y + 'px');
    }
  }
  function pointerFocus(e) {
    const coarse = e.pointerType === 'touch';
    const target = !coarse && buttons.includes(e.target) ? e.target : null;
    if (!keyFocus && autoLight === coarse && hovered === target) return;
    keyFocus = null;
    autoLight = coarse;
    hovered = target;
    aim();
  }
  touch?.addEventListener?.('change', e => {
    autoLight = e.matches;
    hovered = null;
    aim();
  });
  row.addEventListener('pointerover', e => { if (!keyFocus) pointerFocus(e); });
  row.addEventListener('pointermove', pointerFocus);
  row.addEventListener('pointerdown', pointerFocus);
  row.addEventListener('pointerout', e => {
    if (hovered !== e.target) return;
    hovered = null;
    aim();
  });
  row.addEventListener('focusout', () => { keyFocus = null; aim(); });
  function paint() {
    buttons.forEach((button, i) => {
      const delta = offset(i);
      const {x, y, angle} = point(delta);
      button.style.setProperty('--radial', angle + 'rad');
      button.style.transform = `translate3d(${x}px,calc(var(--crest) - 50dvh + ${y}px),0)`;
      button.dataset.center = String(i === nearest());
      // A short series can wrap while a sheet is still partly visible.
      const untilWrap = count / 2 - Math.abs(delta);
      const pastEdge = Math.abs(delta) - arcLength / pitch;
      const opacity = Math.max(0, Math.min(1, untilWrap / .35, 1 - pastEdge * 2.5));
      button.style.opacity = opacity;
      button.style.pointerEvents = opacity < .15 ? 'none' : '';
    });
    aim();
  }
  function measure() {
    if (!count || !row.clientWidth) return;
    // A transformed bounding box includes rotation. Use the layout width
    // so successive resizes or category switches cannot inflate the spacing.
    const width = buttons[0].offsetWidth || buttons[0].getBoundingClientRect().width;
    const height = row.clientHeight || window.innerHeight;
    radius = Math.max(840, height * 1.18);
    const edge = row.clientWidth / 2;
    const available = Math.max(22, height * .54 - width * .57 - 36 - Math.max(0, 525 - height) * .34);
    const halfAngle = Math.min(1.26, Math.asin(Math.min(1, edge / radius)),
      Math.acos(Math.max(0, 1 - available / radius)));
    arcLength = radius * halfAngle;
    const arrowX = Math.max(0, edge - 24 - Math.min(36, Math.max(4, window.innerWidth * .0185)));
    const arrowAngle = Math.min(halfAngle, Math.asin(Math.min(1, arrowX / radius)));
    row.parentElement?.style.setProperty('--arrow-drop', radius * (1 - Math.cos(arrowAngle)) + 'px');
    pitch = count <= 3 ? Math.min(width * 1.6, Math.max(width * 1.13, arcLength * .59))
      : Math.max(width * 1.12, (2 * arcLength + width * 1.3) / count);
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
    if (!event.target.matches(':focus-visible')) return;
    const i = buttons.indexOf(event.target);
    if (i < 0) return;
    keyFocus = event.target;
    hovered = null;
    aim();
    if (focusing) return;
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
  function reset() {
    stop();
    keyFocus = hovered = null;
    count = buttons.length;
    cursor.position = 0;
    measure();
  }
  function center() { return buttons[nearest()]; }
  return { align, pan, coast, shift, stop, focus, center, reset };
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
      // The WebGL viewport must cover the bottom edge throughout the fade.
      // Only the individual stickers travel between the two layouts.
      const promises = [animate(board, [
        {opacity:1}, {opacity:0,offset:.79}, {opacity:0}
      ], {easing:'cubic-bezier(.44,0,.24,1)'})];
      const measured = buttons.map(button => {
        const image = button.querySelector('img');
        const rect = image.getBoundingClientRect();
        const angle = parseFloat(button.style.getPropertyValue('--radial')) || 0;
        const side = rect.width / (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)));
        return { image, rect, angle, side, key: button.dataset.id, opacity: Number(button.style.opacity || 1) };
      });
      for (const { image, rect, angle, side, key, opacity } of measured) {
        const x = rect.left - frame.left + rect.width/2;
        const y = rect.top - frame.top + rect.height/2;
        const src = frames.get(key);
        const visible = opacity > 0 && x > -rect.width * .47 && x < frame.width + rect.width * .47;
        if ((!src && !visible) || !rect.width) continue;
        const near = Math.min(1, Math.abs(x-center) / center);
        const from = src || {x:center + (x-center)*.14, y:frame.height*.56,
                             width:rect.width*.56, height:rect.height*.56};
        const node = image.cloneNode(false);
        node.alt = '';
        Object.assign(node.style, {
          left:(x-side/2)+'px', top:(y-side/2)+'px',
          width:side+'px', height:side+'px', zIndex:key===id?'3':src?'2':'1'
        });
        layer.append(node);
        const start = 'translate3d('+(from.x-x)+'px,'+(from.y-y)+'px,0) scale('+
          from.width/side+','+from.height/side+') rotate(0rad)';
        const end = 'translate3d(0,0,0) scale(1,1) rotate('+angle+'rad)';
        const wait = src ? 0 : .09 + .12*near;
        const settle = .84 + .16*near;
        const travel = [
          { transform:start, offset:0 },
          { transform:start, offset:wait, easing:'cubic-bezier(.36,0,.17,1)' },
          { transform:end, offset:settle }, { transform:end, offset:1 }
        ];
        promises.push(animate(node, travel, {}));
        if (!src || !visible || opacity < 1) {
          const endOpacity = visible ? opacity : 0;
          promises.push(animate(node, src ?
            [{opacity:1,offset:0},{opacity:endOpacity,offset:visible ? settle : .35},{opacity:endOpacity,offset:1}] :
            [{opacity:0,offset:0},{opacity:0,offset:wait},{opacity:endOpacity,offset:wait+.32},{opacity:endOpacity,offset:1}], {}));
        }
      }
      Promise.all(promises).then(complete, complete);
    } catch (error) {
      console.warn('[portfolio] Skipping index transition.', error);
      complete();
    }
  }
  return { run, finish() { stop?.(); }, get busy() { return !!stop; } };
}

// Keep the same reading order in browsers that cannot initialise WebGL.
// The texture is empty: each visible sticker is a real project button.
function createFlatPole({canvas, projects, illustrations, index, showFeature, open, blocked}) {
  const print = canvas.querySelector('.pole-frame img');
  const frame = canvas.querySelector('.pole-frame');
  const bands = canvas.querySelectorAll?.('.pole-clamp') || [];
  const pending = [];
  let revealed = false, paused = false, instant = false;
  let height, scale, travel, inset, rotation = 0;
  let position = 0, reading = 0, shown = -1, drag, moved = false, hoverTimer;
  const last = projects.length - 1;
  const feather = canvas.querySelector('.pole-feather');
  // Match the 3D camera's travel even as new work is added.
  const range = 4.95, bandY = 6.86;
  const perProject = 2 * range * 108 / Math.max(1, last);
  const peel = createFlatPole.makePeel?.(canvas,canvas);
  window.addEventListener('room:detailclosed', () => peel?.restore());
  canvas.classList.add('is-print');
  canvas.setAttribute('aria-label', '上下滑动浏览作品，在电线杆上左右滑动旋转，空白处右滑回首页、左滑看简历，双指捏合查看作品一览，点击贴纸查看详情');
  print.onerror = () => index.onlyIndex();
  print.src = print.dataset.src;
  if (print.decode) pending.push(print.decode().catch(() => {}));

  // Side stickers are hover and click targets, not extra scroll stops.
  const sideArt = document.createElement('div');
  sideArt.className = 'print-illustrations';
  const entries = projects.slice();
  const buttons = projects.map(makeButton);
  canvas.append(sideArt);
  const ready = Promise.resolve(illustrations).then(items => {
    for (const item of items || []) {
      entries.push(item);
      buttons.push(makeButton(item, buttons.length));
    }
    placeAroundPole();
    layout();
    return Promise.all(pending);
  });
  function makeButton(project, i) {
    const button = document.createElement('button');
    const art = document.createElement('img');
    button.type = 'button';
    button.className = 'print-project';
    button.dataset.id = project.id;
    button.style.setProperty('--pole-scale', String(project.ipName ? .38 : project.poleScale ?? 1));
    button.style.setProperty('--delay', (320 + 98*i) + 'ms');
    button.style.setProperty('--curve', i%2 ? '-12deg' : '17deg');
    button.setAttribute('aria-label', project.name);
    const sheet = document.createElement('span');
    // Shade the original alpha silhouette offscreen. No outline or padding
    // is added, so the same artwork appears on the pole and in the index.
    pending.push(new Promise(done => {
      const source = document.createElement('img');
      source.onerror = () => { button.disabled = true; done(); };
      source.onload = () => {
        let src = project.sticker;
        try {
          const paper = document.createElement('canvas');
          const ratio = Math.min(1, 1240 / Math.max(source.naturalWidth, source.naturalHeight));
          paper.width = Math.round(source.naturalWidth * ratio);
          paper.height = Math.round(source.naturalHeight * ratio);
          const ctx = paper.getContext('2d');
          ctx.drawImage(source, 0, 0, paper.width, paper.height);
          const light = ctx.createLinearGradient(0, 0, paper.width, 0);
          const mid = i%2 ? .61 : .34;
          for (let j=0; j<=64; j++) {
            const x = mid + .56*(j/64-.5);
            const gleam = .22*Math.exp(-Math.pow((x-.387)/.07,2));
            const dark = .212*Math.max(0,(x-.45)/.47);
            light.addColorStop(j/64, gleam>dark
              ? 'rgba(255,255,255,'+(gleam-dark)+')'
              : 'rgba(0,0,0,'+(dark-gleam)+')');
          }
          ctx.globalCompositeOperation = 'source-atop';
          ctx.fillStyle = light;
          ctx.fillRect(0,0,paper.width,paper.height);
          src = paper.toDataURL('image/png');
        } catch { /* A local file may only allow the unmodified image. */ }
        art.onload = () => {
          sheet.style.setProperty('--paper', 'url(' + JSON.stringify(src) + ')');
          button.classList.add('is-ready');
          done();
        };
        art.onerror = source.onerror;
        art.src = src;
      };
      source.src = project.sticker;
    }));
    art.draggable = false;
    art.alt = '';
    sheet.append(art);
    button.append(sheet);
    (project.ipName ? sideArt : canvas).append(button);
    button.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'touch' && !drag && !paused) hoverTimer = setTimeout(() => select(i), 75);
    });
    button.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
    button.addEventListener('focus', () => {
      if (!button.matches(':focus-visible')) return;
      if (project.ipName) {
        move((1 - project.initialY / travel) * last / 2);
        select(i);
      } else move(i);
    });
    button.addEventListener('click', e => {
      e.stopPropagation();
      if (paused || (moved && e.detail) || blocked() || peel?.busy) return;
      select(i);
      if (!peel || window.__motionReduced?.()) return open(project);
      peel.play(button, art, e, () => {
        if (!blocked() && !index.active) open(project);
        else peel.restore();
      });
    });
    return button;
  }
  function select(i) {
    clearTimeout(hoverTimer);
    if (peel?.busy || i === shown || !entries[i]) return;
    buttons[shown]?.classList.remove('is-current');
    buttons[shown]?.removeAttribute?.('aria-current');
    shown = i;
    placeSideLights(canvas);
    buttons[i].classList.add('is-current');
    buttons[i].setAttribute('aria-current', 'true');
    illuminate();
    showFeature(entries[i]);
  }
  // The non-WebGL poster repeats the paper on each half turn. Foreshorten
  // the sheets at the tangents so the wrap never shows a mirrored image.
  function angleAt(i) {
    // The flat projection lacks the 3D camera's perspective at the edges.
    const initial = entries[i].ipName ? entries[i].initialTheta * 1.18
      : Math.asin(((i % 2 ? -.22 : .15) - inset) / .46);
    const angle = initial - rotation;
    return angle - Math.PI * Math.round(angle / Math.PI);
  }
  function horizontalPosition(i) { return .5 + .46 * Math.sin(angleAt(i)); }
  function placeAroundPole() {
    buttons.forEach((button, i) => {
      const angle = angleAt(i);
      const face = Math.cos(angle);
      button.style.left = 'calc(var(--pole-left) + var(--pole-width) * ' + horizontalPosition(i) + ')';
      button.style.setProperty('--curve', (-angle * .8) + 'rad');
      const paper = button.children[0];
      button.style.setProperty('--face-scale', String(Math.min(1, face * 1.12)));
      paper.style.opacity = Math.min(1, face * 4);
      button.style.pointerEvents = face < .12 ? 'none' : '';
    });
    illuminate();
  }
  function rotatePole(pixels, touch = false) {
    if (paused || blocked() || peel?.busy || !Number.isFinite(pixels) || !pixels) return;
    select(reading);
    rotation += pixels * 2 * Math.PI * (touch ? .72 : .62) / Math.max(touch ? 1 : 600, innerWidth);
    placeAroundPole();
  }
  function illuminate() {
    if (shown < 0) return;
    canvas.style.setProperty('--spot-x', String(horizontalPosition(shown)));
    canvas.style.setProperty('--spot-y', buttons[shown].style.top);
  }
  function playReveal(immediate = false) {
    paused = false;
    instant = instant || immediate || !!window.__motionReduced?.();
    if (instant) {
      canvas.classList.add('print-instant');
      canvas.classList.add('print-revealed');
    }
    if (revealed) return;
    revealed = true;
    if (instant) return;
    // Keep the sequential reveal order even if the files finish out of order.
    const show = () => canvas.classList.add('print-revealed');
    const timeout = setTimeout(show, 1200);
    ready.then(() => { clearTimeout(timeout); show(); });
  }
  function measure() {
    // Match the 3D camera scale and both metal bands at the same scroll limits.
    height = canvas.clientHeight || innerHeight;
    const width = canvas.clientWidth || innerWidth;
    const frameHeight = frame?.offsetHeight || frame?.getBoundingClientRect?.().height || height;
    scale = frameHeight * 2745 / 5760 / (14 - 4.2);
    travel = Math.max(range - Math.min(range * .44, height * .18 / scale), bandY + .49 - .476 * height / scale);
    inset = Math.min(.098, Math.max(0, (650 - width) * .00039));
    placeAroundPole();
    layout();
  }
  function layout() {
    const fraction = last > 0 ? position / last : 0;
    const middle = height * .5 + (1 - fraction * 2) * travel * scale;
    bands.forEach((band, i) => {
      band.style.setProperty('--band-y', (middle + (i ? bandY : -bandY)*scale).toFixed(2) + 'px');
    });
    buttons.forEach((button, i) => {
      const y = entries[i].initialY ?? (last > 0 ? (range - .45) * (1 - i * 2 / last) : 0);
      button.style.top = (middle - y * scale).toFixed(2) + 'px';
    });
    illuminate();
  }
  function move(next) {
    if (peel?.busy) return;
    const before = position;
    position = Math.max(0, Math.min(last, next));
    if (Math.abs(position - reading) > .55) reading = Math.round(position);
    select(reading);
    const fraction = last > 0 ? position / last : 0;
    if (feather) {
      const k = Math.min(1, Math.max(0, (fraction - .85) / .15));
      feather.hidden = k <= 0;
      feather.style.setProperty('--edge-progress', String(k*k*(3-2*k)));
    }
    layout();
    if ((before === last) !== (position === last)) {
      window.dispatchEvent(new CustomEvent('room:bottom', { detail: position === last }));
    }
  }
  measure();
  move(0);
  window.addEventListener('resize', measure);
  canvas.addEventListener('pointerdown', e => {
    if (paused || blocked() || peel?.busy || e.isPrimary === false || e.button > 0) return;
    moved = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: position, lastX:0 };
    e.target.setPointerCapture?.(e.pointerId);
  });
  function moveDrag(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const delta = drag.y - e.clientY;
    const dx = drag.x - e.clientX;
    if (!moved && Math.hypot(delta, dx) > 6) {
      moved = true;
      drag.horizontal = Math.abs(dx) > Math.abs(delta);
    }
    if (!moved) return;
    if (drag.horizontal) {
      rotatePole(dx - drag.lastX, e.pointerType === 'touch');
      drag.lastX = dx;
    } else move(drag.start + delta / perProject);
  }
  canvas.addEventListener('pointermove', moveDrag);
  canvas.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!moved) moveDrag(e);
    const dy = drag.y - e.clientY;
    const {start, x: dragX, horizontal} = drag;
    drag = null;
    if (horizontal || Math.abs(dy) < 26 || Math.abs(dy) < Math.abs(e.clientX - dragX) * 1.25) return;
    moved = true;
    if (start === 0 && dy <= -52) window.dispatchEvent(new CustomEvent('room:intro'));
    const excess = dy - (last - start) * perProject;
    if (excess >= (start === last ? 26 : 46) && !paused && !blocked()) {
      move(last);
      index.show(true);
    }
  });
  const cancel = () => { drag = null; moved = true; };
  canvas.addEventListener('pointercancel', cancel);
  window.addEventListener('room:cancelpointer', cancel);
  canvas.addEventListener('click', () => { if (!paused && !moved && !blocked() && !peel?.busy) index.show(true); });
  return {
    playReveal, rotatePole, getOrbit: () => rotation,
    ready,
    captureIndexPose(allowedIds) {
      if (peel?.busy || drag || !revealed) return null;
      const frames = new Map(), hidden = [];
      const rect = canvas.getBoundingClientRect();
      buttons.forEach(button => {
        if (button.disabled || (allowedIds && !allowedIds.has(button.dataset.id))) return;
        const image = button.querySelector('img').getBoundingClientRect();
        if (image.bottom < rect.top || image.top > rect.bottom || !image.width) return;
        frames.set(button.dataset.id, {
          x: image.left - rect.left + image.width / 2, y: image.top - rect.top + image.height / 2,
          width: image.width, height: image.height
        });
        hidden.push(button);
      });
      for (const button of hidden) button.style.visibility = 'hidden';
      return { frames, nearest: projects[reading]?.id, restore() {
        for (const button of hidden) button.style.visibility = '';
      }};
    },
    atPoleStart() { return position === 0; },
    isPoleBusy() { return !!peel?.busy; },
    pause() { paused = true; peel?.cancel(); clearTimeout(hoverTimer); drag = null; },
    resume() { paused = false; select(reading); },
    panPole(pixels) {
      if (paused || peel?.busy) return;
      const unused = Math.max(0, pixels - (last - position) * perProject);
      move(position + pixels / perProject);
      return unused;
    },
    focusProject(id) { move(projects.findIndex(project => project.id === id)); }
  };
}
