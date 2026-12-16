// Cosine palettes: color(t) = a + b * cos(2π (c t + d)).
export type Vec3 = [number, number, number];

export interface Palette {
  name: string;
  a: Vec3;
  b: Vec3;
  c: Vec3;
  d: Vec3;
}

export const PALETTES: Palette[] = [
  { name: 'Aurora', a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1.0, 1.0, 1.0], d: [0.0, 0.33, 0.67] },
  { name: 'Ember', a: [0.55, 0.35, 0.25], b: [0.45, 0.35, 0.3], c: [1.0, 1.0, 0.5], d: [0.0, 0.1, 0.2] },
  { name: 'Ocean', a: [0.2, 0.4, 0.55], b: [0.3, 0.4, 0.45], c: [1.0, 1.0, 1.0], d: [0.3, 0.2, 0.2] },
  { name: 'Neon', a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [2.0, 1.0, 0.0], d: [0.5, 0.2, 0.25] },
  { name: 'Orchid', a: [0.6, 0.4, 0.6], b: [0.4, 0.35, 0.4], c: [1.0, 1.0, 1.0], d: [0.8, 0.9, 0.3] },
  { name: 'Acid', a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1.0, 0.7, 0.4], d: [0.0, 0.15, 0.2] },
  { name: 'Prism', a: [0.55, 0.5, 0.55], b: [0.5, 0.5, 0.5], c: [1.0, 1.0, 1.0], d: [0.0, 0.25, 0.5] },
  { name: 'Synthwave', a: [0.5, 0.35, 0.6], b: [0.5, 0.45, 0.45], c: [1.0, 1.0, 1.0], d: [0.95, 0.6, 0.35] },
  { name: 'Lagoon', a: [0.3, 0.55, 0.6], b: [0.35, 0.45, 0.45], c: [1.0, 1.0, 1.0], d: [0.55, 0.3, 0.1] },
  { name: 'Candy', a: [0.8, 0.5, 0.4], b: [0.2, 0.4, 0.2], c: [2.0, 1.0, 1.0], d: [0.0, 0.25, 0.25] },
  { name: 'Mono Gold', a: [0.55, 0.45, 0.3], b: [0.45, 0.4, 0.3], c: [1.0, 1.0, 1.0], d: [0.0, 0.0, 0.0] },
];

export function lerpPalette(p: Palette, q: Palette, t: number): Palette {
  const l = (x: Vec3, y: Vec3): Vec3 => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
  return { name: q.name, a: l(p.a, q.a), b: l(p.b, q.b), c: l(p.c, q.c), d: l(p.d, q.d) };
}
