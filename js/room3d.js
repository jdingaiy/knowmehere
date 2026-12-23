/**
 * Interactive pole, framed off-axis beside the featured project.
 * Stickers are subdivided meshes whose vertices are projected onto the
 * cylinder so the sticker really hugs the curve. Drag uses raycasting
 * against the cylinder; the hit point gives (theta, y) and the sticker
 * follows the cursor along the surface.
 *
 * Replace later with a real model by overriding `getPoleSurface()` to
 * return your model's (theta, y) -> world position/normal mapping.
 */
import * as THREE from './three.module.js';
import { createMetalMaterial, spotGLSL } from './pole-metal.js?v=leaf-blend';
import { createPoleClamps } from './pole-clamps.js';


const gsap = window.gsap;
const reducedMotion = () => window.__motionReduced?.() ?? false;
const stickerTimeUniform = { value: 0 };
const SWEEP_SECONDS = 0.85;
function startSweep(sticker,now) {
  const start=sticker.mesh.material.uniforms.sweepStart;
  if (now - start.value >= SWEEP_SECONDS) start.value=now;
}
const SWEEP_SLOPE = Math.tan(23 * Math.PI / 180);
// Convert a 23° screen-space tilt to normalized sticker coordinates. The
// weights sum to one, keeping both corners in the sweep on any aspect ratio.
function sweepXWeight(aspect) {
  return aspect >= 1 ? aspect / (aspect + SWEEP_SLOPE)
                     : aspect * SWEEP_SLOPE / (1 + aspect * SWEEP_SLOPE);
}
// The camera owns the reading position. Hover temporarily overrides the
// caption only; it never snaps the camera or changes the order of stickers.
let hoveredSticker = null, hoverX = 0, hoverClientY = 0;
// The cut line can move under a resting pointer while vinyl flattens.
// Preserve a small pickup area until a real pointer movement occurs.
function stableHover(e) {
  return hoveredSticker && hoverY === viewY && hoverAngle === cameraAngle &&
    Math.hypot(e.clientX-hoverX,e.clientY-hoverClientY) < 5 ? hoveredSticker : null;
}
let hoverReadyAt = 0, hoverY = 0, hoverAngle = 0;
// Keep the last deliberate hover lit while crossing the gap to the cover.
let heldPreview = null;
let readingSticker = null;
let featuredSticker = null;
let onFeature = null;
function clearHover() {
  heldPreview = hoveredSticker = null;
  if (renderer) container.style.cursor = '';
}
function clearOutsidePreview() {
  const current = heldPreview;
  if (current?.data.category !== 'vibe') return clearHover();
  // Clicking into the live demo blurs the parent. Give Safari a frame to
  // transfer focus, and keep the demo mounted if the keyboard resizes it.
  requestAnimationFrame(() => {
    if (heldPreview === current && document.activeElement?.id !== 'feature-demo-frame') clearHover();
  });
}
function featureSticker(entry) {
  if (!entry || featuredSticker === entry) return;
  featuredSticker = entry;
  entry.focusSince = performance.now();
  onFeature?.(entry.data);
}
function syncFeature(now) {
  if (!onFeature || !stickers.length) return;
  // The sticker can move away from a still pointer during momentum.
  if ((hoveredSticker || heldPreview) && (viewY !== hoverY || cameraAngle !== hoverAngle)) clearHover();
  if (peeledStickerForDetail || dragging) return featureSticker(peeledStickerForDetail || dragging);
  // Compare heights on the pole itself, not pixels. A resize then preserves
  // the selection even when a phone crops part of a sticker on the right.
  let nearest = null, distance = Infinity;
  for (const entry of stickers) {
    if (entry.data.kind === 'illustration-ip') continue;
    const d = Math.abs(entry.y - viewY);
    if (d < distance) { distance = d; nearest = entry; }
  }
  // 0.10 units of hysteresis on each side avoid toggling at a boundary.
  if (!readingSticker || distance + .20 < Math.abs(readingSticker.y - viewY)) {
    readingSticker = nearest;
  }
  if (hoveredSticker && now < hoverReadyAt) return;
  if (hoveredSticker) heldPreview = hoveredSticker;
  featureSticker(heldPreview || readingSticker);
}

const CFG = {
  poleRadius: 4.2,
  poleHeight: 50,     // extend the metal past both tangents on tall phone screens
  poleSegments: 256,
  viewYRange: 4.95,     // short lead-in and run-out around the project prints
  camZDefault: 14,
};
// Keep high-DPI desktop rendering crisp without paying for a full 2x backing
// buffer across the entire tall 3D scene.
const ROOM_PIXEL_RATIO_CAP = 1.5;

let scene, camera, renderer, raycaster, pointer;
let pole, world;
let rotating = null;   // pointer samples + velocity during a drag-the-pole gesture
let viewY = CFG.viewYRange;         // vertical pan offset (scroll / swipe)
let cameraAngle = 0;   // user-controlled orbit, independent of framing
let cameraTravel = 1;
const CLAMP_Y = 6.86;
let rightSlope = 0, framing = 0;
let entranceYaw = 0, entranceAt = null, readySent = false;
const COVER_EXIT_MS = 640;
let coverTurn = null;
export function atPoleStart() {
  return viewY >= CFG.viewYRange - .01 && (panTarget == null || panTarget >= CFG.viewYRange - .01);
}
let narrowYaw = 0;     // width-dependent crop correction, never driven by scroll
// Give the pole visual weight: a full-width mouse drag turns only 0.62 of a
// revolution. Touch stays slightly more responsive, and release velocity is
// projected into a short, velocity-led glide instead of stopping abruptly.
const ORBIT_TURNS_PER_VIEW = 0.62;
const ORBIT_TOUCH_TURNS_PER_VIEW = 0.72;
const STICKER_HOLD_MS = 320;
const INERTIA_DECAY_SECONDS = 0.24;
const INERTIA_GLIDE_SECONDS = 0.72;
const MAX_ORBIT_THROW = Math.PI * 0.42;
const MAX_PAN_THROW = 1.45;
// Animate cameraAngle (camera orbit around the pole) to a target value.
// Picks the shorter rotation direction. Returns a promise.
let _rotAnim = null;
let _inertiaAnim = null;
let panTarget = null, panTime = 0;
function killCameraInertia() {
  panTarget = null;
  _inertiaAnim?.kill();
  _inertiaAnim = null;
}
function tweenCameraAngle(target, ms) {
  killCameraInertia();
  if (_rotAnim) _rotAnim.kill();
  const start = cameraAngle;
  let delta = target - start;
  while (delta >  Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const state = { value: start };
  _rotAnim = gsap.to(state, {
    value: start + delta,
    duration: reducedMotion() ? 0 : ms / 1000,
    ease: 'power3.inOut',
    overwrite: 'auto',
    onUpdate: () => { cameraAngle = state.value; },
    onComplete: () => { _rotAnim = null; },
  });
  return _rotAnim;
}

// Vertical pan tween — bring a sticker's y to the centre of the viewport.
let _yAnim = null;
function tweenViewY(target, ms) {
  killCameraInertia();
  if (_yAnim) _yAnim.kill();
  const start = viewY;
  const lo = -CFG.viewYRange, hi = CFG.viewYRange;
  const goal = Math.max(lo, Math.min(hi, target));
  const state = { value: start };
  _yAnim = gsap.to(state, {
    value: goal,
    duration: reducedMotion() ? 0 : ms / 1000,
    ease: 'power3.inOut',
    overwrite: 'auto',
    onUpdate: () => { viewY = state.value; },
    onComplete: () => { _yAnim = null; },
  });
  return _yAnim;
}

// On narrow screens the stickers are close together. Give each description
// about 120 CSS pixels of travel, even when the projection is much smaller.
function unitsPerPixel() {
  const depth = Math.hypot(camera.position.x, camera.position.z) - CFG.poleRadius;
  const units = 2 * depth * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, container.clientHeight);
  return Math.min(units, 1 / 108);
}
function stopCameraMotion() {
  killCameraInertia();
  _rotAnim?.kill(); _rotAnim = null;
  _yAnim?.kill(); _yAnim = null;
}
function orbitRate(touch) {
  const turns = touch ? ORBIT_TOUCH_TURNS_PER_VIEW : ORBIT_TURNS_PER_VIEW;
  return Math.PI * 2 * turns / Math.max(touch ? 1 : 600, window.innerWidth);
}
// The forest follows drag, trackpad and inertia, without the phone crop offset.
export function getOrbit() { return cameraAngle; }
// A positive scroll delta carries the artwork to the left. Trackpads send
// their own momentum, so do not add a second fling or snap to a project.
export function rotatePole(pixels, touch = false) {
  if (isPoleBusy() || isPaused || !Number.isFinite(pixels) || !pixels) return;
  clearHover();
  stopCameraMotion();
  cameraAngle += pixels * orbitRate(touch);
}
export function panPole(pixels) {
  if (isPoleBusy() || isPaused || !Number.isFinite(pixels) || !pixels) return;
  clearHover();
  // Discard any unfinished travel on reversal, including an explicit
  // navigation tween. Never quantize the delta to a project or an angle.
  if (panTarget === null || (panTarget - viewY) * pixels > 0) {
    stopCameraMotion();
    panTarget = viewY;
    panTime = performance.now();
  }
  const gain = unitsPerPixel();
  const raw = panTarget - pixels * gain;
  panTarget = clamp(raw, -CFG.viewYRange, CFG.viewYRange);
  const overrun = Math.max(0, (-CFG.viewYRange - raw) / gain);
  if (reducedMotion()) {
    viewY = panTarget;
    panTarget = null;
  }
  return overrun;
}
function stepPan(now) {
  if (panTarget === null) return;
  if (entranceAt !== null && now-entranceAt < 435) { panTime=now; return; }
  const elapsed = Math.max(0, now - panTime);
  panTime = now;
  viewY += (panTarget - viewY) * (1 - Math.exp(-elapsed / 42));
  if (Math.abs(panTarget - viewY) < .001 || reducedMotion()) {
    viewY = panTarget;
    panTarget = null;
  }
}
let stickers = [];
let dragging = null, dragMoved = false, downPos = { x: 0, y: 0 };
// Exactly one sticker owns the foreground slot. Keeping several previously
// focused stickers at the same huge renderOrder made their ordering depend on
// Three.js' transparent-object sort and caused angle-dependent popping.
let foregroundSticker = null;
let isPaused = false, renderFrame = null;
const CLICK_SLOP_PX = 10;
// Small depth bias only. The printed side follows the full cylinder arc.
const REST_LIFT = 0.004;
let container, modalApi, peeledStickerForDetail = null;
let peelTween = null;
let peelDetailOpenTimer = null;

