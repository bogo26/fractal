import { COMMON } from './common';
import type { SceneDef } from './scenes';

// ---------------------------------------------------------------------------
// Neon Forest: a recursive glowing tree that sways with the bass and blossoms
// on beats, reflected in a still lake under a starfield.
// ---------------------------------------------------------------------------
const forest = COMMON + /* glsl */ `
float segDist(vec2 p, float len) {
  p.y -= clamp(p.y, 0.0, len);
  return length(p);
}

void main() {
  vec2 uv = screenUV();
  uv = rot2(uRot * 0.5) * uv;
  uv = uv / uZoom + uPan * 0.25;

  float horizon = -0.42;
  bool reflected = uv.y < horizon;
  vec2 q = uv;
  if (reflected) {
    // Mirror into the lake with a ripple that the bass pushes.
    q.y = 2.0 * horizon - q.y;
    q.x += 0.006 * sin(q.y * 90.0 + uTime * 3.0) * (0.5 + uBass);
  }

  // Background: night sky gradient + stars.
  vec3 col = mix(pal(0.62) * 0.05, pal(0.15) * 0.12, smoothstep(horizon, 0.6, q.y));
  vec2 sg = floor(q * 140.0);
  float star = step(0.995, hash12(sg)) * (0.5 + 0.5 * sin(uTime * 2.0 + hash12(sg + 3.0) * 40.0));
  col += star * 0.6 * (0.6 + uHigh);

  // Tree, root on the horizon.
  vec2 p = q - vec2(0.0, horizon);
  float px = 1.0 / (unitPx() * uZoom);
  float spread = 0.38 + 0.32 * uMorph + 0.04 * sin(uTime * 0.21);
  float sway = 0.07 * sin(uTime * 0.7) + 0.12 * uTilt.x + 0.05 * uBass * sin(uTime * 3.1);
  float len = 0.2;
  float s = 1.0;
  float tip = 1e9;
  // More branch levels as you zoom in, so the canopy never runs out of twigs.
  int levels = int(clamp(13.0 + log(max(uZoom, 1.0)) / log(1.0 / 0.76), 13.0, 48.0));
  for (int i = 0; i < 48; i++) {
    if (i >= levels) break;
    float fi = float(i);
    float w = 0.012 * pow(0.78, fi);
    float d = segDist(p, len) / s - w;
    float hueI = fi * 0.07 + uTime * 0.02;
    col += pal(hueI) * exp(-max(d, 0.0) / (px * 1.2)) * 0.9 * (1.0 - fi * 0.04);
    col += pal(hueI + 0.1) * exp(-max(d, 0.0) / (px * 18.0)) * 0.05 * (0.6 + uMid + uIntensity);
    // Climb to the branch end, mirror for the two children, rotate into the child's frame.
    p.y -= len;
    p.x = abs(p.x);
    p = rot2(-(spread + sway * (1.0 + fi * 0.3))) * p;
    p /= 0.76;
    s /= 0.76;
    if (i == levels - 1) tip = length(p) / s;
  }
  // Blossoms at the tips, flaring on beats.
  float bloom = exp(-tip / (px * (3.0 + 8.0 * uBeat)));
  col += pal(0.85 + uHigh * 0.3) * bloom * (0.5 + 1.5 * uBeat + 0.6 * uIntensity);

  if (reflected) {
    col *= 0.45 * smoothstep(-1.2, horizon, uv.y);
    col += pal(0.6) * 0.02;
  }
  // Mist on the waterline.
  col += pal(0.5) * exp(-abs(uv.y - horizon) * 30.0) * 0.08 * (1.0 + uLevel);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Burning Ship Inferno: the Burning Ship fractal's spires as a fleet on fire,
// with heat haze from the bass and embers rising on the treble.
// ---------------------------------------------------------------------------
const inferno = COMMON + /* glsl */ `
void main() {
  vec2 uv = screenUV();
  // Heat haze.
  uv.x += 0.004 * sin(uv.y * 38.0 - uTime * 4.0) * (0.3 + uBass);
  uv = rot2(uRot) * uv;

  // Three anchors along the armada; morph glides between them.
  vec2 a0 = vec2(-1.7620, -0.0280);
  vec2 a1 = vec2(-1.6400, -0.0020);
  vec2 a2 = vec2(-1.9410, -0.0020);
  float m = uMorph * 2.0;
  vec2 center = m < 1.0 ? mix(a0, a1, smoothstep(0.0, 1.0, m)) : mix(a1, a2, smoothstep(1.0, 2.0, m));
  float breathe = 1.0 + 0.35 * sin(uTime * 0.05);
  float scale = 0.09 / (uZoom * breathe);
  vec2 c = center + uPan * 0.05 + vec2(uv.x, -uv.y) * scale;

  vec2 z = vec2(0.0);
  float n = 0.0;
  float r2 = 0.0;
  float trap = 1e9;
  const int MAXI = 220;
  for (int i = 0; i < MAXI; i++) {
    z = abs(z);
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    r2 = dot(z, z);
    trap = min(trap, abs(z.x + 0.5));
    if (r2 > 256.0) break;
    n += 1.0;
  }

  vec3 col;
  if (n >= float(MAXI)) {
    col = pal(0.05) * 0.04;
  } else {
    float sn = n - log2(log2(r2)) + 4.0;
    float t = clamp(sn / 110.0, 0.0, 1.0);
    // Fire ramp (black → red → orange → white), tinted by the active palette.
    vec3 fire = vec3(1.6, 0.55, 0.12) * pow(t, 2.2) * 3.0 + vec3(1.0, 0.9, 0.7) * pow(t, 5.0) * 3.0;
    vec3 tint = pal(sn * 0.01 + uTime * 0.01);
    col = mix(fire, fire.r * tint * 1.4, 0.35 + 0.3 * uHue);
    col *= 0.7 + 0.5 * uIntensity + 0.5 * uBeat;
  }
  col += pal(0.1) * exp(-trap * 200.0) * 0.15 * (uMid + 0.2);

  // Embers rising on the treble.
  vec2 eg = uv * vec2(22.0, 12.0) + vec2(0.0, -uTime * 1.6);
  vec2 cell = floor(eg);
  vec2 f = fract(eg) - 0.5;
  float h = hash12(cell);
  vec2 off = vec2(hash12(cell + 7.1), hash12(cell + 3.3)) - 0.5;
  float ember = step(0.86, h) * exp(-dot(f - off * 0.6, f - off * 0.6) * 260.0);
  col += vec3(1.0, 0.55, 0.15) * ember * (0.4 + 2.0 * uHigh);

  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Hyperbolic Escher: a {7,3} tiling of the Poincaré disk, endlessly sliding
// through hyperbolic space (Möbius transforms), tiles pulsing with the music.
// ---------------------------------------------------------------------------
const hyperbolic = COMMON + /* glsl */ `
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdiv(vec2 a, vec2 b) { return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b); }

void main() {
  vec2 uv = screenUV();
  uv += uTilt * 0.08 * dot(uv, uv);
  float R = 0.48 * uZoom;
  vec2 z = uv / R;
  float rr = length(z);

  vec3 col = pal(0.6) * 0.03;
  // Glowing rim of the disk.
  col += pal(0.9) * exp(-abs(rr - 1.0) * R * unitPx() * 0.08) * (0.4 + 0.8 * uBeat);

  if (rr < 1.0) {
    // Hyperbolic glide: Möbius translation by t, then rotation.
    vec2 t = 0.55 * vec2(sin(uTime * 0.11), cos(uTime * 0.083)) * (0.6 + 0.4 * uMorph) + uPan * 0.15;
    t = clamp(length(t), 0.0, 0.92) * normalize(t + 1e-6);
    z = cdiv(z - t, vec2(1.0, 0.0) - cmul(vec2(t.x, -t.y), z));
    z = rot2(uRot + uTime * 0.04) * z;

    const float PI = 3.14159265;
    float P = 7.0, Q = 3.0;
    float a = PI / P;
    float cb = cos(PI / Q), sa = sin(a);
    float cx = cb / sqrt(cb * cb - sa * sa);
    float cr = sqrt(cx * cx - 1.0);

    float flips = 0.0;
    float inv = 0.0;
    for (int i = 0; i < 40; i++) {
      bool changed = false;
      // Fold into the wedge 0..a around the origin.
      float ang = atan(z.y, z.x);
      float k = floor(ang / (2.0 * a));
      float an = ang - k * 2.0 * a;
      if (k != 0.0) { flips += abs(k); changed = true; }
      if (an > a) { an = 2.0 * a - an; flips += 1.0; changed = true; }
      z = length(z) * vec2(cos(an), sin(an));
      // Invert through the geodesic circle.
      vec2 w = z - vec2(cx, 0.0);
      float l2 = dot(w, w);
      if (l2 < cr * cr) {
        z = vec2(cx, 0.0) + w * (cr * cr / l2);
        inv += 1.0;
        changed = true;
      }
      if (!changed) break;
    }
    // Distances to the three edges of the fundamental triangle.
    float dEdge = abs(length(z - vec2(cx, 0.0)) - cr);
    float dSpoke = min(abs(z.y), abs(dot(z, vec2(-sin(a), cos(a)))));
    // Hyperbolic metric shrinks lines towards the rim.
    float conf = (1.0 - rr * rr) * R * unitPx() * 0.5;
    float lineE = exp(-dEdge * conf * 0.9);
    float lineS = exp(-dSpoke * conf * 2.2);

    float parity = mod(inv, 2.0);
    float hue = inv * 0.045 + uTime * 0.02;
    vec3 tile = pal(hue + parity * 0.5) * (0.22 + 0.3 * parity) * (0.7 + 0.6 * uLevel);
    // Each tile breathes: a radial gradient from its centre.
    tile *= 0.6 + 0.8 * smoothstep(0.6, 0.0, length(z));
    tile += pal(hue + 0.25) * exp(-length(z) * 9.0) * (0.3 + 1.2 * uBeat) * parity;
    col = tile;
    col += pal(0.95) * lineE * (0.8 + 0.6 * uIntensity);
    col += pal(0.75) * lineS * 0.25 * (0.4 + uHigh);
    // Fade into the rim so the infinite detail turns to light.
    col = mix(col, pal(0.9) * 0.35, smoothstep(0.82, 1.0, rr));
  }
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Mandelbox Metropolis: fly between the folded towers of a Mandelbox at night.
// ---------------------------------------------------------------------------
const mandelbox = COMMON + /* glsl */ `
float gScale;

float boxDE(vec3 p, out float trap) {
  vec3 z = p;
  float dr = 1.0;
  trap = 1e9;
  for (int i = 0; i < 11; i++) {
    z = clamp(z, -1.0, 1.0) * 2.0 - z;
    float r2 = dot(z, z);
    if (r2 < 0.25) { z *= 4.0; dr *= 4.0; }
    else if (r2 < 1.0) { z /= r2; dr /= r2; }
    trap = min(trap, r2);
    z = z * gScale + p;
    dr = dr * abs(gScale) + 1.0;
  }
  return length(z) / abs(dr);
}

vec3 boxNormal(vec3 p, float e) {
  float t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * boxDE(p + k.xyy * e, t) +
    k.yyx * boxDE(p + k.yyx * e, t) +
    k.yxy * boxDE(p + k.yxy * e, t) +
    k.xxx * boxDE(p + k.xxx * e, t));
}

