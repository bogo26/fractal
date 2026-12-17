// Deep zoom via perturbation theory.
//
// The view centre is kept as a high-precision fixed-point BigInt. A single
// "reference orbit" is iterated on the CPU at that precision and uploaded to the
// GPU; each pixel then iterates only its tiny offset from the reference in
// float32 (with Zhuoran's rebasing to avoid glitches). That keeps detail sharp
// down to ~1e-30, far past where plain float32 shaders turn to mush (~1e-5).

export const FRAC = 512n; // fractional bits of the fixed-point centre
const ONE = 1n << FRAC;
const SCALE = 2 ** Number(FRAC);

export type Big = bigint;

export function toBig(x: number): Big {
  // Exact for any double in range: x * 2^512 is still a finite double.
  return BigInt(Math.round(x * SCALE));
}

export function toNum(b: Big): number {
  return Number(b) / SCALE;
}

/** Parse a decimal string like "-0.7436438870371587047521915" into fixed point exactly. */
export function parseBig(s: string): Big {
  s = s.trim();
  const neg = s.startsWith('-');
  if (neg || s.startsWith('+')) s = s.slice(1);
  const [ip, fp = ''] = s.split('.');
  const digits = BigInt((ip || '0') + fp);
  const den = 10n ** BigInt(fp.length);
  const v = (digits << FRAC) / den;
  return neg ? -v : v;
}

const mul = (a: Big, b: Big) => (a * b) >> FRAC;

/** Multiply a BigInt fixed-point value by a small float factor. */
export function scaleBig(a: Big, k: number): Big {
  return (a * BigInt(Math.round(k * 2 ** 40))) >> 40n;
}

export interface RefOrbit {
  data: Float32Array; // interleaved x, y for n = 0..len-1
  len: number;
}

/**
 * Iterate z → z² + c at high precision.
 * Mandelbrot: z0 = 0, c = centre.   Julia: z0 = centre, c = julia constant.
 */
export function referenceOrbit(z0x: Big, z0y: Big, cx: Big, cy: Big, maxIter: number): RefOrbit {
  const data = new Float32Array((maxIter + 2) * 2);
  let x = z0x;
  let y = z0y;
  const bail = 1n << (FRAC + 10n); // |z|² > 1024
  let n = 0;
  for (; n <= maxIter; n++) {
    data[n * 2] = toNum(x);
    data[n * 2 + 1] = toNum(y);
    const x2 = mul(x, x);
    const y2 = mul(y, y);
    if (x2 + y2 > bail) {
      n++;
      break;
    }
    const xy = mul(x, y);
    x = x2 - y2 + cx;
    y = 2n * xy + cy;
  }
  return { data, len: Math.min(n, maxIter + 1) };
}

/** Same as referenceOrbit but in plain doubles: fast enough to redo every frame at shallow zoom. */
export function referenceOrbitDouble(z0x: number, z0y: number, cx: number, cy: number, maxIter: number): RefOrbit {
  const data = new Float32Array((maxIter + 2) * 2);
  let x = z0x;
  let y = z0y;
  let n = 0;
  for (; n <= maxIter; n++) {
    data[n * 2] = x;
    data[n * 2 + 1] = y;
    const x2 = x * x;
    const y2 = y * y;
    if (x2 + y2 > 1024) {
      n++;
      break;
    }
    y = 2 * x * y + cy;
    x = x2 - y2 + cx;
  }
  return { data, len: Math.min(n, maxIter + 1) };
}

/**
 * Find a Misiurewicz point (c where the orbit of 0 lands on a repelling fixed
 * point after `pre` steps) by Newton's method at full precision, starting near
 * a guess. Zooming into one of these never runs out of detail: the spirals
 * repeat forever.
 */
export function misiurewicz(guessX: number, guessY: number, pre: number): [Big, Big] {
  let cx = toBig(guessX);
  let cy = toBig(guessY);
  for (let it = 0; it < 60; it++) {
    // Iterate z and dz/dc for pre+1 steps; g(c) = z_{pre+1} - z_{pre}.
    let x = 0n, y = 0n, dx = 0n, dy = 0n;
    let px = 0n, py = 0n, pdx = 0n, pdy = 0n;
    for (let n = 0; n <= pre; n++) {
      px = x; py = y; pdx = dx; pdy = dy;
      const ndx = 2n * (mul(x, dx) - mul(y, dy)) + ONE;
      const ndy = 2n * (mul(x, dy) + mul(y, dx));
      const nx = mul(x, x) - mul(y, y) + cx;
      const ny = 2n * mul(x, y) + cy;
      x = nx; y = ny; dx = ndx; dy = ndy;
    }
    const gx = x - px, gy = y - py;
    const gdx = dx - pdx, gdy = dy - pdy;
    const den = mul(gdx, gdx) + mul(gdy, gdy);
    if (den === 0n) break;
    const sx = ((mul(gx, gdx) + mul(gy, gdy)) << FRAC) / den;
    const sy = ((mul(gy, gdx) - mul(gx, gdy)) << FRAC) / den;
    cx -= sx;
    cy -= sy;
    if (sx * sx + sy * sy < 1n) break;
  }
  return [cx, cy];
}

