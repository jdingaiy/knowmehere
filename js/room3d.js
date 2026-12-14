/**
 * room3d.js — central cylinder ("utility pole" placeholder) with stickers
 * that wrap onto its curved surface.
 *
 * White background, one upright cylinder centred in the scene, no lighting.
 * Stickers are subdivided meshes whose vertices are projected onto the
 * cylinder so the sticker really hugs the curve. Drag uses raycasting
 * against the cylinder; the hit point gives (theta, y) and the sticker
 * follows the cursor along the surface.
 *
 * Replace later with a real model by overriding `getPoleSurface()` to
 * return your model's (theta, y) -> world position/normal mapping.
 */
import * as THREE from './three.module.js';
import {
  stickerForgeModule, stickerOptions, stickerForgeMotion, runStickerForgePeelAndFall,
  beginStickerForgeClickSound, finishStickerForgeClickSound
} from './sticker-peel.js?v=20261214-quiet';

const gsap = window.gsap;
const reducedMotion = () => window.__motionReduced?.() ?? false;
const stickerTimeUniform = { value: 0 };
const SWEEP_SECONDS = 0.32;
const SWEEP_SLOPE = Math.tan(23 * Math.PI / 180);
// Convert a 23° screen-space tilt to normalized sticker coordinates. The
// weights sum to one, keeping both corners in the sweep on any aspect ratio.
function sweepXWeight(aspect) {
  return aspect >= 1 ? aspect / (aspect + SWEEP_SLOPE)
                     : aspect * SWEEP_SLOPE / (1 + aspect * SWEEP_SLOPE);
}
let hoveredSticker = null;

const CFG = {
  poleRadius: 4.2,
  poleHeight: 44,        // tall — extends well past the viewport top/bottom
                         // even on narrow mobile screens (where the camera
                         // gets pulled back and the visible world half-height
                         // grows past the desktop value)
  poleSegments: 96,      // smooth silhouette
  stickerStripWidth: 1.9, // arc-length size of stickers (unit world)
  whiteKey: 0.9,
  whiteFeather: 0.06,
  viewYRange: 8,         // vertical pan clamp — wide enough to reach stickers
                         // spread around the full circle / pole height
  sidePadPx: 80,         // screen-px padding from pole edge to viewport edge
  camZDefault: 14,       // baseline camera distance for wide screens
};
// Keep high-DPI desktop rendering crisp without paying for a full 2x backing
// buffer across the entire tall 3D scene.
const ROOM_PIXEL_RATIO_CAP = 1.5;

let scene, camera, renderer, raycaster, pointer;
let pole, world, poleLightMap = null;
let rotating = null;   // pointer samples + velocity during a drag-the-pole gesture
let viewY = 0;         // vertical pan offset (scroll / swipe)
let cameraAngle = 0;   // camera orbit angle around the Y axis (radians)
// Give the pole visual weight: a full-width mouse drag turns only 0.62 of a
// revolution. Touch stays slightly more responsive, and release velocity is
// projected into a short, velocity-led glide instead of stopping abruptly.
const ORBIT_TURNS_PER_VIEW = 0.62;
const ORBIT_TOUCH_TURNS_PER_VIEW = 0.72;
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

// At the pole's front surface, one CSS pixel of scroll moves the artwork
// by one CSS pixel. This also accounts for the camera pulling back on phones.
function unitsPerPixel() {
  const depth = Math.hypot(camera.position.x, camera.position.z) - CFG.poleRadius;
  return 2 * depth * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, container.clientHeight);
}
function stopCameraMotion() {
  killCameraInertia();
  _rotAnim?.kill(); _rotAnim = null;
  _yAnim?.kill(); _yAnim = null;
}
export function panPole(pixels) {
  if (isPoleBusy() || isPaused || !Number.isFinite(pixels) || !pixels) return;
  // Discard any unfinished travel on reversal, including an explicit
  // navigation tween. Never quantize the delta to a project or an angle.
  if (panTarget === null || (panTarget - viewY) * pixels > 0) {
    stopCameraMotion();
    panTarget = viewY;
    panTime = performance.now();
  }
  panTarget = clamp(panTarget - pixels * unitsPerPixel(), -CFG.viewYRange, CFG.viewYRange);
  if (reducedMotion()) {
    viewY = panTarget;
    panTarget = null;
  }
}
function stepPan(now) {
  if (panTarget === null) return;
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
let isPaused = false;
const CLICK_SLOP_PX = 10;
const DRAG_LIFT = 0.22;    // detached height after a deliberate peel
const REST_LIFT = 0.025;   // depth-safe resting gap above the pole surface
let container, modalApi, peeledStickerForDetail = null;
let stickerForge = null, stickerForgeHost = null, stickerForgeTarget = null;
let stickerForgeFallOffset = null;
let stickerForgeEntry = null, stickerForgeTimeline = null, stickerForgeGeneration = 0;
let stickerForgeDisplay = null;
let loaderStickerForge = null;
let loaderStickerForgeTimeline = null;
let loaderStickerForgePromise = null;
const stickerForgeImageCache = new Map();
let peelDetailOpenTimer = null;

/* ---------- loading manager + reveal (intro animation) state ---------- */
let onProgressCb = null, onReadyCb = null;
let mgrBusy = false, stickersAdded = false, stickerDataReady = false, revealed = false;
// The canvas is intentionally inert through resource loading and the intro
// reveal. On a first visit, early pointer events can otherwise combine an
// unfinished camera orbit with a click-to-peel gesture.
let interactionsReady = false;
let _revealPose = null;
const loadMgr = new THREE.LoadingManager();
loadMgr.onStart = () => { mgrBusy = true; };
loadMgr.onLoad  = () => { mgrBusy = false; maybeReveal(); };
loadMgr.onProgress = (url, loaded, total) => { if (onProgressCb) onProgressCb(loaded, total); };
const texLoader = new THREE.TextureLoader(loadMgr);

/* ---------- pole: real PBR-ish material with a fixed light ---------- */
const POLE_TEX = 'assets/texture/gravel_embedded_concrete_2k.blend/textures/gravel_embedded_concrete_diff_2k.jpg';
const POLE_NOR = 'assets/texture/gravel_embedded_concrete_2k.blend/textures/gravel_embedded_concrete_nor_2k.jpg';
const POLE_ROUGH = 'assets/texture/gravel_embedded_concrete_2k.blend/textures/gravel_embedded_concrete_rough_2k.jpg';
const POLE_LIGHT = 'assets/texture/dappled_light.jpg';

const poleMat = new THREE.MeshStandardMaterial({
  color: 0xb8b3ad,
  map: null,
  normalMap: null,
  normalScale: new THREE.Vector2(1.2, 1.2), // slightly stronger bumpiness for realistic gravel texture
  roughnessMap: null,
  roughness: 0.95,
  metalness: 0.0,
});

// Custom Gobo project map parameters stored in userData
poleMat.userData.goboRepeat = { value: new THREE.Vector2(1.0, 1.0) }; // smaller sunlight spots wrapping seamlessly (integer horizontally)
poleMat.userData.goboOffset = { value: new THREE.Vector2(0, 0) };
poleMat.userData.goboTime = { value: 0 };
poleMat.userData.goboMap = { value: null };
poleMat.userData.goboIntensity = { value: 1.7 }; // Keep the forest light balanced without an intro tween.

poleMat.onBeforeCompile = (shader) => {
  shader.uniforms.goboRepeat = poleMat.userData.goboRepeat;
  shader.uniforms.goboOffset = poleMat.userData.goboOffset;
  shader.uniforms.goboTime = poleMat.userData.goboTime;
  shader.uniforms.goboMap = poleMat.userData.goboMap;
  shader.uniforms.goboIntensity = poleMat.userData.goboIntensity;
  
  // Inject custom varying into vertex shader
  shader.vertexShader = `
    varying vec3 vCustomWorldPosition;
  ` + shader.vertexShader;
  
  // Assign custom varying in vertex shader (explicitly calculate worldPosition to bypass Three.js defines)
  shader.vertexShader = shader.vertexShader.replace(
    '#include <worldpos_vertex>',
    `#include <worldpos_vertex>
    vCustomWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;`
  );
  
  // Inject custom uniforms and varying into fragment shader
  shader.fragmentShader = `
    uniform vec2 goboRepeat;
    uniform vec2 goboOffset;
    uniform float goboTime;
    uniform sampler2D goboMap;
    uniform float goboIntensity;
    varying vec3 vCustomWorldPosition;
  ` + shader.fragmentShader;
  
  // Inject custom projected lightMap multiplication at the end with directional masking
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `#include <opaque_fragment>
    // Project lightMap onto the cylinder seamlessly
    float theta = atan(vCustomWorldPosition.x, vCustomWorldPosition.z);
    float u_cyl = theta / (2.0 * 3.14159265) + 0.5;
    float v_cyl = (vCustomWorldPosition.y / 44.0) + 0.5;
    vec2 goboUv = vec2(u_cyl, v_cyl) * goboRepeat + goboOffset;
    vec4 goboVal = texture2D(goboMap, goboUv); // sample from custom goboMap uniform
    
    vec3 goboN = normalize(vec3(vCustomWorldPosition.x, 0.0, vCustomWorldPosition.z));
    vec3 goboL = vec3(0.0, 0.0, 1.0); // straight front: front half lit, back half shadow
    float NdotL = dot(goboN, goboL);
    // Front half: full gobo. Smooth fade over a very wide band. Back: zero.
    float goboMask = smoothstep(-0.4, 0.8, NdotL);

    float currentIntensity = goboIntensity;
    vec3 sunColor = vec3(1.0, 0.88, 0.70);
    float goboLight = smoothstep(0.20, 0.85, goboVal.r);

    // Only add gobo spots on the front face - Three.js PBR handles all shadow/lighting naturally
    gl_FragColor.rgb += (currentIntensity - 1.0) * goboLight * (1.0 - gl_FragColor.rgb) * sunColor * goboMask;
    `
  );
};