void main() {
  vec2 uv = screenUV();
  gScale = -1.75 - 0.5 * uMorph + 0.04 * sin(uTime * 0.1) - 0.05 * uBass;

  float yaw = uRot + uTime * 0.05 + uTilt.x * 1.0 + uPan.x;
  float pitch = clamp(0.45 + 0.25 * sin(uTime * 0.07) + uTilt.y * 0.8 + uPan.y, -1.4, 1.4);
  float dist = 8.5 / clamp(uZoom, 0.4, 8.0);
  vec3 ro = dist * vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
  vec3 fw = normalize(-ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.5 * fw);

  vec3 bg = mix(pal(0.7) * 0.03, pal(0.2) * 0.12, smoothstep(-0.5, 0.9, uv.y));
  vec3 col = bg;
  float t = 0.0;
  float trap = 0.0;
  bool hit = false;
  int steps = 0;
  float glow = 0.0;
  for (int i = 0; i < 140; i++) {
    float d = boxDE(ro + rd * t, trap);
    glow += exp(-d * 18.0) * 0.012;
    if (d < 0.0007 * t) { hit = true; break; }
    t += d;
    steps = i;
    if (t > 30.0) break;
  }
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = boxNormal(p, 0.0005 * t);
    vec3 l = normalize(vec3(0.5, 0.8, -0.3));
    float dif = clamp(dot(n, l), 0.0, 1.0);
    float ao = pow(clamp(1.0 - float(steps) / 110.0, 0.0, 1.0), 1.4);
    // City lights: windows sparkle where the orbit trap is small.
    vec3 base = pal(0.55 + sqrt(trap) * 0.25) * 0.35;
    col = base * (0.12 + 0.88 * dif) * ao;
    float windows = smoothstep(0.08, 0.0, trap) * (0.6 + 0.8 * uHigh);
    col += pal(0.1 + trap) * windows * (0.8 + 1.2 * uBeat);
    col += pal(0.85) * pow(1.0 - abs(dot(n, rd)), 3.0) * 0.35 * (0.4 + uIntensity);
    col = mix(col, bg, 1.0 - exp(-0.0015 * t * t));
  }
  col += pal(0.3 + uMid * 0.3) * glow * (0.3 + 0.7 * uIntensity + 1.0 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

export const SCENES_2: SceneDef[] = [
  { id: 'forest', name: 'Neon Forest', cost: 2, frag: forest, maxZoom: 2e4, panScale: 4 },
  { id: 'inferno', name: 'Burning Armada', cost: 1, frag: inferno, maxZoom: 3e3, panScale: 1.8 },
  { id: 'hyperbolic', name: 'Hyperbolic Escher', cost: 1, frag: hyperbolic, maxZoom: 30 },
  { id: 'mandelbox', name: 'Mandelbox Metropolis', cost: 4, frag: mandelbox, maxZoom: 8 },
];
