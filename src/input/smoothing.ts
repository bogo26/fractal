// Input smoothing helpers.

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * One Euro filter (Casiez et al.): strong smoothing when a value moves slowly,
 * little lag when it moves fast. Ideal for jittery tracking landmarks.
 */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;
  minCutoff = 1.5;
  beta = 0.02;
  private readonly dCutoff = 1.0;

  /** strength 0 = raw input, 1 = very smooth. */
  setStrength(s: number) {
    // Exponential so the middle of the slider is already noticeably smoother.
    this.minCutoff = 8 * Math.pow(0.5 / 8, s);
    this.beta = lerp(0.15, 0.02, s);
  }

  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(value: number, t: number): number {
    if (this.x === null) {
      this.x = value;
      this.lastT = t;
      return value;
    }
    const dt = Math.max(1e-3, t - this.lastT);
    this.lastT = t;
    const rawDx = (value - this.x) / dt;
    this.dx += (rawDx - this.dx) * OneEuro.alpha(this.dCutoff, dt);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (value - this.x) * OneEuro.alpha(cutoff, dt);
    return this.x;
  }

  reset() {
    this.x = null;
    this.dx = 0;
  }
}

/** A 2D point filtered with two One Euro filters. */
export class OneEuro2 {
  private fx = new OneEuro();
  private fy = new OneEuro();

  setStrength(s: number) {
    this.fx.setStrength(s);
    this.fy.setStrength(s);
  }

  filter(p: { x: number; y: number }, t: number) {
    return { x: this.fx.filter(p.x, t), y: this.fy.filter(p.y, t) };
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
  }
}

/** Map a 0..1 smoothing strength onto a range. */
export const bySmoothing = (s: number, raw: number, smooth: number) => lerp(raw, smooth, s);