/* ---------- loading manager + reveal (intro animation) state ---------- */
let onProgressCb = null, onReadyCb = null;
let mgrBusy = false, stickersAdded = false, stickerDataReady = false, revealed = false;
// The canvas is intentionally inert through resource loading and the intro
// reveal. On a first visit, early pointer events can otherwise combine an
// unfinished camera orbit with a click-to-peel gesture.
let interactionsReady = false;
const loadMgr = new THREE.LoadingManager();
loadMgr.onStart = () => { mgrBusy = true; };
loadMgr.onLoad  = () => { mgrBusy = false; maybeReveal(); };
loadMgr.onProgress = (url, loaded, total) => { if (onProgressCb) onProgressCb(loaded, total); };
const texLoader = new THREE.TextureLoader(loadMgr);

// Keep the canopy's orientation steady as the lamp moves between stickers.
const leafAngle = (Math.random()-.5)*1.28;
const leafHeading = (Math.random()<.5 ? 0 : Math.PI) + (Math.random()-.5)*.86 - leafAngle;
const halfSpread = .98+Math.random()*.38;
const spot = {
  spotCenter:{value:new THREE.Vector3(0,0,CFG.poleRadius)},
  spotDirection:{value:new THREE.Vector3(-.26,.46,.85).normalize()},
  spotRadius:{value:2.22},
  spotStrength:{value:0},
  leafMask:{value:false},
  leafPose:{value:new THREE.Vector4(Math.cos(leafAngle),Math.sin(leafAngle),0,0)},
  leafA:{value:new THREE.Vector4()},
  leafB:{value:new THREE.Vector4()},
  leafC:{value:new THREE.Vector4()},
};
const poleMat = createMetalMaterial(texLoader, spot, CLAMP_Y);
const lightTarget = new THREE.Vector3();
let lightTime = 0, leafFocus;
const openings = [spot.leafA, spot.leafB, spot.leafC].map(({value},i)=>({
  bounds:value, phase:i*2.1, rate:[.51,.72,.93][i]+Math.random()*.07,
  radius:0, stretch:1, anchor:leafHeading+(i===1 ? -halfSpread : halfSpread)
}));

function updateOpenings(s,dt,still) {
  if (leafFocus!==s) {
    leafFocus=s;
    const sizes=[.61+Math.random()*.05,.25+Math.random()*.055,.185+Math.random()*.055];
    if (Math.random()<.5) [sizes[1],sizes[2]]=[sizes[2],sizes[1]];
    for(const [i,o] of openings.entries()) {
      o.targetRadius=sizes[i];
      o.targetStretch=i ? .82+.36*Math.random() : .93+.14*Math.random();
      // A stays centred. B and C drift independently within 5° of their
      // original bearings, so even rapid changes cannot build up a turn.
      const angle=o.anchor+(Math.random()-.5)*.17;
      const offset=i ? .675+Math.random()*.10 : 0;
      o.targetX=offset*Math.cos(angle);
      o.targetY=offset*Math.sin(angle);
    }
  }
  const blend=still || !openings[0].radius ? 1 : 1-Math.exp(-dt/260);
  const t=stickerTimeUniform.value;
  spot.leafPose.value.z=Math.sin(.49*t);
  spot.leafPose.value.w=Math.cos(.63*t);
  for(const o of openings) {
    o.radius+=(o.targetRadius-o.radius)*blend;
    o.stretch+=(o.targetStretch-o.stretch)*blend;
    if(!still) o.phase+=dt*.001*o.rate;
    const r=o.radius*(1+.027*Math.sin(o.phase));
    const aspect=o.stretch+.017*Math.cos(o.phase*1.17);
    const p=o.bounds;
    p.x+=(o.targetX-p.x)*blend;
    p.y+=(o.targetY-p.y)*blend;
    p.z=1/(r*aspect);
    p.w=aspect/r;
  }
}

function updateLight(now) {
  const s = featuredSticker;
  const still = reducedMotion();
  const dt = Math.max(0, Math.min(64, now-lightTime));
  lightTime = now;
  const power = spot.spotStrength;
  spot.leafMask.value = document.documentElement.classList.contains('forest');
  if (spot.leafMask.value) updateOpenings(s,dt,still);
  const angle = cameraAngle + narrowYaw + entranceYaw;
  const facing = s && Math.abs(shortestAngleDelta(s.theta,angle)) < 1.15;
  const show = s && facing && s.appear>=1 && interactionsReady && !(dragging && dragMoved);
  const follow = still || power.value < .02 ? 1 : 1-Math.exp(-dt/66);
  const tilt = !still && window.__lampTilt;
  const yaw = angle-.31 + (tilt ? tilt.x * .003 : 0);
  spot.spotDirection.value.set(.868*Math.sin(yaw),.497 - (tilt ? tilt.y * .002 : 0),.868*Math.cos(yaw)).normalize();
  // Keep the light on the metal as the paper falls out of frame.
  if (show && !peeledStickerForDetail) {
    const position = s.mesh.geometry.attributes.position;
    lightTarget.fromBufferAttribute(position,(position.count-1)/2);
    if (tilt && (tilt.x || tilt.y)) {
      // Offset the light in the camera's plane, never the sticker hit targets.
      const u = unitsPerPixel();
      lightTarget.x += tilt.x * u * Math.cos(angle);
      lightTarget.z -= tilt.x * u * Math.sin(angle);
      lightTarget.y -= tilt.y * u;
    }
    spot.spotCenter.value.lerp(lightTarget,follow);
    // The raised sheet is scaled to 1.07. Give it a 20% margin on each side.
    const size = Math.max(s.S,s.S/s.aspect)*1.07*.70;
    spot.spotRadius.value += (size-spot.spotRadius.value)*follow;
  }
  const goal = show ? 1 : 0;
  power.value += (goal-power.value)*(still ? 1 : 1-Math.exp(-dt/108));
  if (Math.abs(goal-power.value)<.001) power.value=goal;
}

