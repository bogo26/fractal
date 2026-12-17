import { COMMON } from './common';
import type { SceneDef } from './scenes';

// ---------------------------------------------------------------------------
// Neon Forest: a recursive glowing tree that sways with the bass and blossoms
// on beats, reflected in a still lake under a starfield.
// Sculpt: x = the tree leans and spirals, y = branch length, spread = branch angle,
// claw = branches droop more at every level (a weeping tree).
// ---------------------------------------------------------------------------
const forest = COMMON + /* glsl */ `
float segDist(vec2 p, float len) {
  p.y -= clamp(p.y, 0.0, len);
  return length(p);
}

void main() {
  vec2 uv0 = screenUV();
  float e = smoothstep(0.0, 1.0, uFly);

  float horizon = -0.42;
  float spread = 0.38 + 0.32 * uMorph + 0.04 * sin(uTime * 0.21) + 0.22 * uShape.z;
  float sway = 0.07 * sin(uTime * 0.7) + 0.12 * uTilt.x + 0.05 * uBass * sin(uTime * 3.1);
  float lean = 0.32 * uShape.x;
  float droop = 0.06 * uShape.w;
  float ratio = 0.76 + 0.05 * uShape.y;
  float len = 0.2;

  // Fly mode: dive forever into the spiral point where each branch's outer child
  // repeats the whole tree (the fixed point of tree -> child subtree). Zooming by one
  // branch ratio while turning by one branch angle lands on the same picture again.
  float phiF = spread + droop + sway;
  float turn = phiF - lean;
  mat2 B = ratio * rot2(turn);
  vec2 cF = inverse(mat2(1.0) - B) * vec2(0.0, len);
  float u = fract(uFlyDist * 0.3);
  const float J = 5.0;     // branch level that fills the fly view
  float kF = 0.15 / clamp(uZoom, 0.7, 2.5);
  // Frame the spiral point low and to the left, so the canopy around it fills the view.
  vec2 look = vec2(0.42, 0.2) + clamp(uPan * 0.25 * uZoom, -0.4, 0.4);
  // Blend the camera (centre, log-scale, angle) between the whole tree and the dive.
  vec2 centre = mix(uPan * 0.25 - vec2(0.0, horizon), cF + kF * pow(ratio, u) * (rot2(turn * u + uRot * 0.5) * look), e);
  float scl = exp(mix(log(1.0 / uZoom), log(kF * pow(ratio, u)), e));
  float ang = uRot * 0.5 + e * turn * u;
  vec2 tp = centre + scl * (rot2(ang) * uv0);   // tree coordinates (root at the origin)
  vec2 uv = tp + vec2(0.0, horizon);           // world coordinates
  float shift = e * (J + u);                    // levels already dived through

  bool reflected = uv.y < horizon;
  vec2 q = uv;
  if (reflected) {
    // Mirror into the lake with a ripple that the bass pushes.
    q.y = 2.0 * horizon - q.y;
    q.x += 0.006 * sin(q.y * 90.0 + uTime * 3.0) * (0.5 + uBass);
  }

  // Background: night sky gradient + stars (stars stay screen-sized while flying).
  vec3 col = mix(pal(0.62) * 0.05, pal(0.15) * 0.12, smoothstep(horizon, 0.6, mix(q.y, 0.1 + 0.3 * uv0.y, e)));
  vec2 sg = floor(mix(q, uv0, e) * 140.0);
  float star = step(0.995, hash12(sg)) * (0.5 + 0.5 * sin(uTime * 2.0 + hash12(sg + 3.0) * 40.0));
  col += star * 0.6 * (0.6 + uHigh);

  // Tree, root on the horizon.
  vec2 p = q - vec2(0.0, horizon);
  float px = scl / unitPx();
  float s = 1.0;
  float tip = 1e9;
  float blossom = 0.0;
  const float D = 15.0;    // levels drawn below the view while flying (faded out before the cut)
  // More branch levels as you zoom in, so the canopy never runs out of twigs.
  int levelsN = int(clamp(13.0 + log(max(uZoom, 1.0)) / log(1.0 / ratio), 13.0, 48.0));
  int levels = e > 0.0 ? max(levelsN, int(J + D + 2.0)) : levelsN;
  for (int i = 0; i < 48; i++) {
    if (i >= levels) break;
    float fi = float(i);
    float rel = fi - shift;
    // While flying, widths shrink exactly with the branches, so the dive repeats seamlessly.
    float w = mix(0.012 * pow(0.78, fi), 0.6 * 0.012 * kF * pow(ratio, fi - J), e);
    float fade = mix(1.0, smoothstep(D, D - 4.0, rel), e) * clamp(1.0 - rel * 0.04, 0.25, 1.2);
    float d = segDist(p, len) / s - w;
    float hueI = rel * (0.07 + 0.03 * uShape.y) + uTime * 0.02;
    col += pal(hueI) * exp(-max(d, 0.0) / (px * 1.2)) * 0.9 * fade;
    col += pal(hueI + 0.1) * exp(-max(d, 0.0) / (px * 18.0)) * 0.05 * (0.6 + uMid + uIntensity) * fade;
    // Climb to the branch end, mirror for the two children, rotate into the child's frame.
    p.y -= len;
    p = rot2(lean) * p;
    p.x = abs(p.x);
    p = rot2(-mix(spread + droop * fi + sway * (1.0 + fi * 0.3), phiF, e)) * p;
    p /= ratio;
    s /= ratio;
    if (i == levels - 1) tip = length(p) / s;
    // Flying: blossoms open on the twigs a few levels below the view.
    blossom += exp(-length(p) / s / (px * (2.5 + 6.0 * uBeat))) * smoothstep(D - 9.0, D - 7.0, rel) * smoothstep(D - 3.0, D - 5.0, rel);
  }
  // Blossoms at the tips, flaring on beats.
  float bloom = mix(exp(-tip / (px * (3.0 + 8.0 * uBeat))), min(blossom * 0.5, 1.5), e);
  col += pal(0.85 + uHigh * 0.3) * bloom * (0.5 + 1.5 * uBeat + 0.6 * uIntensity);

  if (reflected) {
    col *= 0.45 * smoothstep(-1.2, horizon, uv.y);
    col += pal(0.6) * 0.02;
  }
  // Mist on the waterline.
  col += pal(0.5) * exp(-abs(uv.y - horizon) * 30.0) * 0.08 * (1.0 + uLevel) * (1.0 - e);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Burning Ship Inferno: the Burning Ship fractal's spires as a fleet on fire,
// with heat haze from the bass and embers rising on the treble.
// Sculpt: x = tilt the fold axes, y = unfold the imaginary part, spread / claw = Celtic variant.
// ---------------------------------------------------------------------------
const inferno = COMMON + /* glsl */ `
float gFx, gFy, gCeltic, gLoop, gFlyCol;
mat2 gFr, gFri;