/**
 * The repelling fixed point β of z → z² + c, solved at full precision. It always
 * lies on the Julia set, and zooming into it reveals the same spiral forever.
 */
export function juliaBeta(cx: number, cy: number): [Big, Big] {
  // Start from the closed form in doubles: β = (1 + sqrt(1 - 4c)) / 2.
  const ax = 1 - 4 * cx, ay = -4 * cy;
  const r = Math.hypot(ax, ay);
  const sx = Math.sqrt((r + ax) / 2), sy = Math.sign(ay || 1) * Math.sqrt(Math.max(0, (r - ax) / 2));
  let zx = toBig((1 + sx) / 2), zy = toBig(sy / 2);
  const bcx = toBig(cx), bcy = toBig(cy);
  for (let it = 0; it < 40; it++) {
    // f = z² - z + c, f' = 2z - 1
    const fx = mul(zx, zx) - mul(zy, zy) - zx + bcx;
    const fy = 2n * mul(zx, zy) - zy + bcy;
    const dx = 2n * zx - ONE, dy = 2n * zy;
    const den = mul(dx, dx) + mul(dy, dy);
    if (den === 0n) break;
    const stx = ((mul(fx, dx) + mul(fy, dy)) << FRAC) / den;
    const sty = ((mul(fy, dx) - mul(fx, dy)) << FRAC) / den;
    zx -= stx;
    zy -= sty;
    if (stx * stx + sty * sty < 1n) break;
  }
  return [zx, zy];
}

/**
 * How a dive target repeats itself: zooming in by `abs` (and turning by `arg`)
 * shows the same picture again, `iters` iterations deeper. That lets a dive loop
 * seamlessly forever instead of running out of numbers.
 */
export interface LoopInfo {
  abs: number;
  arg: number;
  iters: number;
}

export interface DeepTarget {
  name: string;
  x: Big;
  y: Big;
  loop?: LoopInfo | null;
}

/** Self-similarity of a Misiurewicz point: the multiplier of the cycle its orbit lands on. */
export function misiurewiczLoop(cx: number, cy: number): LoopInfo | null {
  const zs: [number, number][] = [[0, 0]];
  let x = 0, y = 0;
  for (let n = 0; n < 80; n++) {
    const nx = x * x - y * y + cx;
    y = 2 * x * y + cy;
    x = nx;
    zs.push([x, y]);
  }
  for (let l = 1; l < 40; l++) {
    for (let p = 1; p <= 6; p++) {
      const a = zs[l], b = zs[l + p];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-7) continue;
      let rx = 1, ry = 0;
      for (let k = l; k < l + p; k++) {
        const [zx, zy] = zs[k];
        const nx = rx * 2 * zx - ry * 2 * zy;
        ry = rx * 2 * zy + ry * 2 * zx;
        rx = nx;
      }
      const abs = Math.hypot(rx, ry);
      return abs > 1.02 ? { abs, arg: Math.atan2(ry, rx), iters: p } : null;
    }
  }
  return null;
}

/** Julia sets repeat around β with factor f'(β) = 2β, one iteration per repeat. */
export function juliaLoop(bx: number, by: number): LoopInfo | null {
  const abs = 2 * Math.hypot(bx, by);
  return abs > 1.05 ? { abs, arg: Math.atan2(by, bx), iters: 1 } : null;
}

/** Places worth diving into forever. */
export function diveTargets(): DeepTarget[] {
  const [m31x, m31y] = misiurewicz(-1.5437, 0, 3);
  const [m41x, m41y] = misiurewicz(-0.10109636, 0.95628651, 4);
  const [spx, spy] = misiurewicz(-0.77568377, 0.13646737, 24);
  const t = (name: string, x: Big, y: Big): DeepTarget => ({ name, x, y, loop: misiurewiczLoop(toNum(x), toNum(y)) });
  return [
    t('Spiral of i', 0n, ONE),
    t('Antenna spiral', m31x, m31y),
    t('Spiral arm', m41x, m41y),
    t('Double spiral', spx, spy),
    { name: 'Seahorse Valley', x: parseBig('-0.743643887037158704752191506114774'), y: parseBig('0.131825904205311970493132056385139'), loop: null },
  ];
}

