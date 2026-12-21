// Post-processing: crossfade + feedback trails, then bloom / colour grade to screen.

export const FULLSCREEN_VERT = /* glsl */ `#version 300 es
// Single oversized triangle, no vertex buffers needed.
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** Pass 1 (scene resolution): crossfade two scenes and blend with the previous frame. */
export const COMPOSITE_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uPrev;
uniform vec2 uRes;
uniform float uMix;
uniform float uFeedback;  // 0..1 trail strength
uniform float uBeat;
uniform float uTime;
uniform float uFlow;      // 0..1 liquid flow
uniform vec4  uStir;      // hand: xy position (screen units), zw movement this frame (screen units)
uniform float uStirAmt;
uniform float uWarp;      // log-zoom travelled this frame (forward flight)
uniform float uSpeed;     // smoothed travel speed
uniform float uFlyPos;    // total distance travelled (moves the dust)
uniform vec3 uPalA;
uniform vec3 uPalB;
uniform vec3 uPalC;
uniform vec3 uPalD;
uniform float uHue;
out vec4 outColor;

#define TAU 6.28318530718

vec3 pal(float t) {
  return uPalA + uPalB * cos(TAU * (uPalC * t + uPalD + uHue));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Flying dust: sparks on three depth layers stream out of the vanishing point as you
// travel in, nearer layers faster (parallax), stretching into streaks at speed.
vec3 dust(vec2 s) {
  float r = length(s) + 1e-4;
  float a = atan(s.y, s.x) / TAU + 0.5;
  float show = smoothstep(0.25, 1.2, uSpeed);
  if (show <= 0.0) return vec3(0.0);
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 3; j++) {
    float fj = float(j);
    float dens = 22.0 + 12.0 * fj;
    vec2 g = vec2(a * dens, (log(r) - uFlyPos * (0.8 + 0.5 * fj)) * (2.4 + 0.8 * fj));
    vec2 id = vec2(mod(floor(g.x), dens), floor(g.y));
    vec2 f = fract(g) - 0.5;
    float h = hash12(id + fj * 31.7);
    if (h < 0.86) continue;
    vec2 o = vec2(hash12(id + 3.1), hash12(id + 7.7)) - 0.5;
    vec2 d = f - o * 0.5;
    // Radial streak: squash along the travel direction as speed rises.
    d.y /= 1.0 + 1.6 * min(uSpeed, 2.0);
    float spark = exp(-dot(d, d) * (420.0 - 90.0 * fj));
    // Mostly pale light with a hint of the palette, like dust caught in a beam.
    acc += mix(vec3(0.9), pal(h * 2.0 + fj * 0.2), 0.45) * spark * (0.35 + 0.3 * fj);
  }
  return acc * show * smoothstep(0.08, 0.5, r) * 0.6;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 a = texture(uA, uv).rgb;
  vec3 b = texture(uB, uv).rgb;
  // Ease the crossfade and add a soft radial wipe so it feels like a dissolve.
  float r = length(uv - 0.5);
  float m = smoothstep(0.0, 1.0, clamp(uMix * 1.4 - r * 0.4, 0.0, 1.0));
  vec3 col = mix(a, b, m);

  float unit0 = min(uRes.x, uRes.y);
  col += dust((gl_FragCoord.xy - 0.5 * uRes) / unit0);

  // Trails: sample the previous frame zoomed in a little more than the flight itself,
  // so bright detail leaves warp streaks racing outward...
  vec2 c = uv - 0.5;
  float zoom = exp(-uWarp * 1.35) * (0.996 - 0.008 * uBeat);
  float ang = 0.002 * sin(uTime * 0.2);
  c = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * c * zoom;
  // ...carried along a slowly turning liquid flow field, so trails curl like smoke.
  float unit = min(uRes.x, uRes.y);
  vec2 s = (gl_FragCoord.xy - 0.5 * uRes) / unit;
  vec2 q = s * 2.2;
  vec2 flow = vec2(sin(q.y * 1.7 + uTime * 0.31) + 0.5 * sin(q.y * 3.3 - q.x * 1.1 - uTime * 0.23),
                   sin(q.x * 1.9 - uTime * 0.27) + 0.5 * sin(q.x * 2.9 + q.y * 1.3 + uTime * 0.19));
  c -= flow * 0.0022 * uFlow * unit / uRes;
  // The hand pushes the trails along with it.
  vec2 d = s - uStir.xy;
  float f = exp(-dot(d, d) * 5.0) * uStirAmt;
  c -= uStir.zw * f * 0.9 * unit / uRes;
  vec3 prev = texture(uPrev, c + 0.5).rgb;
  // One invalid pixel would otherwise spread through the trails and stay in every scene.
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  if (any(isnan(prev)) || any(isinf(prev))) prev = vec3(0.0);
  col = max(col, prev * uFeedback * (0.94 + 0.04 * uFlow));
  outColor = vec4(col, 1.0);
}
`;