// Share the rendered spotlight with the layer outside the tube. Use the
// camera's off-axis frustum, never the translated DOM rectangle or device
// pixel ratio. Skip style writes completely when the picture is at rest.
const lightView = new THREE.Vector3();
const beam = { x:NaN, y:NaN, scale:NaN, power:NaN };
function syncBeam() {
  const style = container.style;
  if (!style?.setProperty) return;
  const power = Math.round(spot.spotStrength.value*1000)/1000;
  if (power !== beam.power) {
    beam.power = power;
    style.setProperty('--beam-power', String(power));
  }
  if (!power) return;
  const { width, height } = camera.view;
  lightView.copy(spot.spotCenter.value).applyMatrix4(camera.matrixWorldInverse);
  const diameter = spot.spotRadius.value * height * camera.projectionMatrix.elements[5] / -lightView.z;
  lightView.applyMatrix4(camera.projectionMatrix);
  const x = Math.round((1 + lightView.x) * width * 2) / 4;
  const y = Math.round((1 - lightView.y) * height * 2) / 4;
  // The CSS beam is drawn once at 95dvh / 1.55. Scaling the layer avoids
  // re-rasterizing the masked gradient for every intermediate sticker size.
  const scale = Math.max(.001,Math.round(diameter*4)/4 * 1.55 / (.95*height));
  if (x !== beam.x) { beam.x=x; style.setProperty('--beam-x', x+'px'); }
  if (y !== beam.y) { beam.y=y; style.setProperty('--beam-y', y+'px'); }
  if (scale !== beam.scale) { beam.scale=scale; style.setProperty('--beam-scale', String(scale)); }
}
const stickerVert = `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main(){
    vUv = uv;
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
// Vinyl and zinc share a continuous reflection across the cylinder. The
// paper mask and sweep are in local UV space so they travel with the sheet.
const stickerFrag = `
  precision highp float;
  ${spotGLSL}
  uniform sampler2D map;
  uniform float time;
  uniform float appear;
  uniform float focus;
  uniform float stickerOpacity;
  uniform float sweepStart;
  uniform float sweepX;
  uniform float peeling;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float band(float v) { return exp(-v*v); }
  void main() {
    if (appear <= 0.) discard;
    // Pop out from the centre. The same die-cut mask is used throughout.
    float k = appear - 1.;
    float size = 1. + 2.45*k*k*k + 1.55*k*k;
    vec2 uv = (vUv-.5)/size+.5;
    if (min(uv.x,uv.y)<0. || max(uv.x,uv.y)>1.) discard;
    vec4 c = texture2D(map, uv);
    if (c.a < .008 || appear <= 0.) discard;
    vec2 n = normalize(vWorldPos.xz);
    vec2 eye = normalize(cameraPosition.xz);
    float lateral = n.x * eye.y - n.y * eye.x;
    float x = clamp(.5 + .5 * lateral * sqrt(.91) / (1. - .3 * dot(n,eye)), 0., 1.);
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float bend = 1. - max(0.,dot(N.xz,n));
    float contact = 1. - smoothstep(.0,.58,peeling);
    c.a *= smoothstep(0.,.34,appear) * stickerOpacity;
    if (c.a < .008) discard;
    if (gl_FrontFacing) {
      vec3 vinyl = c.rgb * (1. - .215*smoothstep(.45,.92,x) - .04*(1.-smoothstep(.0,.24,x)));
      vinyl += ((1. - c.rgb)*.205 + .024) * band((x-.387)/.07);
      vinyl += .035*band((x-.97)/.024);
      vec3 freeSheet = c.rgb * (.72+.28*abs(dot(N,V))) + .075*bend;
      c.rgb = mix(freeSheet, vinyl, contact*(1.-bend)*(1.-focus));
      float projected = spotAt(vWorldPos,N);
      vec3 background = c.rgb * (.50 + .28*projected);
      // Lift midtones more than white ink to preserve the printed palette.
      vec3 paper = c.rgb * (.88 + .12*projected);
      paper += lampTint * projected * (.37*c.rgb + .012) * (1.-c.rgb);
      c.rgb = mix(.96*c.rgb,mix(background,paper,focus),spotStrength);
      float sweep = (time - sweepStart) / ${SWEEP_SECONDS.toFixed(3)};
      if (sweep >= 0.0 && sweep < 1.0) {
        float coord = mix(1.0 - uv.y, uv.x, sweepX);
        float offset = coord - mix(-0.3, 1.3, sweep);
        float core = 1.0 - smoothstep(0.0, 0.04, abs(offset));
        float halo = 1.0 - smoothstep(0.04, 0.30, abs(offset));
        vec3 tint = 0.58 + 0.42 * cos(6.2831853 *
          (offset * 3.6 + sweep * 1.7 + vec3(0.0, 0.33, 0.67)));
        vec3 base = pow(max(c.rgb, vec3(0.0)), vec3(2.2));
        vec3 lit = mix(base, tint, halo * 0.29) + tint * (core * 0.37 + halo * 0.10);
        c.rgb = pow(lit, vec3(1.0 / 2.2));
      }
    }
    // Curled triangles reveal a warm, subtly fibrous paper back.
    if (!gl_FrontFacing) {
      float fibre = .007*sin(dot(vUv,vec2(493.,219.)));
      float curlLight = .76 + .24*abs(dot(N,V));
      c.rgb = vec3(.97,.955,.92) * curlLight + fibre;
    }
    gl_FragColor = c;
  }
