    // A still volume of air. The lamp reveals particles as it moves through
    // that volume, so changing sticker focus never drags a cloud with it.
    ;(() => {
      if (!window.MutationObserver || !window.matchMedia) return;
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      const panel = document.querySelector('.app-panel-works');
      const board = document.querySelector('.board-page');
      const track = document.getElementById('app-track');
      const room = document.getElementById('room-canvas');
      const feature = document.getElementById('feature-copy');
      const welcome = document.querySelector('.welcome-light');
      const cover = welcome.querySelector('.stage-beam');
      const pole = room.querySelector('.pole-beam');
      const strip = document.querySelector('.index-beam');
      const loader = document.getElementById('room-loader');

      const air = document.createElement('canvas');
      air.className = 'lamp-motes';
      air.setAttribute('aria-hidden','true');
      const ctx = air.getContext('2d');
      if (!ctx) return;
      document.body.append(air);

      // A small in-focus fleck and a near, defocused one. Reuse both soft
      // shapes instead of applying blur filters to each particle each frame.
      function sprite(soft) {
        const c = document.createElement('canvas');
        c.width = c.height = 20;
        const g = c.getContext('2d');
        const glow = g.createRadialGradient(10,10,0,10,10,10);
        glow.addColorStop(0,'#fffaf0');
        glow.addColorStop(.40,soft ? '#fff7e570' : '#fff8eae8');
        glow.addColorStop(1,'#ffefd600');
        g.fillStyle = glow;
        g.fillRect(0,0,20,20);
        return c;
      }
      const fine = sprite(false), soft = sprite(true);
      const motes = [];
      const rng = Math.random;
      function makeMote() {
        const z = rng(), close = z > .88;
        return {
          x:rng(), y:rng(), phase:rng()*6.283, rate:.21+rng()*.48,
          dx:(rng()-.37)*(3+z*6), dy:(rng()-.47)*(3+z*5),
          size:close ? 4+rng()*5 : 1.15+z*2,
          alpha:close ? .15+.25*rng() : .37+.55*rng(),
          ink:close ? soft : fine
        };
      }
      let w = 0, h = 0, count = 0;
      function fit() {
        w = innerWidth; h = innerHeight;
        const scale = Math.min(devicePixelRatio || 1,1.8,Math.sqrt(2100000/(w*h)));
        air.width = Math.round(w*scale);
        air.height = Math.round(h*scale);
        ctx.setTransform(scale,0,0,scale,0,0);
        count = Math.min(980, Math.ceil(w*h/(w < 640 ? 1460 : 2100)));
        while (motes.length < count) motes.push(makeMote());
      }
      function ease(a,b,v) {
        const t = Math.max(0,Math.min(1,(v-a)/(b-a)));
        return t*t*(3-2*t);
      }
      const wind = (n,span) => ((n+10)%span+span)%span-10;
      function scatter(rect, light, t) {
        const d = rect.width, cx = rect.left + d*.5, cy = rect.top + rect.height*.5;
        const length = Math.max(d*1.55,h*.95);
        for (let i=0;i<count;i++) {
          const p=motes[i], f=t*p.rate+p.phase;
          const x=wind(p.x*(w+20)+t*p.dx+Math.sin(f)*7+Math.sin(t*.24+p.y*8)*11,w+20);
          const y=wind(p.y*(h+20)+t*p.dy+Math.cos(f*.86)*6+Math.sin(t*.33+p.x*8)*8,h+20);
          // Unrotate the -21° shaft and use the same angular, side and
          // top falloff as .stage-beam::before. No dots in the black field.
          const dx=x-cx, dy=y-cy-d*.08;
          const across=Math.abs(dx*.93358-dy*.35837), up=-dx*.35837-dy*.93358;
          if (across>d*.64 || up < -d*.44 || up>=length) continue;
          const shaft=up>0 ? (1-ease(.08,.414,across/(length-up))) *
            (1-ease(.29,.64,across/d))*ease(0,.35,up/length)*(1-ease(.79,1,up/length)) : 0;
          const pool=1-ease(.21,.48,Math.hypot(dx*1.09,y-cy)/d);
          const exposure=Math.max(shaft,pool*.69);
          if (exposure<.035) continue;
          ctx.globalAlpha = p.alpha*exposure*light*(.77+.22*Math.cos(f*1.27));
          ctx.drawImage(p.ink,x-p.size*.5,y-p.size*.5,p.size,p.size);
        }
      }

      // The daylight canvas travels with the pole, including during page transitions.
      const daytime = () => document.documentElement.classList.contains('forest');
      const surface=document.createElement('div');
      surface.className='pole-daylight';
      const sunlight=document.createElement('canvas');
      const g=sunlight.getContext('2d');
      surface.setAttribute('aria-hidden','true');
      surface.append(sunlight);
      room.append(surface);

      function makePattern() {
        const side=rng()<.5 ? -1 : 1;
        return Array.from({length:7},(_,i)=>{
          const row=Math.ceil(i/2);
          return {
            x:i ? side*(row%2 ? 1 : -1)*(.11+rng()*.18)+(i%2 ? .09 : -.09) : 0,
            y:i ? (i%2 ? 1 : -1)*(row*.36+rng()*.14-.07) : 0,
            size:i ? .185+rng()*.062 : .265,
            spread:1.48+rng()*1.52, angle:rng()*Math.PI, phase:rng()*Math.PI*2
          };
        });
      }
      let pattern, targetPattern, focusKey, aim;
      // A feathered patch of sunlight. Overlap several independently swaying
      // patches per opening so the contours expand and split out of phase.
      const patch=document.createElement('canvas');
      patch.width=patch.height=128;
      const ink=patch.getContext('2d');
      const glow=ink.createRadialGradient(64,64,0,64,64,64);
      glow.addColorStop(0,'#fffce5');
      glow.addColorStop(.38,'#fff7cddd');
      glow.addColorStop(.67,'#ffefac66');
      glow.addColorStop(1,'#ffefac00');
      ink.fillStyle=glow;
      ink.fillRect(0,0,128,128);
      function daylight(rect,power,t,elapsed,key) {
        const bounds=surface.getBoundingClientRect();
        const d=bounds.width, height=bounds.height;
        if(!d || !height || !g) return;
        const scale=Math.min(1,640/d,1400/height);
        const sw=Math.round(d*scale), sh=Math.round(height*scale);
        if(sunlight.width!==sw || sunlight.height!==sh) {
          sunlight.width=sw;
          sunlight.height=sh;
        }
        g.setTransform(sw/d,0,0,sh/height,0,0);
        g.clearRect(0,0,d,height);
        if(!pattern || key!==focusKey) {
          focusKey=key;
          targetPattern=makePattern();
          pattern ||= targetPattern.map(p=>({...p}));
        }
        const x=Math.max(.25,Math.min(.75,(rect.left+rect.width/2-bounds.left)/d));
        const y=(rect.top+rect.height/2-bounds.top)/d;
        aim ||= {x,y};
        const blend=1-Math.exp(-elapsed/185);
        aim.x+=(x-aim.x)*blend;
        aim.y+=(y-aim.y)*blend;
        for(let i=0;i<pattern.length;i++) {
          const p=pattern[i], target=targetPattern[i];
          for(const prop in p) p[prop]+=(target[prop]-p[prop])*blend;
          const f=t*(.92+.06*i)+p.phase;
          const cx=d*((i ? .5+p.x : aim.x)+.035*Math.sin(f));
          const cy=d*(aim.y+p.y+.031*Math.cos(f*.77));
          const r=d*p.size*(1+.11*Math.sin(f*1.34));
          if(cy < -1.5*r || cy>height+1.5*r) continue;
          for(let j=0;j<5;j++) {
            const theta=p.angle+j*p.spread+.28*Math.sin(f+j);
            const wave=Math.sin(f*(1.12+j*.09)+j*1.83);
            const offset=j ? r*(.51+.21*wave) : 0;
            const width=r*(j ? .55+.13*wave : .82);
            const depth=width*(.63+.17*Math.cos(f+j));
            g.save();
            g.translate(cx+offset*Math.cos(theta),cy+offset*Math.sin(theta));
            g.rotate(p.angle+.48*Math.sin(j*4+p.phase)+.34*wave);
            g.globalAlpha=power*(i ? .22 : .29)*(1+.19*wave);
            g.drawImage(patch,-width,-depth,2*width,2*depth);
            g.restore();
          }
        }
      }

      let frame = 0, last = 0, time = 0, painted = false;
      function clear() {
        if (painted) ctx.clearRect(0,0,w,h);
        if (surface.hidden===false && !daytime()) surface.hidden=true;
        painted = false;
      }
      function blocked() {
        return motion.matches || document.hidden || loader?.isConnected ||
          document.body.classList.contains('modal-open') || track.classList.contains('show-cv') ||
          (daytime() ? board.classList.contains('is-welcome') || panel.classList.contains('show-index')
            : panel.classList.contains('is-bridging'));
      }
      function draw(now) {
        frame = 0;
        if (blocked()) return clear();
        if (now-last < 32) { frame=requestAnimationFrame(draw); return; }
        const elapsed=Math.min(now-last,80);
        time+=elapsed*.001;
        last=now;
        const lamp = panel.classList.contains('show-index') ? strip :
          board.classList.contains('is-welcome') ? cover : pole;
        const style=getComputedStyle(lamp===cover ? welcome : lamp);
        const power=Number(style.opacity);
        clear();
        const sun=daytime();
        if (!sun && (power < .001 || style.visibility==='hidden')) return;
        const rect=lamp.getBoundingClientRect();
        if (!rect.width || !innerWidth || !innerHeight) return;
        if (innerWidth!==w || innerHeight!==h) fit();
        if (sun) {
          surface.hidden=false;
          daylight(rect,power,time,elapsed,feature.dataset.project);
        } else {
          aim=null;
          focusKey=null;
          scatter(rect,power,time);
          painted=true;
        }
        frame=requestAnimationFrame(draw);
      }
      // Fully stop on hidden tabs, idle gallery, disabled effects and dark
      // stages. Wake on stage changes or when a lamp starts to turn back on.
      function wake() {
        if (blocked()) {
          focusKey=null;
          aim=null;
          cancelAnimationFrame(frame);
          frame=0;
          clear();
        } else if (!frame) frame=requestAnimationFrame(draw);
      }
      const watch = new MutationObserver(wake);
      for (const node of [document.documentElement,document.body,track,panel,board,strip,room]) {
        watch.observe(node, {attributes:true,attributeFilter:node===room?['class','style']:['class'],
          childList:node===document.body});
      }
      for (const node of [welcome,strip]) {
        node.addEventListener('transitionstart',wake);
        node.addEventListener('transitionend',wake);
      }
      document.addEventListener('visibilitychange',wake);
      motion.addEventListener?.('change',wake);
      window.addEventListener('resize',wake);
      wake();
    })();

