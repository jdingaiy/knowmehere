/* A single peel trajectory for the pole, the sticker index and the loading mark. */
import { createFlatPeelRenderer } from './flat-peel-renderer.js';

const gsap = window.gsap;
const reducedMotion = () => window.__motionReduced?.() ?? matchMedia('(prefers-reduced-motion: reduce)').matches;

// Sticker Forge is loaded only when a sticker is focused or opened. The local
// MIT-licensed bundle keeps peel rendering independent from the room renderer.
let modulePromise;
export const stickerForgeModule = () => modulePromise ||= import('../assets/vendor/sticker-forge/sticker-forge.es.js');

// Both surfaces use the original transparent PNG, including its margins.
export function stickerOptions(src, display, quality = 'low') {
  return {
    source: { type: 'image', src, padding: 0 },
    outline: { width: 0, color: '#ffffff' },
    edge: { width: 1.2, strength: 0.45 },
    shadow: { opacity: 0.3, blur: 18, distance: 12, angle: 42 },
    peel: { radius: 0.12, stiffness: 0.72, maxAngle: 3.55, residue: true, surfaceShadow: true },
    // Preload Sticker Forge's bundled peel sample while keeping it inaudible
    // outside an explicit click-to-peel interaction.
    sound: { enabled: true, volume: 0 },
    material: { type: 'original', intensity: 0 },
    display,
    quality,
    tilt: 0
  };
}

export function beginStickerForgeClickSound(stickerForge) {
  // Reuse Sticker Forge's own sampled peel sound, but keep the scripted click
  // interaction clean: only fire its short, crisp finish slice at full peel.
  const audio = stickerForge?.renderer?.peelAudio;
  if (!audio) return null;
  // Going through setOptions lets the library select its embedded audio sprite
  // (the raw source URL is intentionally private to the bundle).
  stickerForge.setOptions({ sound: { enabled: true, volume: 0.7 } });
  audio.unlock();
  audio.begin(0, performance.now());
  return audio;
}
export function finishStickerForgeClickSound(stickerForge, audio) {
  if (!audio) return;
  // The quick progress jump crosses Sticker Forge's detach threshold and
  // triggers its bundled finish sample; no synthesized rubbing grains.
  audio.update(1, performance.now(), 0);
  audio.end(1);
  // Let the short finish sample play out. Disabling audio immediately calls
  // Sticker Forge's reset path, which stops the voice before the first frame.
  setTimeout(() => {
    stickerForge?.setOptions({ sound: { enabled: true, volume: 0 } });
  }, 180);
}

function choosePeelEdge(entry) {
  const uv = entry._pickUv || { x: 0.5, y: 0.5 };
  const edges = [['left', uv.x], ['right', 1 - uv.x], ['bottom', uv.y], ['top', 1 - uv.y]];
  edges.sort((a, b) => a[1] - b[1]);
  return edges[0][0];
}
export function stickerForgeMotion(entry) {
  const edge = choosePeelEdge(entry);
  const pairs = {
    left: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }],
    right: [{ x: 1, y: 0.5 }, { x: 0, y: 0.5 }],
    top: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }],
    bottom: [{ x: 0.5, y: 1 }, { x: 0.5, y: 0 }]
  };
  const [origin, target] = pairs[edge];
  return { origin, target };
}
export function runStickerForgePeelAndFall(forge, motion, {
  onTween = () => {},
  onPeelComplete = () => {},
  onComplete = () => {},
  dropDistance = 1.7,
  drift = 0.18,
  spin = Math.PI * 0.7,
  peelDuration = 0.62,
  fallDuration = 0.54,
  positionOverride = null,
  fadeTarget = null
} = {}) {
  forge.reset();
  const initial = forge.getRenderSnapshot();
  if (positionOverride) {
    forge.setRenderSnapshot({
      ...initial,
      position: { x: positionOverride.x, y: positionOverride.y },
      rotation: positionOverride.rotation
    });
  }
  return new Promise(resolve => {
    const progress = { value: 0 };
    const peelTween = gsap.to(progress, {
      value: 1,
      duration: reducedMotion() ? 0 : peelDuration,
      ease: 'power2.inOut',
      onUpdate: () => {
        forge.setPeelProgress(progress.value, motion);
        if (positionOverride) {
          const snapshot = forge.getRenderSnapshot();
          forge.setRenderSnapshot({
            ...snapshot,
            position: { x: positionOverride.x, y: positionOverride.y },
            rotation: positionOverride.rotation
          });
        }
      },
      onComplete: () => {
        onPeelComplete();
        const snapshot = forge.getRenderSnapshot();
        const fall = {
          y: snapshot.position.y,
          x: snapshot.position.x,
          spin: snapshot.rotation,
          scale: 1,
          opacity: 1
        };
        const fallTween = gsap.to(fall, {
          y: fall.y - dropDistance,
          x: fall.x + drift,
          spin: fall.spin + spin,
          scale: 0.12,
          opacity: 0,
          duration: reducedMotion() ? 0 : fallDuration,
          ease: 'power2.in',
          onUpdate: () => {
            forge.setRenderSnapshot({
              ...snapshot,
              position: { x: fall.x, y: fall.y },
              scale: { x: fall.scale, y: fall.scale },
              rotation: fall.spin
            });
            if (fadeTarget) fadeTarget.style.opacity = String(fall.opacity);
          },
          onComplete: () => {
            onComplete();
            resolve();
          }
        });
        onTween(fallTween);
      }
    });
    onTween(peelTween);
  });
}