function configurePoleMap(tex) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.repeat.set(7, 11);
  // Disable mipmaps on all pole textures - prevents UV seam artifacts at geometry UV boundary
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
}

// Load Diffuse Map
texLoader.load(POLE_TEX, (loaded) => {
  loaded.colorSpace = THREE.SRGBColorSpace;
  configurePoleMap(loaded);
  poleMat.map = loaded;
  poleMat.color.set(0xffffff);
  poleMat.needsUpdate = true;
  renderOnce();
}, undefined, (err) => console.error('[room3d] diffuse failed:', err));

// Load Normal Map (Generated from diffuse for micro-bump 3D depth)
texLoader.load(POLE_NOR, (loaded) => {
  configurePoleMap(loaded);
  poleMat.normalMap = loaded;
  poleMat.needsUpdate = true;
  renderOnce();
}, undefined, (err) => console.error('[room3d] normal failed:', err));

// Load Roughness Map
texLoader.load(POLE_ROUGH, (loaded) => {
  configurePoleMap(loaded);
  poleMat.roughnessMap = loaded;
  poleMat.needsUpdate = true;
  renderOnce();
}, undefined, (err) => console.error('[room3d] roughness failed:', err));

// Load Dappled Light Map (Forest leaf shadows and sunlight spots)
texLoader.load(POLE_LIGHT, (loaded) => {
  loaded.wrapS = THREE.RepeatWrapping;
  loaded.wrapT = THREE.RepeatWrapping;
  loaded.generateMipmaps = false; // disable mipmaps to completely eliminate the WebGL mipmap derivative seam at the wrapping boundary!
  loaded.minFilter = THREE.LinearFilter;
  
  // Assign to custom goboMap uniform instead of native lightMap property
  // This prevents Three.js from defining USE_LIGHTMAP and automatically blending the texture into ambient lighting
  poleMat.userData.goboMap.value = loaded;
  poleLightMap = loaded;
  
  // Assign to any stickers that have already loaded
  stickers.forEach(s => {
    if (s.mesh.material.uniforms && s.mesh.material.uniforms.lightMap) {
      s.mesh.material.uniforms.lightMap.value = loaded;
    }
  });

  poleMat.needsUpdate = true;
  renderOnce();
}, undefined, (err) => console.error('[room3d] gobo failed:', err));

/* ---------- sticker shader: white-key + dilated white die-cut border ---------- */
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
// Sticker shader.
//   - PNG content output as-is (no tint, no gamma, no fill).
//   - Outline thickness is in SCREEN PIXELS (via dFdx/dFdy), independent of
//     texture resolution. ~3px target.
//   - Outline color biased lighter on top so it reads as a faint highlight
//     from above (the "reflection" hint requested).
const stickerFrag = `
  precision highp float;
  uniform sampler2D map;
  uniform sampler2D lightMap;
  uniform vec2 lightMapRepeat;
  uniform vec2 lightMapOffset;
  uniform float lightMapIntensity;
  uniform float time;
  uniform float appear;
  uniform float reflectStrength;
  uniform float stickerOpacity;
  uniform float sweepStart;
  uniform float sweepX;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main(){
    // 入场 pop：UV 从贴纸中心向外展开，配合 alpha 淡入
    float sc = mix(0.55, 1.0, min(appear, 1.0));
    vec2 uv = (vUv - 0.5) / sc + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
    vec4 c = texture2D(map, uv);
    if (c.a < 0.005) discard;

    // Cylindrical projection for seamless lightMap alignment with the pole
    float theta = atan(vWorldPos.x, vWorldPos.z);
    float u_cyl = theta / (2.0 * 3.14159265) + 0.5;
    float v_cyl = (vWorldPos.y / 44.0) + 0.5;

    vec2 lightUv = vec2(u_cyl, v_cyl) * lightMapRepeat + lightMapOffset;
    vec4 lightVal = texture2D(lightMap, lightUv);

    vec3 sN = normalize(vec3(vWorldPos.x, 0.0, vWorldPos.z));
    vec3 sL = vec3(0.0, 0.0, 1.0); // same front direction as pole
    float sNdotL = dot(sN, sL);
    // Smooth fade matching the pole
    float goboMask = smoothstep(-0.4, 0.8, sNdotL);

    vec3 sunColor = vec3(1.0, 0.88, 0.70);
    float lightIntensity = smoothstep(0.20, 0.85, lightVal.r);
    float currentIntensity = lightMapIntensity;

    // Only add gobo spots on front face - nothing else changed
    c.rgb += (currentIntensity - 1.0) * lightIntensity * (1.0 - c.rgb) * sunColor * goboMask;

    c.a *= smoothstep(0.0, 0.35, appear) * stickerOpacity;
    // Satin laminate reflection: a broad view-dependent band plus a small
    // directional highlight. The artwork remains legible instead of being
    // uniformly washed out, and the sheen travels as the camera/pole moves.
    if (gl_FrontFacing) {
      vec3 N = normalize(vWorldNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(vec3(-0.35, 0.72, 0.60));
      vec3 H = normalize(V + L);
      float specular = pow(max(dot(N, H), 0.0), 28.0);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      float viewShift = dot(V, normalize(vec3(0.74, 0.06, 0.67))) * 0.30;
      float idleShift = time * 0.035;
      float bandPos = fract(uv.x * 0.74 + uv.y * 0.26 + viewShift + idleShift);
      float filmBand = exp(-pow((bandPos - 0.5) / 0.115, 2.0));
      float fineGlint = exp(-pow((bandPos - 0.52) / 0.035, 2.0));
      float sheen = clamp(specular * 0.90 + filmBand * 0.58 + fineGlint * 0.18 + fresnel * 0.22, 0.0, 0.92);
      vec3 filmColor = mix(vec3(1.0, 0.975, 0.93), vec3(0.86, 0.94, 1.0), 0.42 + 0.18 * sin(time * 0.35));
      c.rgb = mix(c.rgb, filmColor, sheen * reflectStrength);
      // Match Sticker Forge's iridescent entrance sweep on the existing
      // curved sheet, without its scale spring or a second rendering layer.
      float sweep = (time - sweepStart) / ${SWEEP_SECONDS.toFixed(3)};
      if (sweep >= 0.0 && sweep < 1.0) {
        float coord = mix(1.0 - uv.y, uv.x, sweepX);
        float offset = coord - mix(-0.3, 1.3, sweep);
        float core = 1.0 - smoothstep(0.0, 0.04, abs(offset));
        float halo = 1.0 - smoothstep(0.04, 0.30, abs(offset));
        vec3 tint = 0.58 + 0.42 * cos(6.2831853 *
          (offset * 3.6 + sweep * 1.7 + vec3(0.0, 0.33, 0.67)));
        vec3 base = pow(max(c.rgb, vec3(0.0)), vec3(2.2));
        vec3 lit = mix(base, tint * 1.18, halo * 0.46) + tint * (core * 0.62 + halo * 0.16);
        c.rgb = pow(lit, vec3(1.0 / 2.2));
      }
    }
    // Curled triangles reveal a warm, subtly fibrous paper back.
    if (!gl_FrontFacing) {
      float fibre = 0.018 * sin(vUv.x * 210.0 + vUv.y * 97.0);
      c.rgb = vec3(0.91 + fibre, 0.895 + fibre, 0.86 + fibre);
    }
    gl_FragColor = c;
  }
`;