`;
let webglRecoveryTimer = null;
/* ============ INIT ============ */
export function initRoom(opts) {
  container = opts.container;
  feather = container.querySelector('.pole-feather');
  featherProgress = 0;
  modalApi  = opts.modalApi;
  onFeature = opts.onFeature || null;
  onProgressCb = opts.onProgress || null;
  onReadyCb    = opts.onReady    || null;
  scene = new THREE.Scene();
  // The board provides black. Transparent pixels reveal the project copy.

  const w = container.clientWidth, h = container.clientHeight;
  // The pole lies 9.8–18.2 units away. Spending the depth buffer on
  // that range avoids pinholes between the thin vinyl and the metal.
  camera = new THREE.PerspectiveCamera(36, w / h, 2, 48);
  framePole(w, h);
  baseCam();

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  sizeRoomBuffer(w, h);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.touchAction = 'none'; // let pointer drags work on touch
  container.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    console.warn('[room3d] WebGL context lost; waiting for browser recovery.');
    clearTimeout(webglRecoveryTimer);
    webglRecoveryTimer = setTimeout(() => {
      if (renderer?.getContext()?.isContextLost()) {
        console.error('[room3d] WebGL context did not recover; showing project fallback.');
        window.__showRoomFallback?.();
      }
    }, 4000);
  }, false);
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    clearTimeout(webglRecoveryTimer);
    webglRecoveryTimer = null;
    console.info('[room3d] WebGL context restored.');
  }, false);

  buildPole();

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();

  bindEvents();
  window.addEventListener('room:detailclosed', restorePeeledSticker);
  // No animation loop behind the opaque loading screen. playReveal starts
  // it once the pole is visible, including the slow-connection path.
  isPaused = true;
}


let atLowerEdge = false;
let feather, featherProgress = 0;
// The last 15% of camera travel controls the feather directly. There is no
// timer or end event: resting mid-gesture freezes it, reversing retraces it.
function updateFeather(remaining) {
  if (!feather) return;
  const t = clamp(1 - remaining / (2 * CFG.viewYRange * .15), 0, 1);
  const next = t * t * (3 - 2 * t);
  if (next === featherProgress) return;
  if (!next || !featherProgress) feather.hidden = next === 0;
  feather.style.setProperty('--edge-progress', String(next));
  featherProgress = next;
}
// Demo and product columns have different widths on phones. Slide the
// projection itself so raycasts, the lamp and the index keep the same pose.
let reframe = null;
function projectPole(w, h, focal, offset) {
  rightSlope = (w * .475 + offset) / focal;
  framing++;
  camera.setViewOffset(w, h, offset, 0, w, h);
}
function stepReframe(now) {
  if (!reframe) return;
  const {w,h,focal,from,to,start} = reframe;
  const t = reducedMotion() ? 1 : smooth01((now - start) / 200);
  projectPole(w, h, focal, from + (to - from) * t);
  if (t === 1) reframe = null;
}

// Match the artwork scale of the reference print. Keep its width responsive while limiting the empty metal before/after the stack.
// The camera always moves linearly, including between two project captions.
function framePole(w, h, animateShift = false) {
  narrowYaw = clamp((650 - w) * .32 / 248, 0, .38);
  const bounds = container.getBoundingClientRect();
  const frame = container.querySelector('.pole-frame').getBoundingClientRect();
  const cx = (frame.left - bounds.left + frame.width / 2) * w / bounds.width;
  const focal = frame.height * h / bounds.height * 2745 / 5760;
  const pxPerUnit = focal / (CFG.camZDefault - CFG.poleRadius);
  cameraTravel = 1 - Math.min(.44, h*.36 / (2*CFG.viewYRange*pxPerUnit));
  cameraTravel = Math.max(cameraTravel, (CLAMP_Y + .49 - .476*h/pxPerUnit) / CFG.viewYRange);
  camera.fov = 2 * Math.atan(h / (2*focal)) * 180 / Math.PI;
  const to = w / 2 - cx;
  const from = camera.view?.offsetX ?? to;
  reframe = animateShift && !isPaused && !reducedMotion() && Math.abs(to - from) > .1
    ? {w,h,focal,from,to,start:performance.now()} : null;
  if (!reframe) projectPole(w, h, focal, to);
}

function baseCam() {
  const dist = CFG.camZDefault;
  viewY = clamp(viewY, -CFG.viewYRange, CFG.viewYRange);

  // The edge belongs to the pole, independent of where stickers were placed.
  const remaining = viewY + CFG.viewYRange;
  updateFeather(remaining);
  // Only the cue and the next gesture depend on the physical stop.
  const bottom = remaining <= (atLowerEdge ? .065 : .002);
  if (bottom !== atLowerEdge) {
    atLowerEdge = bottom;
    window.dispatchEvent(new CustomEvent('room:bottom', { detail: bottom }));
  }
  // Orbit around the pole's axis without moving its projected silhouette.
  const angle = cameraAngle + narrowYaw + entranceYaw;
  const height = viewY * cameraTravel;
  camera.position.set(
    Math.sin(angle) * dist,
    height,
    Math.cos(angle) * dist
  );
  camera.lookAt(0, height, 0);
}

/* ============ POLE ============ */
function buildPole() {
  world = new THREE.Group();
  world.name = 'world';
  scene.add(world);

  const g = new THREE.CylinderGeometry(
    CFG.poleRadius, CFG.poleRadius,
    CFG.poleHeight, CFG.poleSegments, 38, true
  );
  pole = new THREE.Mesh(g, poleMat);
  pole.name = 'pole';
  // The texture seam stays at the back of the post.
  pole.rotation.y = Math.PI;
  world.add(pole);
  // Both steel bands, the bolts and the enamel plates share the pole's
  // coordinate system, so orbit, occlusion and foreshortening stay in sync.
  createPoleClamps(world, CFG.poleRadius, CLAMP_Y, spot.spotStrength);
}

/**
 * Surface mapping: (theta, y) -> { pos, normal } in world space.
 * theta = angle around the pole (0 faces +Z, i.e. the camera).
 * y     = vertical world position.
 *
 * To swap in a real model later, replace this function with one that
 * samples your model's silhouette/UV.
 */
function getPoleSurface(theta, y, out, lift) {
  const r = CFG.poleRadius + (lift != null ? lift : REST_LIFT);
  const nx = Math.sin(theta), nz = Math.cos(theta);
  out.pos.set(r * nx, y, r * nz);
  out.normal.set(nx, 0, nz);
  return out;
}

/* ---- build a curved sticker geometry (subdivided, follows cylinder) ---- */
const _surf = { pos: new THREE.Vector3(), normal: new THREE.Vector3() };
const STICKER_GRID = 40;
const STICKER_GRID_INDEX = (() => {
  const idx = new Uint16Array(STICKER_GRID * STICKER_GRID * 6);
  let k = 0;
  for (let j = 0; j < STICKER_GRID; j++) {
    for (let i = 0; i < STICKER_GRID; i++) {
      const a = j * (STICKER_GRID + 1) + i;
      const b = a + 1, c = a + STICKER_GRID + 1, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  return idx;
})();
// Three.js expects a BufferAttribute (or a plain JS array) here, not a bare
// typed array. Keep the immutable index buffer wrapped and share it safely.
const STICKER_GRID_INDEX_ATTRIBUTE = new THREE.BufferAttribute(STICKER_GRID_INDEX, 1);
function buildStickerGeometry(thetaC, yC, S, lift = REST_LIFT, aspect = 1, targetGeometry, plane) {
  const N = STICKER_GRID;
  const sw = S, sh = S / aspect;
  const pos = targetGeometry?.attributes.position.array || new Float32Array((N+1)*(N+1)*3);
  const uvs = targetGeometry?.attributes.uv.array || new Float32Array((N+1)*(N+1)*2);
  // Each column shares a single point on the cylinder's cross section.
  // Texture coordinates stay fixed throughout the lift and return.
  for (let i = 0; i <= N; i++) {
    const fx = i / N;
    getPoleSurface(thetaC + (fx-.5)*sw / CFG.poleRadius, yC, _surf, lift);
    for (let j = 0; j <= N; j++) {
      const fy = j / N, k = j * (N+1) + i;
      pos[3*k] = _surf.pos.x;
      pos[3*k+1] = yC + (.5-fy)*sh;
      pos[3*k+2] = _surf.pos.z;
      if (!targetGeometry) {
        uvs[2*k] = fx;
        uvs[2*k+1] = 1-fy;
      }
    }
  }
  const g = targetGeometry || new THREE.BufferGeometry();
  if (!targetGeometry) {
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(STICKER_GRID_INDEX_ATTRIBUTE);
  }
  if (plane) {
    const {position,uv}=g.attributes;
    for (let i=0; i<position.count; i++) {
      writeLift(position,i,plane,(uv.getX(i)-.5)*sw,(uv.getY(i)-.5)*sw/aspect,0);
    }
  }
  if (targetGeometry) g.attributes.position.needsUpdate = true;
  // Normals and hit-test bounds only need the final surface.
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// Keep the source alpha untouched. A transparent 2px gutter protects the
// texture sampler from smearing edge pixels and never paints a contour.
function cutVinyl(img) {
  const scale = Math.min(1,1240/Math.max(img.width,img.height));
  const w = Math.max(1,Math.round(img.width*scale)), h = Math.max(1,Math.round(img.height*scale));
  const pad = 2;
  const canvas = document.createElement('canvas');
  canvas.width = w+2*pad; canvas.height = h+2*pad;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, pad, pad, w, h);
  // Small monochrome copy for alpha hit tests and finding the actual edge
  // when the artwork has transparent space around it.
  const hit = document.createElement('canvas');
  const f = Math.min(1,256 / Math.max(canvas.width, canvas.height));
  hit.width = Math.round(canvas.width*f);
  hit.height = Math.round(canvas.height*f);
  const hc = hit.getContext('2d', {willReadFrequently:true});
  hc.drawImage(canvas, 0, 0, hit.width, hit.height);
  return { canvas, hit: hc, widthScale: canvas.width / Math.max(w,h) };
}
export function addStickers(list) {
  if (!Array.isArray(list) || !list.length) {
    console.error('[room3d] STICKERS_DATA missing/empty:', list);
    return;
  }
  // Both layouts use the same artwork. The projection controls its screen size.
  const projectMax = 3.66;
  const illustrationMax = 1.75;

  list.forEach((d, i) => {
    // Match visible print area, independent of each file's clear margins.
    const S = (d.kind === 'illustration-ip' ? illustrationMax : projectMax) * (d.poleScale ?? 1);

    const tex = texLoader.load(
      d.sticker,
      (loaded) => {
        const img = loaded.image;
        const entry = stickers.find(s => s.mesh === mesh);
        if (entry && !container.classList?.contains('is-print')) {
          // A memory-constrained WebKit canvas may have no 2D context.
          // Don't let that interrupt Three's texture completion callbacks.
          let cut;
          try { cut = cutVinyl(img); }
          catch (error) {
            console.warn('[room3d] Sticker canvas unavailable', error);
            window.__showRoomFallback?.();
            return;
          }
          loaded.image = cut.canvas;
          loaded.needsUpdate = true;
          entry.aspect = cut.canvas.width / cut.canvas.height;
          entry.S = S * cut.widthScale;
          entry.mesh.material.uniforms.sweepX.value = sweepXWeight(entry.aspect);
          entry._alphaCtx = cut.hit;
          rebuild(entry);
        }
      },
      undefined,
      (err) => console.error('[room3d] texture failed:', d.sticker, err)
    );
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...spot,
        map: { value: tex },
        time: stickerTimeUniform,
        sweepStart: { value: -1 },
        sweepX: { value: sweepXWeight(1) },
        focus: { value: 0 },
        appear: { value: revealed ? 1 : 0 },
        peeling: { value: 0 },
        stickerOpacity: { value: 1.0 },
      },
      vertexShader: stickerVert, fragmentShader: stickerFrag,
      transparent: true, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide
    });

    const saved = loadPos(d.id);
    const layout = saved ? saved : defaultLayout(d, i);
    const theta = layout.theta;
    const y = layout.y;

    const mesh = new THREE.Mesh(buildStickerGeometry(theta, y, S), mat);
    mesh.renderOrder = d && d.kind === 'illustration-ip' ? 2 + i : 40 + i;
    // The long Creator wordmark crosses the screen of Shopping Buddy.
    if (d.id === 'ikea-aigc') mesh.renderOrder += 1.5;
    world.add(mesh);
    stickers.push({ mesh, data: d, theta, y, S, lift: REST_LIFT,
      aspect: 1, focus: 0, focusPhase: 0, appear: revealed ? 1 : 0, baseRenderOrder: mesh.renderOrder });
  });
  stickersAdded = true;
  maybeReveal();
}

// The homepage waits for both project data and the IP manifest to be
// registered before beginning its reveal. TextureLoader then gates the reveal
// on every registered image and room texture finishing (or failing) to load.
export function finishStickerRegistration() {
  stickerDataReady = true;
  maybeReveal();
}

// Authored positions are shared by the web scene and the pole print.
function defaultLayout(d, i) {
  if (d && d.kind === 'illustration-ip') {
    const ix = (typeof d.ix === 'number') ? d.ix : Math.random();
    const iy = (typeof d.iy === 'number') ? d.iy : Math.random();
    const theta = typeof d.initialTheta === 'number'
      ? d.initialTheta
      : (ix * 2 - 1) * 1.15;
    // Keep teaser art in outer left/right lanes. Project artwork occupies the
    // narrow central band, leaving the side illustration area unobstructed.
    const y = typeof d.initialY === 'number'
      ? d.initialY
      : (iy * 2 - 1) * (CFG.viewYRange * 0.34);
    return { theta, y };
  }
  // Stagger the cut edges, keeping a little extra room for the tall
  // Shopping Buddy and AI Bot prints in the right-hand lane.
  const slots = [
    { theta:  .19, y:  4.48 },
    { theta: -.32, y:  3.50 },
    { theta:  .34, y:  2.14 },
    { theta: -.25, y:  1.19 },
    { theta:  .28, y:   .11 },
    { theta: -.31, y: -1.08 },
    { theta:  .28, y: -2.45 },
    { theta: -.28, y: -3.47 },
    { theta:  .26, y: -4.50 },
  ];
  return slots[i] || {
    theta: i % 2 ? .23 : -.24,
    y: clamp(CFG.viewYRange - .45 - i*1.02, -CFG.viewYRange, CFG.viewYRange)
  };
}

function rebuild(entry) {
  const limit = CLAMP_Y - .53 - entry.S/(2*entry.aspect);
  entry.y = clamp(entry.y, -limit, limit);
  // Hard depth boundary: no easing or stale state may place the artwork
  // inside the pole. This prevents z-fighting/occlusion stripes at contact.
  const safeLift = Math.max(REST_LIFT, entry.lift);
  const plane = entry.focus && !reducedMotion() ? focusPlane(entry) : null;
  buildStickerGeometry(entry.theta, entry.y, entry.S, safeLift, entry.aspect, entry.mesh.geometry, plane);
}

// Interpolate the printed mesh itself from an arc to a sheet. The same
// coordinates are used for hit testing, the first peel frame and the index.
function focusPlane(s) {
  const rel = shortestAngleDelta(s.theta, cameraAngle + narrowYaw);
  const face = s.theta - clamp(.92*rel,-.43,.43);
  const mid = s.theta - clamp(.13*rel,-.062,.062);
  const r = CFG.poleRadius + .46;
  const roll = -.043*Math.tanh(9*rel);
  // Constrain the flat sheet to the right edge of the viewport. Measure
  // against the actual off-axis frustum (the pole is cropped on a phone).
  const yaw = cameraAngle+narrowYaw;
  const half = .535*s.S*(Math.cos(roll)+Math.abs(Math.sin(roll))/s.aspect);
  const edge = r*Math.sin(mid-yaw) + half*Math.cos(face-yaw);
  const depth = CFG.camZDefault - r*Math.cos(mid-yaw) + half*Math.sin(face-yaw);
  const inset = clamp(edge-depth*rightSlope,0,1.13)*(1-smooth01((Math.abs(rel)-.4)/.46));
  return { x:r*Math.sin(mid)-inset*Math.cos(yaw), y:s.y+.045, z:r*Math.cos(mid)+inset*Math.sin(yaw), f:s.focus,
    cs:Math.cos(face), sn:Math.sin(face), a:1.07*Math.cos(roll), b:1.07*Math.sin(roll) };
}
function writeLift(p,i,o,x,y,z) {
  const u=x*o.a-y*o.b, v=x*o.b+y*o.a, m=1-o.f;
  p.setXYZ(i, m*p.getX(i)+o.f*(o.x+u*o.cs+z*o.sn), m*p.getY(i)+o.f*(o.y+v),
    m*p.getZ(i)+o.f*(o.z-u*o.sn+z*o.cs));
}

let lastFocusTick = 0;
function stepFocus(now) {
  const dt = clamp(now-lastFocusTick,0,52);
  lastFocusTick = now;
  const still = reducedMotion();
  for (const s of stickers) {
    if (s === peeledStickerForDetail) continue;
    const view = cameraAngle+narrowYaw;
    const rel = Math.abs(shortestAngleDelta(s.theta,view));
    const active = s===featuredSticker && s.appear>=1 && (!dragging || !dragMoved) && interactionsReady &&
      (still || now-s.focusSince>=64);
    const goal = active ? 1-smooth01((rel-.86)/.34) : 0;
    if (!goal && !s.focus) continue;
    const u = s.mesh.material.uniforms;
    if (!still && goal && !s.focus) startSweep(s,now*.001);
    // On the cropped phone layout, keep the sheet in view as the pole
    // turns out. Ease it back onto the metal along with the exit.
    const release = coverTurn?.leaving ? COVER_EXIT_MS : 215;
    s.focusPhase = still ? goal : s.focusPhase + clamp(goal-s.focusPhase,-dt/release,dt/300);
    const f = smooth01(s.focusPhase);
    if (Math.abs(s.focus-f)<1e-6 && s.focusView===view && s.frameVersion===framing && s.motionStill===still) continue;
    s.focusView = view;
    s.frameVersion = framing;
    s.motionStill = still;
    u.focus.value = s.focus = f;
    if (!dragging || dragging!==s) s.mesh.renderOrder = f>.02 ? (active ? 9900 : 9800) : s.baseRenderOrder;
    rebuild(s);
  }
}

// Short filtered grains tick with the amount of adhesive released.
let peelAudioCtx = null;
let peelNoise = null;
function ensurePeelAudio() {
  if (peelAudioCtx) {
    if (peelAudioCtx.state === 'suspended') peelAudioCtx.resume();
    return peelAudioCtx;
  }
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return null;
  peelAudioCtx = new AudioContext();
  const length = Math.floor(peelAudioCtx.sampleRate * 0.16);
  peelNoise = peelAudioCtx.createBuffer(1, length, peelAudioCtx.sampleRate);
  const data = peelNoise.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = last * 0.72 + white * 0.28;
    data[i] = last;
  }
  return peelAudioCtx;
}
function emitPeelGrain(speed, progress, release) {
  const ctx = ensurePeelAudio();
  if (!ctx || !peelNoise) return;
  const now = ctx.currentTime;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  src.buffer = peelNoise;
  src.playbackRate.value = release ? 0.64 : 0.78 + Math.random() * 0.5 + speed * 0.002;
  filter.type = 'bandpass';
  filter.frequency.value = release ? 620 : 900 + progress * 1500 + speed * 3;
  filter.Q.value = release ? 0.7 : 0.45 + progress * 0.7;
  const level = release ? 0.018 : Math.min(0.032, 0.006 + speed * 0.00012);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(level, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + (release ? 0.10 : 0.045));
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(now, Math.random() * 0.04, release ? 0.12 : 0.055);
  src.stop(now + 0.14);
}
/* ============ INTERACTION ============ */
let lastTapAt = 0;     // for double-tap detection on empty space
let rotateMoved = false;
// Keep raycasting in canvas coordinates, but let a visible preview receive
// its own clicks and swipes through the transparent part of the drawing.
function bindEvents() {
  const el = container;
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', (e) => onUp(e, true));
  el.addEventListener('lostpointercapture', (e) => {
    if (dragging || rotating) onUp(e, true);
  });
  window.addEventListener('room:cancelpointer', () => {
    // A pinch can start on a sticker, including one just picked up by
    // long-press. Discard that provisional move instead of saving it.
    if (dragging?._touch) {
      dragging.theta = downPos.theta;
      dragging.y = downPos.stickerY;
      rebuild(dragging);
      dragMoved = false;
    }
    if (rotating || dragging?._touch) onUp({}, true);
  });
  window.addEventListener('blur', () => {
    clearOutsidePreview();
    if (dragging || rotating) onUp({}, true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (dragging || rotating)) onUp({}, true);
  });
  window.addEventListener('resize', onResize);
  window.addEventListener('room:reframe', () => {
    if (container.classList?.contains('is-print')) return;
    const w = container.clientWidth, h = container.clientHeight;
    if (w && h) framePole(w, h, true);
  });
  el.addEventListener('pointerleave', () => { hoveredSticker = null; });
  // The page owns wheel navigation across the pole and the index.
}
function setPointer(e) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
}
// Sample the sticker's source image at the raycast UV. Returns null if the
// hit landed on a transparent pixel (or out of bounds) so transparent areas
// don't trigger drag / click.
function alphaAt(entry, uv) {
  const ctx = entry._alphaCtx;
  if (!ctx || uv.x < 0 || uv.x > 1 || uv.y < 0 || uv.y > 1) return 0;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const x = Math.min(w - 1, Math.max(0, Math.floor(uv.x * w)));
  const y = Math.min(h - 1, Math.max(0, Math.floor((1 - uv.y) * h)));
  try { return ctx.getImageData(x, y, 1, 1).data[3] / 255; } catch (e) { return 0; }
}
// Find the FRONT-most sticker whose silhouette covers this pointer, by
// walking ALL ray intersections (not just the first), in order of distance,
// and skipping any whose alpha at the hit UV is transparent.
function pickStickerByAlpha() {
  const hits = raycaster.intersectObjects(stickers.map(s => s.mesh), false);
  if (!hits.length) return null;
  const poleHit = raycaster.intersectObject(pole, false)[0];
  // Coplanar artwork is stacked by render order. Follow that same stacking
  // here instead of relying on sub-pixel differences between triangle chords.
  let selected = null;
  for (const hit of hits) {
    if (poleHit && hit.distance > poleHit.distance) break;
    if (!hit.object.visible || !hit.uv) continue;
    if (selected && selected.mesh.renderOrder >= hit.object.renderOrder) continue;
    const entry = stickers.find(s => s.mesh === hit.object);
    if (entry && alphaAt(entry,hit.uv) > .05) {
      entry._pickUv = hit.uv.clone();
      selected = entry;
    }
  }
  return selected;
}
function onDown(e) {
  if (!revealed || isPaused || peeledStickerForDetail || e.isPrimary === false) return;
  const held = e.pointerType === "mouse" && stableHover(e);
  clearHover();
  // Recover defensively if the browser swallowed the previous gesture's
  // ending event. A new gesture must never inherit a curled sticker state.
  if (dragging || rotating) onUp(e, true);
  // A direct gesture interrupts the previous camera movement.
  stopCameraMotion();
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  const picked = interactionsReady ? held || pickStickerByAlpha() : null;
  downPos = { x: e.clientX, y: e.clientY, theta:picked?.theta, stickerY:picked?.y };
  try { container.setPointerCapture(e.pointerId); } catch (err) {}
  const touch = e.pointerType === 'touch';
  if (picked && !touch) return beginStickerDrag(picked, false);

  // Touch scrolls across both metal and vinyl. Holding a sticker before
  // sliding it sideways deliberately picks it up for repositioning.
  const now = performance.now();
  rotateMoved = false;
  rotating = {
    candidate: picked,
    vertical: false,
    startX: e.clientX,
    startY: e.clientY,
    lastX: e.clientX,
    lastY: e.clientY,
    lastAt: now,
    velocityAngle: 0,
    velocityY: 0,
    baseRot: cameraAngle,
    baseY: viewY,
    startedAtTop: atPoleStart(),
    startedAtBottom: atLowerEdge,
    touch,
  };
}
function beginStickerDrag(picked, touch) {
  dragging = picked;
  // Initial illustration ordering is intentionally bottom-weighted, but any
  // direct drag promotes the picked sticker into the shared foreground stack.
  promoteSticker(dragging);
  dragging._touch = touch;
  dragging._targetTheta = picked.theta;
  dragging._targetY = picked.y;
  const surfaceHit = raycaster.intersectObject(pole, false)[0];
  const hitTheta = surfaceHit ? Math.atan2(surfaceHit.point.x, surfaceHit.point.z) : picked.theta;
  dragging._grabThetaOffset = shortestAngleDelta(picked.theta, hitTheta);
  dragging._grabYOffset = surfaceHit ? picked.y - surfaceHit.point.y : 0;
  dragMoved = false;
}
function onMove(e) {
  if (e.isPrimary === false) return;
  if (!interactionsReady && !rotating) return;
  // Mouse buttons reaching zero without pointerup means capture was lost.
  if ((dragging || rotating) && e.pointerType === 'mouse' && e.buttons === 0) {
    onUp(e, true);
    return;
  }
  // Each sticker owns its start time. Leaving or hovering another sticker
  // never cancels a sweep already in flight.
  if (!rotating && !dragging) {
    if (e.pointerType === 'touch' || peeledStickerForDetail || stableHover(e)) return;
    hoverX = e.clientX;
    hoverClientY = e.clientY;
    setPointer(e);
    raycaster.setFromCamera(pointer, camera);
    const picked = pickStickerByAlpha();
    container.style.cursor = picked ? 'pointer' : '';
    if (picked === hoveredSticker) return;
    hoveredSticker = picked;
    // Passing over several stickers can still trigger their independent
    // glints, without making the left column flash through every item.
    hoverY = viewY;
    hoverAngle = cameraAngle;
    hoverReadyAt = performance.now() + 75;
    if (picked && !reducedMotion()) startSweep(picked,performance.now()*.001);
    return;
  }
  if (rotating && !rotateMoved) {
    const dx = e.clientX - rotating.startX;
    const dy = e.clientY - rotating.startY;
    if (Math.hypot(dx, dy) <= (rotating.candidate ? CLICK_SLOP_PX : 5)) return;
    rotateMoved = true;
    rotating.vertical = Math.abs(dy) > Math.abs(dx) * 1.1;
    const picked = rotating.candidate;
    rotating.candidate = null;
    // Until the first deliberate movement lastAt is the pointer-down time.
    if (picked && !rotating.vertical && performance.now() - rotating.lastAt >= STICKER_HOLD_MS) {
      rotating = null;
      beginStickerDrag(picked, true);
    }
  }
  if (rotating) {
    const now = performance.now();
    const dx = e.clientX - rotating.startX;
    const dy = e.clientY - rotating.startY;
    const anglePerPx = rotating.vertical ? 0 : -orbitRate(rotating.touch);
    cameraAngle = rotating.baseRot + dx * anglePerPx;
    // Ignore vertical wobble during a horizontal swipe, including its glide.
    const gain = rotating.touch && !rotating.vertical ? 0 : unitsPerPixel();
    viewY = clamp(rotating.baseY + dy * gain, -CFG.viewYRange, CFG.viewYRange);

    // Low-pass recent pointer speed so noisy events do not create a wild
    // throw. Velocity is stored in camera units, independent of viewport size.
    const dt = Math.max(8, Math.min(50, now - rotating.lastAt));
    const instantAngleV = (e.clientX - rotating.lastX) * anglePerPx / dt;
    const instantYV = (e.clientY - rotating.lastY) * gain / dt;
    // Time-based filtering behaves consistently at 60 Hz, 120 Hz, and when
    // Windows browsers coalesce pointer events under load.
    const velocityMix = 1 - Math.exp(-dt / 42);
    rotating.velocityAngle += (instantAngleV - rotating.velocityAngle) * velocityMix;
    rotating.velocityY += (instantYV - rotating.velocityY) * velocityMix;
    rotating.lastX = e.clientX;
    rotating.lastY = e.clientY;
    rotating.lastAt = now;
    return;
  }
  const pointerTravel = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  if (pointerTravel > CLICK_SLOP_PX) dragMoved = true;
  // Keep the camera still and map the pointer directly onto the pole. The
  // original pickup offset prevents the sticker jumping under the cursor.
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(pole, false)[0];
  if (hit) {
    let hitTheta = Math.atan2(hit.point.x, hit.point.z);
    hitTheta = closestEquivalentAngle(hitTheta, dragging._targetTheta);
    dragging._targetTheta = hitTheta + dragging._grabThetaOffset;
    dragging._targetY = clamp(
      hit.point.y + dragging._grabYOffset,
      -CFG.viewYRange,
      CFG.viewYRange
    );
  }
}
let finishingPointer = false;
function onUp(e = {}, cancelled = false) {
  if (finishingPointer || e.isPrimary === false) return;
  finishingPointer = true;
  try {
  // A quick flick can be delivered as down/up with no intermediate frame.
  if (!cancelled && rotating?.touch && !rotateMoved && e.pointerType === 'touch') onMove(e);
  if (rotating) {
    const wasTap = !cancelled && !rotateMoved;
    const release = rotating;
    rotating = null;
    if (wasTap && release.candidate) {
      promoteSticker(release.candidate);
      animateStickerPeelToDetail(release.candidate);
      return;
    }
    // Consume the remaining travel first, then hand off any deliberate overscroll.
    const up = release.startY - e.clientY;
    if (!cancelled && release.vertical && release.startedAtTop && up < -52 &&
        -up > 1.4 * Math.abs(e.clientX - release.startX)) {
      window.dispatchEvent(new CustomEvent('room:intro'));
      return;
    }
    const distanceToEnd = (release.baseY + CFG.viewYRange) / unitsPerPixel();
    if (!cancelled && release.vertical && up - distanceToEnd > (release.startedAtBottom ? 26 : 46) &&
        up > 1.12 * Math.abs(e.clientX - release.startX)) {
      viewY = -CFG.viewYRange;
      baseCam();
      window.dispatchEvent(new CustomEvent('room:openindex'));
      return;
    }
    if (!cancelled && !wasTap && !reducedMotion()) {
      // Exponential freshness avoids an abrupt cutoff if pointerup arrives a
      // frame after the last pointermove.
      const freshness = Math.exp(-Math.max(0, performance.now() - release.lastAt) / 95);
      const angleThrow = clamp(
        release.velocityAngle * 1000 * INERTIA_DECAY_SECONDS * freshness,
        -MAX_ORBIT_THROW,
        MAX_ORBIT_THROW
      );
      const yThrow = clamp(
        release.velocityY * 1000 * INERTIA_DECAY_SECONDS * freshness,
        -MAX_PAN_THROW,
        MAX_PAN_THROW
      );
      const strength = Math.max(
        Math.abs(angleThrow) / MAX_ORBIT_THROW,
        Math.abs(yThrow) / MAX_PAN_THROW
      );
      if (strength > 0.025) {
        const glide = { elapsed: 0 };
        const startAngle = cameraAngle;
        const startY = viewY;
        const duration = Math.min(INERTIA_GLIDE_SECONDS, INERTIA_DECAY_SECONDS * 3);
        _inertiaAnim = gsap.to(glide, {
          elapsed: duration,
          duration,
          ease: 'none',
          overwrite: 'auto',
          onUpdate: () => {
            const decay = 1 - Math.exp(-glide.elapsed / INERTIA_DECAY_SECONDS);
            cameraAngle = startAngle + angleThrow * decay;
            viewY = clamp(startY + yThrow * decay, -CFG.viewYRange, CFG.viewYRange);
          },
          onComplete: () => { _inertiaAnim = null; }
        });
      }
    }
    // Only a deliberate desktop double-click recenters the pole.
    if (wasTap && !release.touch) {
      const now = performance.now();
      if (now - lastTapAt < 350) {
        lastTapAt = 0;
        tweenCameraAngle(0, 520);
        tweenViewY(CFG.viewYRange, 520);
      } else {
        lastTapAt = now;
      }
    }
    return;
  }
  if (!dragging) return;
  const released = dragging;
  if (dragMoved) {
    released.theta = released._targetTheta;
    released.y = released._targetY;
    rebuild(released);
    savePos(released.data.id, released.theta, released.y);
  }
  else if (!cancelled && modalApi && modalApi.open) {
    dragging = null;
    animateStickerPeelToDetail(released);
    return;
  }
  // Repositioning stays flush. Only a click peels the sheet away.
  if (dragMoved && !cancelled && !reducedMotion()) {
    startSweep(released,performance.now()*.001);
  }
  dragging = null;
  } finally {
    // Clearing state happens before releasing capture so a synchronous
    // lostpointercapture event cannot run the cleanup twice.
    try {
      if (e.pointerId != null) container.releasePointerCapture(e.pointerId);
    } catch (err) {}
    finishingPointer = false;
  }
}

// Choose the edge nearest the press, with a slight diagonal bias. Measure
// the two limits on the die cut, not on the corners of the image rectangle.
function peelAxis(entry) {
  const uv = entry._pickUv || { x: .62, y: .75 };
  const u = uv.x - .5, v = uv.y - .5;
  const a = Math.atan2((v < -.12 ? -1 : 1) * (.36 + Math.abs(v)),
                       (u < 0 ? -1 : 1) * (.24 + Math.abs(u)));
  const dx = Math.cos(a), dy = Math.sin(a);
  const ctx = entry._alphaCtx, w = ctx.canvas.width, h = ctx.canvas.height;
  const rgba = ctx.getImageData(0,0,w,h).data;
  let low = Infinity, high = -Infinity;
  for (let j=0; j<h; j++) {
    const y = dy*(.5-(j+.5)/h)*entry.S/entry.aspect;
    for (let i=0; i<w; i++) {
      if (rgba[4*(w*j+i)+3] < 40) continue;
      const d = dx*((i+.5)/w-.5)*entry.S + y;
      low = Math.min(low,d);
      high = Math.max(high,d);
    }
  }
  return { dx, dy, high, span: Math.max(.05, high-low) };
}

function smooth01(t) {
  const k = clamp(t,0,1);
  return k*k*(3-2*k);
}

// Unwind an arc in the printed sheet. Vertices before the moving crease
// keep their exact cylindrical coordinates. Beyond the arc a straight
// tangent preserves paper length, letting its unprinted back roll into view.
function curlSticker(entry, axis, t) {
  const {dx,dy,high,span} = axis;
  const mesh = entry.mesh, geo = mesh.geometry;
  const { position, uv } = geo.attributes;
  const R = CFG.poleRadius, r = R + REST_LIFT;
  const plane = entry.focus && !reducedMotion() ? focusPlane(entry) : null;
  const pull = Math.min(1, t / .55);
  const fall = Math.max(0,(t-.55)/.45);
  const cut = high - span*(.42*pull + .58*pull*pull);
  const relax = smooth01(fall*1.44);
  const radius = span*(.104 + .23*relax);
  const turn = 2.31 - 2.12*relax;
  const spin = Math.sign(dx)*(.65*fall + .21*fall*fall);
  const cs = Math.cos(spin), sn = Math.sin(spin);
  const viewHeight = 2 * (CFG.camZDefault-R) * Math.tan(camera.fov * Math.PI / 360);
  const drop = (viewHeight*.80 + entry.S/entry.aspect + Math.max(0,entry.y-camera.position.y))*fall*fall;
  const drift = -dx*span*.57*fall;
  const height = entry.S/entry.aspect;
  for (let i=0; i<uv.count; i++) {
    const x = (uv.getX(i)-.5)*entry.S, y = (uv.getY(i)-.5)*height;
    const d = Math.max(0, x*dx + y*dy - cut);
    const angle = Math.min(turn, d/radius);
    const tail = d - angle*radius;
    const along = radius*Math.sin(angle) + tail*Math.cos(angle);
    const z = radius*(1-Math.cos(angle)) + tail*Math.sin(angle) + span*.36*relax;
    const bx = x + dx*(along-d), by = y + dy*(along-d);
    const px = bx*cs - by*sn + drift, py = bx*sn + by*cs - drop;
    // Straighten from cylinder to tangent plane as the last edge lets go.
    const theta = entry.theta + px/R;
    const hn = entry.theta + (x-dx*d)/R;
    const X = r*Math.sin(theta) + z*Math.sin(hn);
    const Z = r*Math.cos(theta) + z*Math.cos(hn);
    const fx = (r+z)*Math.sin(entry.theta) + px*Math.cos(entry.theta);
    const fz = (r+z)*Math.cos(entry.theta) - px*Math.sin(entry.theta);
    position.setXYZ(i, X+(fx-X)*relax, entry.y + py, Z+(fz-Z)*relax);
    if (plane) writeLift(position, i, plane, px, py, z);
  }
  position.needsUpdate = true;
  geo.computeVertexNormals();
  mesh.material.uniforms.peeling.value = t;
  mesh.material.uniforms.stickerOpacity.value = 1 - smooth01((fall-.56)/.43);
}

function animateStickerPeelToDetail(entry) {
  peeledStickerForDetail = entry;
  featureSticker(entry);
  clearHover();
  stopCameraMotion();
  if (reducedMotion()) return openPeeledDetail(entry);
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = setTimeout(() => openPeeledDetail(entry), 1550);
  const progress = { value: 0 };
  const axis = peelAxis(entry);
  entry.mesh.frustumCulled = false;
  entry.mesh.material.depthWrite = true; // hide the print beneath its own fold
  let grain = -1, audio = false;
  try { audio = !!ensurePeelAudio(); } catch { /* muted browser */ }
  peelTween = gsap.to(progress, {
    value: 1, duration: .94, ease: 'none',
    onUpdate() {
      const t = progress.value;
      curlSticker(entry, axis, t);
      const beat = Math.min(10, Math.floor(t / .055));
      if (audio && beat !== grain) {
        grain = beat;
        try { emitPeelGrain(60 + 190*t, t/.55, beat===10); } catch { audio = false; }
      }
    },
    onComplete: () => openPeeledDetail(entry)
  });
}

function openPeeledDetail(entry) {
  if (peeledStickerForDetail !== entry || !entry.mesh.visible) return;
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = null;
  peelTween?.kill();
  peelTween = null;
  entry.mesh.visible = false;
  renderOnce();
  modalApi.open(entry.data);
}

function restorePeeledSticker() {
  const entry = peeledStickerForDetail;
  if (!entry) return;
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = null;
  peelTween?.kill();
  peelTween = null;
  peeledStickerForDetail = null;
  entry.mesh.renderOrder = entry.baseRenderOrder;
  if (foregroundSticker === entry) foregroundSticker = null;
  entry.mesh.material.depthWrite = false;
  entry.mesh.frustumCulled = true;
  const uniforms = entry.mesh.material.uniforms;
  uniforms.focus.value = entry.focusPhase = entry.focus = 0;
  uniforms.peeling.value = 0;
  uniforms.stickerOpacity.value = 1;
  uniforms.appear.value = entry.appear = reducedMotion() ? 1 : 0;
  entry._appearAt = performance.now();
  rebuild(entry);
  entry.mesh.visible = true;
}
function promoteSticker(entry) {
  if (!entry) return;
  if (foregroundSticker && foregroundSticker !== entry) {
    const previous = foregroundSticker;
    previous.mesh.renderOrder = previous.baseRenderOrder;
  }
  foregroundSticker = entry;
  entry.mesh.renderOrder = 10000;
  entry.mesh.material.depthTest = true;
}
/* ============ PROJECT NAVIGATION ============ */
// This only moves the camera. Sticker placement, peeling, reflection, sound
// and empty-space drag inertia all remain independent from navigation focus.
export function focusProject(id) {
  if (isPoleBusy()) return false;
  const target = stickers.find(s => s.data.id === id && s.data.kind !== 'illustration-ip');
  if (!target) return false;
  clearHover();
  promoteSticker(target);
  tweenCameraAngle(target.theta - narrowYaw, 560);
  tweenViewY(target.y, 560);
  return true;
}

// Pause just the camera and temporarily replace the visible project meshes
// with the same images on the index. IP artwork fades with the scenery.
export function captureIndexPose(allowedIds) {
  if (!interactionsReady || dragging || rotating || peeledStickerForDetail) return null;
  container.style.cursor = '';
  stopCameraMotion();
  pause();
  baseCam();
  camera.updateMatrixWorld();
  const frames = new Map(), hidden = [];
  const w = container.clientWidth, h = container.clientHeight;
  let nearest, bestDistance = Infinity;
  for (const entry of stickers) {
    if ((allowedIds && !allowedIds.has(entry.data.id)) || entry.data.kind === 'illustration-ip' || !entry.mesh.visible) continue;
    if (Math.abs(shortestAngleDelta(entry.theta, cameraAngle + narrowYaw)) > 1.12) continue;
    const n = STICKER_GRID;
    const project = (u,v) => {
      const p = new THREE.Vector3().fromBufferAttribute(entry.mesh.geometry.attributes.position, v*(n+1)+u).project(camera);
      return {x:(1+p.x)*w/2, y:(1-p.y)*h/2};
    };
    const center = project(n/2,n/2), left = project(0,n/2), right = project(n,n/2);
    const top = project(n/2,0), base = project(n/2,n);
    if (base.y < 0 || top.y > h || left.x > w || right.x < 0) continue;
    const distance = Math.hypot(center.x - w/2, center.y - h/2);
    if (distance < bestDistance) {
      nearest = entry.data.id;
      bestDistance = distance;
    }
    frames.set(entry.data.id, {
      ...center, width: Math.max(1,right.x-left.x), height: Math.max(1,base.y-top.y)
    });
    entry.mesh.visible = false;
    hidden.push(entry.mesh);
  }
  renderOnce();
  return { frames, nearest, restore() {
    for (const mesh of hidden) mesh.visible = true;
    renderOnce();
  }};
}
// Prevent sticker picking during reveal, but not the next scroll gesture.
export function isPoleBusy() { return !!(dragging || rotating || peeledStickerForDetail || !revealed); }

/* ============ LOOP ============ */
// Resize the drawing buffer only once; setSize + setPixelRatio clears it twice.
// CSS sizes the canvas itself. Keep the live pose, including partial scrolls.
function sizeRoomBuffer(w, h) {
  const ratio = Math.min(window.devicePixelRatio || 1, ROOM_PIXEL_RATIO_CAP);
  renderer.setDrawingBufferSize(w, h, ratio);
}
function onResize() {
  if (container.classList?.contains('is-print')) return;
  const w = container.clientWidth, h = container.clientHeight;
  if (!w || !h) return;
  clearOutsidePreview();
  framePole(w, h);
  sizeRoomBuffer(w, h);
  if (isPaused) {baseCam(); renderOnce();}
}
function renderOnce() {
  if (!renderer || !scene || !camera) return;
  renderer.render(scene, camera);
  // renderer.render has now updated the camera matrices for this frame.
  syncBeam();
}
function animate() {
  if (isPaused) return;
  renderFrame = requestAnimationFrame(animate);

  // One shared time uniform drives every laminate highlight. Pausing the
  // room also pauses the sheen; reduced-motion keeps it view-dependent only.
  const now = performance.now();
  stickerTimeUniform.value = reducedMotion() ? 0 : now * 0.001;
  stepPan(now);

  stepAppears();
  stepDragFollow();
  syncFeature(now);
  stepReframe(now);
  stepFocus(now);
  updateLight(now);
  baseCam();
  renderOnce();
}
export function pause() {
  isPaused = true;
  if (renderFrame != null) cancelAnimationFrame(renderFrame);
  renderFrame = null;
  panTarget = null;
  clearHover();
}
export function resume() {
  if (coverTurn?.leaving) {
    // A down-swipe can reverse the exit even before the pause timer fires.
    const start = performance.now();
    for (const s of stickers) {
      if (s._appearAt != null && s.appear < 1) s._appearAt += start - coverTurn.start;
    }
    coverTurn = { leaving:false, from:entranceYaw, start };
  }
  if (!isPaused) return;
  isPaused = false;
  animate();
}

/* ============ STORAGE / UTILS ============ */
function savePos(id, theta, y) {
  try { localStorage.setItem('skP12_' + id, JSON.stringify({ theta, y })); } catch (e) {}
}
function loadPos(id) {
  // Earlier layouts have different neighbours and spacing. Leave their saved positions intact.
  try { const r = localStorage.getItem('skP12_' + id); return r ? JSON.parse(r) : null; } catch (e) { return null; }
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function shortestAngleDelta(target, start) {
  let delta = target - start;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}
function closestEquivalentAngle(angle, reference) {
  return reference + shortestAngleDelta(angle, reference);
}
function stepDragFollow() {
  if (!dragging || dragging._targetTheta == null) return;
  const follow = dragging._touch ? 0.34 : 0.24;
  const dTheta = shortestAngleDelta(dragging._targetTheta, dragging.theta);
  const dY = dragging._targetY - dragging.y;
  if (Math.abs(dTheta) < .0002 && Math.abs(dY) < .002) return;
  dragging.theta += dTheta * follow;
  dragging.y += dY * follow;
  rebuild(dragging);
}

/* ============ INTRO REVEAL ============ */
function maybeReveal() {
  if (readySent || mgrBusy || !stickersAdded || !stickerDataReady || !scene) return;
  readySent = true;
  // Warm the shaders and upload the finished sticker textures just once.
  if (!revealed && !container.classList?.contains('is-print')) {
    try { renderOnce(); }
    catch (error) {
      console.warn('[room3d] Could not prepare the 3D view', error);
      window.__showRoomFallback?.();
      return;
    }
  }
  if (onReadyCb) onReadyCb();
  else playReveal();
}

export function playReveal(instant=false) {
  if (revealed && (!instant || interactionsReady)) { resume(); return; }
  revealed = true;
  coverTurn = null;
  instant = instant || reducedMotion();
  interactionsReady = instant;
  entranceAt = instant ? null : performance.now();
  entranceYaw = instant ? 0 : -.68;
  const order = [...stickers].sort((a,b)=>b.y-a.y);
  order.forEach((s,i) => {
    s._appearAt = instant ? null : entranceAt + 320 + i*76;
    s.mesh.material.uniforms.appear.value = s.appear = instant ? 1 : 0;
  });
  resume();
}

// Turn only the camera offset, so returning to the room preserves both
// the user's orbit and their exact reading position on the pole.
export function playCoverExit() {
  if (!revealed || isPaused || reducedMotion() || peeledStickerForDetail ||
      !window.matchMedia('(max-width:720px), (pointer:coarse)').matches) return;
  stopCameraMotion();
  entranceAt = null;
  interactionsReady = false;
  coverTurn = { leaving:true, from:entranceYaw, start:performance.now() };
}

function stepAppears() {
  if (!revealed) return;
  const now = performance.now();
  if (coverTurn) {
    const {leaving, from, start} = coverTurn;
    const target = leaving ? Math.min(from, -.45) : 0;
    const t = reducedMotion() ? 1 : smooth01((now-start) / (leaving ? COVER_EXIT_MS : 460));
    entranceYaw = from + (target-from)*t;
    if (leaving) return;
    if (t >= 1) { coverTurn=null; interactionsReady=true; }
  }
  if (entranceAt !== null) {
    const elapsed = now - entranceAt;
    entranceYaw = -.68 * (1-smooth01(elapsed/1090));
    if (elapsed>=1200) { interactionsReady=true; entranceAt=null; entranceYaw=0; }
  }
  for (const s of stickers) {
    if (s._appearAt == null || s.appear >= 1) continue;
    s.mesh.material.uniforms.appear.value = s.appear = clamp((now - s._appearAt) / 340, 0, 1);
    if (s.appear>=1) s._appearAt=null;
  }
}
