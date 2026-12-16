// Shared control state. Inputs (mouse, keyboard, camera, autopilot) write targets;
// the render loop eases the live values toward them so everything moves smoothly.

export interface ControlValues {
  zoom: number;
  panX: number;
  panY: number;
  rot: number;
  tiltX: number;
  tiltY: number;
  morph: number;
  intensity: number;
  hue: number;
  /**
   * Sculpt: reshapes the fractal itself (each scene maps these to its own structure).
   * x, y: open-palm position (-1..1); z: finger spread (-1 together .. 1 fanned); w: claw (0..1).
   */
  shapeX: number;
  shapeY: number;
  shapeZ: number;
  shapeW: number;
}

export interface AudioSignals {
  bass: number;
  mid: number;
  high: number;
  level: number;
  beat: number;
  /** True while an audio source is connected and producing sound. */
  active: boolean;
}

export const silentAudio = (): AudioSignals => ({ bass: 0, mid: 0, high: 0, level: 0, beat: 0, active: false });

const defaults = (): ControlValues => ({
  zoom: 1,
  panX: 0,
  panY: 0,
  rot: 0,
  tiltX: 0,
  tiltY: 0,
  morph: 0.35,
  intensity: 0.5,
  hue: 0,
  shapeX: 0,
  shapeY: 0,
  shapeZ: 0,
  shapeW: 0,
});

export class Controls {
  target: ControlValues = defaults();
  value: ControlValues = defaults();
  /** Extra energy from body movement (camera), 0..1, decays on its own. */
  motionEnergy = 0;
  /** Set per scene: deepest useful zoom, and fractal units per screen height at zoom 1. */
  maxZoom = 4000;
  panScale = 2.6;

  /** Momentum: how long a flick keeps gliding (0 = stops dead, 1 = long glide). */
  flow = 0.5;
  // Input deltas gathered since the last step, and the estimated input velocity.
  private acc = { x: 0, y: 0, lz: 0, rot: 0, any: false };
  private vel = { x: 0, y: 0, lz: 0, rot: 0 };
  private clockT = 0;
  private lastInputT = -1;

  reset() {
    // Mutate in place: other modules hold on to this object.
    Object.assign(this.target, defaults());
    this.stopGlide();
  }

  stopGlide() {
    this.vel = { x: 0, y: 0, lz: 0, rot: 0 };
    this.acc = { x: 0, y: 0, lz: 0, rot: 0, any: false };
  }

  /**
   * Momentum: while someone steers, measure how fast; when they let go, keep moving
   * that way and slow down gently, so flicks glide instead of stopping dead.
   */
  private glide(dt: number) {
    this.clockT += dt;
    const a = this.acc;
    const v = this.vel;
    if (a.any) {
      // Deltas may cover several frames (the camera runs slower than the screen).
      const span = clamp(this.clockT - this.lastInputT, dt, 0.25);
      const m = 0.5;
      v.x += (clamp(a.x / span, -3, 3) - v.x) * m;
      v.y += (clamp(a.y / span, -3, 3) - v.y) * m;
      v.lz += (clamp(a.lz / span, -3, 3) - v.lz) * m;
      v.rot += (clamp(a.rot / span, -3, 3) - v.rot) * m;
      this.lastInputT = this.clockT;
      this.acc = { x: 0, y: 0, lz: 0, rot: 0, any: false };
      return;
    }
    if (this.clockT - this.lastInputT < 0.12) return;
    const speed = Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.lz) + Math.abs(v.rot);
    if (speed < 1e-4) return;
    this.panBy(v.x * dt, v.y * dt, false);
    this.zoomBy(Math.exp(v.lz * dt), false);
    this.target.rot += v.rot * dt;
    const decay = Math.exp(-dt * (2 + 3.5 * (1 - this.flow)));
    v.x *= decay;
    v.y *= decay;
    v.lz *= decay;
    v.rot *= decay;
  }

  step(dt: number) {
    this.glide(dt);
    const k = (rate: number) => 1 - Math.exp(-rate * dt);
    const v = this.value;
    const t = this.target;
    // Zoom eases in log space so zooming feels uniform at any depth.
    const lz = Math.log(v.zoom) + (Math.log(t.zoom) - Math.log(v.zoom)) * k(4);
    v.zoom = Math.exp(lz);
    v.panX += (t.panX - v.panX) * k(5);
    v.panY += (t.panY - v.panY) * k(5);
    v.rot += (t.rot - v.rot) * k(4);
    v.tiltX += (t.tiltX - v.tiltX) * k(3);
    v.tiltY += (t.tiltY - v.tiltY) * k(3);
    v.morph += (t.morph - v.morph) * k(2);
    v.intensity += (t.intensity - v.intensity) * k(6);
    v.hue += (t.hue - v.hue) * k(2);
    // The sculpt follows slowly, so the structure flows from one shape to the next.
    v.shapeX += (t.shapeX - v.shapeX) * k(2.5);
    v.shapeY += (t.shapeY - v.shapeY) * k(2.5);
    v.shapeZ += (t.shapeZ - v.shapeZ) * k(2.5);
    v.shapeW += (t.shapeW - v.shapeW) * k(2.5);
    this.motionEnergy *= Math.exp(-1.5 * dt);
  }

  /** record = count it towards momentum (off for wheel ticks and the glide itself). */
  zoomBy(factor: number, record = true) {
    const before = this.target.zoom;
    this.target.zoom = clamp(this.target.zoom * factor, 0.3, this.maxZoom);
    if (record) {
      this.acc.lz += Math.log(this.target.zoom / before);
      this.acc.any = true;
    }
  }

  /** Zoom while keeping the point under (sx, sy) fixed; sx right / sy up, in screen units from the centre. */
  zoomAt(factor: number, sx: number, sy: number, record = true) {
    const before = this.target.zoom;
    this.zoomBy(factor, record);
    const f = this.target.zoom / before;
    // panBy measures at the new zoom; the point moved by s * (1/before - 1/after) * panScale.
    if (f !== 1) this.panBy(sx * (f - 1), sy * (f - 1), record);
  }

  rotateBy(da: number, record = true) {
    this.target.rot += da;
    if (record) {
      this.acc.rot += da;
      this.acc.any = true;
    }
  }

  rotateTo(a: number) {
    this.rotateBy(a - this.target.rot);
  }

  /** Pan by a screen-space delta (fractions of screen height), scaled to current zoom. */
  panBy(dx: number, dy: number, record = true) {
    if (record) {
      this.acc.x += dx;
      this.acc.y += dy;
      this.acc.any = true;
    }
    const c = Math.cos(this.target.rot);
    const s = Math.sin(this.target.rot);
    const scale = this.panScale / Math.max(this.target.zoom, 0.3);
    this.target.panX += (c * dx + s * dy) * scale;
    this.target.panY += (-s * dx + c * dy) * scale;
  }
}

export function clamp(x: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, x));
}