/** Pass 2 (screen resolution): bloom from mip levels, chromatic aberration, grade, vignette, grain. */
export const FINAL_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform float uBeat;
uniform float uHigh;
uniform float uTime;
uniform float uBloom;
uniform float uExposure;
uniform float uVivid;     // 0..1 saturation boost
uniform float uSpeed;     // travel speed (lens, blur)
out vec4 outColor;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 c = uv - 0.5;
  // Effects ease off at high speed so the picture never dissolves into streaks.
  float sp = uSpeed / (1.0 + 0.6 * uSpeed);
  // Speed lens: at speed the edges stretch like a wide lens rushing forward.
  float r2 = dot(c * vec2(uRes.x / uRes.y, 1.0), c * vec2(uRes.x / uRes.y, 1.0));
  c *= 1.0 - 0.06 * sp * r2;
  uv = c + 0.5;

  // Chromatic aberration grows on beats, with treble and with speed.
  float ca = 0.0015 + 0.006 * uBeat + 0.002 * uHigh + 0.004 * sp;
  vec3 col;
  col.r = texture(uSrc, uv + c * ca).r;
  col.g = texture(uSrc, uv).g;
  col.b = texture(uSrc, uv - c * ca).b;
  // Radial motion blur towards the vanishing point.
  if (sp > 0.05) {
    vec3 acc = col;
    for (int i = 1; i <= 6; i++) {
      acc += texture(uSrc, 0.5 + c * (1.0 - float(i) * 0.005 * sp)).rgb;
    }
    col = mix(col, acc / 7.0, 0.7 * smoothstep(0.05, 0.6, sp));
  }

  // Cheap wide bloom from the mip chain.
  vec3 bloom = textureLod(uSrc, uv, 2.0).rgb * 0.5
             + textureLod(uSrc, uv, 4.0).rgb * 0.35
             + textureLod(uSrc, uv, 6.0).rgb * 0.3;
  // Soft threshold so only bright parts bloom and dark areas stay deep.
  bloom = max(bloom - 0.25, 0.0);
  col += bloom * uBloom * (0.6 + 0.6 * uBeat);

  // Saturate before tone mapping (which washes out bright colours) and a touch after.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(luma), col, 1.0 + 0.55 * uVivid), 0.0);
  col = aces(col * uExposure * (1.0 + 0.15 * uBeat));
  col = pow(col, vec3(1.0 / 1.1));
  luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3(luma), col, 1.0 + 0.25 * uVivid), 0.0, 1.0);

  float vig = smoothstep(0.95, 0.25 - 0.08 * sp, length(c * vec2(1.0, uRes.y / uRes.x) * 1.25));
  col *= mix(0.55 - 0.1 * sp, 1.0, vig);

  col += (hash(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.025;
  outColor = vec4(col, 1.0);
}
`;
