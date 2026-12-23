    // A still volume of air. The lamp reveals particles as it moves through
    // that volume, so changing sticker focus never drags a cloud with it.
    ;(() => {
      if (!window.MutationObserver || !window.matchMedia) return;
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      const panel = document.querySelector('.app-panel-works');
      const board = document.querySelector('.board-page');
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

      // The canopy stays in screen space. Only its widest opening follows
      // the projected focus, including during the pole / gallery transition.
      const daytime = () => document.documentElement.classList.contains('forest');
      // Renew each opening at zero opacity so nothing jumps between frames.
      function leafGap() {
        return {
          x:rng(), y:rng(), r:.035+.097*rng(), phase:rng()*Math.PI*2,
          angle:rng()*Math.PI, alpha:.075+rng()*.13, life:5+rng()*7
        };
      }
      const flecks=Array.from({length:44},()=>({...leafGap(),age:rng()}));
      let sunlight, aim;
      function sunTextures() {
        const disc = document.createElement('canvas');
        disc.width=disc.height=192;
        const g=disc.getContext('2d');
        const glow=g.createRadialGradient(96,96,0,96,96,96);
        glow.addColorStop(0,'#fffce8');
        glow.addColorStop(.24,'#fffad8d2');
        glow.addColorStop(.48,'#fff9d673');
        glow.addColorStop(.74,'#fff4c323');
        glow.addColorStop(1,'#fff1b100');
        g.fillStyle=glow;
        g.fillRect(0,0,192,192);
        // The ray widens and dissipates in the mist. Build the soft
        // cross-section once, then shear the texture toward each pool.
        const ray=document.createElement('canvas');
        ray.width=ray.height=256;
        const q=ray.getContext('2d');
        const line=q.createLinearGradient(0,0,256,0);
        for(const [x,a] of [[0,0],[.17,.11],[.42,.84],[.54,1],[.76,.31],[1,0]])
          line.addColorStop(x,'rgba(255,250,213,'+a+')');
        q.fillStyle=line;
        for(let y=0;y<256;y++) {
          const scale=.29+.71*y/256;
          q.setTransform(scale,0,0,1,128*(1-scale),0);
          q.fillRect(0,y,256,1);
        }
        q.resetTransform();
        q.globalCompositeOperation='destination-in';
        const fade=q.createLinearGradient(0,0,0,256);
        fade.addColorStop(0,'#fff8');
        fade.addColorStop(.41,'#fff');
        fade.addColorStop(.78,'#fff9');
        fade.addColorStop(1,'#fff0');
        q.fillStyle=fade;
        q.fillRect(0,0,256,256);
        return {disc,ray};
      }
      function daylight(rect,power,t,elapsed) {
        const {disc,ray}=sunlight ||= sunTextures();
        const unit=Math.min(w,h), tilt=window.__lampTilt;
        const dx=(tilt?.x||0)*.42, dy=(tilt?.y||0)*.42;
        const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
        const radius=Math.min(unit*.49,Math.max(unit*.22,rect.width*.48));
        if(!aim) aim={x,y,r:radius,a:power};
        const blend=1-Math.exp(-elapsed/165);
        if(rect.width && power>.01) {
          aim.x+=(x-aim.x)*blend;
          aim.y+=(y-aim.y)*blend;
          aim.r+=(radius-aim.r)*blend;
        }
        aim.a+=(power-aim.a)*blend;
        function shaft(cx,cy,size,alpha) {
          ctx.save();
          ctx.globalAlpha=alpha;
          const slope=.48+.055*Math.sin(t*.24+size*.01);
          ctx.transform(1,0,slope,1,cx-cy*slope,0);
          ctx.drawImage(ray,-size/2,0,size,cy+unit*.17);
          ctx.restore();
        }
        function pool(cx,cy,r,angle,a) {
          ctx.save();
          ctx.globalAlpha=a;
          ctx.translate(cx,cy);
          ctx.rotate(angle);
          ctx.drawImage(disc,-r,-r*.74,r*2,r*1.48);
          ctx.restore();
        }
        const wind=unit*(.064*Math.sin(t*.33)+.028*Math.cos(t*.58));
        shaft(w*.58+dx+wind,h*.82+dy,unit*.44,.08+.04*Math.cos(t*.42));
        const count=w<600?24:flecks.length;
        for(let i=0;i<count;i++) {
          const f=flecks[i];
          f.age+=elapsed*.001/f.life;
          if(f.age>=1) Object.assign(f,leafGap(),{age:0});
          const phase=t*.54+f.phase;
          const px=f.x*w+dx+unit*(.054*Math.cos(phase)+.085*(f.age-.5));
          const py=f.y*h+dy+unit*.04*Math.sin(phase*.81);
          const r=f.r*unit*(1+.19*Math.sin(phase));
          const a=f.alpha*Math.sin(Math.PI*f.age)**2*(px<w*.4?.48:1);
          const angle=f.angle+.36*Math.sin(phase);
          pool(px,py,r,angle,a);
          pool(px+r*.61,py-r*.37,r*.72,angle+.78,a*.8);
        }
        const {x:cx,y:cy,r,a}=aim;
        const sx=cx+r*(.19*Math.sin(t*.56)+.09*Math.cos(t*.91));
        const sy=cy+r*.16*Math.cos(t*.45);
        const exposure=a*(.83+.17*Math.cos(t*.72));
        shaft(sx,sy,r*1.72,.16*exposure);
        shaft(sx-r*.42+wind,sy,r*.54,.082*exposure);
        pool(sx,sy,r*1.12,-.48,.135*exposure);
        pool(sx+r*.37,sy-r*.22,r*.56,.3,.075*exposure);
        ctx.globalAlpha=1;
      }

      let frame = 0, last = 0, time = 0, painted = false;
      function clear() {
        if (painted) ctx.clearRect(0,0,w,h);
        painted = false;
      }
      function blocked() {
        return motion.matches || document.hidden || loader?.isConnected ||
          document.body.classList.contains('modal-open') || track.classList.contains('show-cv') ||
          (!daytime() && panel.classList.contains('is-bridging'));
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
          const changing=panel.classList.contains('is-bridging');
          daylight(rect,changing ? 1 : power,time,elapsed);
        } else aim=null;
        scatter(rect,sun ? power*.36 : power,time);
        painted = true;
        frame=requestAnimationFrame(draw);
      }
      // Fully stop on hidden tabs, idle gallery, disabled effects and dark
      // stages. Wake on stage changes or when a lamp starts to turn back on.
      function wake() {
        if (blocked()) {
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
