// Shared GLSL header for every fractal scene shader.
// All scenes read the same uniforms, so audio and camera controls work everywhere.
export const COMMON = /* glsl */ `#version 300 es
precision highp float;

uniform vec2  uRes;
uniform float uTime;      // seconds, speed-scaled
uniform float uZoom;      // 1 = default framing, >1 = closer
uniform vec2  uPan;       // pan offset in scene units
uniform float uRot;       // view rotation (radians)
uniform vec2  uTilt;      // head/orbit tilt, roughly -1..1
uniform float uMorph;     // 0..1 shape parameter
uniform float uIntensity; // 0..1 brightness / glow drive
uniform float uHue;       // palette phase shift
uniform float uEnergy;    // smoothed overall motion + music energy

uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uLevel;
uniform float uBeat;      // 1 on a beat, decays to 0

// Sculpt (open hand): x, y = palm position (-1..1), z = finger spread (-1..1), w = claw (0..1).
// Every scene maps these onto its own structure.
uniform vec4  uShape;
// Stir: xy = hand position (screen units), zw = hand velocity (screen units / s).
uniform vec4  uStir;
uniform float uStirAmt;   // 0..1, fades in while a hand is visible
uniform float uFlow;      // 0..1 liquid flow setting
uniform float uFlyDist;   // distance flown in fly mode (scenes that move on their own add it)
uniform float uFly;       // 0..1: fly mode, eased in and out
uniform float uSpeed;     // how fast we travel into the picture (log-zoom / s), for speed effects

uniform vec3 uPalA;
uniform vec3 uPalB;
uniform vec3 uPalC;
uniform vec3 uPalD;

out vec4 outColor;

#define TAU 6.28318530718

vec3 pal(float t) {
  return uPalA + uPalB * cos(TAU * (uPalC * t + uPalD + uHue));
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

// Pixels per unit of screenUV(): the shorter side spans 1 unit, so portrait
// phones see the whole subject instead of a cropped middle.
float unitPx() {
  return min(uRes.x, uRes.y);
}

// The hand drags the space around it like paint, and the whole picture ripples
// gently like liquid (more with the bass). Every scene samples through this.
vec2 flowWarp(vec2 uv) {
  vec2 d = uv - uStir.xy;
  float f = exp(-dot(d, d) * 5.0) * uStirAmt;
  vec2 v = uStir.zw;
  // Drag along the motion, plus a swirl whose direction follows which side the hand passes.
  float sw = clamp(d.x * v.y - d.y * v.x, -1.5, 1.5);
  d = rot2(sw * 1.2 * f) * d;
  d -= v * 0.09 * f;
  uv = uStir.xy + d;
  float a = uFlow * (0.006 + 0.012 * uBass);
  uv += a * vec2(sin(uv.y * 4.3 + uTime * 0.71) + 0.5 * sin(uv.y * 9.1 - uTime * 1.13),
                 sin(uv.x * 3.7 - uTime * 0.63) + 0.5 * sin(uv.x * 8.3 + uTime * 0.97));
  return uv;
}

vec2 screenUV() {
  return flowWarp((gl_FragCoord.xy - 0.5 * uRes) / unitPx());
}

// Shape helpers: map the sculpt to a range.
float sh(float v, float lo, float hi) { return mix(lo, hi, 0.5 + 0.5 * v); }

// Cheap hash for dithering / sparkle.
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
