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
});

export class Controls {
  target: ControlValues = defaults();
  value: ControlValues = defaults();
  /** Extra energy from body movement (camera), 0..1, decays on its own. */
  motionEnergy = 0;
  /** Set per scene: deepest useful zoom, and fractal units per screen height at zoom 1. */
  maxZoom = 4000;
  panScale = 2.6;

  reset() {
    this.target = defaults();
  }

  step(dt: number) {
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
    this.motionEnergy *= Math.exp(-1.5 * dt);
  }

  zoomBy(factor: number) {
    this.target.zoom = clamp(this.target.zoom * factor, 0.3, this.maxZoom);
  }

  /** Zoom while keeping the point under (sx, sy) fixed; sx right / sy up, in screen units from the centre. */
  zoomAt(factor: number, sx: number, sy: number) {
    const before = this.target.zoom;
    this.zoomBy(factor);
    const f = this.target.zoom / before;
    // panBy measures at the new zoom; the point moved by s * (1/before - 1/after) * panScale.
    if (f !== 1) this.panBy(sx * (f - 1), sy * (f - 1));
  }

  /** Pan by a screen-space delta (fractions of screen height), scaled to current zoom. */
  panBy(dx: number, dy: number) {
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
