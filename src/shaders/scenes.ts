import { COMMON } from './common';
import { SCENES_2 } from './scenes2';
import { JULIA_DEEP, MANDEL_DEEP } from './deep';
import { SCENES_3 } from './scenes3';
import { SCENES_4 } from './scenes4';

export interface SceneDef {
  id: string;
  name: string;
  /** Relative GPU cost: the renderer uses it to pick a starting resolution. */
  cost: number;
  frag: string;
  /** How far in you can zoom before the scene runs out of detail. */
  maxZoom: number;
  /** Fractal units per screen height at zoom 1 (keeps drag-to-pan 1:1). */
  panScale?: number;
  /** Deep-zoom scenes use the high-precision perturbation engine. */
  deep?: { julia: boolean; homeX: number; homeY: number };
  /** Can fly forever (fly mode only visits these). */
  endless?: boolean;
  /** The scene's own forward motion, in log-zoom per second (drives the speed effects). */
  flight?: number;
  /** Pan limits [minX, maxX, minY, maxY] that keep the subject in view. */
  panLimit?: [number, number, number, number];
  /** Played with the fingers through the hand rig (input/handrig.ts); face and body are ignored. */
  hands?: boolean;
}

// ---------------------------------------------------------------------------
// 2. Mandelbulb: raymarched 3D power fractal.
// Sculpt: x = power, y / z = twist the angles, claw = melt into a Julia bulb.
// ---------------------------------------------------------------------------
const mandelbulb = COMMON + /* glsl */ `
float gPower;
vec2 gPhase;
float gJulia;
vec3 gJC;

float bulbDE(vec3 p, out vec4 trap) {
  vec3 z = p;
  float dr = 1.0;
  float r = 0.0;
  trap = vec4(1e9);
  vec3 c = mix(p, gJC, gJulia);
  for (int i = 0; i < 10; i++) {
    r = length(z);
    if (r > 2.0) break;
    float th = acos(clamp(z.z / r, -1.0, 1.0));
    float ph = atan(z.y, z.x);
    dr = pow(r, gPower - 1.0) * gPower * dr + 1.0 - gJulia;
    float zr = pow(r, gPower);
    th = th * gPower + gPhase.x;
    ph = ph * gPower + gPhase.y;
    z = zr * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th)) + c;
    trap = min(trap, vec4(abs(z), dot(z, z)));
  }
  return 0.5 * log(r) * r / dr;
}

float mapScene(vec3 p, out vec4 trap) {
  return bulbDE(p, trap);
}

vec3 calcNormal(vec3 p, float eps) {
  vec4 t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapScene(p + k.xyy * eps, t) +
    k.yyx * mapScene(p + k.yyx * eps, t) +
    k.yxy * mapScene(p + k.yxy * eps, t) +
    k.xxx * mapScene(p + k.xxx * eps, t));
}

void main() {
  vec2 uv = screenUV();
  gPower = 8.0 + 2.5 * sin(uTime * 0.08 + uMorph * 3.0) + 1.2 * uBass + 3.0 * uShape.x;
  gPower = max(gPower, 2.5);
  gPhase = vec2(0.9 * uShape.y + 0.25 * sin(uTime * 0.11), 1.2 * uShape.z + 0.3 * sin(uTime * 0.07));
  gJulia = clamp(uShape.w * 0.6, 0.0, 0.6);
  gJC = 0.65 * vec3(sin(uTime * 0.13), cos(uTime * 0.11), sin(uTime * 0.07 + 1.0));

  // Fly mode skims just above the surface, circling and weaving over the poles forever.
  float fd = uFlyDist * 0.32;
  float yaw = uRot + uTime * 0.06 + uTilt.x * 1.2 + uPan.x + fd;
  float pitch = clamp(0.35 + uTilt.y * 0.9 + uPan.y + uFly * 0.75 * sin(fd * 0.37), -1.3, 1.3);
  float flyR = 1.52 + 0.12 * sin(fd * 0.61) - 0.05 * uBass;
  float dist = mix(3.3 / clamp(uZoom, 0.5, 6.0), flyR / pow(clamp(uZoom, 0.5, 4.0), 0.05), uFly);
  vec3 dir = vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
  vec3 ro = dist * dir;
  // Look ahead along the flight and down into the surface.
  vec3 ahead = normalize(vec3(cos(yaw), 0.0, -sin(yaw)));
  vec3 ta = mix(vec3(0.0), ro + ahead * 0.55 - dir * 1.0, uFly);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.6 * fw);

  // Bounding sphere so empty pixels stay cheap.
  float b = dot(ro, rd);
  float cc = dot(ro, ro) - 2.1;
  float h = b * b - cc;

  vec3 bg = mix(pal(0.65) * 0.05, pal(0.15) * 0.18, smoothstep(-0.6, 0.8, uv.y + 0.3));
  vec3 col = bg;
  float glow = 0.0;

  if (h > 0.0) {
    h = sqrt(h);
    float t = max(-b - h, 0.0);
    float tmax = -b + h;
    vec4 trap = vec4(0.0);
    bool hit = false;
    int steps = 0;
    for (int i = 0; i < 160; i++) {
      vec3 p = ro + rd * t;
      float d = mapScene(p, trap);
      glow += exp(-d * 30.0) * 0.02;
      float eps = 0.0006 * t;
      if (d < eps) { hit = true; break; }
      t += d * 0.9;
      steps = i;
      if (t > tmax) break;
    }
    if (hit) {
      vec3 p = ro + rd * t;
      vec3 n = calcNormal(p, 0.0005 * t);
      vec3 l1 = normalize(vec3(0.6, 0.8, -0.4));
      vec3 l2 = normalize(vec3(-0.7, -0.2, 0.6));
      float dif1 = clamp(dot(n, l1), 0.0, 1.0);
      float dif2 = clamp(dot(n, l2), 0.0, 1.0);
      float ao = clamp(1.0 - float(steps) / 130.0, 0.0, 1.0);
      ao = pow(ao, 1.5);
      // Orbit-trap colouring: each axis the orbit grazes adds its own hue.
      vec3 base = pal(sqrt(trap.w) * 0.45 + 0.1 + uTime * 0.01);
      base = mix(base, pal(0.33 + trap.x * 1.4 + uTime * 0.02), smoothstep(0.45, 0.0, trap.x) * 0.75);
      base = mix(base, pal(0.7 + trap.z * 1.4 - uTime * 0.015), smoothstep(0.35, 0.0, trap.z) * 0.6);
      float fres = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 3.0);
      col = base * (0.15 + 0.9 * dif1 * ao) + pal(0.55) * dif2 * 0.3 * ao;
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
// 3. Kaleido tunnel: log-polar infinite zoom through a mirrored fold fractal.
// Sculpt: x = mirror count, y = fold angle, spread = fold offset, claw = density.
// ---------------------------------------------------------------------------
const kaleido = COMMON + /* glsl */ `
void main() {
  vec2 uv = screenUV();
  uv += uTilt * 0.15 * length(uv);
  uv = rot2(uRot + uTime * 0.03) * uv;

  float r = length(uv) + 1e-4;
  float a = atan(uv.y, uv.x);

  // Mirror segments: 4..13.
  float seg = floor(4.0 + 9.0 * clamp(uMorph * 0.7 + 0.3 + 0.45 * uShape.x, 0.0, 1.0));
  float sa = TAU / seg;
  a = mod(a, sa);
  a = abs(a - 0.5 * sa);

  // Log-polar: moving along log(r) is an endless zoom into the centre.
  // uTime already runs faster with the music, so this never jumps backwards.
  float lrRaw = log(r) - uTime * 0.18 - uFlyDist;
  // Folding the repeat makes the seams between rings continuous.
  float lr = abs(mod(lrRaw, 0.9) - 0.45);
  vec2 p = vec2(a, lr) * (2.2 / uZoom) + uPan;
  float px = 2.2 / (uZoom * unitPx() * r);
  float fs = 1.6 + 0.3 * uShape.w;
  float scale = 1.0;
  float lines = 0.0;
  float halo = 0.0;
  float orbit = 0.0;
  float hueAcc = 0.0;
  float w = 1.0;
  float ang = 0.55 + 0.25 * sin(uTime * 0.07) + 0.08 * uBass + 0.5 * uShape.y;
  vec2 off = vec2(0.42 + 0.2 * uMorph + 0.16 * uShape.z, 0.3 + 0.05 * sin(uTime * 0.13) - 0.1 * uShape.z);
  for (int i = 0; i < 7; i++) {
    p = abs(p) - off;
    p = rot2(ang) * p;
    p *= fs;
    scale *= fs;
    float d = abs(p.y) / scale;
    float li = exp(-d / (px * 1.2));
    lines += w * li;
    halo += w * exp(-d / (px * 10.0));
    orbit += w * exp(-dot(p, p) * 2.0);
    // Each level tints its own lines, so the pattern carries several hues.
    hueAcc += w * li * float(i);
    w *= 0.58;
  }
  float hueT = orbit * 0.25 - lrRaw * 0.12 + uTime * 0.02;
  float lvl = hueAcc / max(lines, 1e-3);
  vec3 col = pal(hueT + lvl * 0.11) * (lines * (0.7 + 0.7 * uIntensity) + halo * (0.08 + 0.25 * uMid + 0.35 * uBeat));
  col += pal(hueT + 0.5) * 0.14 * orbit * (0.5 + uLevel);
  // Darken towards the vanishing point so it reads as depth.
  col *= smoothstep(0.0, 0.35, r);
  col *= 1.0 + 0.35 * uBeat;
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4. Apollonian cathedral: fly through an inversion-sphere packing.
// Sculpt: x / claw = sphere inflation, y / spread = stretch the packing cells.
// ---------------------------------------------------------------------------
const apollonian = COMMON + /* glsl */ `
float gK;
vec3 gBox;

float apoDE(vec3 p, out vec4 trap) {
  float scale = 1.0;
  trap = vec4(1e9);
  for (int i = 0; i < 9; i++) {
    p = gBox * (-1.0 + 2.0 * fract(0.5 * p / gBox + 0.5));
    float r2 = dot(p, p);
    trap = min(trap, vec4(abs(p), r2));
    float k = gK / r2;
    p *= k;
    scale *= k;
  }
  return 0.25 * abs(p.y) / scale;
}

vec3 apoNormal(vec3 p, float e) {
  vec4 t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * apoDE(p + k.xyy * e, t) +
    k.yyx * apoDE(p + k.yyx * e, t) +
    k.yxy * apoDE(p + k.yxy * e, t) +
    k.xxx * apoDE(p + k.xxx * e, t));
}

void main() {
  vec2 uv = screenUV();
  gK = 1.15 + 0.12 * uMorph + 0.04 * sin(uTime * 0.13) + 0.012 * uLevel + 0.09 * uShape.x + 0.1 * uShape.w;
  gBox = vec3(sh(uShape.y, 0.82, 1.22), 1.0, sh(uShape.z, 0.82, 1.22));

  // Always forward: uTime already speeds up with the music (multiplying it by the
  // live energy made the flight lurch backwards whenever the music got quieter).
  float tt = uTime * 0.07 + uFlyDist * 0.22;
  vec3 ro = vec3(0.6 * cos(tt * 1.3), 0.9 + 0.25 * sin(tt * 0.9), tt * 2.0);
  ro.xy += uPan * 0.3;
  // Look where the path is heading (its tangent), so it reads as flying in.
  vec3 vel = vec3(-0.78 * sin(tt * 1.3), 0.225 * cos(tt * 0.9), 2.0);
  vec3 fw = normalize(normalize(vel) + vec3(uTilt.x * 0.5, -0.12 + uTilt.y * 0.4, 0.0));
  vec3 upv = vec3(sin(uRot), cos(uRot), 0.0);
  vec3 rt = normalize(cross(upv, fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + (1.3 * clamp(uZoom, 0.4, 4.0)) * fw);

  float t = 0.01;
  vec4 trap = vec4(0.0);
  bool hit = false;
  int steps = 0;
  float glow = 0.0;
  for (int i = 0; i < 170; i++) {
    float d = apoDE(ro + rd * t, trap);
    glow += exp(-d * 60.0) * 0.012;
    if (d < 0.0003 * t) { hit = true; break; }
    t += d;
    steps = i;
    if (t > 12.0) break;
  }

  vec3 fog = pal(0.6) * 0.08 + pal(0.1) * 0.05 * (1.0 + uLevel);
  vec3 col = fog;
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = apoNormal(p, 0.0004 * t);
    vec3 l = normalize(vec3(0.3, 0.9, 0.4));
    float dif = clamp(dot(n, l), 0.0, 1.0);
    float ao = pow(clamp(1.0 - float(steps) / 170.0, 0.0, 1.0), 2.0);
    vec3 base = pal(sqrt(trap.w) * 0.6 + 0.2 + 0.05 * p.z);
    base = mix(base, pal(0.45 + trap.x * 2.0 + uTime * 0.02), smoothstep(0.3, 0.0, trap.x) * 0.7);
    base = mix(base, pal(0.85 + trap.z * 2.0), smoothstep(0.25, 0.0, trap.z) * 0.55);
    col = base * (0.1 + 0.9 * dif) * ao;
    col += pal(0.8) * pow(1.0 - abs(dot(n, rd)), 4.0) * 0.5 * (0.5 + uIntensity);
    col = mix(col, fog, 1.0 - exp(-0.06 * t * t));
  }
  col += pal(0.35 + uMid * 0.3) * glow * (0.3 + 0.7 * uIntensity + 1.1 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

const BASE: SceneDef[] = [
  { id: 'julia', name: 'Julia Bloom', cost: 2, frag: JULIA_DEEP, maxZoom: 1e28, panScale: 2.0, deep: { julia: true, homeX: 0, homeY: 0 }, endless: true },
  { id: 'bulb', name: 'Mandelbulb', cost: 4, frag: mandelbulb, maxZoom: 6 },
  { id: 'kaleido', name: 'Kaleido Tunnel', cost: 1, frag: kaleido, maxZoom: 2.5, endless: true, flight: 0.15 },
  { id: 'apollonian', name: 'Apollonian Cathedral', cost: 3, frag: apollonian, maxZoom: 4, endless: true, flight: 0.25 },
];

const DEEP_DIVE: SceneDef = {
  id: 'deep',
  name: 'Deep Dive',
  cost: 3,
  frag: MANDEL_DEEP,
  maxZoom: 1e30,
  panScale: 2.8,
  deep: { julia: false, homeX: -0.6, homeY: 0 },
  endless: true,
};

export const SCENES: SceneDef[] = [...BASE, ...SCENES_2, DEEP_DIVE, ...SCENES_3, ...SCENES_4];