const shadowFrag = `
  precision highp float;
  uniform sampler2D map;
  uniform float strength;
  uniform float blurPx;
  uniform float appear;
  varying vec2 vUv;

  float rand(vec2 co){
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main(){
    float sum = 0.0;
    float wTot = 0.0;
    
    // Discrete steps can cause banding lines if aligned.
    // Jittering the step size and angle per-pixel completely dissolves these lines.
    vec2 stepSize = vec2(0.0020 * blurPx);
    
    float noise = rand(gl_FragCoord.xy);
    float angle = noise * 6.2831853;
    float s = sin(angle);
    float c = cos(angle);
    mat2 rot = mat2(c, -s, s, c);

    for(int x=-3; x<=3; x++){
      for(int y=-3; y<=3; y++){
        float r = sqrt(float(x*x + y*y));
        if (r > 3.2) continue; // keep the kernel circular
        
        float w = exp(-r * r * 0.40);
        vec2 off = rot * (vec2(float(x), float(y)) * stepSize);
        vec2 uv = vUv + off;
        
        float a = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? 0.0 : texture2D(map, uv).a;
        sum  += a * w;
        wTot += w;
      }
    }
    float a = sum / wTot;
    if (a < 0.01) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, strength * a * smoothstep(0.0, 0.5, appear));
  }
`;

let webglRecoveryTimer = null;
/* ============ INIT ============ */
export function initRoom(opts) {
  container = opts.container;
  feather = container.querySelector('.pole-feather');
  featherProgress = 0;
  modalApi  = opts.modalApi;
  onProgressCb = opts.onProgress || null;
  onReadyCb    = opts.onReady    || null;
  scene = new THREE.Scene();

  // High-contrast directional and ambient light rig (lower ambient, stronger key)
  scene.add(new THREE.AmbientLight(0xe8ece8, 0.15));
  const key = new THREE.DirectionalLight(0xfff8eb, 1.25);
  key.position.set(6, 10, 8);   // top-front-right of the pole
  scene.add(key);

  const w = container.clientWidth, h = container.clientHeight;
  camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 200);
  baseCam();

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ROOM_PIXEL_RATIO_CAP));
  renderer.setSize(w, h);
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

  setupEnvironment();

  buildPole();
  // (per-sticker shadows are created in addStickers)

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();

  bindEvents();
  window.addEventListener('room:detailclosed', restorePeeledSticker);
  // Render immediately; texture callbacks replace the temporary materials as
  // assets arrive, so a failed/slow asset can never trap the page behind a loader.
  isPaused = false;
  animate();
}

function setupEnvironment() {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();

  // Blur the background slightly to create a premium depth-of-field bokeh effect
  scene.backgroundBlurriness = 0.08;

  texLoader.load('assets/texture/forest_pan.jpg', (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.SRGBColorSpace;

    scene.background = texture;

    const envMap = pmremGenerator.fromEquirectangular(texture).texture;
    scene.environment = envMap;

    pmremGenerator.dispose();
    renderOnce();
  }, undefined, (err) => console.error('[room3d] panorama load failed:', err));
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
function baseCam() {
  const w = Math.max(1, container.clientWidth);
  const halfTan = Math.tan(camera.fov * Math.PI / 360);
  // On tall phones, relax the side padding before sacrificing the last
  // projects to an early vertical clamp.
  const width = Math.max(1, w - 2 * CFG.sidePadPx);
  const fit = CFG.poleRadius * w / (width * halfTan * camera.aspect);
  const farthest = (CFG.poleHeight / 2 - CFG.viewYRange - .5) / halfTan;
  const dist = clamp(fit, CFG.camZDefault, farthest);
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
  // Orbit the camera around the Y axis. The pole + all stickers stay still
  // in world space; only the camera moves. Looking at the cylinder centre
  // at the same height puts that point dead-centre on screen.
  camera.position.set(
    Math.sin(cameraAngle) * dist,
    viewY,
    Math.cos(cameraAngle) * dist
  );
  camera.lookAt(0, viewY, 0);
}

/* ============ POLE ============ */
function buildPole() {
  world = new THREE.Group();
  world.name = 'world';
  scene.add(world);

  const g = new THREE.CylinderGeometry(
    CFG.poleRadius, CFG.poleRadius,
    CFG.poleHeight, CFG.poleSegments, 1, true
  );
  g.setAttribute('uv2', new THREE.BufferAttribute(g.attributes.uv.array, 2));
  pole = new THREE.Mesh(g, poleMat);
  pole.name = 'pole';
  // Rotate 180° so Three.js UV seam (default: front, z=+r) moves to the back (z=−r),
  // co-located with the atan gobo seam — front face is completely clean.
  pole.rotation.y = Math.PI;
  world.add(pole);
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
function buildStickerGeometry(thetaC, yC, S, lift, aspect, marginIn, _peelEntry, targetGeometry) {
  const N = STICKER_GRID;
  const ar = (typeof aspect === 'number' && aspect > 0) ? aspect : 1;
  // Geometry is grown by `m` on each side; UVs are remapped so the texture's
  // [0,1] maps to the inner region. The margin area (UV outside [0,1]) is
  // where the outline + soft shadow can spill past the texture extent.
  const m  = (typeof marginIn === 'number') ? marginIn : 0.08;
  const sw = S       * (1 + 2 * m);
  const sh = (S / ar) * (1 + 2 * m);
  const pos = targetGeometry?.attributes.position.array || new Float32Array((N+1)*(N+1)*3);
  const uvs = targetGeometry?.attributes.uv.array || new Float32Array((N+1)*(N+1)*2);
  let p = 0, q = 0;
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const fx = i / N, fy = j / N;
      const localX = (fx - 0.5) * sw;
      const localY = (0.5 - fy) * sh;
      const theta = thetaC + localX / CFG.poleRadius;
      const y = yC + localY;
      getPoleSurface(theta, y, _surf, lift);
      pos[p++] = _surf.pos.x; pos[p++] = _surf.pos.y; pos[p++] = _surf.pos.z;
      const u = fx       * (1 + 2 * m) - m;
      const v = (1 - fy) * (1 + 2 * m) - m;
      uvs[q++] = u; uvs[q++] = v;
    }
  }
  const g = targetGeometry || new THREE.BufferGeometry();
  if (!targetGeometry) {
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(STICKER_GRID_INDEX_ATTRIBUTE);
  } else {
    g.attributes.position.needsUpdate = true;
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/* ============ STICKERS ============ */

export function addStickers(list) {
  if (!Array.isArray(list) || !list.length) {
    console.error('[room3d] STICKERS_DATA missing/empty:', list);
    return;
  }
  const isPhone = (container.clientWidth || window.innerWidth) < 720;
  // Keep the two families visually close without letting extreme image ratios
  // create oversized banners. The value is the target maximum world dimension.
  // Scale from the current visual baseline: projects are enlarged to 1.2x,
  // while illustration stickers are reduced to 0.7x.  These are maximum
  // world dimensions (not raw quad widths), so portrait and landscape PNGs
  // remain optically balanced.
  const projectMax = isPhone ? 4.44 : 3.66;
  const illustrationMax = isPhone ? 2.1 : 1.75;

  list.forEach((d, i) => {
    const S = projectMax;

    const tex = texLoader.load(
      d.sticker,
      (loaded) => {
        const img = loaded.image;
        const entry = stickers.find(s => s.mesh === mesh);
        if (entry) {
          // 1. Determine if the loaded image has transparency
          const maxRayDim = 256;
          const scale = Math.min(1, maxRayDim / Math.max(img.width, img.height));
          const cw = Math.max(1, Math.round(img.width * scale));
          const ch = Math.max(1, Math.round(img.height * scale));
          
          const checkCv = document.createElement('canvas');
          checkCv.width = cw; checkCv.height = ch;
          const checkCtx = checkCv.getContext('2d');
          checkCtx.drawImage(img, 0, 0, cw, ch);
          
          const imgData = checkCtx.getImageData(0, 0, cw, ch).data;
          let hasTransparency = false;
          for (let idx = 3; idx < imgData.length; idx += 4) {
            if (imgData[idx] < 250) {
              hasTransparency = true;
              break;
            }
          }
          
          // 2. Calculate border width B in texture pixels and padding P
          // S is the size of the sticker quad. To unify the visual border width
          // on screen, we scale B inversely with the larger 3D mesh dimension so it remains constant in world space.
          const maxDim = Math.max(img.width, img.height);
          const aspect = img.width / img.height;
          const maxMeshDim = S * Math.max(1, 1 / aspect);
          const W_world = 0.065; // unified border width in world units (adjust to change thickness)
          const B = 0; // source artwork already carries its own edge treatment
          const P = 0;
          
          // 3. Create the pre-processed canvas
          const canvas = document.createElement('canvas');
          canvas.width = img.width + 2 * B + 2 * P;
          canvas.height = img.height + 2 * B + 2 * P;
          const ctx = canvas.getContext('2d');
          
          const drawOffset = B + P;
          
          if (hasTransparency) {
            // Keep the supplied PNG silhouette without generating a white contour.
            ctx.drawImage(img, drawOffset, drawOffset);
          } else {
            // Rectangular rounded card (screenshots)
            const r = (d.ipName === 'ciji') ? Math.round(maxDim * 0.08) : Math.round(maxDim * 0.05);
            const w = img.width;
            const h = img.height;
            
            ctx.drawImage(img, drawOffset, drawOffset);
          }
          
          // 4. Update texture source to canvas
          loaded.image = canvas;
          loaded.needsUpdate = true;
          
          // Update entry properties
          entry.aspect = canvas.width / canvas.height;
          entry.mesh.material.uniforms.sweepX.value = sweepXWeight(entry.aspect);
          const maxDimension = d && d.kind === 'illustration-ip'
            ? illustrationMax
            : projectMax;
          entry.S = maxDimension * Math.min(1, entry.aspect);
          
          // 5. Store alpha context for raycasting
          const rayCv = document.createElement('canvas');
          rayCv.width = cw; rayCv.height = ch;
          const rayCtx = rayCv.getContext('2d', { willReadFrequently: true });
          rayCtx.drawImage(canvas, 0, 0, cw, ch);
          entry._alphaCtx = rayCtx;
          
          rebuild(entry);
          if (entry.flat) {
            entry.flat.geometry.dispose();
            entry.flat.geometry = buildFlatGeometry(entry.S, entry.aspect, 0.08);
          }
        }
        renderOnce();
      },
      undefined,
      (err) => console.error('[room3d] texture failed:', d.sticker, err)
    );
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 16;

    const cornerR = (d && d.ipName === 'ciji') ? 0.08 : 0.06;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex },
        lightMap: { value: poleLightMap },
        lightMapRepeat: { value: new THREE.Vector2(1.0, 1.0) },
        lightMapOffset: { value: new THREE.Vector2(0, 0) },
        lightMapIntensity: { value: 1.45 },
        time: stickerTimeUniform,
        sweepStart: { value: -1 },
        sweepX: { value: sweepXWeight(1) },
        appear: { value: revealed ? 1 : 0 },
        reflectStrength: { value: 0.72 },
        stickerOpacity: { value: 1.0 },
      },
      vertexShader: stickerVert, fragmentShader: stickerFrag,
      transparent: true, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide
    });

    const shMat = new THREE.ShaderMaterial({
      uniforms: {
        map:      { value: tex },
        strength: { value: 0.22 },
        blurPx:   { value: isPhone ? 8.0 : 15.0 },
        appear:   { value: revealed ? 1 : 0 }
      },
      vertexShader: stickerVert, fragmentShader: shadowFrag,
      transparent: true, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide,
      extensions: { derivatives: true }
    });
    const shMesh = new THREE.Mesh(new THREE.BufferGeometry(), shMat);
    shMesh.renderOrder = 1;
    world.add(shMesh);

    const saved = loadPos(d.id);
    const layout = saved ? saved : defaultLayout(d, i);
    const theta = layout.theta;
    const y = layout.y;

    const mesh = new THREE.Mesh(buildStickerGeometry(theta, y, S), mat);
    mesh.renderOrder = d && d.kind === 'illustration-ip' ? 2 + i : 40 + i;
    world.add(mesh);
    const flat = new THREE.Mesh(buildFlatGeometry(S, 1, 0.08), mat);
    flat.visible = false;
    flat.renderOrder = 1000;
    world.add(flat);
    stickers.push({ mesh, flat, shMesh, data: d, theta, y, S, lift: REST_LIFT, peel: 0, peelTension: 0, peelEdge: null, detached: false, aspect: 1, appear: revealed ? 1 : 0, baseRenderOrder: mesh.renderOrder });
  });
  // Aim the camera at whichever side of the pole has the most stickers, so
  // the first paint never lands on an empty back. During the intro the camera
  // starts slightly rotated away / lower and tweens to this pose on reveal.
  const best = !revealed && densestPose();
  if (best) {
    // Keep the existing camera-selection behavior; only sticker start
    // coordinates are authored in defaultLayout below. Start visibly away
    // from the final composition so the intro orbit has a real, smooth arc.
    _revealPose = { angle: best.angle, y: best.y };
    cameraAngle = _revealPose.angle - 0.58;
    viewY = clamp(_revealPose.y + 1.15, -CFG.viewYRange, CFG.viewYRange);
  }
  renderOnce();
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

