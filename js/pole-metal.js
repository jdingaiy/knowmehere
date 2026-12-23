import * as THREE from './three.module.js';

// Sampled across the projected width. The strip is the light reflected by
// the tube, so it stays in place while the zinc grain moves with the metal.
function brushedReflection() {
  const stops = [
    [0, 231,222,208], [.009, 213,202,189], [.036, 201,190,178],
    [.12, 194,184,173], [.22, 197,192,184], [.29, 199,198,194],
    [.346, 208,208,206], [.393, 221,222,221], [.436, 208,209,209],
    [.501, 186,189,192], [.577, 158,163,170], [.64, 136,142,151],
    [.73, 110,115,124], [.827, 82,87,96], [.89, 67,72,80],
    [.917, 72,75,80], [.95, 114,107,99], [.961, 118,109,99],
    [.98, 81,77,75], [.989, 72,69,67], [1, 161,151,139],
  ];
  // Monotone cubic interpolation keeps soft transitions between the
  // reflected light sources, even when the tube is magnified.
  const data = new Uint8Array(1024 * 4);
  for (let ch = 1; ch <= 3; ch++) {
    const slope = stops.slice(1).map(([x, ...rgb], i) =>
      (rgb[ch - 1] - stops[i][ch]) / (x - stops[i][0]));
    const tangent = stops.map((_, i) => {
      const a = slope[i - 1] ?? slope[0];
      const b = slope[i] ?? a;
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    let j = 0;
    for (let i = 0; i < 1024; i++) {
      const x = i / 1023;
      while (x > stops[j + 1][0]) j++;
      const d = stops[j + 1][0] - stops[j][0];
      const t = (x - stops[j][0]) / d;
      const u = 1 - t;
      data[i * 4 + ch - 1] = Math.round(
        u * u * (1 + 2 * t) * stops[j][ch] + t * t * (1 + 2 * u) * stops[j + 1][ch] +
        d * u * t * (u * tangent[j] - t * tangent[j + 1])
      );
      data[i * 4 + 3] = 255;
    }
  }
  return data;
}

// One soft cone above and to the left of the lens. Both the curved zinc
// and the lifted vinyl sample it in world coordinates, in the same frame.
export const spotGLSL = `
  uniform vec3 spotCenter, spotDirection;
  uniform float spotStrength, spotRadius;
  uniform bool leafMask;
  uniform vec4 leafPose, leafA, leafB, leafC;
  const vec3 lampTint = vec3(1.,.976,.933);
  float spotAt(vec3 point, vec3 normal) {
    vec3 ray = spotCenter + spotDirection * 8. - point;
    float depth = max(.5,dot(ray,spotDirection));
    vec3 offset = depth * spotDirection - ray;
    float cone = 8. * length(offset) / (depth * spotRadius);
    if (leafMask && cone < 1.5) {
      // Three soft openings in the same cone. The plate and the paper
      // sample identical world positions, including around the curved edge.
      vec3 right = normalize(cross(vec3(0.,1.,0.),spotDirection));
      vec3 up = cross(spotDirection,right);
      vec2 uv = vec2(dot(offset,right),dot(offset,up)) * (8. / (depth * spotRadius));
      vec2 p = mat2(leafPose.x,-leafPose.y,leafPose.y,leafPose.x) * uv;
      // Warp the aperture in the light plane so its edges follow the
      // surface. Keep a soft shadow between adjacent pools even at full size.
      vec2 sway = leafPose.zw;
      // Leave the centre of the selected sheet fully lit during the sway.
      float edge = smoothstep(.10,.47,length(p));
      p += edge*(.073*sin(p.yx*5.8 + sway*.34) + .032*sin(p*11. - sway.yx*.67 + p.yx*3.));
      float a = length((p-leafA.xy)*leafA.zw);
      float b = length((p-leafB.xy)*leafB.zw);
      float c = length((p-leafC.xy)*leafC.zw);
      float first = min(a,min(b,c));
      float second = min(max(a,b),max(min(a,b),c));
      cone = first + max(0.,1.04-first)*(1.-smoothstep(.025,.36,second-first));
    }
    // A distinct inner pool and a much wider, faint penumbra. Sample
    // both in cone space so the footprint wraps around the cylinder.
    float core = 1. - smoothstep(.68,1.035,cone);
    float spill = 1. - smoothstep(.10,1.31,cone);
    float incidence = max(0.,dot(normal,normalize(ray)));
    return mix(core,spill,.30) * (.64 + .36*incidence);
  }
`;
export function createMetalMaterial(texLoader, spotUniforms, bandY) {
  const reflection = new THREE.DataTexture(brushedReflection(), 1024, 1);
  reflection.minFilter = reflection.magFilter = THREE.LinearFilter;
  reflection.needsUpdate = true;
  const amount = { value: 0 };
  const grain = texLoader.load('assets/texture/satin-zinc.webp', () => { amount.value = 1; });
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.anisotropy = 4;

  return new THREE.ShaderMaterial({
    uniforms: {
      ...spotUniforms, bandY: { value:bandY },
      strip: { value: reflection }, zinc: { value: grain }, amount,
    },
    vertexShader: `
      varying vec3 vMetalWorld;
      varying vec2 vGrain;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        vMetalWorld = world.xyz;
        vGrain = vec2(uv.x * 3., position.y / 8.79646);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      varying vec3 vMetalWorld;
      varying vec2 vGrain;
      uniform sampler2D strip, zinc;
      uniform float amount, bandY;
      ${spotGLSL}
      void main() {
        vec2 n = normalize(vMetalWorld.xz);
        vec2 viewer = normalize(cameraPosition.xz);
        float side = n.x * viewer.y - n.y * viewer.x;
        // Perspective cylinder silhouette. Radius / camera distance = 4.2 / 14.
        float x = .5 + .5 * side * .9539392 / (1. - .3 * dot(n, viewer));
        vec3 colour = texture2D(strip, vec2(x, .5)).rgb;
        // The second pass softens repetitions of brushed imperfections.
        float grain = texture2D(zinc, vGrain).r - .5;
        float mottling = texture2D(zinc, vGrain * vec2(2./3., .42) + .27).r - .5;
        float textureLight = grain * .215 + mottling * .074;
        colour += textureLight * amount;
        float pool = spotAt(vMetalWorld,vec3(n.x,0.,n.y));
        vec3 lit = colour*.425 + lampTint * pool * (.225 + colour*.59);
        // Compress only the brightest part of the reflection. Brushed
        // detail stays visible instead of clipping to a white patch.
        vec3 bright = max(lit-.77,vec3(0.));
        lit -= bright*bright/(bright+.17);
        float join = .78+.22*smoothstep(.276,.366,abs(abs(vMetalWorld.y)-bandY));
        gl_FragColor = vec4(mix(colour,lit,spotStrength)*join, 1.);
      }
    `,
  });
}
