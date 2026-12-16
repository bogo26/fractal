import { COMMON } from './common';
import { SCENES_2 } from './scenes2';

export interface SceneDef {
  id: string;
  name: string;
  /** Relative GPU cost: the renderer uses it to pick a starting resolution. */
  cost: number;
  frag: string;
}

// ---------------------------------------------------------------------------
// 1. Julia bloom: a 2D Julia set whose constant orbits the Mandelbrot boundary.
// ---------------------------------------------------------------------------
const julia = COMMON + /* glsl */ `
void main() {
  vec2 uv = screenUV();
  // Head tilt gives a subtle perspective skew, so 2D scenes respond to it too.
  uv *= 1.0 + 0.25 * dot(uv, uTilt);
  uv = rot2(uRot) * uv;

  float zoom = 1.3 * uZoom * (1.0 + 0.04 * uBass);
  vec2 z = uv * (2.6 / zoom) + uPan;

  float t = uTime * 0.05 + uMorph * 2.4;
  // Walk the constant around the main cardioid edge, where Julia sets are richest.
  vec2 cc = 0.5 * vec2(cos(t), sin(t));
  vec2 c = cc - 0.25 * vec2(cos(2.0 * t), sin(2.0 * t));
  c *= 1.0 + 0.012 * sin(uTime * 0.7) + 0.02 * uMid;

  const int MAXI = 260;
  float trap = 1e9;
  float trapLine = 1e9;
  float n = 0.0;
  float r2 = 0.0;
  vec2 trapCenter = 0.35 * vec2(cos(uTime * 0.21), sin(uTime * 0.17));
  for (int i = 0; i < MAXI; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    r2 = dot(z, z);
    trap = min(trap, abs(length(z - trapCenter) - (0.45 + 0.2 * uBass)));
    trapLine = min(trapLine, abs(z.y + 0.3 * sin(z.x * 2.0 + uTime * 0.3)));
    if (r2 > 1024.0) break;
    n += 1.0;
  }

  vec3 col;
  float edge = 1.0; // 0 far outside the set, 1 near/inside it
  if (n >= float(MAXI)) {
    // Interior: deep, slowly breathing colour from the trap.
    col = pal(trap * 1.5 + 0.6) * 0.16 * (0.5 + uLevel);
  } else {
    float sn = n - log2(log2(r2)) + 4.0;
    edge = smoothstep(3.0, 40.0, sn);
    col = pal(sn * 0.025 + uTime * 0.015) * (0.06 + 1.25 * pow(edge, 1.6));
    col *= 0.65 + 0.35 * cos(sn * 0.35 - uTime * (0.6 + 2.0 * uMid));
  }
  float glow = exp(-trap * (16.0 - 6.0 * uIntensity)) * (0.15 + 0.85 * edge);
  col += pal(trap * 3.0 + 0.3 + uHigh * 0.5) * glow * (0.45 + 0.8 * uIntensity + 0.8 * uBeat);
  col += pal(0.8) * exp(-trapLine * 60.0) * 0.2 * (uHigh + 0.2) * edge;

  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 2. Mandelbulb: raymarched 3D power fractal; power morphs with the music.
// ---------------------------------------------------------------------------
const mandelbulb = COMMON + /* glsl */ `
float gPower;

float bulbDE(vec3 p, out float trap) {
  vec3 z = p;
  float dr = 1.0;
  float r = 0.0;
  trap = 1e9;
  for (int i = 0; i < 9; i++) {
    r = length(z);
    if (r > 2.0) break;
    float th = acos(clamp(z.z / r, -1.0, 1.0));
    float ph = atan(z.y, z.x);
    dr = pow(r, gPower - 1.0) * gPower * dr + 1.0;
    float zr = pow(r, gPower);
    th *= gPower;
    ph *= gPower;
    z = zr * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th)) + p;
    trap = min(trap, dot(z, z));
  }
  return 0.5 * log(r) * r / dr;
}

float mapScene(vec3 p, out float trap) {
  return bulbDE(p, trap);
}

vec3 calcNormal(vec3 p, float eps) {
  float t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapScene(p + k.xyy * eps, t) +
    k.yyx * mapScene(p + k.yyx * eps, t) +
    k.yxy * mapScene(p + k.yxy * eps, t) +
    k.xxx * mapScene(p + k.xxx * eps, t));
}