// Find the camera angle whose ±90° front-arc covers the most stickers, and
// the average y of those stickers (so the camera also pans to their vertical
// centre, not just their azimuth). Used for first-paint orientation and for
// the double-tap "find stickers" gesture. Returns null when there are no
// stickers yet.
function densestPose() {
  if (!stickers.length) return null;
  const STEPS = 72, HALF = Math.PI / 2;
  let bestAngle = 0, bestScore = -1, bestY = 0;
  for (let k = 0; k < STEPS; k++) {
    const a = (k / STEPS) * 2 * Math.PI - Math.PI;
    let score = 0, ySum = 0;
    for (const s of stickers) {
      let d2 = s.theta - a;
      while (d2 >  Math.PI) d2 -= 2 * Math.PI;
      while (d2 < -Math.PI) d2 += 2 * Math.PI;
      if (Math.abs(d2) <= HALF) {
        const isIllustration = s.data && s.data.kind === 'illustration-ip';
        const weight = isIllustration ? 0.35 : 1;
        score += weight;
        ySum += s.y * weight;
      }
    }
    // When several angles expose the same number of projects, prefer the
    // central pose. This keeps the opening shot centered instead of drifting
    // toward an edge of the pole because the scan started at -PI.
    if (score > bestScore || (Math.abs(score - bestScore) < 0.001 && Math.abs(a) < Math.abs(bestAngle))) {
      bestScore = score;
      bestAngle = a;
      bestY = score > 0 ? ySum / score : 0;
    }
  }
  return { angle: bestAngle, y: bestY };
}

// Default placement.
//   IP stickers — scattered across the full circle (including the back of the
//     pole) and a centred vertical band so they cluster around eye-level
//     instead of being thrown the full pan range; seeded by per-sticker
//     randoms baked into the manifest entries so positions stay stable
//     between renders.
//   Project stickers — a wider front-half arc + staggered heights so they
//     read as a loose grid rather than a tight column.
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
  // Project stickers are placed in a compact vertical band near the front
  // center, with alternating small offsets around the screenshot axis.
  // Their geometry and pointer-driven drag behavior remain unchanged.
  const authoredPositions = {
    'shenghuoyin': { theta: -0.25, y: 7.4 },
    'tashi': { theta: 0.12, y: 5.4 },
    'zhihu-circle-ai': { theta: -0.08, y: 3.5 },
    'gather': { theta: 0.31, y: 1.6 },
    'ikea-aigc': { theta: -0.17, y: -0.2 },
    'ikea-guide': { theta: 0.05, y: -2.0 },
    'hci-studio': { theta: -0.36, y: -3.9 },
    'sixteen': { theta: 0.22, y: -5.9 },
    'nova-chat': { theta: -0.04, y: -7.8 },
  };
  if (authoredPositions[d && d.id]) return authoredPositions[d.id];
  if (d && d.kind !== 'illustration-ip') {
    const fallbackAngles = [-0.25, 0.12, -0.08, 0.31, -0.17, 0.05, -0.36, 0.22, -0.04];
    const projectIndex = Math.floor(i / 2);
    return {
      theta: fallbackAngles[i % fallbackAngles.length],
      y: 7.4 - projectIndex * 1.9,
    };
  }

  const cols = 4;
  const col = i % cols, row = Math.floor(i / cols);
  // Keep the cluster readable: neighboring stickers may kiss at an edge,
  // but their centers stay far enough apart that no artwork is fully hidden.
  const theta = (col - (cols - 1) / 2) * 0.88;
  const y = 3.4 - row * 2.75 + (col % 2 ? 0.18 : 0);
  return { theta, y };
}

