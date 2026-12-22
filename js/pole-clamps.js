import * as THREE from './three.module.js';

// Build a single indexed casting at the reference diameter. Both instances
// share the vertex buffers and the shader, including the enamel nameplate.
const BORE = 4.2;
const TAU = 2 * Math.PI;

function nameplate() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = '#142a41';
  c.fillRect(0, 0, 512, 128);
  c.strokeStyle = '#c0d0db';
  c.lineWidth = 4;
  c.strokeRect(10, 10, 492, 108);
  // Draw the four glyphs directly to make the plate independent of fonts.
  c.lineWidth = 12;
  c.fillStyle = c.strokeStyle = '#edf5ff';
  c.beginPath();
  c.moveTo(40, 42); c.lineTo(82, 42);
  c.moveTo(61, 42); c.lineTo(61, 92);
  c.moveTo(100, 42); c.lineTo(120, 42); c.lineTo(120, 72);
  c.bezierCurveTo(120, 93, 90, 93, 90, 74);
  c.moveTo(161, 59); c.bezierCurveTo(161, 34, 194, 34, 194, 59);
  c.lineTo(194, 69); c.bezierCurveTo(194, 94, 161, 94, 161, 69);
  c.closePath();
  c.moveTo(207, 42); c.lineTo(242, 42); c.lineTo(219, 91);
  c.stroke();
  const bars = '211312132111213321122122112211131312231121113';
  let x = 274;
  for (let i = 0; i < bars.length; i++) {
    const width = 2.65 * Number(bars[i]);
    if (i%2 === 0) c.fillRect(x, 34, width, 60);
    x += width;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

function clampGeometry() {
  const pos = [], normal = [], uv = [], finish = [], indices = [];
  const geo = new THREE.BufferGeometry();
  // Local +Z is outward. The strap and the plate bend around the pole, while
  // each screw uses a rigid tangent frame so its circular head stays round.
  function mount(angle, base, type, gain, curved = false, y0 = 0) {
    return (x,y,z, nx,ny,nz, u,v, ao = 1) => {
      if (angle == null) {
        pos.push(x,z,-y);
        normal.push(nx,nz,-ny);
      } else {
        const a = curved ? angle + x / BORE : angle;
        const s = Math.sin(a), c = Math.cos(a);
        const depth = BORE + base + z;
        const tx = curved ? 0 : x;
        pos.push(depth*s + tx*c, y0+y, depth*c - tx*s);
        normal.push(nz*s + nx*c, ny, nz*c - nx*s);
      }
      uv.push(u,v);
      finish.push(type,gain*ao);
    };
  }

  // A lathed profile in (radius, axial offset). Split the normals at the
  // chamfers. Six sides give the spanner flats their own normals as well.
  function lathe(add, profile, sides, roll = 0) {
    const step = TAU / sides;
    for (let j = 1; j < profile.length; j++) {
      const [r0,z0,ao0] = profile[j-1], [r1,z1,ao1] = profile[j];
      const len = Math.hypot(z1-z0, r0-r1);
      const nr = (z1-z0)/len, nz = (r0-r1)/len;
      for (let i = 0; i < sides; i++) {
        const share = sides !== 6 && i > 0;
        const k = pos.length / 3 - (share ? 2 : 0);
        for (let corner = share ? 1 : 0; corner < 2; corner++) {
          const t = (i+corner)*step + roll;
          const n = sides === 6 ? (i+.5)*step + roll : t;
          const nx = nr*Math.cos(n), ny = nr*Math.sin(n);
          const x = Math.cos(t), y = Math.sin(t);
          add(r0*x, r0*y, z0, nx,ny,nz, t/TAU, z0, ao0);
          add(r1*x, r1*y, z1, nx,ny,nz, t/TAU, z1, ao1);
        }
        if (r0) indices.push(k,k+2,k+1);
        if (r1) indices.push(k+1,k+2,k+3);
      }
    }
  }

  // Project the edge loops of a subdivided box onto a small fillet.
  function block(add, width, height, depth, fillet, segments = 1) {
    const box = new THREE.BoxGeometry(2,2,2,segments+2,3,3);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const offset = pos.length / 3;
    for (let i = 0; i < box.attributes.position.count; i++) {
      v.fromBufferAttribute(box.attributes.position, i);
      n.set(Math.trunc(v.x), Math.trunc(v.y), Math.trunc(v.z)).normalize();
      v.x = (n.x ? Math.sign(n.x) : v.x*(segments+2)/segments) * (width/2-fillet);
      v.y = (n.y ? Math.sign(n.y) : v.y*3) * (height/2-fillet);
      v.z = (n.z ? Math.sign(n.z) : v.z*3) * (depth/2-fillet);
      v.addScaledVector(n, fillet);
      add(v.x,v.y,v.z, n.x,n.y,n.z, v.x/width+.5, v.y/height+.5);
    }
    for (const index of box.index.array) indices.push(offset + index);
    box.dispose();
  }

  // Locate the gasket just inside the cylindrical wall. The rolled steel lip
  // wraps around it, including the undersides visible at oblique angles.
  lathe(mount(null,0,0,1), [
    [4.19,-.276],[4.235,-.276],[4.25,-.26],[4.25,-.243],
    [4.28,-.243],[4.303,-.221],[4.303,.221],[4.28,.243],
    [4.25,.243],[4.25,.26],[4.235,.276],[4.19,.276]
  ], 192);

  function bolt(angle, base, scale) {
    const s = points => points.map(([r,z,ao]) => [r*scale,z*scale,ao]);
    lathe(mount(angle,base,1,.91),s([
      [.196,-.018,.32],[.206,.012,.58],[.206,.026],[.186,.042],[.16,.042,.82],[.15,.035,.48],[0,.035,.42]
    ]),32);
    lathe(mount(angle,base,1,1.06),s([
      [.135,.034,.38],[.16,.055,.74],[.16,.121],[.135,.144],[.083,.144],
      [.07,.131,.65],[.07,.105,.22],[0,.105,.33]
    ]),6,angle+.17);
  }

  for (const half of [0,Math.PI]) {
    // The saddle, two rolled reinforcement ribs, and its central fastener.
    const saddle = half + .34;
    block(mount(saddle,.11,1,.84,true),.752,.67,.143,.028,12);
    for (const side of [-1,1]) {
      block(mount(saddle+side*.068,.19,1,.88,true),.046,.65,.034,.012);
      bolt(half + side*.71,.104,.61);
    }
    bolt(saddle,.181,1);

    // Recess the enamel into a raised, rolled rim.
    block(mount(half-.335,.108,1,.8,true),1.59,.389,.062,.022,24);
    block(mount(half-.335,.14,2,1,true),1.55,.355,.022,.009,24);

    const end = half+Math.PI/2;
    block(mount(end,.163,1,.78),.84,.894,.325,.048);
    block(mount(end,.298,1,.94),.908,.939,.106,.037);
    block(mount(end,.398,1,.78),.79,.86,.126,.044);
    for (const y of [-.207,.207]) {
      lathe(mount(end,.45,1,.83,false,y), [
        [.172,0,.55],[.181,.019,.85],[.181,.058],[.17,.069,.7],[.083,.069,.32]
      ],24);
      lathe(mount(end,.51,1,.89,false,y), [
        [.158,0,.53],[.19,.036,.78],[.19,.237],[.156,.27],[.09,.27,.53]
      ],6,y*.64);
      lathe(mount(end,.77,3,.79,false,y), [
        [.105,0,.47],[.105,.063],[.105,.45],[.085,.47],[0,.47,.81]
      ],24);
    }
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal,3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('finish', new THREE.Float32BufferAttribute(finish,2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const clampVertex = `
  attribute vec2 finish;
  varying vec2 vUv, vFinish;
  varying vec3 vNormal, vLocal, vEye;
  void main() {
    vUv = uv;
    vFinish = finish;
    vLocal = position;
    vNormal = normalMatrix * normal;
    vec4 view = modelViewMatrix * vec4(position,1.);
    vEye = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;

const clampFragment = `
  uniform sampler2D plate;
  uniform float spotStrength;
  varying vec2 vUv, vFinish;
  varying vec3 vNormal, vLocal, vEye;

  float grain(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.103,.0973));
    q += dot(q,q.yzx + 33.33);
    return fract((q.x + q.y)*q.z) - .5;
  }
  float streak(float t, float width) {
    float d = t / width;
    return exp2(-d*d);
  }

  // Wide softboxes run along the machining direction. A second narrow
  // source picks out the facets as they roll through grazing incidence.
  vec3 steel(vec3 n, vec3 eye) {
    vec3 r = reflect(-eye,n);
    float y = r.y;
    float soft = streak(r.x+.65,.55)*smoothstep(-.32,.5,r.z);
    float key = streak(r.x+.48,.175)*smoothstep(.0,.4,r.z);
    float rim = streak(r.x-.36,.19)*smoothstep(.22,.87,-r.z);
    float glint = streak(y-.7,.15) + streak(y+.78,.11);
    float lum = .33 + .18*r.z - .092*r.x + .23*soft + .12*key
      + .39*rim + .38*glint + .052*y;
    lum += .37*streak(y-.91,.043) + .24*streak(r.z+.62,.125);
    return vec3(.931,.981,1.07)*lum + vec3(.08,.054,-.018)*soft;
  }

  void main() {
    vec3 eye = normalize(vEye);
    vec3 n = normalize(vNormal);
    float y = vLocal.y;
    float a = mod(atan(vLocal.x, vLocal.z)+1.5707963, 3.14159265) - 1.5707963;
    vec3 metal = steel(n,eye);
    float gloss = pow(1. - clamp(dot(n,eye),0.,1.),4.);
    float finish = vFinish.x;
    float gain = vFinish.y;
    if (finish < .5) {
      // Fade fine grooves at a distance, keeping the long brushed grain
      // locked to the strap instead of to the screen.
      float micro = 1.-smoothstep(.004,.015,fwidth(y));
      metal += .034 * grain(floor(vec2(a*6.,y*76.)))
        + .055 * micro * grain(floor(vec2(a*20.,y*190.)));
      gain *= 1. + y*.12 - .43*smoothstep(.225,.272,abs(y));
      gain *= 1. - .14*streak(abs(y)-.207,.007);
      // Local contact occlusion behind the saddle, its washers and plate.
      float shoulder = abs(a-.34)*4.2;
      float washer = length(vec2((abs(a)-.71)*4.2, y+.023));
      float badge = max(abs(a+.335)*4.2-.796,abs(y+.008)-.197);
      gain *= .55 + .45*smoothstep(.365,.47,shoulder);
      gain *= .56 + .44*smoothstep(.114,.192,washer);
      gain *= .71 + .29*smoothstep(-.008,.04,badge);
    } else if (finish < 1.5) {
      float h = length(vLocal.xz)-4.2;
      vec2 delta = vec2((a-.34)*4.2,y+.035);
      float end = abs(vLocal.z);
      float head = length(vec2(end,abs(y)-.207));
      gain *= .63 + .37*smoothstep(.20,.30,length(delta)+max(0.,h-.189)*4.);
      gain *= .53 + .47*smoothstep(.178,.257,head+max(0.,h-.466)*3.);
      gain *= 1. - .32*streak(abs(delta.x)-.263,.018)*step(.15,h)*step(h,.183);
      gain *= 1. - .37*streak(abs(vLocal.x)-4.45,.035);
      // Fine bead blasting and the lighter edges of machined faces.
      metal += .051 * grain(floor(vec2(a*420.,y*130.)));
      metal += .184 * streak(reflect(-eye,n).y-.53,.074);
      metal += .095 * streak(y-.279,.084) - .092 * streak(y+.295,.112);
    } else if (finish < 2.5) {
      gl_FragColor = vec4(texture2D(plate,vUv).rgb + metal*.038 + gloss*.15,1.);
      return;
    } else {
      // Helical ridges of the exposed thread. Width follows the projected
      // footprint, so the pitch does not shimmer on smaller displays.
      float phase = vUv.y/.039 - vUv.x;
      float thread = cos(6.2831853*phase);
      float vis = (1. - smoothstep(.26,.59,fwidth(phase))) * (1.-smoothstep(.45,.459,vUv.y));
      gain *= 1. + vis*(.29*thread - .15*cos(12.56637*phase));
    }
    gl_FragColor = vec4((metal*gain + .13*gloss) * (1. - .185*spotStrength),1.);
  }
`;

export function createPoleClamps(parent, radius, clampY, spotStrength={value:0}) {
  const geometry = clampGeometry();
  const material = new THREE.ShaderMaterial({
    vertexShader: clampVertex,
    fragmentShader: clampFragment,
    uniforms: { spotStrength, plate: { value: nameplate() } },
  });
  for (const sign of [1,-1]) {
    const mesh = new THREE.Mesh(geometry,material);
    mesh.name = sign > 0 ? 'pole-clamp-top' : 'pole-clamp-bottom';
    mesh.position.y = sign * clampY;
    mesh.scale.setScalar(radius / BORE);
    parent.add(mesh);
  }
}