void main() {
  vec2 uv = screenUV();
  gPower = 8.0 + 3.0 * sin(uTime * 0.08 + uMorph * 3.0) + 1.2 * uBass;

  float yaw = uRot + uTime * 0.06 + uTilt.x * 1.2 + uPan.x;
  float pitch = clamp(0.35 + uTilt.y * 0.9 + uPan.y, -1.3, 1.3);
  float dist = 3.3 / clamp(uZoom, 0.5, 6.0);
  vec3 ro = dist * vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
  vec3 ta = vec3(0.0);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.6 * fw);

  // Bounding sphere so empty pixels stay cheap.
  float b = dot(ro, rd);
  float cc = dot(ro, ro) - 1.44;
  float h = b * b - cc;

  vec3 bg = mix(pal(0.65) * 0.05, pal(0.15) * 0.18, smoothstep(-0.6, 0.8, uv.y + 0.3));
  vec3 col = bg;
  float glow = 0.0;

  if (h > 0.0) {
    h = sqrt(h);
    float t = max(-b - h, 0.0);
    float tmax = -b + h;
    float trap = 0.0;
    bool hit = false;
    int steps = 0;
    for (int i = 0; i < 150; i++) {
      vec3 p = ro + rd * t;
      float d = mapScene(p, trap);
      glow += exp(-d * 30.0) * 0.02;
      float eps = 0.0008 * t;
      if (d < eps) { hit = true; break; }
      t += d * 0.9;
      steps = i;
      if (t > tmax) break;
    }
    if (hit) {
      vec3 p = ro + rd * t;
      vec3 n = calcNormal(p, 0.0006 * t);
      vec3 l1 = normalize(vec3(0.6, 0.8, -0.4));
      vec3 l2 = normalize(vec3(-0.7, -0.2, 0.6));
      float dif1 = clamp(dot(n, l1), 0.0, 1.0);
      float dif2 = clamp(dot(n, l2), 0.0, 1.0);
      float ao = clamp(1.0 - float(steps) / 120.0, 0.0, 1.0);
      ao = pow(ao, 1.5);
      vec3 base = pal(sqrt(trap) * 0.45 + 0.1 + uTime * 0.01);
      float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 3.0);
      col = base * (0.15 + 0.9 * dif1 * ao) + pal(0.55) * dif2 * 0.25 * ao;
      col += fres * pal(0.85 + uHigh * 0.3) * (0.4 + uIntensity);
      vec3 hv = normalize(l1 - rd);
      col += pow(clamp(dot(n, hv), 0.0, 1.0), 40.0) * 0.6 * ao;
      col = mix(col, bg, 1.0 - exp(-0.08 * t * t));
    }
  }
  col += pal(0.3 + uMid * 0.4) * glow * (0.4 + 0.8 * uIntensity + 1.2 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 3. Kaleido tunnel: log-polar infinite zoom through a mirrored inversion fractal.
// ---------------------------------------------------------------------------
const kaleido = COMMON + /* glsl */ `
void main() {
  vec2 uv = screenUV();
  uv += uTilt * 0.15 * length(uv);
  uv = rot2(uRot + uTime * 0.03) * uv;

  float r = length(uv) + 1e-4;
  float a = atan(uv.y, uv.x);

  // Mirror segments: 5..12 depending on morph.
  float seg = floor(5.0 + 7.0 * uMorph);
  float sa = TAU / seg;
  a = mod(a, sa);
  a = abs(a - 0.5 * sa);

  // Log-polar: moving along log(r) is an endless zoom into the centre.
  float speed = 0.12 + 0.2 * uEnergy;
  float lrRaw = log(r) - uTime * speed;
  // Folding the repeat makes the seams between rings continuous.
  float lr = abs(mod(lrRaw, 0.9) - 0.45);
  vec2 p = vec2(a, lr) * (2.2 / uZoom) + uPan;
  // Fold-rotate-scale IFS: crisp, neon-like geometry. Each level draws fainter lines.
  // Analytic pixel size in pattern space (stable across the ring seams).
  float px = 2.2 / (uZoom * unitPx() * r);
  float scale = 1.0;
  float lines = 0.0;
  float halo = 0.0;
  float orbit = 0.0;
  float w = 1.0;
  float ang = 0.55 + 0.25 * sin(uTime * 0.07) + 0.08 * uBass;
  vec2 off = vec2(0.42 + 0.2 * uMorph, 0.3 + 0.05 * sin(uTime * 0.13));
  for (int i = 0; i < 6; i++) {
    p = abs(p) - off;
    p = rot2(ang) * p;
    p *= 1.6;
    scale *= 1.6;
    float d = abs(p.y) / scale;
    lines += w * exp(-d / (px * 1.2));
    halo += w * exp(-d / (px * 10.0));
    orbit += w * exp(-dot(p, p) * 2.0);
    w *= 0.55;
  }
  float hueT = orbit * 0.25 - lrRaw * 0.12 + uTime * 0.02;
  vec3 col = pal(hueT) * (lines * (0.7 + 0.7 * uIntensity) + halo * (0.08 + 0.25 * uMid + 0.35 * uBeat));
  col += pal(hueT + 0.5) * 0.12 * orbit * (0.5 + uLevel);
  // Darken towards the vanishing point so it reads as depth.
  col *= smoothstep(0.0, 0.35, r);
  col *= 1.0 + 0.35 * uBeat;
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4. Apollonian cathedral: fly through an inversion-sphere packing.
// ---------------------------------------------------------------------------
const apollonian = COMMON + /* glsl */ `
float gK;

float apoDE(vec3 p, out float trap) {
  float scale = 1.0;
  trap = 1e9;
  for (int i = 0; i < 8; i++) {
    p = -1.0 + 2.0 * fract(0.5 * p + 0.5);
    float r2 = dot(p, p);
    trap = min(trap, r2);
    float k = gK / r2;
    p *= k;
    scale *= k;
  }
  return 0.25 * abs(p.y) / scale;
}

vec3 apoNormal(vec3 p, float e) {
  float t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * apoDE(p + k.xyy * e, t) +
    k.yyx * apoDE(p + k.yyx * e, t) +
    k.yxy * apoDE(p + k.yxy * e, t) +
    k.xxx * apoDE(p + k.xxx * e, t));
}