// The sticker row is masked and clipped. Mount the animated sheet on the
// page instead, so it can actually fall past the bottom of the row.
export function createIndexPeel(page, row) {
  let current = null;
  let peeled = null;

  function restore() {
    peeled?.classList.remove('is-peeled');
    peeled = null;
  }

  function end(job, open) {
    if (current !== job) return;
    current = null;
    clearTimeout(job.timeout);
    job.tween?.kill();
    job.target.remove();
    try { job.forge?.destroy(); }
    catch (error) { console.warn('[portfolio] Sticker cleanup failed.', error); }
    job.sheet.style.removeProperty('transform');
    job.sheet.style.removeProperty('transition');
    row.classList.remove('is-peeling');
    if (open) job.done();
    else restore();
  }

  async function prepare(job, image, display) {
    // An unavailable WebGL context must not block access to a project.
    try {
      const module = await stickerForgeModule();
      if (job !== current) return;
      if (module) {
        const src = image.currentSrc || image.src;
        const options = stickerOptions(src, display);
        // Forge pins the residue to the canvas center, not to the moving sheet.
        // Omit that imprint on the full-page index layer; keep the curl shading.
        options.peel.residue = false;
        return await module.createSticker(job.target, options);
      }
    } catch (_) {
      if (job !== current) return;
      job.target.replaceChildren();
    }
    return createFlatPeelRenderer(job.target, image, display);
  }

  async function play(button, image, event, done) {
    if (current) return;
    if (reducedMotion() || !image.naturalWidth) return done();
    const sheet = image.parentElement;
    const target = document.createElement('div');
    target.className = 'index-peel-layer';
    target.setAttribute('aria-hidden', 'true');
    target.inert = true;
    const job = current = { sheet, target, done };
    job.timeout = setTimeout(() => end(job, true), 3200);
    try {
      // Freeze the *current* hover pose, including a partially lifted sticker.
      const transform = getComputedStyle(sheet).transform;
      sheet.style.transition = 'none';
      sheet.style.transform = transform;
      row.classList.add('is-peeling');
      // Stop a smooth arrow scroll before measuring the clicked sheet.
      row.scrollTo?.({ left: row.scrollLeft, behavior: 'instant' });
      page.append(target);
      const frame = target.getBoundingClientRect();
      const rect = image.getBoundingClientRect();
      const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
      const radial = parseFloat(button.style.getPropertyValue('--radial')) || 0;
      const angle = radial + (matrix ? Math.atan2(matrix.b, matrix.a) : 0);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      // Undo the radial rotation of the image box, then match object-fit:
      // contain. The gallery tile is square, but the illustration inside it
      // may be wide or tall. Forge uses both display dimensions literally.
      const aspect = image.clientWidth / image.clientHeight;
      const boxWidth = rect.width / (Math.abs(cos) + Math.abs(sin) / aspect);
      const fit = Math.min(boxWidth / image.naturalWidth, boxWidth / aspect / image.naturalHeight);
      if (!fit || !frame.height) return end(job, true);
      const width = image.naturalWidth * fit, height = image.naturalHeight * fit;
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const positionOverride = {
        x: (cx - frame.left - frame.width / 2) * 2 / frame.height,
        y: (frame.top + frame.height / 2 - cy) * 2 / frame.height,
        rotation: -angle
      };
      const dx = event.clientX - cx, dy = event.clientY - cy;
      const uv = event.detail ? {
        x: 0.5 + (dx * cos + dy * sin) / width,
        y: 0.5 - (dy * cos - dx * sin) / height
      } : { x: 0.5, y: 1 };
      const forge = await prepare(job, image, { width, height });
      if (job !== current) return forge?.destroy();
      job.forge = forge;
      let audio;
      try { audio = beginStickerForgeClickSound(forge); }
      catch (_) { /* Sound is optional in embedded previews. */ }
      const animation = runStickerForgePeelAndFall(forge, stickerForgeMotion({ _pickUv: uv }), {
        positionOverride,
        fadeTarget: target,
        onTween: tween => { job.tween = tween; },
        onPeelComplete: () => finishStickerForgeClickSound(forge, audio)
      });
      // Swap in one frame. Keep the original hidden under the opening page.
      peeled = button;
      button.classList.add('is-peeled');
      target.style.opacity = '1';
      await animation;
    } catch (error) {
      console.warn('[portfolio] Could not animate the sticker.', error);
    }
    end(job, true);
  }

  return {
    get busy() { return !!current; },
    preload() { if (!reducedMotion()) stickerForgeModule().catch(() => {}); },
    play, restore,
    cancel() { if (current) end(current, false); }
  };
}
