// Canvas fallback for the same peel and fall timeline as Sticker Forge.
export function createFlatPeelRenderer(target, image, display) {
  const {width, height} = target.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4000000 / (width * height)));
  const make = (w, h) => {
    const node = document.createElement('canvas');
    node.width = Math.max(1, Math.round(w));
    node.height = Math.max(1, Math.round(h));
    return node;
  };
  const canvas = make(width * ratio, height * ratio);
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none';
  const output = canvas.getContext('2d');
  target.appendChild(canvas);
  const initial = () => ({
    position: {x: 0, y: 0}, rotation: 0, scale: {x: 1, y: 1},
    progress: 0, direction: {x: 1, y: 0}
  });
  let state = initial(), axis, source, face, paper, length, cross, margin;
  let cached = -1, depth = 0, radius = 0, destroyed = false;
  const px = Math.min(2, Math.max(1.25, ratio), 850 / Math.max(display.width, display.height));

  // Rotate the source once. In this coordinate system every peel starts at x=0.
  function orient(angle) {
    const vertical = Math.abs(Math.sin(angle)) > 0.5;
    const w = Math.round(display.width * px), h = Math.round(display.height * px);
    length = vertical ? h : w;
    cross = vertical ? w : h;
    margin = Math.ceil(cross * 0.05);
    source = make(length, cross);
    const c = source.getContext('2d');
    c.translate(length / 2, cross / 2);
    c.rotate(-angle);
    const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
    const fit = Math.min(w / iw, h / ih);
    c.drawImage(image, -iw * fit / 2, -ih * fit / 2, iw * fit, ih * fit);
    face = make(length, cross + 2 * margin);
    paper = make(length, cross + 2 * margin);
    axis = angle;
    cached = -1;
  }

  function bend(progress) {
    // Progress measures the projected displacement of the picked edge. Solve
    // for the crease position using the radius and stiffness of the 3D sheet.
    const r = 0.12 * (0.82 + 0.34 * 0.72) * Math.min(length, cross);
    const projected = d => {
      const a = Math.min(Math.PI, d / r);
      const x = d - r * Math.sin(a) + Math.max(0, d - Math.PI * r);
      return Math.max(x, d * (1 - Math.sin(2.55) / 2.55));
    };
    const distance = projected(length) * progress;
    let lo = 0, hi = length;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (projected(mid) < distance) lo = mid;
      else hi = mid;
    }
    depth = Math.round(hi);
    radius = Math.round(Math.min(r, depth / 2.55));
    const f = face.getContext('2d'), b = paper.getContext('2d');
    f.clearRect(0, 0, length, face.height);
    b.clearRect(0, 0, length, paper.height);
    if (depth < length) {
      f.drawImage(source, depth, 0, length - depth, cross, depth, margin, length - depth, cross);
    }
    if (!radius) return;

    // Map the two halves of a cylindrical bend, one destination pixel at a
    // time. Inverse projection avoids gaps at the near-vertical tangent.
    const free = depth - Math.PI * radius;
    const strip = (ctx, sx, sw, x, lift) => {
      const top = margin * lift * 0.8;
      if (sx + sw <= 0) return;
      ctx.drawImage(source, Math.max(0, sx), 0, Math.min(sw, sx + sw), cross,
        x, margin - top, 1, cross + 2 * top);
    };
    for (let i = 0; i < radius; i++) {
      const a = Math.asin(1 - i / radius), z = Math.asin(1 - (i + 1) / radius);
      const band = (a - z) * radius, normal = Math.cos((a + z) / 2);
      strip(f, depth - radius * a, band, depth - radius + i, (1 - normal) / 2);
      strip(b, free + radius * z, band, i, (1 + normal) / 2);
    }
    if (free > 0) {
      b.save();
      b.translate(radius + free, 0);
      b.scale(-1, 1);
      b.drawImage(source, 0, 0, free, cross, 0, margin * 0.2, free, cross + margin * 1.6);
      b.restore();
    }
    // Use the original alpha for the reverse side, including die-cut holes.
    const tint = (ctx, start, size, stops) => {
      const ramp = ctx.createLinearGradient(start, 0, start + size, 0);
      for (const [t, color] of stops) ramp.addColorStop(t, color);
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = ramp;
      ctx.fillRect(0, 0, length, face.height);
      ctx.restore();
    };
    tint(f, depth - radius, radius * 1.55, [[0,'#fff9'],[0.16,'#fff1'],[0.50,'#28223038'],[1,'#28223000']]);
    tint(b, 0, radius * 2.6, [[0,'#a7a29afc'],[0.06,'#dedbd5fc'],[0.23,'#fffefbfb'],[0.5,'#f5f3eef7'],[1,'#e9e6e0f5']]);
  }
  function paint() {
    if (destroyed) return;
    const {position, rotation, scale, progress, direction} = state;
    const angle = Math.atan2(-direction.y, direction.x);
    if (angle !== axis) orient(angle);
    if (progress !== cached) {
      bend(progress);
      cached = progress;
    }
    output.clearRect(0, 0, canvas.width, canvas.height);
    output.save();
    output.translate(canvas.width / 2 + position.x * canvas.height / 2, (1 - position.y) * canvas.height / 2);
    output.rotate(-rotation);
    output.scale(scale.x * ratio / px, scale.y * ratio / px);
    output.rotate(axis);
    output.translate(-length / 2, -cross / 2 - margin);
    output.shadowColor = 'rgba(29,23,35,.20)';
    output.shadowOffsetY = 6 * ratio * scale.y;
    output.shadowBlur = 8 * ratio * scale.y;
    if (depth < length || radius > 0) output.drawImage(face, 0, 0);
    if (radius > 0) {
      output.shadowColor = 'rgba(27,21,34,.31)';
      output.shadowOffsetX = 3 * ratio * scale.x;
      output.shadowOffsetY = 10 * ratio * scale.y;
      output.shadowBlur = 13 * ratio * scale.y;
      output.drawImage(paper, depth - radius, 0);
    }
    output.restore();
  }
  return {
    reset() { state = initial(); paint(); },
    setPeelProgress(value, motion) {
      const {origin, target: end} = motion;
      state = {...state, progress: Math.max(0, Math.min(1, value)),
        direction: {x: end.x - origin.x, y: origin.y - end.y}};
      paint();
    },
    getRenderSnapshot() {
      return {...state, position: {...state.position}, scale: {...state.scale}, direction: {...state.direction}};
    },
    setRenderSnapshot(next) {
      const {position, scale, direction} = state;
      const changed = position.x !== next.position.x || position.y !== next.position.y ||
        scale.x !== next.scale.x || scale.y !== next.scale.y || state.rotation !== next.rotation ||
        direction.x !== next.direction.x || direction.y !== next.direction.y || state.progress !== next.progress;
      state = next;
      if (changed) paint();
    },
    destroy() {
      destroyed = true;
      canvas.remove();
      for (const layer of [canvas, source, face, paper]) if (layer) layer.width = layer.height = 0;
    }
  };
}
