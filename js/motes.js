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
      function sprite(soft,day=false) {
        const c = document.createElement('canvas');
        c.width = c.height = 20;
        const g = c.getContext('2d');
        const glow = g.createRadialGradient(10,10,0,10,10,10);
        glow.addColorStop(0,'#fffaf0');
        glow.addColorStop(.40,soft ? '#fff7e570' : '#fff8eae8');
        if(day) {
          glow.addColorStop(.55,'#ffffeec9');
          glow.addColorStop(.72,'#78663838');
          glow.addColorStop(1,'#78663800');
        } else glow.addColorStop(1,'#ffefd600');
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

      // Three continuous openings, with a soft, slightly uneven perimeter.
      // Each has a single bright centre, shared with the end of its ray.
      function makePatch(phase) {
        const c=document.createElement('canvas');
        c.width=c.height=128;
        const ink=c.getContext('2d'), image=ink.createImageData(128,128);
        for(let j=0;j<128;j++) for(let i=0;i<128;i++) {
          const x=(i-63.5)/64, y=(j-63.5)/64;
          const a=Math.atan2(y,x);
          const edge=.89+.067*Math.sin(3*a+phase)+.039*Math.cos(5*a-phase);
          const k=4*(i+j*128);
          image.data[k]=255;
          image.data[k+1]=247;
          image.data[k+2]=206;
          image.data[k+3]=255*(1-ease(.17,edge,Math.hypot(x,y)));
        }
        ink.putImageData(image,0,0);
        return c;
      }
      function makePattern() {
        const turn=(rng()-.5)*.47;
        return [0,1,-1].map(side=>{
          const angle=turn+(rng()-.5)*.42;
          return {
            x:side*.268*Math.sin(angle)+(side ? -.064 : .052),
            y:side*.268*Math.cos(angle),
            size:side ? .251+.017*rng() : .298,
            rotation:(rng()-.5)*.95, phase:rng()*Math.PI*2
          };
        });
      }
      let pattern, targetPattern, focusKey, patches, rim;
      function lightPaths(rect,t,elapsed,key) {
        if(!pattern || key!==focusKey) {
          focusKey=key;
          targetPattern=makePattern();
          pattern ||= targetPattern.map(p=>({...p}));
        }
        // The same projected diameter drives the night cone and the full
        // daylight footprint. Keep the two outer openings across the beam.
        const x=rect.left+rect.width*.5, y=rect.top+rect.height*.5;
        const diameter=rect.width;
        const originX=-w*.045, originY=-h*.055;
        const axis=Math.atan2(y-originY,x-originX);
        const cos=Math.cos(axis), sin=Math.sin(axis);
        const blend=1-Math.exp(-elapsed/260);
        return pattern.map((p,i)=>{
          const target=targetPattern[i];
          for(const prop in p) p[prop]+=(target[prop]-p[prop])*blend;
          const f=t*(.48+.035*i)+p.phase;
          const u=p.x+.009*Math.sin(f), v=p.y+.007*Math.cos(f*.83);
          const cx=x+diameter*(cos*u-sin*v);
          const cy=y+diameter*(sin*u+cos*v);
          const r=diameter*p.size*(1+.024*Math.sin(f));
          const dx=cx-originX, dy=cy-originY;
          const length=Math.max(1,Math.hypot(dx,dy));
          return {cx,cy,r,originX,originY,length,ux:dx/length,uy:dy/length,
            angle:axis+p.rotation+.052*Math.sin(f), aspect:.79+.019*Math.cos(f),
            alpha:(i ? .44 : .54)*(1+.035*Math.cos(f))};
        });
      }
      function daylight(paths,bounds,power) {
        const d=bounds.width, height=bounds.height;
        if(!d || !height || !g) return;
        patches ||= paths.map((_,i)=>makePatch(i*2.2));
        const scale=Math.min(1,640/d,1400/height);
        const sw=Math.round(d*scale), sh=Math.round(height*scale);
        if(!rim || sunlight.width!==sw || sunlight.height!==sh) {
          sunlight.width=sw;
          sunlight.height=sh;
          rim=g.createLinearGradient(0,0,sw,0);
          for(const [stop,color] of [[0,'transparent'],[.13,'black'],[.87,'black'],[1,'transparent']])
            rim.addColorStop(stop,color);
        }
        g.clearRect(0,0,sw,sh);
        g.save();
        g.scale(sw/d,sh/height);
        paths.forEach((p,i)=>{
          const radius=p.r*1.32;
          g.save();
          g.translate(p.cx-bounds.left,p.cy-bounds.top);
          g.rotate(p.angle);
          g.globalAlpha=power*p.alpha;
          g.drawImage(patches[i],-radius,-radius*p.aspect,2*radius,2*radius*p.aspect);
          g.restore();
        });
        g.restore();
        // Feather only the reflected pools. Continue the exact same shafts
        // across the silhouette without cutting the rays off at the pole rim.
        g.save();
        g.globalCompositeOperation='destination-in';
        g.fillStyle=rim;
        g.fillRect(0,0,sw,sh);
        g.globalCompositeOperation='destination-over';
        g.globalAlpha=.63;
        g.scale(sw/d,sh/height);
        g.drawImage(air,-bounds.left,-bounds.top,w,h);
        g.restore();
      }

      // The forest stays behind both views. Dust and rays sample the same
      // transmission field, so a dense bank of mist obscures both together.
      const grove=panel.querySelector('.grove-air');
      function makeMist() {
        const sky=document.createElement('canvas');
        sky.className='mist-field';
        const field=sky.getContext('2d');
        const beams=document.createElement('canvas');
        const beamInk=beams.getContext('2d');
        if(!field || !beamInk) return ()=>{};
        let transmission, shafts;
        const grain=sprite(false,true);
        const source=new Image();
        let foliage, pixels, light, cols, rows, updated=-1;
        source.onload=()=>{
          const sample=document.createElement('canvas');
          sample.width=576;
          sample.height=384;
          const reader=sample.getContext('2d');
          if(!reader) return;
          reader.drawImage(source,0,0,576,384);
          foliage=reader.getImageData(0,0,576,384).data;
          grove.prepend(sky);
        };
        source.src='assets/texture/grove.webp';

        // Smooth, advected noise for uneven eddies. The low-resolution field
        // only moves the defocused forest, never text or the pole geometry.
        const grid=Float32Array.from({length:1024},()=>rng()*2-1);
        function noise(x,y) {
          const a=Math.floor(x), b=Math.floor(y);
          const u=ease(0,1,x-a), v=ease(0,1,y-b);
          const i=a&31, j=(a+1)&31, top=(b&31)*32, bottom=((b+1)&31)*32;
          return (1-v)*(grid[top+i]*(1-u)+grid[top+j]*u)+
            v*(grid[bottom+i]*(1-u)+grid[bottom+j]*u);
        }
        function refract(t) {
          const portrait=w/h<.8;
          const nx=portrait ? 112 : 208, ny=portrait ? 192 : 128;
          if(nx!==cols || ny!==rows) {
            sky.width=cols=nx;
            sky.height=rows=ny;
            pixels=field.createImageData(cols,rows);
            light=new Float32Array(cols*rows);
            transmission=new Float32Array(cols*rows);
            beams.width=cols;
            beams.height=rows;
            shafts=beamInk.createImageData(cols,rows);
            for(let k=0;k<shafts.data.length;k+=4) {
              shafts.data[k]=255;
              shafts.data[k+1]=254;
              shafts.data[k+2]=221;
            }
          }
          const out=pixels.data;
          for(let j=0;j<rows;j++) {
            const y=j/rows, v=y*(portrait ? 4.3 : 2.9);
            for(let i=0;i<cols;i++) {
              const x=i/cols, u=x*(portrait ? 2.4 : 4.6);
              const a=noise(u-.13*t,v+.062*t);
              const b=noise(u+.38*a+13+.063*t,v-.105*t);
              const curl=noise(2.35*u+b-.21*t,2.35*v+a+.11*t);
              const fog=ease(-.65,.85,a*.64+b*.48+curl*.28);
              const warp=.022+fog*.112;
              const sx=.5+(x-.5)*(portrait ? .66 : .89)+warp*(b+.42*curl);
              const sy=.5+(y-.5)*.89+warp*(.71*a-.41*curl);
              const k=4*(Math.max(0,Math.min(575,Math.floor(sx*576)))+
                Math.max(0,Math.min(383,Math.floor(sy*384)))*576);
              const r=foliage[k], green=foliage[k+1], blue=foliage[k+2];
              const luma=.3*r+.6*green+.1*blue;
              const n=j*cols+i;
              transmission[n]=(.6+.4*ease(86,178,luma))*(1-.53*ease(.27,.95,fog));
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
        // Evaluate the projected paths on the mist grid every light frame.
        // Dust fades in and out using this same exposure, never a second cone.
        function illuminate(paths,power) {
          light.fill(0);
          for(const ray of paths) {
            const {originX,originY,ux,uy,length,r}=ray;
            const endY=Math.min(rows,Math.ceil((ray.cy+r)*rows/h));
            const endX=Math.min(cols,Math.ceil((ray.cx+r)*cols/w));
            for(let j=0;j<endY;j++) {
              const y=(j+.5)*h/rows-originY;
              for(let i=0;i<endX;i++) {
                const x=(i+.5)*w/cols-originX;
                const along=(x*ux+y*uy)/length;
                if(along<0 || along>=1) continue;
                const across=Math.abs(y*ux-x*uy)/(r*(.24+.76*along));
                if(across>=1) continue;
                const profile=.52*(1-ease(0,.94,across))+.48*(1-ease(0,.31,across));
                light[j*cols+i]+=profile*(1-ease(1-r*.83/length,1,along));
              }
            }
          }
          for(let n=0;n<light.length;n++) {
            const exposure=Math.min(1,light[n])*transmission[n]*power;
            shafts.data[n*4+3]=145*exposure;
            light[n]=Math.min(1,exposure*1.85);
          }
          beamInk.putImageData(shafts,0,0);
          ctx.globalAlpha=1;
          ctx.drawImage(beams,0,0,w,h);
        }
        return (t,paths,power)=>{
          if(!foliage) return;
          if(t-updated>=.062) {
            refract(t);
            updated=t;
          }
          illuminate(paths,power);
          for(let i=0;i<count;i++) {
            const p=motes[i], f=t*p.rate+p.phase;
            const x=wind(p.x*(w+20)+t*p.dx+Math.sin(f)*12,w+20);
            const y=wind(p.y*(h+20)+t*p.dy+Math.cos(f*.87)*10,h+20);
            if(x<0 || y<0 || x>=w || y>=h) continue;
            const strength=light[Math.floor(y*rows/h)*cols+Math.floor(x*cols/w)];
            if(strength<.09) continue;
            const size=p.size*(p.ink===fine ? 2.02 : 1.46);
            ctx.globalAlpha=Math.min(1,p.alpha*strength*(1.2+.38*Math.sin(f*2)));
            ctx.drawImage(p.ink===fine ? grain : soft,x-size*.5,y-size*.5,size,size);
          }
        };
      }

      let frame=0, last=0, time=0, paintMist, painted=false;
      let lastBeam;
      function backgroundBeam(elapsed) {
        const rest={left:w*.47,top:h*.33,width:w*.55,height:h*.57};
        if(!lastBeam) return rest;
        // Ease away from the last projected aim as the pole exits the scene.
        const blend=1-Math.exp(-elapsed/370);
        for(const prop in rest) lastBeam[prop]+=(rest[prop]-lastBeam[prop])*blend;
        return lastBeam;
      }
      function blocked() {
        return motion.matches || document.hidden || loader?.isConnected ||
          document.body.classList.contains('modal-open') || track.classList.contains('show-cv') ||
          (!daytime() && panel.classList.contains('is-bridging'));
      }
      function clear() {
        if(painted) ctx.clearRect(0,0,w,h);
        painted=false;
        if(!surface.hidden) surface.hidden=true;
        focusKey=null;
      }
      function draw(now) {
        frame=0;
        if(blocked()) return clear();
        if(now-last<32) { frame=requestAnimationFrame(draw); return; }
        const elapsed=Math.min(now-last,80);
        time+=elapsed*.001;
        last=now;
        const sun=daytime();
        const parent=sun ? grove : document.body;
        if(air.parentNode!==parent) parent.append(air);
        if(innerWidth!==w || innerHeight!==h) fit();
        ctx.clearRect(0,0,w,h);
        const lamp=panel.classList.contains('show-index') ? strip :
          board.classList.contains('is-welcome') ? cover : pole;
        if(sun) {
          paintMist ||= makeMist();
          const power=lamp===pole ? Number(getComputedStyle(pole).opacity) : 0;
          const focused=power>.001;
          if(focused) {
            const {left,top,width,height}=pole.getBoundingClientRect();
            lastBeam={left,top,width,height};
          }
          const rect=focused ? lastBeam : backgroundBeam(elapsed);
          const paths=lightPaths(rect,time,elapsed,focused ? feature.dataset.project : 'forest');
          paintMist(time,paths,lamp===pole ? power : .78);
          if(focused) {
            if(surface.hidden) surface.hidden=false;
            daylight(paths,surface.getBoundingClientRect(),power);
          } else if(!surface.hidden) {
            surface.hidden=true;
          }
        } else {
          if(!surface.hidden) surface.hidden=true;
          focusKey=null;
          const style=getComputedStyle(lamp===cover ? welcome : lamp);
          const power=Number(style.opacity);
          if(power<.001 || style.visibility==='hidden') return;
          scatter(lamp.getBoundingClientRect(),power,time);
        }
        painted=true;
        frame=requestAnimationFrame(draw);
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