function rebuild(entry) {
  entry.y = clamp(entry.y, -CFG.poleHeight/2 + 1, CFG.poleHeight/2 - 1);
  // Hard depth boundary: no easing or stale state may place the artwork
  // inside the pole. This prevents z-fighting/occlusion stripes at contact.
  const safeLift = Math.max(REST_LIFT, entry.lift);
  // sticker (margin a little wider so outline can spill past the artwork)
  const g = buildStickerGeometry(
    entry.theta, entry.y, entry.S, safeLift, entry.aspect, 0.08, entry, entry.mesh.geometry
  );
  entry.mesh.geometry = g;
  // shadow — almost-touching contact shadow that softens with blur, not by
  // moving away. As lift grows (drag), it drops slightly + softens further.
  if (entry.shMesh) {
    const peelAmount = clamp(entry.peel || 0, 0, 1);
    const yOff  = -0.02 - safeLift * 0.18 - peelAmount * 0.035;
    const scale = 1.04 + safeLift * 0.10 + peelAmount * 0.035;
    // wider margin on shadow so the blur tail can fade past the artwork
    const sg = buildStickerGeometry(
      entry.theta, entry.y + yOff, entry.S * scale, 0.001, entry.aspect, 0.18, entry,
      entry.shMesh.geometry.attributes.position ? entry.shMesh.geometry : undefined
    );
    entry.shMesh.geometry = sg;
    const u = entry.shMesh.material.uniforms;
    u.strength.value = 0.35 - safeLift * 0.18 - peelAmount * 0.22;
    u.blurPx.value   = 10.0 + safeLift * 14.0 + peelAmount * 9.0;
  }
}

