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

vec2 screenUV() {
  return (gl_FragCoord.xy - 0.5 * uRes) / unitPx();
}

// Cheap hash for dithering / sparkle.
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