// One Burning Ship sample: returns colour, accumulates a trap for the haze.
vec3 ship(vec2 c, inout float trap) {
  vec2 z = vec2(0.0);
  float n = 0.0;
  float r2 = 0.0;
  const int MAXI = 260;
  for (int i = 0; i < MAXI; i++) {
    z = gFr * z;
    z = vec2(mix(z.x, abs(z.x), gFx), mix(z.y, abs(z.y), gFy));
    z = gFri * z;
    float re = z.x * z.x - z.y * z.y;
    z = vec2(mix(re, abs(re), gCeltic), 2.0 * z.x * z.y) + c;
    r2 = dot(z, z);
    trap = min(trap, abs(z.x + 0.5));
    if (r2 > 256.0) break;
    n += 1.0;
  }
  if (n >= float(MAXI)) return pal(0.05) * 0.04;
  float sn = n - log2(log2(r2)) + 4.0;
  float t = clamp(sn / 150.0, 0.0, 1.0);
  float ls = log(max(sn, 1.0));
  // Flying: the little ships take ~3x the steps of the big one, so divide the count
  // by 3 per loop dived and the colours carry on from one ship to the next.
  float sf = sn * exp(-1.0986 * gLoop);
  t = mix(t, clamp(sf / 150.0, 0.0, 1.0), gFlyCol);
  ls = mix(ls, log(max(sf, 1.0)), gFlyCol);
  // Fire ramp (black → red → orange → gold), tinted by the active palette.
  float heat = pow(t, 1.7);
  vec3 fire = vec3(1.5, 0.5, 0.12) * heat * 2.4 + vec3(1.0, 0.85, 0.6) * pow(t, 6.0) * 1.4;
  vec3 tint = pal(ls * 0.55 + uTime * 0.01);
  vec3 col = mix(fire, tint * (0.25 + 1.6 * heat), 0.4 + 0.3 * uHue);
  // Bands of contrast through the towers, so their structure reads instead of blowing out.
  float band = 0.5 + 0.5 * cos(ls * 10.0 - uTime * 1.2);
  col *= 0.55 + 0.6 * band;
  col += pal(ls * 0.8 + 0.5) * pow(t, 2.5) * 0.35 * (1.0 - band);
  return col;
}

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

  // Sculpt, kept gentle: this fleet lives on a knife edge of the fractal.
  // x tilts the fold axes, y unfolds the imaginary part, spread / claw blend in the Celtic variant.
  gFx = 1.0;
  gFy = 1.0 - 0.06 * max(uShape.y, 0.0);
  gFr = rot2(0.003 * uShape.x);
  gFri = rot2(-0.003 * uShape.x);
  gCeltic = clamp(0.5 * max(uShape.z, 0.0) + uShape.w, 0.0, 1.0);

  float trap = 1e9;
  vec3 col;
  float e = smoothstep(0.0, 1.0, uFly);
  gFlyCol = e;
  if (e <= 0.0) {
    vec2 c = center + uPan * 0.05 + vec2(uv.x, -uv.y) * scale;
    // Two samples per pixel calm the sparkle of the finest spires.
    float px = scale / unitPx();
    gLoop = 0.0;
    col = 0.5 * (ship(c + vec2(0.25, 0.25) * px, trap) + ship(c - vec2(0.25, 0.25) * px, trap));
  } else {
    // Fly mode: dive from the whole ship into the little ship at -1.75 on its mast,
    // which is a (stretched) copy of the whole ship, then carry on into its copy, forever.
    // The last part of each dive cross-fades into the next, hiding where the copy differs.
    const float LAM = 0.0161973;          // size of the little ship
    const float KY = 1.5;                 // it is a bit taller than the big one
    vec2 fix = vec2((-1.75 - 0.25 * LAM) / (1.0 - LAM), 0.0);
    vec2 home = vec2(-0.55, -0.55);
    float s0 = 2.4 / clamp(uZoom, 0.7, 2.0);
    float u = fract(uFlyDist * 0.12);
    vec2 look = clamp(uPan * 0.05 / scale, -0.5, 0.5);
    vec2 q = vec2(uv.x, -uv.y) + vec2(look.x, -look.y);
    vec3 cols[2];
    float ws = smoothstep(0.78, 1.0, u);
    for (int L = 0; L < 2; L++) {
      float ul = u - float(L);
      if (L == 1 && ws <= 0.0) { cols[1] = vec3(0.0); break; }
      vec2 sc = vec2(pow(LAM, ul), pow(LAM * KY, ul));
      vec2 cen = fix + sc * (home - fix);
      vec2 cL = cen + q * s0 * sc;
      float px = s0 * sc.x / unitPx();
      gLoop = ul;
      cols[L] = ship(cL + vec2(0.3, -0.2) * px, trap);
    }
    vec3 fly = mix(cols[0], cols[1], ws);
    vec2 cN = center + uPan * 0.05 + vec2(uv.x, -uv.y) * scale;
    gLoop = 0.0;
    col = e >= 1.0 ? fly : mix(ship(cN, trap), fly, e);
  }
  col *= 0.7 + 0.5 * uIntensity + 0.5 * uBeat;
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

