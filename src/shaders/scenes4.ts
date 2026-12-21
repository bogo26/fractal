import { FINGER_COLORS } from '../input/handrig';
import { COMMON } from './common';
import type { SceneDef } from './scenes';

const rgb = (hex: string) => `vec3(${[1, 3, 5].map((i) => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 1.8).toFixed(3)).join(', ')})`;

// ---------------------------------------------------------------------------
// Living Tunnel: a folded fractal corridor played with the fingers (see input/handrig.ts).
// It is built from five layers, each half the size of the one before, and each finger of
// the first hand folds one of them. The second hand changes what the layers are made of.
// The camera sits at the origin and the tunnel streams past it, so every parameter can
// change at any moment without the distance already flown jumping.
// ---------------------------------------------------------------------------
const living = COMMON + /* glsl */ `
uniform vec4 uFoldA;   // bend of thumb, index, middle, ring (0..1)
uniform vec4 uFoldB;   // bend of pinky, sides, twist per unit, width
uniform vec2 uBend;    // where the tunnel curves (-1..1)
uniform vec4 uStuff;   // repeats per unit, thickness, roundness, ripple
uniform vec4 uRide;    // distance flown in repeats, rotation so far, ripple phase, colour
uniform vec4 uGlowA;   // light of each layer: thumb, index, middle, ring
uniform float uGlowB;  // ... and pinky

#define PI 3.14159265359
#define LAYERS 5
const vec3 FINGER[LAYERS] = vec3[](${FINGER_COLORS.map(rgb).join(', ')});

float gR;              // tunnel radius
float gPart;           // size of the parts
float gSide;           // half the angle of one wall
mat3 gTurn[LAYERS];     // how each layer is folded
vec3 gOff[LAYERS];
float gGlow[LAYERS];
vec3 gSize;

vec2 centre(float z) {
  return uBend * z * z * 0.075 / (1.0 + 0.09 * z);
}

float sdPart(vec3 q, vec3 size) {
  // Sharp beam .. string of round beads.
  vec3 d = abs(q) - size;
  float box = min(max(d.x, max(d.y, d.z)), 0.0) + length(max(d, 0.0));
  q.z = abs(q.z) - 0.25;
  return mix(box, length(q) - size.y * 1.9, uStuff.z);
}

vec3 gBig;             // distance to the three big layers at the last map() call
vec2 gFine;            // ... and to the two finest

// Distance to the solid parts (the three big layers). The two finest layers are pure light.
// layer: which one is nearest; e: its local position / size, for the neon edges.
float map(vec3 p, bool fine, out float layer, out vec3 e) {
  vec2 c = p.xy - centre(p.z);
  float r = length(c);
  float R = gR * (1.0 + 0.38 * uStuff.w * sin(p.z * 1.3 + uRide.z));
  // Fold the circle into identical walls. Continuous for any number of sides.
  float a = atan(c.y, c.x) + uRide.y + uFoldB.z * p.z;
  a = abs(mod(a + PI, TAU) - PI);
  a = abs(mod(a + gSide, 2.0 * gSide) - gSide);
  float zz = abs(mod(uRide.x + p.z * uStuff.x, 2.0) - 1.0) - 0.5;
  vec3 q = vec3(r * cos(a) - R, r * sin(a), zz / uStuff.x);
  // The parts grow with the tunnel, so a wide one becomes a hall instead of gravel.
  float s = 1.0 / gPart;
  q *= s;
  float d = 1e5;
  // Parts shrink away before they reach the middle, so the way ahead stays open.
  float open = 0.5 * max(R * 0.62 - r, 0.0);
  layer = 0.0;
  e = q;
  for (int i = 0; i < 3; i++) {
    q = gTurn[i] * (abs(q) - gOff[i]);
    float di = sdPart(q, gSize) / s + open;
    gBig[i] = di;
    if (di < d) { d = di; layer = float(i); e = q / gSize; }
    q *= 1.7;
    s *= 1.7;
  }
  if (fine) {
    q = gTurn[3] * (abs(q) - gOff[3]);
    gFine.x = sdPart(q, gSize) / s + open;
    q = gTurn[4] * (abs(q * 1.7) - gOff[4]);
    gFine.y = sdPart(q, gSize) / (s * 1.7) + open;
  }
  return d;
}

vec3 calcNormal(vec3 p, float h) {
  float l; vec3 e;
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * h, false, l, e) + k.yyx * map(p + k.yyx * h, false, l, e) +
                   k.yxy * map(p + k.yxy * h, false, l, e) + k.xxx * map(p + k.xxx * h, false, l, e));
}

void main() {
  vec2 uv = screenUV();
  gR = mix(0.6, 1.9, uFoldB.w) * (1.0 + 0.05 * uBass);
  gPart = mix(0.75, 1.75, uFoldB.w);
  gSide = PI / mix(3.0, 9.0, uFoldB.y);
  float bend[LAYERS] = float[](uFoldA.x, uFoldA.y, uFoldA.z, uFoldA.w, uFoldB.x);
  gGlow = float[](uGlowA.x, uGlowA.y, uGlowA.z, uGlowA.w, uGlowB);
  for (int i = 0; i < LAYERS; i++) {
    float f = bend[i], fi = float(i);
    // Big layers swing less, since they carry all the smaller ones with them.
    mat2 xy = rot2(0.1 + f * (1.3 + 0.25 * fi) + 0.04 * uMid * sin(uTime + fi));
    mat2 xz = rot2(f * (0.75 + 0.15 * fi));
    // First the turn in xy, then the one in xz, as a single matrix.
    gTurn[i] = mat3(xz[0].x, 0.0, xz[0].y, 0.0, 1.0, 0.0, xz[1].x, 0.0, xz[1].y) *
               mat3(xy[0], 0.0, xy[1], 0.0, 0.0, 0.0, 1.0);
    // Bending also pulls a layer's parts in towards each other.
    gOff[i] = vec3(0.38, 0.44, 0.55) * (1.0 - 0.5 * f);
  }
  gSize = vec3(vec2(mix(0.012, 0.16, uStuff.y * uStuff.y)), 0.5) * (1.0 + 0.12 * uBeat);

  // Look into the curve, so the way ahead stays in view.
  vec3 fw = normalize(vec3(uBend * 0.3 + clamp(uPan * 0.25, -0.8, 0.8) + uTilt * vec2(0.5, 0.4), 1.0));
  vec3 up = vec3(sin(uRot), cos(uRot), 0.0);
  vec3 rt = normalize(cross(up, fw));
  up = cross(fw, rt);
  float fov = (1.0 - 0.12 * min(uSpeed, 2.0)) * clamp(sqrt(uZoom), 0.7, 3.0);
  vec3 rd = normalize(uv.x * rt + uv.y * up + fov * fw);

  float hue = uRide.w * 0.55;
  vec3 tint[LAYERS];
  for (int i = 0; i < LAYERS; i++) {
    tint[i] = mix(pal(0.42 + float(i) * 0.17 + hue), FINGER[i] * 1.8, clamp(gGlow[i], 0.0, 0.85)) * (1.0 + 2.5 * gGlow[i]);
  }

  // Ring and pinky own the finest layers, which are pure light: straight = embers, bent = ablaze.
  vec2 lamp = 0.35 + vec2(6.0, 7.0) * vec2(uFoldA.w * uFoldA.w, uFoldB.x * uFoldB.x);
  float t = 0.05 + 0.08 * hash12(gl_FragCoord.xy), layer = 0.0;
  vec3 e;
  vec3 lightBig = vec3(0.0);
  vec2 lightFine = vec2(0.0);
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    // Far away the finest layers are smaller than a pixel, so skip them.
    bool fine = t < 7.0;
    float d = map(rd * t, fine, layer, e);
    if (d < 0.003 * t) { hit = true; }
    float st = fine ? min(d, min(gFine.x, gFine.y) + 0.012 + 0.012 * t) : d;
    st = clamp(st * 0.8, 0.005 * t, 0.7);
    // Every layer glows like a neon tube: light gathers along the way.
    float fade = exp(-0.3 * t) * st;
    vec3 x = max(gBig, 0.0) / (0.004 + 0.0016 * t);
    x = 1.0 + x * x;
    lightBig += fade / (x * sqrt(x));
    if (fine) {
      vec2 y = max(gFine, 0.0) / (0.0022 + 0.0016 * t);
      y = 1.0 + y * y;
      lightFine += fade / (y * sqrt(y)) * smoothstep(7.0, 5.0, t);
    }
    t += st;
    if (hit || t > 14.0) break;
  }
  lightBig *= vec3(2.6, 2.4, 2.2);
  lightFine *= lamp * 1.2;
  vec3 neon = tint[0] * lightBig.x + tint[1] * lightBig.y + tint[2] * lightBig.z + tint[3] * lightFine.x + tint[4] * lightFine.y;

  float far = 1.0 - exp(-0.02 * t * t);
  // The light at the end of the tunnel.
  vec2 end = rd.xy / rd.z - centre(9.0) / 9.0;
  vec3 fog = pal(0.6 + hue) * (0.02 + 0.06 * uLevel) + pal(0.92 + hue) * (0.9 + 0.8 * uBeat) * exp(-length(end) * 34.0);
  vec3 col = fog;
  if (hit) {
    vec3 p = rd * t;
    vec3 n = calcNormal(p, 0.0012 * t);
    float dif = clamp(dot(n, -rd), 0.0, 1.0);
    float side = 0.5 + 0.5 * dot(n, normalize(vec3(0.5, 0.8, -0.3)));
    int li = int(layer);
    float ride = p.z * 0.03;
    col = pal(0.12 + layer * 0.1 + ride + hue + 0.15 * side) * (0.05 + 0.6 * dif * dif + 0.32 * side * side);
    col += pal(0.5 + hue) * pow(1.0 - dif, 3.0) * 0.3;
    // Bright edges on the solid parts (none once they are round).
    vec3 b = abs(e);
    float edge = max(min(b.x, b.y), max(min(b.x, b.z), min(b.y, b.z)));
    float line = smoothstep(0.86 - 0.05 * t, 1.0, edge) * (1.0 - uStuff.z);
    col += tint[li] * line * (0.5 + 0.8 * uHigh + 0.6 * uBeat);
    col += FINGER[li] * gGlow[li] * 0.4;
    // Rings of light run down the walls on the beat.
    float ring = exp(-abs(fract(p.z * 0.22 - uTime * 0.5) - 0.5) * 26.0);
    col += pal(0.3 + hue) * ring * (0.08 + 0.6 * uBeat);
    col = mix(col, fog, far);
  }
  // Many tubes behind each other add up, so ease the total off before it washes out.
  float peak = max(neon.r, max(neon.g, neon.b));
  neon *= (0.25 + peak) / (0.5 + peak) / (1.0 + 0.8 * peak);
  col += neon * (0.7 + 0.6 * uIntensity + 0.7 * uHigh + 0.5 * uBeat);
  outColor = vec4(col, 1.0);
}
`;

export const SCENES_4: SceneDef[] = [
  { id: 'living', name: 'Living Tunnel', cost: 3, frag: living, maxZoom: 8, endless: true, flight: 0.4, hands: true },
];