// Flat detached representation. It stays tangent to the cylinder at the
// pointer-mapped surface position, so dragging remains predictable while the
// artwork itself is no longer bent around the pole.
function buildFlatGeometry(S, aspect, margin) {
  const m  = (typeof margin === 'number') ? margin : 0.08;
  const ar = (aspect && aspect > 0) ? aspect : 1;
  const halfW = (S       * (1 + 2 * m)) / 2;
  const halfH = ((S / ar) * (1 + 2 * m)) / 2;
  const pos = new Float32Array([
    -halfW, -halfH, 0,
     halfW, -halfH, 0,
    -halfW,  halfH, 0,
     halfW,  halfH, 0,
  ]);
  const uvs = new Float32Array([
       -m,    -m,
     1 + m,    -m,
       -m, 1 + m,
     1 + m, 1 + m,
  ]);
  const idx = [0, 1, 2, 1, 3, 2];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function updateFlatPose(entry) {
  if (!entry.flat) return;
  const radius = CFG.poleRadius + DRAG_LIFT + 0.08;
  entry.flat.position.set(
    Math.sin(entry.theta) * radius,
    entry.y,
    Math.cos(entry.theta) * radius
  );
  entry.flat.rotation.set(0, entry.theta, 0);
}
function detachSticker(entry) {
  if (!entry || entry.detached) return;
  entry.detached = true;
  entry.peel = 1;
  entry._targetPeel = 1;
  entry.mesh.visible = false;
  if (entry.shMesh) entry.shMesh.visible = false;
  updateFlatPose(entry);
  entry.flat.visible = true;
  entry.flat.scale.set(0.94, 0.94, 0.94);
  gsap.to(entry.flat.scale, {
    x: 1, y: 1, z: 1,
    duration: reducedMotion() ? 0 : 0.16,
    ease: 'power2.out',
    overwrite: 'auto'
  });
  if (peelAudioState) emitPeelGrain(peelAudioState.peak, 1, true);
  // The tear is complete. Flat dragging and reattachment must be silent.
  peelAudioState = null;
}
// Called every frame for the currently dragged flat sticker.
function syncFlatToView() {
  if (dragging && dragging.flat && dragging.flat.visible) {
    updateFlatPose(dragging);
  }
}

/* ---------- lightweight velocity-reactive peel audio ----------
 * Inspired by Sticker Forge's interaction model, but synthesized locally:
 * no copied samples, no extra download, and silence while the pointer rests.
 */
let peelAudioCtx = null;
let peelNoise = null;
let peelAudioState = null;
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
function startPeelAudio(e) {
  ensurePeelAudio();
  peelAudioState = { x: e.clientX, y: e.clientY, at: performance.now(), grainAt: 0, peak: 0 };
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
function playPeelAudio(e, progress) {
  if (!peelAudioState) return;
  const now = performance.now();
  const dt = Math.max(8, now - peelAudioState.at);
  const speed = Math.hypot(e.clientX - peelAudioState.x, e.clientY - peelAudioState.y) / dt * 1000;
  peelAudioState.peak = Math.max(peelAudioState.peak, speed);
  const interval = clamp(92 - speed * 0.16, 24, 90);
  if (speed > 28 && now - peelAudioState.grainAt > interval) {
    emitPeelGrain(speed, progress, false);
    peelAudioState.grainAt = now;
  }
  peelAudioState.x = e.clientX;
  peelAudioState.y = e.clientY;
  peelAudioState.at = now;
}
function finishPeelAudio(detached) {
  // Cancelling or reattaching is silent; grains only play while material is
  // actively being peeled from the pole.
  peelAudioState = null;
}
/* ============ INTERACTION ============ */
let lastTapAt = 0;     // for double-tap detection on empty space
let rotateMoved = false;
function bindEvents() {
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (event) => {
    if (!interactionsReady) return;
    onDown(event);
  });
  el.addEventListener('pointermove', (event) => {
    if (!interactionsReady) return;
    onMove(event);
  });
  window.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', (e) => onUp(e, true));
  el.addEventListener('lostpointercapture', (e) => {
    if (dragging || rotating) onUp(e, true);
  });
  window.addEventListener('blur', () => {
    if (dragging || rotating) onUp({}, true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (dragging || rotating)) onUp({}, true);
  });
  window.addEventListener('resize', onResize);
  el.addEventListener('pointerleave', () => { hoveredSticker = null; el.style.cursor = ''; });
  // The page owns wheel navigation across the pole, the progress marks and the index.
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
  // texture UV.y was inverted in geometry build (1-fy in inner region remap),
  // so we use uv directly here — the geometry builder maps texture's [0,1]
  // to inner region of the mesh.
  const x = Math.min(w - 1, Math.max(0, Math.floor(uv.x * w)));
  const y = Math.min(h - 1, Math.max(0, Math.floor((1 - uv.y) * h)));
  try { return ctx.getImageData(x, y, 1, 1).data[3] / 255; } catch (e) { return 0; }
}
// Find the FRONT-most sticker whose silhouette covers this pointer, by
// walking ALL ray intersections (not just the first), in order of distance,
// and skipping any whose alpha at the hit UV is transparent.
function pickStickerByAlpha() {
  const all = raycaster.intersectObjects(stickers.map(s => s.mesh), false);
  if (!all.length) return null;
  const pHit = raycaster.intersectObject(pole, false)[0];
  for (const h of all) {
    if (pHit && h.distance > pHit.distance) break; // behind the pole — done
    const entry = stickers.find(s => s.mesh === h.object);
    if (!entry || !h.uv) continue;
    if (alphaAt(entry, h.uv) > 0.05) {
      entry._pickUv = h.uv.clone();
      return entry;
    }
  }
  return null;
}
function onDown(e) {
  if (!interactionsReady || peeledStickerForDetail) return;
  renderer.domElement.style.cursor = '';
  // Recover defensively if the browser swallowed the previous gesture's
  // ending event. A new gesture must never inherit a curled sticker state.
  if (dragging || rotating) onUp(e, true);
  // A direct gesture interrupts the previous camera movement.
  stopCameraMotion();
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  const picked = pickStickerByAlpha();
  downPos = { x: e.clientX, y: e.clientY };
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) {}
  const touch = e.pointerType === 'touch';
  if (picked && !touch) return beginStickerDrag(picked, false);

  // A touch may be a tap, a vertical swipe across the sticker, or a drag.
  // Wait for direction before moving or bringing any artwork forward.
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
  dragging.peel = 0;
  dragging._targetPeel = 0;
  dragging.detached = false;
  dragging.peelEdge = null;
  const surfaceHit = raycaster.intersectObject(pole, false)[0];
  const hitTheta = surfaceHit ? Math.atan2(surfaceHit.point.x, surfaceHit.point.z) : picked.theta;
  dragging._grabThetaOffset = shortestAngleDelta(picked.theta, hitTheta);
  dragging._grabYOffset = surfaceHit ? picked.y - surfaceHit.point.y : 0;
  gsap.killTweensOf(dragging, 'lift,peel,peelTension');
  dragging.peelTension = 0;
  const pressed = dragging;
  gsap.to(pressed, {
    lift: REST_LIFT,
    peel: 0,
    duration: reducedMotion() ? 0 : 0.13,
    ease: 'power2.out',
    overwrite: 'auto',
    // Capture this entry. Referencing the mutable global `dragging` here
    // can rebuild the wrong sticker after a cancelled gesture.
    onUpdate: () => rebuild(pressed),
  });
  dragMoved = false;
}
function onMove(e) {
  if (!interactionsReady) return;
  // Mouse buttons reaching zero without pointerup means capture was lost.
  if ((dragging || rotating) && e.pointerType === 'mouse' && e.buttons === 0) {
    onUp(e, true);
    return;
  }
  // Each sticker owns its start time. Leaving or hovering another sticker
  // never cancels a sweep already in flight.
  if (!rotating && !dragging) {
    if (e.pointerType === 'touch' || peeledStickerForDetail) return;
    setPointer(e);
    raycaster.setFromCamera(pointer, camera);
    const picked = pickStickerByAlpha();
    renderer.domElement.style.cursor = picked ? 'pointer' : '';
    if (picked === hoveredSticker) return;
    hoveredSticker = picked;
    if (picked && !reducedMotion()) {
      const uniforms = picked.mesh.material.uniforms;
      const now = performance.now() * .001;
      if (now - uniforms.sweepStart.value >= SWEEP_SECONDS) {
        uniforms.sweepStart.value = now;
      }
    }
    return;
  }
  if (rotating && !rotateMoved) {
    const dx = e.clientX - rotating.startX;
    const dy = e.clientY - rotating.startY;
    if (Math.hypot(dx, dy) <= (rotating.candidate ? CLICK_SLOP_PX : 5)) return;
    rotateMoved = true;
    rotating.vertical = Math.abs(dy) > Math.abs(dx) * 1.25;
    const picked = rotating.candidate;
    rotating.candidate = null;
    // Drag sideways or hold first to reposition a sticker in any direction.
    if (picked && (!rotating.vertical || performance.now() - rotating.lastAt >= 250)) {
      rotating = null;
      beginStickerDrag(picked, true);
    }
  }
  if (rotating) {
    const now = performance.now();
    const dx = e.clientX - rotating.startX;
    const dy = e.clientY - rotating.startY;
    const turns = rotating.touch ? ORBIT_TOUCH_TURNS_PER_VIEW : ORBIT_TURNS_PER_VIEW;
    const anglePerPx = rotating.vertical ? 0 : -(Math.PI * 2 * turns) / Math.max(1, window.innerWidth);
    cameraAngle = rotating.baseRot + dx * anglePerPx;
    const gain = unitsPerPixel();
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
  dragging._targetPeel = 0;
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
  if (finishingPointer) return;
  finishingPointer = true;
  try {
  if (rotating) {
    const wasTap = !cancelled && !rotateMoved;
    const release = rotating;
    rotating = null;
    if (wasTap && release.candidate) {
      promoteSticker(release.candidate);
      animateStickerPeelToDetail(release.candidate);
      return;
    }
    // Reaching the end and leaving it are always separate gestures.
    const up = release.startY - e.clientY;
    if (!cancelled && release.vertical && release.startedAtBottom && up > 50 &&
        up > 1.4 * Math.abs(e.clientX - release.startX)) {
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
        const target = densestPose();
        if (target) {
          tweenCameraAngle(target.angle, 520);
          tweenViewY(target.y, 520);
        }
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
    if (!released.detached) rebuild(released);
    savePos(released.data.id, released.theta, released.y);
  }
  else if (!cancelled && modalApi && modalApi.open) {
    dragging = null;
    finishPeelAudio(false);
    animateStickerPeelToDetail(released);
    return;
  }
  // Moving is a surface-only gesture. A sticker remains attached to the
  // cylinder throughout; a tap opens its project detail page.
  if (released.detached) {
    released.flat.visible = false;
    released.detached = false;
  }
  released.lift = REST_LIFT;
  released.peel = 0;
  released._targetPeel = 0;
  released.peelEdge = null;
  rebuild(released);
  // hide the flat preview, restore the curved sticker on the cylinder
  if (released.shMesh) released.shMesh.visible = true;
  released.mesh.visible = true;
  finishPeelAudio(false);
  gsap.killTweensOf(released, 'lift,peel,peelTension');
  released.peelTension = 0;
  // Geometry is rebuilt exactly once at its final safe radius. Reattachment
  // feedback is material-only, so no transition frame can expose mesh strips.
  const reflectUniform = released.mesh.material.uniforms.reflectStrength;
  gsap.killTweensOf(reflectUniform);
  reflectUniform.value = reducedMotion() ? 0.72 : 0.96;
  gsap.to(reflectUniform, {
    value: 0.72,
    duration: reducedMotion() ? 0 : 0.28,
    ease: 'power2.out',
    overwrite: 'auto'
  });
  if (released.shMesh) {
    const shadowUniforms = released.shMesh.material.uniforms;
    gsap.killTweensOf([shadowUniforms.strength, shadowUniforms.blurPx]);
    if (!reducedMotion()) {
      shadowUniforms.strength.value = 0.14;
      shadowUniforms.blurPx.value = 20;
    }
    gsap.to(shadowUniforms.strength, {
      value: 0.345,
      duration: reducedMotion() ? 0 : 0.22,
      ease: 'power2.out',
      overwrite: 'auto'
    });
    gsap.to(shadowUniforms.blurPx, {
      value: 10.35,
      duration: reducedMotion() ? 0 : 0.22,
      ease: 'power2.out',
      overwrite: 'auto'
    });
  }
  dragging = null;
  } finally {
    // Clearing state happens before releasing capture so a synchronous
    // lostpointercapture event cannot run the cleanup twice.
    try {
      if (e.pointerId != null) renderer.domElement.releasePointerCapture(e.pointerId);
    } catch (err) {}
    finishingPointer = false;
  }
}

const _forgeWorld = new THREE.Vector3();
const _forgeSurface = { pos: new THREE.Vector3(), normal: new THREE.Vector3() };
function forgeProject(theta, y, xOffset = 0, yOffset = 0, lift = REST_LIFT) {
  getPoleSurface(theta + xOffset / CFG.poleRadius, y + yOffset, _forgeSurface, lift);
  _forgeWorld.copy(_forgeSurface.pos).project(camera);
  const rect = container.getBoundingClientRect();
  return {
    x: (0.5 + _forgeWorld.x * 0.5) * rect.width,
    y: (0.5 - _forgeWorld.y * 0.5) * rect.height
  };
}
function positionStickerForge(entry) {
  if (!stickerForgeTarget || !entry || !container) return;
  const h = entry.S / Math.max(entry.aspect || 1, 0.01);
  const lift = entry.lift ?? REST_LIFT;
  const center = forgeProject(entry.theta, entry.y, 0, 0, lift);
  const left = forgeProject(entry.theta, entry.y, -entry.S / 2, 0, lift);
  const right = forgeProject(entry.theta, entry.y, entry.S / 2, 0, lift);
  const top = forgeProject(entry.theta, entry.y, 0, h / 2, lift);
  const bottom = forgeProject(entry.theta, entry.y, 0, -h / 2, lift);
  const width = Math.max(24, Math.hypot(right.x - left.x, right.y - left.y));
  const height = Math.max(24, Math.hypot(bottom.x - top.x, bottom.y - top.y));
  const rotation = Math.atan2(right.y - left.y, right.x - left.x) * 180 / Math.PI;
  // During a peel, render into the viewport-sized canvas and offset the
  // sticker inside Sticker Forge's scene. Oversized canvases hit GPU limits
  // and create the rectangular crop seen on tall portrait stickers.
  const rect = container.getBoundingClientRect();
  stickerForgeTarget.style.left = '0px';
  stickerForgeTarget.style.top = '0px';
  stickerForgeTarget.style.width = `${rect.width}px`;
  stickerForgeTarget.style.height = `${rect.height}px`;
  stickerForgeFallOffset = {
    x: (center.x - rect.width / 2) * 2 / rect.height,
    y: (rect.height / 2 - center.y) * 2 / rect.height,
    rotation: rotation * Math.PI / 180
  };
  if (!(_rotAnim || _yAnim || _inertiaAnim) && stickerForge && (!stickerForgeDisplay
    || Math.abs(stickerForgeDisplay.width - width) > 1.5
    || Math.abs(stickerForgeDisplay.height - height) > 1.5)) {
    stickerForgeDisplay = { width, height };
    stickerForge.setOptions({ display: stickerForgeDisplay });
  }
}
function ensureStickerForgeLayer() {
  if (stickerForgeHost) return;
  stickerForgeHost = document.createElement('div');
  stickerForgeHost.className = 'sticker-forge-overlay';
  stickerForgeTarget = document.createElement('div');
  stickerForgeTarget.className = 'sticker-forge-target';
  stickerForgeHost.appendChild(stickerForgeTarget);
  container.appendChild(stickerForgeHost);
}
export async function peelLoaderLogo() {
  const loader = document.getElementById('room-loader');
  const target = document.getElementById('room-loader-forge');
  if (!loader || !target) return false;
  if (reducedMotion()) return true;
  if (loaderStickerForgePromise) return loaderStickerForgePromise;

  loaderStickerForgePromise = (async () => {
    try {
      target.style.display = 'block';
      const forgeModule = await stickerForgeModule();
      if (!loaderStickerForge) {
        const loaderLogoSrc = await resolveStickerForgeImage('assets/logo.svg');
        loaderStickerForge = await forgeModule.createSticker(target, {
          source: { type: 'image', src: loaderLogoSrc, padding: 0 },
          outline: { width: 0, color: '#ffffff' },
          edge: { width: 1.2, strength: 0.45 },
          shadow: { opacity: 0.3, blur: 18, distance: 12, angle: 42 },
          peel: { radius: 0.12, stiffness: 0.72, maxAngle: 3.55, residue: true, surfaceShadow: true },
          sound: { enabled: false, volume: 0 },
          material: { type: 'original', intensity: 0 },
          display: { width: 56, height: 56 },
          quality: 'low',
          tilt: 0
        });
      }
      if (!loader.isConnected) return false;
      const canvas = target.querySelector('canvas');
      if (canvas) canvas.style.opacity = '1';
      loader.classList.add('is-forge-peeling');
      await runStickerForgePeelAndFall(loaderStickerForge, {
        origin: { x: 0.5, y: 0 },
        target: { x: 0.5, y: 1 }
      }, {
        onTween: tween => { loaderStickerForgeTimeline = tween; },
        onComplete: () => {
          loaderStickerForge?.destroy();
          loaderStickerForge = null;
          loaderStickerForgeTimeline = null;
        },
        dropDistance: 1.7,
        drift: 0.12,
        spin: Math.PI * 0.7,
        peelDuration: 0.62,
        fallDuration: 0.54,
        fadeTarget: target.querySelector('canvas')
      });
      return true;
    } catch (error) {
      loaderStickerForgeTimeline?.kill();
      loaderStickerForgeTimeline = null;
      loaderStickerForge?.destroy();
      loaderStickerForge = null;
      target.style.display = 'none';
      loader.classList.remove('is-forge-peeling');
      console.error('[Sticker Forge] Could not prepare the logo peel:', error);
      return false;
    }
  })();
  return loaderStickerForgePromise;
}
async function showStickerForge(entry) {
  ensureStickerForgeLayer();
  const generation = ++stickerForgeGeneration;
  stickerForgeTimeline?.kill();
  stickerForgeTimeline = null;
  stickerForgeHost.style.display = 'block';
  stickerForgeTarget.style.opacity = '0';
  stickerForgeTarget.style.display = 'block';
  positionStickerForge(entry);
  const forge = await stickerForgeModule();
  if (generation !== stickerForgeGeneration) return false;
  const src = await resolveStickerForgeImage(entry.data.sticker);
  if (generation !== stickerForgeGeneration) return false;
  if (!stickerForge) {
    stickerForge = await forge.createSticker(stickerForgeTarget,
      stickerOptions(src, stickerForgeDisplay || undefined));
  } else if (stickerForgeSource !== src) {
    await stickerForge.setSource({ type: 'image', src, padding: 0 });
  }
  if (generation !== stickerForgeGeneration) return false;
  stickerForgeSource = src;
  stickerForgeEntry = entry;
  positionStickerForge(entry);
  stickerForgeTarget.style.opacity = '1';
  if (entry.mesh.material.uniforms.stickerOpacity) entry.mesh.material.uniforms.stickerOpacity.value = 1;
  entry.mesh.visible = false;
  if (entry.shMesh) entry.shMesh.visible = false;
  return true;
}
let stickerForgeSource = null;
async function resolveStickerForgeImage(path) {
  const url = new URL(path, document.baseURI).href;
  if (location.protocol !== 'file:') return url;
  if (stickerForgeImageCache.has(url)) return stickerForgeImageCache.get(url);
  const dataUrlPromise = new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      } catch (error) { reject(error); }
    };
    image.onerror = () => reject(new Error(`Could not load sticker image: ${path}`));
    image.src = url;
  });
  stickerForgeImageCache.set(url, dataUrlPromise);
  while (stickerForgeImageCache.size > 3) {
    stickerForgeImageCache.delete(stickerForgeImageCache.keys().next().value);
  }
  try { return await dataUrlPromise; }
  catch (error) { stickerForgeImageCache.delete(url); throw error; }
}
function hideStickerForge(entry = stickerForgeEntry, keepOriginalHidden = false) {
  ++stickerForgeGeneration;
  stickerForgeTimeline?.kill();
  stickerForgeTimeline = null;
  if (stickerForge) stickerForge.reset();
  if (stickerForgeTarget) {
    stickerForgeTarget.style.opacity = '1';
    stickerForgeTarget.style.display = 'none';
  }
  if (stickerForgeHost) stickerForgeHost.style.display = 'none';
  stickerForgeFallOffset = null;
  if (entry && !keepOriginalHidden) {
    if (entry.mesh.material.uniforms.stickerOpacity) entry.mesh.material.uniforms.stickerOpacity.value = 1;
    entry.mesh.visible = true;
    if (entry.shMesh) entry.shMesh.visible = true;
  }
  if (!keepOriginalHidden) stickerForgeEntry = null;
}
async function animateStickerPeelToDetail(entry) {
  let clickPeelAudio = beginStickerForgeClickSound(stickerForge);
  peeledStickerForDetail = entry;
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = setTimeout(() => openPeeledDetail(entry), 2800);
  let ready = false;
  try { ready = await showStickerForge(entry); }
  catch (error) {
    console.error('[Sticker Forge] Could not prepare peel animation:', error);
    hideStickerForge(entry);
    openPeeledDetail(entry);
    return;
  }
  if (!ready) {
    if (peeledStickerForDetail === entry) openPeeledDetail(entry);
    return;
  }
  // On first touch there may not be a Forge instance until this point.
  if (!clickPeelAudio) clickPeelAudio = beginStickerForgeClickSound(stickerForge);
  runStickerForgePeelAndFall(stickerForge, stickerForgeMotion(entry), {
    onTween: tween => { stickerForgeTimeline = tween; },
    onPeelComplete: () => finishStickerForgeClickSound(stickerForge, clickPeelAudio),
    onComplete: () => openPeeledDetail(entry),
    dropDistance: Math.max(1.7, entry.S * 0.9),
    fadeTarget: stickerForgeTarget,
    positionOverride: stickerForgeFallOffset
  });
}
function openPeeledDetail(entry) {
  if (peeledStickerForDetail !== entry) return;
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = null;
  hideStickerForge(entry, true);
  entry.mesh.visible = false;
  if (entry.shMesh) entry.shMesh.visible = false;
  // Commit the hidden sticker to the room canvas before openModal pauses the
  // room; otherwise the last rendered frame can retain the attached sticker.
  renderOnce();
  modalApi.open(entry.data);
}
function restorePeeledSticker() {
  const entry = peeledStickerForDetail;
  if (!entry) return;
  clearTimeout(peelDetailOpenTimer);
  peelDetailOpenTimer = null;
  peeledStickerForDetail = null;
  hideStickerForge(entry);
  entry.peel = 0;
  entry.peelTension = 0;
  entry._targetPeel = 0;
  entry.peelEdge = null;
  entry.lift = REST_LIFT + 0.08;
  rebuild(entry);
  gsap.to(entry, {
    lift: REST_LIFT,
    duration: reducedMotion() ? 0 : 0.32,
    ease: 'bounce.out',
    overwrite: 'auto',
    onUpdate: () => rebuild(entry)
  });
}
function promoteSticker(entry) {
  if (!entry) return;
  if (foregroundSticker && foregroundSticker !== entry) {
    const previous = foregroundSticker;
    previous.mesh.renderOrder = previous.baseRenderOrder;
    previous.mesh.material.depthTest = true;
    gsap.killTweensOf(previous, 'lift');
    gsap.to(previous, {
      lift: REST_LIFT,
      duration: reducedMotion() ? 0 : 0.18,
      ease: 'power2.out',
      overwrite: 'auto',
      onUpdate: () => rebuild(previous),
    });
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
  renderer.domElement.style.cursor = '';
  promoteSticker(target);
  tweenCameraAngle(target.theta, 560);
  tweenViewY(target.y, 560);
  return true;
}

// Pause just the camera and temporarily replace the visible project meshes
// with the same images on the index. IP artwork fades with the scenery.
export function captureIndexPose() {
  if (!interactionsReady || dragging || rotating || peeledStickerForDetail) return null;
  renderer.domElement.style.cursor = '';
  stopCameraMotion();
  if (stickerForgeEntry || stickerForgeHost) hideStickerForge();
  pause();
  baseCam();
  camera.updateMatrixWorld();
  const frames = new Map(), hidden = [];
  const w = container.clientWidth, h = container.clientHeight;
  let nearest, bestDistance = Infinity;
  for (const entry of stickers) {
    if (entry.data.kind === 'illustration-ip' || !entry.mesh.visible) continue;
    if (Math.abs(shortestAngleDelta(entry.theta, cameraAngle)) > 1.12) continue;
    const {theta, y, S, lift} = entry;
    const center = forgeProject(theta, y, 0, 0, lift);
    const left = forgeProject(theta, y, -S/2, 0, lift);
    const right = forgeProject(theta, y, S/2, 0, lift);
    const half = S/(2*(entry.aspect || 1));
    const top = forgeProject(theta, y, 0, half, lift);
    const base = forgeProject(theta, y, 0, -half, lift);
    if (base.y < 0 || top.y > h || left.x > w || right.x < 0) continue;
    const distance = Math.hypot(center.x - w/2, center.y - h/2);
    if (distance < bestDistance) {
      nearest = entry.data.id;
      bestDistance = distance;
    }
    frames.set(entry.data.id, {
      ...center, width: Math.max(1,right.x-left.x), height: Math.max(1,base.y-top.y)
    });
    for (const mesh of [entry.mesh, entry.shMesh]) {
      if (mesh?.visible) { mesh.visible = false; hidden.push(mesh); }
    }
  }
  renderOnce();
  return { frames, nearest, restore() {
    for (const mesh of hidden) mesh.visible = true;
    renderOnce();
  }};
}
export function isPoleBusy() { return !!(dragging || rotating || peeledStickerForDetail || !interactionsReady); }

/* ============ LOOP ============ */
function onResize() {
  const w = container.clientWidth, h = container.clientHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ROOM_PIXEL_RATIO_CAP));
  if (stickerForgeEntry) positionStickerForge(stickerForgeEntry);
}
function renderOnce() { if (renderer && scene && camera) renderer.render(scene, camera); }
function animate() {
  if (isPaused) return;
  requestAnimationFrame(animate);

  // One shared time uniform drives every laminate highlight. Pausing the
  // room also pauses the sheen; reduced-motion keeps it view-dependent only.
  const now = performance.now();
  stickerTimeUniform.value = reducedMotion() ? 0 : now * 0.001;
  stepPan(now);

  syncFlatToView();
  stepAppears();
  stepDragFollow();
  baseCam();
  renderer.render(scene, camera);
}
export function pause()  { isPaused = true; panTarget = null; hoveredSticker = null; }
export function resume() {
  if (!isPaused) return;
  isPaused = false;
  animate();
}