const float PI = 3.14159265;

// Colour of a {P,3} tiling at disk point z (rr = original radius, for the metric).
vec3 tiling(vec2 z, float P, float rr, float R) {
  const float Q = 3.0;
  float a = PI / P;
  float cb = cos(PI / Q), sa = sin(a);
  float cx = cb / sqrt(cb * cb - sa * sa);
  float cr = sqrt(cx * cx - 1.0);

  // Fly mode: glide endlessly along a mirror line of the tiling. Moving by 4x the distance
  // from a P-fold centre to the next right-angle corner is a symmetry of the tiling,
  // so the flight wraps there without a seam.
  float T = 8.0 * atanh(cx - cr);
  float tau = tanh(0.5 * mod(uFlyDist * 0.55, T));
  z = cdiv(z + vec2(tau, 0.0), vec2(1.0, 0.0) + tau * z);

  float inv = 0.0;
  for (int i = 0; i < 40; i++) {
    bool changed = false;
    // Fold into the wedge 0..a around the origin.
    float ang = atan(z.y, z.x);
    float k = floor(ang / (2.0 * a));
    float an = ang - k * 2.0 * a;
    if (k != 0.0) changed = true;
    if (an > a) { an = 2.0 * a - an; changed = true; }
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
  // Distances to the edges of the fundamental triangle.
  float dEdge = abs(length(z - vec2(cx, 0.0)) - cr);
  float dSpoke = min(abs(z.y), abs(dot(z, vec2(-sin(a), cos(a)))));
  // Hyperbolic metric shrinks lines towards the rim.
  float conf = (1.0 - rr * rr) * R * unitPx() * 0.5;
  float lineE = exp(-dEdge * conf * 0.9);
  float lineS = exp(-dSpoke * conf * (2.2 - 1.2 * uShape.w));

  // Flying: colour from where the pixel is on screen instead of from the fold count,
  // which changes when the flight wraps (so the colours never pop).
  float fe = smoothstep(0.0, 1.0, uFly);
  float parity = mix(mod(inv, 2.0), 0.5 + 0.5 * sin(rr * 7.0 - uTime * 0.3), fe);
  float hue = mix(inv * 0.045, rr * 0.45, fe) + uTime * 0.02;
  vec3 tile = pal(hue + parity * 0.5) * (0.22 + 0.3 * parity) * (0.7 + 0.6 * uLevel);
  // Each tile breathes: a radial gradient from its centre, plus a ring ornament.
  float lz = length(z);
  tile *= 0.6 + 0.8 * smoothstep(0.6, 0.0, lz);
  tile += pal(hue + 0.25) * exp(-lz * 9.0) * (0.3 + 1.2 * uBeat) * parity;
  float ringR = 0.12 + 0.18 * uShape.w;
  tile += pal(hue + 0.65) * exp(-abs(lz - ringR) * conf * 1.5) * 0.45 * (0.4 + uMid);
  vec3 col = tile;
  col += pal(0.95) * lineE * (0.8 + 0.6 * uIntensity);
  col += pal(0.75 + hue * 0.3) * lineS * 0.3 * (0.4 + uHigh);
  return col;
}

void main() {
  vec2 uv = screenUV();
  uv += uTilt * 0.08 * dot(uv, uv);
  // Flying: the disk grows past the screen edges, so you're inside it.
  float R = 0.48 * uZoom * (1.0 + 0.9 * smoothstep(0.0, 1.0, uFly));
  vec2 z = uv / R;
  float rr = length(z);

  vec3 col = pal(0.6) * 0.03;
  // Glowing rim of the disk.
  col += pal(0.9) * exp(-abs(rr - 1.0) * R * unitPx() * 0.08) * (0.4 + 0.8 * uBeat);

  if (rr < 1.0) {
    // Hyperbolic glide: Möbius translation by t, then rotation. The open hand steers it.
    vec2 t = 0.55 * vec2(sin(uTime * 0.11), cos(uTime * 0.083)) * (0.6 + 0.4 * uMorph) + uPan * 0.15 + 0.4 * uShape.xy;
    t = clamp(length(t), 0.0, 0.92) * normalize(t + 1e-6);
    z = cdiv(z - t, vec2(1.0, 0.0) - cmul(vec2(t.x, -t.y), z));
    z = rot2(uRot + uTime * 0.04) * z;

    // Spreading the fingers adds sides to every tile: {7,3} .. {10,3}, morphing in between.
    float P = 7.0 + 1.5 * (uShape.z + 1.0);
    float p0 = floor(P);
    float f = smoothstep(0.2, 0.8, P - p0);
    vec3 tc = tiling(z, p0, rr, R);
    if (f > 0.001) tc = mix(tc, tiling(z, p0 + 1.0, rr, R), f);
    col = tc;
    // Fade into the rim so the infinite detail turns to light.
    col = mix(col, pal(0.9) * 0.35, smoothstep(0.82, 1.0, rr));
  }
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Mandelbox Metropolis: fly between the folded towers of a Mandelbox at night.
// Sculpt: x = scale, y = inner sphere radius, spread = outer sphere radius, claw = fold limit.
// ---------------------------------------------------------------------------
const mandelbox = COMMON + /* glsl */ `
float gScale;
float gMinR2;
float gFixR2;
float gFold;

float boxDE(vec3 p, out vec4 trap) {
  vec3 z = p;
  float dr = 1.0;
  trap = vec4(1e9);
  for (int i = 0; i < 12; i++) {
    z = clamp(z, -gFold, gFold) * 2.0 - z;
    float r2 = dot(z, z);
    if (r2 < gMinR2) { float k = gFixR2 / gMinR2; z *= k; dr *= k; }
    else if (r2 < gFixR2) { float k = gFixR2 / r2; z *= k; dr *= k; }
    trap = min(trap, vec4(abs(z), r2));
    z = z * gScale + p;
    dr = dr * abs(gScale) + 1.0;
  }
  return length(z) / abs(dr);
}

vec3 boxNormal(vec3 p, float e) {
  vec4 t;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * boxDE(p + k.xyy * e, t) +
    k.yyx * boxDE(p + k.yyx * e, t) +
    k.yxy * boxDE(p + k.yxy * e, t) +
    k.xxx * boxDE(p + k.xxx * e, t));
}

void main() {
  vec2 uv = screenUV();
  gScale = clamp(-1.75 - 0.5 * uMorph + 0.04 * sin(uTime * 0.1) - 0.05 * uBass - 0.45 * uShape.x, -2.9, -1.72);
  gMinR2 = sh(uShape.y, 0.06, 0.45);
  gFixR2 = sh(uShape.z, 0.8, 1.25);
  gFold = mix(1.0, 0.72, clamp(uShape.w, 0.0, 1.0));
  // Keep the camera outside the box as its size changes with the scale.
  float boxSize = 2.0 * (abs(gScale) + 1.0) / (abs(gScale) - 1.0);

  float yaw = uRot + uTime * 0.05 + uTilt.x * 1.0 + uPan.x;
  float pitch = clamp(0.45 + 0.25 * sin(uTime * 0.07) + uTilt.y * 0.8 + uPan.y, -1.4, 1.4);
  float dist = 8.5 * max(boxSize / 7.33, 0.75) / clamp(uZoom, 0.4, 8.0);
  vec3 ro = dist * vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
  vec3 fw = normalize(-ro);
  // Fly mode: skim low over the rooftops, circling the city forever, looking ahead and down.
  float e = smoothstep(0.0, 1.0, uFly);
  if (e > 0.0) {
    float fa = uFlyDist * 0.16 + uRot + uPan.x * 0.5;
    // The box's top face sits at 2x the fold limit; fly just above it.
    float fr = gFold * (1.0 + 0.3 * sin(uFlyDist * 0.07));
    float fh = gFold * (2.3 + 0.12 * sin(uFlyDist * 0.11)) / pow(clamp(uZoom, 0.6, 3.0), 0.05);
    vec3 roF = vec3(fr * cos(fa), fh, fr * sin(fa));
    vec3 ahead = vec3(-sin(fa), 0.0, cos(fa));
    vec3 fwF = normalize(ahead + vec3(0.0, -0.75 + uTilt.y * 0.5 + clamp(uPan.y, -0.5, 0.5), 0.0) - 0.25 * normalize(roF * vec3(1.0, 0.0, 1.0)) + vec3(uTilt.x * 0.4));
    // Swing up and over (rather than through the towers) as fly mode starts and stops.
    vec3 mid = normalize(mix(ro, roF, e)) * mix(length(ro), length(roF), e);
    mid.y = max(mid.y, mix(ro.y, roF.y, e));
    ro = mid;
    fw = normalize(mix(fw, fwF, e));
  }
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.5 * fw);

  vec3 bg = mix(pal(0.7) * 0.03, pal(0.2) * 0.12, smoothstep(-0.5, 0.9, uv.y));
  vec3 col = bg;
  float t = 0.0;
  vec4 trap = vec4(0.0);
  bool hit = false;
  int steps = 0;
  float glow = 0.0;
  for (int i = 0; i < 150; i++) {
    float d = boxDE(ro + rd * t, trap);
    glow += exp(-d * 18.0) * 0.012;
    if (d < 0.0005 * t) { hit = true; break; }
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
    vec3 base = pal(0.55 + sqrt(trap.w) * 0.25) * 0.35;
    base = mix(base, pal(0.2 + trap.x * 1.5 + uTime * 0.02) * 0.5, smoothstep(0.35, 0.0, trap.x) * 0.7);
    base = mix(base, pal(0.8 + trap.y * 1.5) * 0.5, smoothstep(0.3, 0.0, trap.y) * 0.5);
    col = base * (0.12 + 0.88 * dif) * ao;
    float windows = smoothstep(0.08, 0.0, trap.w) * (0.6 + 0.8 * uHigh);
    col += pal(0.1 + trap.w) * windows * (0.8 + 1.2 * uBeat);
    col += pal(0.85) * pow(1.0 - abs(dot(n, rd)), 3.0) * 0.35 * (0.4 + uIntensity);
    col = mix(col, bg, 1.0 - exp(-0.0015 * t * t * 54.0 / (dist * dist)));
  }
  col += pal(0.3 + uMid * 0.3) * glow * (0.3 + 0.7 * uIntensity + 1.0 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

export const SCENES_2: SceneDef[] = [
  { id: 'forest', name: 'Neon Forest', cost: 2, frag: forest, maxZoom: 60, panScale: 4, panLimit: [-2.4, 2.4, -2, 1.8] },
  { id: 'inferno', name: 'Burning Armada', cost: 2, frag: inferno, maxZoom: 3e3, panScale: 1.8, panLimit: [-30, 30, -30, 30] },
  { id: 'hyperbolic', name: 'Hyperbolic Escher', cost: 1, frag: hyperbolic, maxZoom: 30 },
  { id: 'mandelbox', name: 'Mandelbox Metropolis', cost: 4, frag: mandelbox, maxZoom: 8 },
];
