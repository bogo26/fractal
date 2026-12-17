import { COMMON } from './common';
import type { SceneDef } from './scenes';

// Scenes built for the endless-flight feeling: they look fractal and never end,
// without being bound to one exact formula.

// ---------------------------------------------------------------------------
// Infinity Tunnel: fly forever down a winding corridor bored through an endless
// sponge of glowing halls. Rings of light race past on the beat.
// Sculpt: x = hole size, y = corkscrew twist, spread = tunnel width, claw = crumple.
// ---------------------------------------------------------------------------
const tunnel = COMMON + /* glsl */ `
float gHole;
float gTwist;
float gR;
float gCrumple;

vec3 path(float z) {
  return vec3(1.1 * sin(z * 0.19) + 0.6 * sin(z * 0.11 + 1.3), 0.8 * cos(z * 0.15) + 0.4 * sin(z * 0.23), z);
}

float sdBox(vec3 p, vec3 b) {
  vec3 d = abs(p) - b;
  return min(max(d.x, max(d.y, d.z)), 0.0) + length(max(d, 0.0));
}

// The corridor winds along the path; the halls corkscrew around it and can crumple.
vec3 warpQ(vec3 p) {
  vec2 c = path(p.z).xy;
  vec3 q = p;
  q.xy = rot2(gTwist * p.z * 0.12) * (q.xy - c) + c;
  return q + gCrumple * 0.12 * sin(q.yzx * 3.1 + uTime * 0.2);
}

float map(vec3 p, out float level) {
  vec3 q = warpQ(p);
  // An endless sponge: cells of size 2 with holes at three scales.
  vec3 r0 = mod(q + 1.0, 2.0) - 1.0;
  float d = sdBox(r0, vec3(1.0));
  float s = 1.0;
  level = 0.0;
  for (int i = 0; i < 4; i++) {
    vec3 a = mod(r0 * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float da = max(r.x, r.y), db = max(r.y, r.z), dc = max(r.z, r.x);
    float cut = (min(da, min(db, dc)) - gHole) / s;
    if (cut > d) level = float(i);
    d = max(d, cut);
  }
  // Bore the flight tunnel so the way ahead is always open.
  float tube = gR - length(p.xy - path(p.z).xy);
  return max(d, tube);
}

vec3 calcNormal(vec3 p, float e) {
  float t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * e, t) + k.yyx * map(p + k.yyx * e, t) +
                   k.yxy * map(p + k.yxy * e, t) + k.xxx * map(p + k.xxx * e, t));
}

void main() {
  vec2 uv = screenUV();
  gHole = sh(uShape.x, 0.75, 1.25);
  gTwist = 1.2 * uShape.y;
  gR = sh(uShape.z, 0.45, 0.95) + 0.08 * uBass;
  gCrumple = clamp(uShape.w, 0.0, 1.0);

  float z = uTime * 0.8 + uFlyDist * 1.6 + 2.0 * log(max(uZoom, 0.3));
  vec3 ro = path(z);
  vec3 ta = path(z + 1.6);
  vec3 fw = normalize(ta - ro);
  // Look around with pan / tilt, bank into the curves.
  vec2 look = clamp(uPan * 0.25, -0.8, 0.8);
  fw = normalize(fw + vec3(look.x + uTilt.x * 0.6, look.y + uTilt.y * 0.5, 0.0));
  float bank = (path(z + 2.0).x - 2.0 * path(z + 1.0).x + ro.x) * 1.5 + uRot;
  vec3 up = vec3(sin(bank), cos(bank), 0.0);
  vec3 rt = normalize(cross(up, fw));
  up = cross(fw, rt);
  float fov = 1.25 - 0.18 * min(uSpeed, 2.0);
  vec3 rd = normalize(uv.x * rt + uv.y * up + fov * fw);

  float t = 0.02;
  float level = 0.0;
  bool hit = false;
  float glow = 0.0;
  int steps = 0;
  for (int i = 0; i < 120; i++) {
    float d = map(ro + rd * t, level);
    glow += exp(-d * 40.0) * 0.02;
    if (d < 0.0006 * t) { hit = true; break; }
    t += d * 0.8;
    steps = i;
    if (t > 22.0) break;
  }

  float depth = z + t;
  // Far away the corridor dissolves into a glow: the light at the end of the tunnel.
  vec3 fogC = pal(z * 0.02 + 0.55) * (0.05 + 0.1 * uLevel) + pal(0.9) * 0.25 * exp(-length(uv) * 5.0) * smoothstep(8.0, 22.0, t);
  vec3 col = fogC;
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p, 0.0008 * t);
    float ao = pow(clamp(1.0 - float(steps) / 120.0, 0.0, 1.0), 1.6);
    // Headlight, coloured by depth and by which level of holes made this wall.
    float dif = clamp(dot(n, -rd), 0.0, 1.0);
    vec3 base = pal(depth * 0.025 + level * 0.06 + uTime * 0.01);
    col = base * (0.02 + 0.3 * dif * dif) * ao;
    // Neon seams along the edges of the sponge's cubes (two scales of grid).
    vec3 q = warpQ(p);
    vec3 g1 = abs(fract(q * 1.5) - 0.5) / 1.5;
    vec3 g2 = abs(fract(q * 4.5) - 0.5) / 4.5;
    float m1 = max(min(g1.x, g1.y), min(max(g1.x, g1.y), g1.z));
    float m2 = max(min(g2.x, g2.y), min(max(g2.x, g2.y), g2.z));
    float lw = 0.004 + 0.0012 * t;
    float seam = exp(-m1 / lw) + 0.45 * exp(-m2 / (lw * 0.7));
    col += pal(0.5 + depth * 0.025) * seam * (0.7 + 0.9 * uHigh + 0.6 * uIntensity) * (0.3 + 0.7 * ao);
    // Rings of light racing towards you, brighter on the beat.
    float ring = exp(-abs(fract(p.z * 0.25 - uTime * 0.6) - 0.5) * 30.0);
    col += pal(0.1 + depth * 0.05) * ring * (0.25 + 1.3 * uBeat) * dif * ao;
    col = mix(col, fogC, 1.0 - exp(-0.02 * t * t));
  }
  col += pal(0.3 + uMid * 0.3 + depth * 0.02) * glow * (0.25 + 0.6 * uIntensity + 0.9 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Infinite Bloom: an endlessly nested mandala. Each layer opens out of the centre,
// grows past you and fades, while the next one is already blooming inside it.
// Seamless forever: every layer is the same motif at the next scale.
// Sculpt: x = petal count, y = fold angle, spread = petal width, claw = density.
// ---------------------------------------------------------------------------
const bloom = COMMON + /* glsl */ `
const float LAYER = 1.0986; // log(3): each layer is 3x the next