// Device tilt only moves the shared light. Nothing is recorded or transmitted.
;(() => {
  const sensor = window.DeviceOrientationEvent;
  const button = document.getElementById('tilt-toggle');
  if (!button || !window.isSecureContext || !sensor || !navigator.maxTouchPoints) return;
  const panel = document.querySelector('.app-panel-works');
  const track = document.getElementById('app-track');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const requiresTap = typeof sensor.requestPermission === 'function';
  let granted = !requiresTap, enabled = granted, detected = false, listening = false;
  const offset = window.__lampTilt = { x:0, y:0 };
  let neutral = null, dx = 0, dy = 0, rawX = 0, rawY = 0, frame = 0, last = 0, notice;
  function apply(x,y) {
    x = Math.round(x*10)/10;
    y = Math.round(y*10)/10;
    if (x === offset.x && y === offset.y) return;
    offset.x = x;
    offset.y = y;
    panel.style.setProperty('--tilt-x', x+'px');
    panel.style.setProperty('--tilt-y', y+'px');
  }
  function reset() {
    cancelAnimationFrame(frame);
    frame = dx = dy = rawX = rawY = last = 0;
    neutral = null;
    apply(0,0);
  }
  function ease(now) {
    frame = 0;
    const t = 1 - Math.exp(-Math.min(60,now-last)/115);
    last = now;
    if (Math.abs(dx-rawX)<.12 && Math.abs(dy-rawY)<.12) {
      rawX = dx;
      rawY = dy;
      return apply(dx,dy);
    }
    rawX += (dx-rawX)*t;
    rawY += (dy-rawY)*t;
    apply(rawX,rawY);
    frame = requestAnimationFrame(ease);
  }
  function receive({beta,gamma}) {
    if (!listening || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
    if (!detected) {
      detected = true;
      button.hidden = false;
      button.setAttribute('aria-pressed','true');
    }
    // Start at the angle at which the visitor is holding the phone.
    if (!neutral) { neutral = {beta,gamma}; return; }
    const angle = (window.screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI/180;
    const x = gamma-neutral.gamma, y = beta-neutral.beta;
    if (Math.abs(x)>100 || Math.abs(y)>180) { reset(); return; }
    const damp = (n,max) => Math.abs(n)<.45 ? 0 : max*Math.tanh(n/18);
    dx = damp(x*Math.cos(angle) + y*Math.sin(angle),26);
    dy = damp(y*Math.cos(angle) - x*Math.sin(angle),18);
    if (!frame && (Math.abs(dx-offset.x)>.35 || Math.abs(dy-offset.y)>.35)) {
      last = performance.now();
      frame = requestAnimationFrame(ease);
    }
  }
  function sync() {
    button.hidden = motion.matches || (!requiresTap && !detected);
    button.setAttribute('aria-pressed', String(enabled && !motion.matches));
    const active = enabled && !motion.matches && !document.hidden &&
      !track.classList.contains('show-cv') && !document.body.classList.contains('modal-open');
    if (active === listening) return;
    listening = active;
    reset();
    if (active) window.addEventListener('deviceorientation',receive,{passive:true});
    else window.removeEventListener('deviceorientation',receive);
  }
  button.addEventListener('click', async () => {
    if (button.disabled || motion.matches) return;
    button.disabled = true;
    try {
      if (!granted) granted = (await sensor.requestPermission()) === 'granted';
      enabled = granted && !enabled;
    } catch { enabled = false; }
    button.disabled = false;
    clearTimeout(notice);
    button.dataset.notice = !granted ? '未获得感应权限' : enabled ? '感应光效已开启' : '感应光效已关闭';
    notice = setTimeout(() => delete button.dataset.notice,1800);
    sync();
  });
  const observer = new MutationObserver(sync);
  for (const target of [track,document.body]) observer.observe(target,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',sync);
  motion.addEventListener?.('change',sync);
  window.screen.orientation?.addEventListener?.('change',reset);
  window.addEventListener('orientationchange',reset);
  sync();
})();
