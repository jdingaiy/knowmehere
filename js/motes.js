    // A still volume of air. The lamp reveals particles as it moves through
    // that volume, so changing sticker focus never drags a cloud with it.
    ;(() => {
      if (!window.MutationObserver || !window.matchMedia) return;
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      const panel = document.querySelector('.app-panel-works');
      const board = document.querySelector('.board-page');
      const feature = document.getElementById('feature-copy');
      const track = document.getElementById('app-track');
      const room = document.getElementById('room-canvas');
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
          size:close ? 3.6+rng()*4 : 1.28+z*1.88,
          alpha:close ? .24+.27*rng() : .54+.44*rng(),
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
        count = Math.min(1120, Math.ceil(w*h/(w < 640 ? 1250 : 1800)));
        while (motes.length < count) motes.push(makeMote());
      }
      function ease(a,b,v) {
        const t = Math.max(0,Math.min(1,(v-a)/(b-a)));
        return t*t*(3-2*t);
      }
      const wind = (n,span) => ((n+10)%span+span)%span-10;
      function scatter(rect, light, t, turns) {
        const d = rect.width, cx = rect.left + d*.5, cy = rect.top + rect.height*.5;
        const length = Math.max(d*1.55,h*.95);
        for (let i=0;i<count;i++) {
          const p=motes[i], f=t*p.rate+p.phase;
          const x=wind((p.x-turns)*(w+20)+t*p.dx+Math.sin(f)*7+Math.sin(t*.24+p.y*8)*11,w+20);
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
          ctx.globalAlpha = p.alpha*exposure*light*(.84+.16*Math.cos(f*1.27));
          ctx.drawImage(p.ink,x-p.size*.5,y-p.size*.5,p.size,p.size);
        }
      }

      // Only the forest texture is refracted. Both themes use the same
      // projected stage beam and the same scattering pass above.
      const grove=panel.querySelector('.grove-air');
      function makeMist() {
        const sky=document.createElement('canvas');
        sky.className='mist-field';
        const field=sky.getContext('2d');
        if(!field) return ()=>{};
        const source=new Image();
        let foliage, pixels, cols, rows, updated=-1, lastTurn=0;
        source.onload=()=>{
          const sample=document.createElement('canvas');
          sample.width=768;
          sample.height=384;
          const reader=sample.getContext('2d');
          if(!reader) return;
          reader.drawImage(source,0,0,576,384);
          foliage=reader.getImageData(0,0,768,384).data;
          // Extend the defocused photo into a seamless panorama. One camera
          // revolution samples exactly one wrap, including during inertia.
          for(let y=0;y<384;y++) {
            const row=y*768*4;
            for(let x=576;x<768;x++) {
              const mix=ease(575,768,x);
              for(let c=0;c<3;c++) foliage[row+4*x+c]=
                foliage[row+4*575+c]*(1-mix)+foliage[row+c]*mix;
            }
          }
          grove.prepend(sky);
        };
        source.src='assets/texture/grove.webp';

        // Smooth, advected noise for uneven eddies. The low-resolution field
        // only moves the defocused forest, never text or the pole geometry.
        const grid=Float32Array.from({length:1024},()=>rng()*2-1);
        function noise(x,y,mask=7) {
          const a=Math.floor(x), b=Math.floor(y);
          const u=ease(0,1,x-a), v=ease(0,1,y-b);
          const i=a&mask, j=(a+1)&mask, top=(b&31)*32, bottom=((b+1)&31)*32;
          return (1-v)*(grid[top+i]*(1-u)+grid[top+j]*u)+
            v*(grid[bottom+i]*(1-u)+grid[bottom+j]*u);
        }
        function refract(t,turns) {
          const portrait=w/h<.8;
          const nx=portrait ? 80 : 144, ny=portrait ? 136 : 88;
          if(nx!==cols || ny!==rows) {
            sky.width=cols=nx;
            sky.height=rows=ny;
            pixels=field.createImageData(cols,rows);
          }
          const out=pixels.data;
          for(let j=0;j<rows;j++) {
            const y=j/rows, v=y*(portrait ? 4.3 : 2.9);
            for(let i=0;i<cols;i++) {
              const x=i/cols, u=x*(portrait ? 3.3 : 4.6)+8*turns;
              const a=noise(u-.13*t,v+.062*t);
              const b=noise(u+.38*a+13+.063*t,v-.105*t);
              const curl=noise(2*u+b-.21*t,2.35*v+a+.11*t,15);
              const fog=ease(-.65,.85,a*.64+b*.48+curl*.28);
              const warp=.022+fog*.112;
              const sx=.5+(x-.5)*(portrait ? .66 : .89)+warp*(b+.42*curl);
              const sy=.5+(y-.5)*.89+warp*(.71*a-.41*curl);
              const column=Math.floor(sx*576+turns*768+1536)%768;
              const k=4*(column+Math.max(0,Math.min(383,Math.floor(sy*384)))*768);
              const r=foliage[k], green=foliage[k+1], blue=foliage[k+2];
              const luma=.3*r+.6*green+.1*blue;
              const n=j*cols+i;
              const veil=(portrait ? .55 : .48)*(1-ease(.04,.67,x-.18*y))+.28*fog;
              const shade=.94-.08*(1-fog);
              out[4*n]=(.76*r+.24*luma)*shade*(1-veil)+245*veil;
              out[4*n+1]=(.76*green+.24*luma)*shade*(1-veil)+249*veil;
              out[4*n+2]=(.76*blue+.24*luma)*shade*(1-veil)+227*veil;
              out[4*n+3]=255;
            }
          }
          field.putImageData(pixels,0,0);
        }
        return (t,turns)=>{
          const sameLayout=(w/h<.8)===(rows>cols);
          if(!foliage || (sameLayout && turns===lastTurn && t-updated<.062)) return;
          refract(t,turns);
          lastTurn=turns;
          updated=t;
        };
      }

      let frame=0, last=0, time=0, paintMist, painted=false;
      let mistTime=0, holdMistUntil=0, lastProject;
      function blocked() {
        return motion.matches || document.hidden || loader?.isConnected ||
          document.body.classList.contains('modal-open') || track.classList.contains('show-cv');
      }
      function clear() {
        if(painted) ctx.clearRect(0,0,w,h);
        painted=false;
      }
      function draw(now) {
        frame=0;
        if(blocked()) return clear();
        if(now-last<32) { frame=requestAnimationFrame(draw); return; }
        const elapsed=Math.min(now-last,80)*.001;
        time+=elapsed;
        last=now;
        if(innerWidth!==w || innerHeight!==h) fit();
        clear();
        const turns=((window.__room?.getOrbit?.() || 0)/(2*Math.PI))%1;
        const lamp=panel.classList.contains('show-index') ? strip :
          board.classList.contains('is-welcome') ? cover : pole;
        const forest=document.documentElement.classList.contains('forest');
        if(forest) {
          paintMist ||= makeMist();
          // Reuse the last mist frame during the sticker lift. Keep the
          // orbit live and resume the mist clock without a jump.
          const project=(lamp===strip ? strip : feature)?.dataset?.project;
          if(lastProject && lastProject!==project) holdMistUntil=now+380;
          lastProject=project;
          if(now>=holdMistUntil) mistTime+=elapsed;
          paintMist(mistTime,turns);
        }
        if(!panel.classList.contains('is-bridging')) {
          const style=getComputedStyle(lamp===cover ? welcome : lamp);
          const power=Number(style.opacity);
          if(power>=.001 && style.visibility!=='hidden') {
            scatter(lamp.getBoundingClientRect(),power,time,turns);
            painted=true;
          }
        }
        if(forest || painted) frame=requestAnimationFrame(draw);
      }
      function wake() {
        if(blocked()) {
          cancelAnimationFrame(frame);
          frame=0;
          clear();
        } else if(!frame) frame=requestAnimationFrame(draw);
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