// The motif: a folded, glowing rosette. Returns line glow, petal fill and a hue offset.
vec3 motif(vec2 p, float px, float seed) {
  float petals = floor(sh(uShape.x, 5.0, 12.0)) + (seed > 0.5 ? 1.0 : 0.0);
  float a = atan(p.y, p.x);
  float r = length(p);
  float sa = TAU / petals;
  a = abs(mod(a + seed * 3.0, sa) - 0.5 * sa);
  vec2 q = r * vec2(cos(a), sin(a));
  float lines = 0.0;
  float fill = 0.0;
  float w = 1.0;
  float sc = 1.0;
  float ang = 0.42 + 0.3 * uShape.y + 0.05 * sin(uTime * 0.11 + seed * 6.0);
  vec2 off = vec2(0.55 + 0.12 * uShape.z, 0.18 + 0.05 * uMorph);
  float fs = 1.7 + 0.35 * uShape.w;
  for (int i = 0; i < 5; i++) {
    q = abs(q) - off;
    q = rot2(ang) * q;
    q *= fs;
    sc *= fs;
    float d = abs(q.y) / sc;
    lines += w * (exp(-d / (px * 1.3)) + 0.12 * exp(-d / (px * 14.0)));
    fill += w * exp(-dot(q, q) * 0.6);
    w *= 0.62;
  }
  // A soft ring at the motif's edge, where the next layer takes over.
  lines += 0.7 * exp(-abs(r - 1.0) / (px * 1.6));
  return vec3(lines, fill, petals);
}

void main() {
  vec2 uv = screenUV();
  uv += uTilt * 0.12 * length(uv);
  uv = rot2(uRot) * uv;
  // Travel: one layer every LAYER units of log-zoom.
  float travel = uTime * 0.25 + uFlyDist + log(max(uZoom, 0.3));
  float fl = travel / LAYER;
  float k0 = floor(fl);
  float t = fl - k0;
  float r = length(uv) + 1e-5;
  vec3 col = pal(0.62) * 0.02;
  for (int i = -1; i < 5; i++) {
    float fi = float(i);
    // Absolute layer number: stays with the layer as it grows, so nothing pops.
    float n = k0 + fi;
    float scale = exp((fi + 1.0 - t) * LAYER) * 0.55;
    vec2 p = uv * scale + uPan * 0.05;
    // Every layer turns its own way, a parallax of spinning mandalas.
    p = rot2(n * 0.7 + uTime * (0.03 + 0.015 * mod(n, 3.0))) * p;
    float px = scale / unitPx();
    float seed = fract(sin(n * 12.9898) * 43758.5453);
    vec3 m = motif(p, px, seed);
    // Each layer shows in its own ring; it fades in small and fades out as it grows past.
    float pr = length(p);
    float vis = smoothstep(0.1, 0.32, pr) * smoothstep(1.2, 0.85, pr);
    vis *= smoothstep(0.0, 1.0, fi + 1.0 - t) * smoothstep(5.0, 3.8, fi + 1.0 - t);
    float hue = n * 0.13 + seed * 0.2 + uTime * 0.01;
    col += pal(hue) * m.x * vis * (0.6 + 0.5 * uIntensity + 0.6 * uBeat);
    col += pal(hue + 0.45) * m.y * m.y * vis * 0.05 * (0.6 + uMid);
  }
  // Light pouring out of the centre, the place you're flying into.
  col += pal(0.9 + uHigh * 0.2) * exp(-r * 9.0) * (0.25 + 0.8 * uBeat + 0.3 * uLevel);
  outColor = vec4(col, 1.0);
}
`;

export const SCENES_3: SceneDef[] = [
  { id: 'tunnel', name: 'Infinity Tunnel', cost: 3, frag: tunnel, maxZoom: 1e30, endless: true, flight: 0.5 },
  { id: 'bloom', name: 'Infinite Bloom', cost: 2, frag: bloom, maxZoom: 1e30, endless: true, flight: 0.25 },
];