/* ============ STORAGE / UTILS ============ */
function savePos(id, theta, y) {
  try { localStorage.setItem('skP8_' + id, JSON.stringify({ theta, y })); } catch (e) {}
}
function loadPos(id) {
  // v8 resets the initial sticker arrangement once while retaining
  // free drag positions saved after this update.
  try { const r = localStorage.getItem('skP8_' + id); return r ? JSON.parse(r) : null; } catch (e) { return null; }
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
  const peelGoal = dragging._targetPeel == null ? dragging.peel : dragging._targetPeel;
  const dPeel = peelGoal - dragging.peel;
  const targetLift = REST_LIFT;
  const dLift = targetLift - dragging.lift;
  if (Math.abs(dTheta) < 0.0002 && Math.abs(dY) < 0.002
      && Math.abs(dPeel) < 0.002 && Math.abs(dLift) < 0.001) return;
  dragging.theta += dTheta * follow;
  dragging.y += dY * follow;
  dragging.peel += dPeel * (dragging._touch ? 0.30 : 0.23);
  dragging.lift += dLift * 0.20;
  if (dragging.detached) updateFlatPose(dragging);
  else rebuild(dragging);
}
/* ============ INTRO REVEAL（森林揭幕） ============ */
// 全部纹理就绪（manager 空闲）且贴纸已建好后触发一次：
// DOM 遮罩淡出（index.html 的 onReady），场景内相机环绕归位、
// 树影光斑渐亮、贴纸逐个「啪」上电线杆。
function maybeReveal() {
  if (revealed || mgrBusy || !stickersAdded || !stickerDataReady || !scene) return;
  // onReadyCb 只通知页面「资源就绪」；何时揭幕由页面（loader 节奏）决定，
  // 页面再调 playReveal() 同步播放场景动画。没有回调则立即揭幕。
  if (onReadyCb) { onReadyCb(); return; }
  revealed = true;
  startReveal();
}
export function playReveal() {
  if (revealed) return;
  revealed = true;
  startReveal();
}
function startReveal() {
  interactionsReady = false;
  resume(); // 渲染循环在白屏期间是暂停的，揭幕时恢复
  if (onReadyCb) onReadyCb();
  if (_revealPose) {
    tweenCameraAngle(_revealPose.angle, 1350);
    tweenViewY(_revealPose.y, 1350);
  }
  // 树影光斑像阳光一样渐亮；GSAP 统一 easing 与中断覆盖。
  const t0 = performance.now();
  const FROM = 0.2, TO = 1.7;
  gsap.fromTo(poleMat.userData.goboIntensity,
    { value: FROM },
    { value: TO, duration: reducedMotion() ? 0 : 1.4,
      ease: 'power3.out', overwrite: 'auto' });
  // 贴纸错峰弹出
  stickers.forEach((s, i) => {
    if (s.appear >= 1) return;
    s._appearAt = t0 + 180 + i * 42;
  });
  // Enable pointer gestures only after the final staggered sticker entrance
  // has completed, so a first click cannot race the reveal.
  const lastStickerDelay = 180 + Math.max(0, stickers.length - 1) * 42;
  setTimeout(() => {
    if (revealed) interactionsReady = true;
  }, reducedMotion() ? 0 : lastStickerDelay + 460);
}
function backOut(k) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
}
function stepAppears() {
  if (!revealed) return;
  const now = performance.now();
  let any = false;
  for (const s of stickers) {
    if (s._appearAt == null || s.appear >= 1) continue;
    any = true;
    const k = (now - s._appearAt) / 420;
    if (k < 0) continue;
    const v = k >= 1 ? 1 : backOut(k);
    s.appear = Math.min(1.12, Math.max(0, v));
    if (s.mesh.material.uniforms.appear) s.mesh.material.uniforms.appear.value = s.appear;
    if (s.shMesh && s.shMesh.material.uniforms.appear) s.shMesh.material.uniforms.appear.value = Math.min(1, s.appear);
    if (k >= 1) { s.appear = 1; s.mesh.material.uniforms.appear.value = 1; if (s.shMesh) s.shMesh.material.uniforms.appear.value = 1; }
  }
}