void main() {
  vec2 uv = screenUV();
  gK = 1.15 + 0.12 * uMorph + 0.04 * sin(uTime * 0.13) + 0.03 * uBass;

  float tt = uTime * (0.05 + 0.04 * uEnergy);
  vec3 ro = vec3(0.6 * cos(tt * 1.3), 0.9 + 0.25 * sin(tt * 0.9), tt * 2.0);
  ro.xy += uPan * 0.6;
  vec3 fw = normalize(vec3(0.25 * sin(tt * 0.7) + uTilt.x * 0.8, -0.15 + uTilt.y * 0.6, 1.0));
  vec3 upv = vec3(sin(uRot), cos(uRot), 0.0);
  vec3 rt = normalize(cross(upv, fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + (1.3 * clamp(uZoom, 0.4, 4.0)) * fw);

  float t = 0.01;
  float trap = 0.0;
  bool hit = false;
  int steps = 0;
  float glow = 0.0;
  for (int i = 0; i < 160; i++) {
    float d = apoDE(ro + rd * t, trap);
    glow += exp(-d * 60.0) * 0.012;
    if (d < 0.0004 * t) { hit = true; break; }
    t += d;
    steps = i;
    if (t > 12.0) break;
  }

  vec3 fog = pal(0.6) * 0.08 + pal(0.1) * 0.05 * (1.0 + uLevel);
  vec3 col = fog;
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = apoNormal(p, 0.0005 * t);
    vec3 l = normalize(vec3(0.3, 0.9, 0.4));
    float dif = clamp(dot(n, l), 0.0, 1.0);
    float ao = pow(clamp(1.0 - float(steps) / 160.0, 0.0, 1.0), 2.0);
    vec3 base = pal(sqrt(trap) * 0.6 + 0.2 + 0.05 * p.z);
    col = base * (0.1 + 0.9 * dif) * ao;
    col += pal(0.8) * pow(1.0 - abs(dot(n, rd)), 4.0) * 0.5 * (0.5 + uIntensity);
    col = mix(col, fog, 1.0 - exp(-0.06 * t * t));
  }
  col += pal(0.35 + uMid * 0.3) * glow * (0.3 + 0.7 * uIntensity + 1.1 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

const BASE: SceneDef[] = [
  { id: 'julia', name: 'Julia Bloom', cost: 1, frag: julia },
  { id: 'bulb', name: 'Mandelbulb', cost: 4, frag: mandelbulb },
  { id: 'kaleido', name: 'Kaleido Tunnel', cost: 1, frag: kaleido },
  { id: 'apollonian', name: 'Apollonian Cathedral', cost: 3, frag: apollonian },
];

export const SCENES: SceneDef[] = [...BASE, ...SCENES_2];