/**
 * High-precision view for one deep scene: owns the centre and decides when
 * the reference orbit has to be recomputed.
 */
export class DeepView {
  cx: Big;
  cy: Big;
  refX: Big = 0n;
  refY: Big = 0n;
  refZoom = 0;
  refIter = 0;
  orbit: RefOrbit | null = null;
  version = 0; // bumps whenever orbit changes (renderer re-uploads)
  /** Zoom this view was last drawn at (kept while it fades out). */
  zoom = 1;
  private lastRefAt = -1;
  // Julia constant (unused for Mandelbrot).
  juliaX = 0;
  juliaY = 0;
  // Mandelbrot starting point (normally 0; the sculpt bends the set by moving it).
  z0x = 0;
  z0y = 0;
  /** While an endless dive loops: iterations per loop (for seamless colours) and the loop's top zoom. */
  loopN = 0;
  loopHi = 0;
  /** Fly mode: where you look, in screen units from the dive point (survives loop jumps). */
  lookX = 0;
  lookY = 0;

  constructor(
    readonly julia: boolean,
    private homeX: number,
    private homeY: number,
  ) {
    this.cx = toBig(homeX);
    this.cy = toBig(homeY);
  }

  home() {
    this.cx = toBig(this.homeX);
    this.cy = toBig(this.homeY);
    this.orbit = null;
  }

  /** Move the centre by a float delta in fractal units (tiny at deep zoom, so keep it small). */
  pan(dx: number, dy: number) {
    this.cx += toBig(dx);
    this.cy += toBig(dy);
  }

  static maxIterFor(zoom: number) {
    const z = Math.max(1, zoom);
    return Math.min(6000, Math.round(220 + 55 * Math.log2(z) + 0.3 * Math.log2(z) ** 2));
  }

  /**
   * Make sure the reference orbit fits the current view.
   * viewSize = width of the view in fractal units.
   */
  update(zoom: number, viewSize: number, now: number, juliaChanged: boolean) {
    const maxIter = DeepView.maxIterFor(zoom);
    const shallow = zoom < 1e9;
    if (shallow) {
      // Doubles are plenty here and cheap enough to refresh every frame.
      const cx = toNum(this.cx), cy = toNum(this.cy);
      this.orbit = this.julia
        ? referenceOrbitDouble(cx, cy, this.juliaX, this.juliaY, maxIter)
        : referenceOrbitDouble(this.z0x, this.z0y, cx, cy, maxIter);
      this.refX = this.cx;
      this.refY = this.cy;
      this.refZoom = zoom;
      this.refIter = maxIter;
      this.version++;
      return;
    }
    const dx = Math.abs(toNum(this.cx - this.refX));
    const dy = Math.abs(toNum(this.cy - this.refY));
    const stale =
      !this.orbit ||
      juliaChanged ||
      dx > viewSize * 0.35 ||
      dy > viewSize * 0.35 ||
      zoom > this.refZoom * 1.6 ||
      zoom < this.refZoom / 4 ||
      maxIter > this.refIter * 1.15;
    if (!stale || now - this.lastRefAt < 0.12) return;
    this.lastRefAt = now;
    const jx = toBig(this.juliaX), jy = toBig(this.juliaY);
    this.orbit = this.julia
      ? referenceOrbit(this.cx, this.cy, jx, jy, maxIter)
      : referenceOrbit(toBig(this.z0x), toBig(this.z0y), this.cx, this.cy, maxIter);
    this.refX = this.cx;
    this.refY = this.cy;
    this.refZoom = zoom;
    this.refIter = maxIter;
    this.version++;
  }

  /** Centre minus reference, as floats (tiny numbers, fine in float32 down to ~1e-37). */
  offset(): [number, number] {
    return [toNum(this.cx - this.refX), toNum(this.cy - this.refY)];
  }

  /** Glide the centre towards a target by a fraction k (0..1). */
  glideTo(tx: Big, ty: Big, k: number) {
    this.cx += scaleBig(tx - this.cx, k);
    this.cy += scaleBig(ty - this.cy, k);
  }
}
