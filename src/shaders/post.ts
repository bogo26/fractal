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
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 a = texture(uA, uv).rgb;
  vec3 b = texture(uB, uv).rgb;
  // Ease the crossfade and add a soft radial wipe so it feels like a dissolve.
  float r = length(uv - 0.5);
  float m = smoothstep(0.0, 1.0, clamp(uMix * 1.4 - r * 0.4, 0.0, 1.0));
  vec3 col = mix(a, b, m);

  // Trails: sample the previous frame slightly zoomed in and rotated...
  vec2 c = uv - 0.5;
  float zoom = 0.992 - 0.01 * uBeat;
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

  // Chromatic aberration grows on beats and with treble.
  float ca = 0.0015 + 0.006 * uBeat + 0.002 * uHigh;
  vec3 col;
  col.r = texture(uSrc, uv + c * ca).r;
  col.g = texture(uSrc, uv).g;
  col.b = texture(uSrc, uv - c * ca).b;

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

  float vig = smoothstep(0.95, 0.25, length(c * vec2(1.0, uRes.y / uRes.x) * 1.25));
  col *= mix(0.55, 1.0, vig);

  col += (hash(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.025;
  outColor = vec4(col, 1.0);
}
`;
