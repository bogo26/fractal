import { COMMON } from './common';

// Perturbation shader shared by the deep-zoom scenes (Julia Bloom and Deep Dive).
// Each pixel iterates only its offset from a high-precision reference orbit
// (computed on the CPU, see src/deep.ts), so detail holds down to ~1e-30.

const DEEP_COMMON = COMMON + /* glsl */ `
uniform sampler2D uRef;   // reference orbit, RG32F, 2048 texels per row
uniform float uRefLen;
uniform float uMaxIter;
uniform float uScale;     // fractal units per screenUV unit
uniform vec2  uOffset;    // view centre minus reference point
uniform float uJulia;     // 1 = Julia (vary z0), 0 = Mandelbrot (vary c)

vec2 refAt(float i) {
  int k = int(i);
  return texelFetch(uRef, ivec2(k % 2048, k / 2048), 0).xy;
}

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

struct Deep {
  float n;      // iterations done
  float r2;     // final |z|^2
  float de;     // distance estimate in screen units
  float trap;   // orbit trap: distance to a ring
  float trapL;  // orbit trap: distance to a wavy line
  bool inside;
};

Deep iterate(vec2 uv) {
  vec2 d = uv * uScale + uOffset;
  bool julia = uJulia > 0.5;
  vec2 dz = julia ? d : vec2(0.0);
  vec2 dc = julia ? vec2(0.0) : d;
  // Derivative w.r.t. the screen position, scaled to screen units so it never overflows.
  vec2 der = julia ? vec2(uScale, 0.0) : vec2(0.0);
  vec2 dcDer = julia ? vec2(0.0) : vec2(uScale, 0.0);

  vec2 ringC = 0.35 * vec2(cos(uTime * 0.21), sin(uTime * 0.17));
  float ringR = 0.45 + 0.2 * uBass;

  float m = 0.0;
  vec2 z = refAt(0.0) + dz;
  Deep r;
  r.n = 0.0;
  r.r2 = dot(z, z);
  r.trap = 1e9;
  r.trapL = 1e9;
  r.inside = true;
  int maxI = int(uMaxIter);
  for (int i = 0; i < 6000; i++) {
    if (i >= maxI) break;
    vec2 Z = refAt(m);
    der = 2.0 * cmul(z, der) + dcDer;
    dz = 2.0 * cmul(Z, dz) + cmul(dz, dz) + dc;
    m += 1.0;
    z = refAt(m) + dz;
    r.r2 = dot(z, z);
    r.n += 1.0;
    r.trap = min(r.trap, abs(length(z - ringC) - ringR));
    r.trapL = min(r.trapL, abs(z.y + 0.3 * sin(z.x * 2.0 + uTime * 0.3)));
    if (r.r2 > 1e4) { r.inside = false; break; }
    // Rebase when the reference stops being useful (Zhuoran's method).
    if (r.r2 < dot(dz, dz) || m >= uRefLen - 1.0) {
      dz = z - refAt(0.0);
      m = 0.0;
    }
  }
  float rz = sqrt(r.r2);
  r.de = rz * log(max(rz, 1.0001)) / max(length(der), 1e-30);
  return r;
}

vec2 deepUV() {
  vec2 uv = screenUV();
  uv *= 1.0 + 0.2 * dot(uv, uTilt);
  return rot2(uRot) * uv;
}
`;

/** Julia Bloom: glowing Julia set whose constant orbits the Mandelbrot cardioid. */
export const JULIA_DEEP = DEEP_COMMON + /* glsl */ `
void main() {
  Deep r = iterate(deepUV());
  float px = 1.0 / unitPx();
  vec3 col;
  float edge = 1.0;
  if (r.inside) {
    col = pal(r.trap * 1.5 + 0.6) * 0.16 * (0.5 + uLevel);
  } else {
    float sn = r.n - log2(log2(r.r2)) + 4.0;
    // Log-scaled bands so colours keep cycling at any depth.
    float band = log2(max(sn, 1.0)) * 0.55;
    edge = exp(-r.de / (px * 3.0));
    float near = exp(-r.de / (px * 40.0));
    col = pal(band + uTime * 0.015) * (0.04 + 0.7 * near + 0.9 * edge);
    col *= 0.7 + 0.3 * cos(sn * 0.35 - uTime * (0.6 + 2.0 * uMid));
  }
  float glow = exp(-r.trap * (16.0 - 6.0 * uIntensity)) * (0.15 + 0.85 * edge);
  col += pal(r.trap * 3.0 + 0.3 + uHigh * 0.5) * glow * (0.45 + 0.8 * uIntensity + 0.8 * uBeat);
  col += pal(0.8) * exp(-r.trapL * 60.0) * 0.2 * (uHigh + 0.2) * edge;
  outColor = vec4(col, 1.0);
}
`;

/** Deep Dive: the Mandelbrot set, zoomable to ~1e30 with an endless auto-dive. */
export const MANDEL_DEEP = DEEP_COMMON + /* glsl */ `
void main() {
  Deep r = iterate(deepUV());
  float px = 1.0 / unitPx();
  vec3 col;
  if (r.inside) {
    col = pal(0.55 + r.trap * 0.5) * 0.035 * (0.6 + uLevel);
  } else {
    float sn = r.n - log2(log2(r.r2)) + 4.0;
    float band = log2(max(sn, 1.0)) * 0.9 + uTime * 0.02 + uHue;
    // Distance estimate: filaments become crisp glowing lines at any zoom.
    float d = r.de / px;
    float edge = exp(-d * 0.45);
    float halo = exp(-d * 0.04);
    vec3 base = pal(band) * (0.05 + 0.35 * halo);
    col = base + pal(band + 0.15) * edge * (0.9 + 0.7 * uIntensity + 0.9 * uBeat);
    // Slow colour flow along the bands with the music.
    col *= 0.9 + 0.1 * sin(log2(max(sn, 1.0)) * 6.0 - uTime * (1.0 + 2.5 * uMid));
  }
  col += pal(0.9) * exp(-r.trap * 30.0) * 0.12 * (uHigh + 0.3);
  outColor = vec4(col, 1.0);
}
`;
