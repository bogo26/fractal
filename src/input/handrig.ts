import { clamp } from '../controls';
import type { Uniforms } from '../renderer';
import { OneEuro } from './smoothing';

// The hand rig: a second way of reading hands, for scenes marked `hands: true`.
// Instead of recognising poses (point, pinch, peace…), it measures every finger and the
// hand itself continuously, and each measurement drives its own parameter of the fractal.

type P3 = { x: number; y: number; z: number };
type V3 = [number, number, number];

/** Raw output for one detected hand: image landmarks (0..1) and metric 3D landmarks. */
export interface RawHand {
  lm: P3[];
  world: P3[];
}

/** One colour per finger: fingertip dots, the on-screen list and the layer it lights up all match. */
export const FINGER_COLORS = ['#ff5a5f', '#ffb52e', '#4be38a', '#3fb8ff', '#c77dff'] as const;

/** Everything measured on one hand. */
export interface HandPose {
  /** Thumb..pinky, 0 = straight, 1 = fully bent. */
  curl: number[];
  /** Finger fan: 0 = together, 1 = spread wide. */
  spread: number;
  /** Palm position in the mirrored view, -1..1, y up. */
  x: number;
  y: number;
  /** Closeness to the camera: -1 far .. 1 near. */
  near: number;
  /** Hand tilt in radians, 0 = upright, clockwise positive (mirrored view). */
  roll: number;
}

const sub = (a: P3, b: P3): V3 => [a.x - b.x, a.y - b.y, a.z - b.z];
const len = (v: V3) => Math.hypot(v[0], v[1], v[2]) + 1e-9;
const angle = (a: V3, b: V3) => Math.acos(clamp((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len(a) * len(b)), -1, 1));
const wrapPi = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

const FINGERS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];

/** aspect = video width / height. lastSpread is kept while the fingers are too bent to measure a fan. */
export function measureHand({ lm, world: w }: RawHand, aspect: number, lastSpread = 0.4): HandPose {
  // Fingers: total bend over the three joints, from the 3D landmarks, so it holds at any hand angle.
  const curl = FINGERS.map(([a, b, c, d]) => {
    const palm = sub(w[a], w[0]), s1 = sub(w[b], w[a]), s2 = sub(w[c], w[b]), s3 = sub(w[d], w[c]);
    return clamp((0.6 * angle(palm, s1) + angle(s1, s2) + angle(s2, s3) - 0.65) / 2.05, 0, 1);
  });
  // Thumb: it folds across the palm, so use how far its tip is from the pinky's knuckle.
  const palmW = len(sub(w[5], w[17]));
  curl.unshift(clamp((1.75 - len(sub(w[4], w[17])) / palmW) / 0.85, 0, 1));

  // The fan can only be seen on fairly straight fingers.
  const fan = clamp((angle(sub(w[8], w[5]), sub(w[20], w[17])) - 0.2) / 0.7, 0, 1);
  const seen = clamp(1.6 - 2 * Math.max(curl[1], curl[4]), 0, 1);
  const spread = lastSpread + (fan - lastSpread) * seen;

  const px = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  const size = Math.max(px(0, 9), 1.25 * px(5, 17));
  const cx = (lm[0].x + lm[5].x + lm[17].x) / 3, cy = (lm[0].y + lm[5].y + lm[17].y) / 3;
  return {
    curl,
    spread,
    x: clamp((0.5 - cx) * 2.6, -1, 1),
    y: clamp((0.55 - cy) * 2.8, -1, 1),
    near: clamp(Math.log(size / 0.2) / 0.7, -1, 1),
    roll: Math.atan2(-(lm[9].x - lm[0].x) * aspect, lm[0].y - lm[9].y),
  };
}

const CHANNELS = 11; // 5 curls, spread, x, y, near, sin(roll), cos(roll)
const FORGET = 1.2; // seconds a hand can disappear without losing its role

/** One of the two hand roles, filtered over time. */
class Slot {
  pose: HandPose | null = null;
  seen = -10;
  /** Image position, for matching between frames. */
  px = 0;
  py = 0;
  /** How fast each finger is bending right now, 0..1. */
  flick = [0, 0, 0, 0, 0];
  private prev: number[] | null = null;
  private filters = Array.from({ length: CHANNELS }, () => new OneEuro());

  setStrength(s: number) {
    // Fingers need to feel direct, so this stays lighter than the view smoothing.
    this.filters.forEach((f) => f.setStrength(s * 0.6));
  }

  feed(raw: RawHand, aspect: number, t: number) {
    if (t - this.seen > FORGET) {
      this.filters.forEach((f) => f.reset());
      this.pose = null;
      this.prev = null;
    }
    const m = measureHand(raw, aspect, this.pose?.spread);
    const v = [...m.curl, m.spread, m.x, m.y, m.near, Math.sin(m.roll), Math.cos(m.roll)].map((x, i) => this.filters[i].filter(x, t));
    const dt = clamp(t - this.seen, 1 / 120, 0.2);
    if (this.prev) for (let i = 0; i < 5; i++) this.flick[i] = Math.max(this.flick[i], clamp((Math.abs(v[i] - this.prev[i]) / dt - 0.3) / 2.5, 0, 1));
    this.prev = v.slice(0, 5);
    this.pose = { curl: v.slice(0, 5), spread: v[5], x: v[6], y: v[7], near: v[8], roll: Math.atan2(v[9], v[10]) };
    this.seen = t;
    this.px = raw.lm[9].x;
    this.py = raw.lm[9].y;
  }

  swap(o: Slot) {
    const mine = { ...this };
    Object.assign(this, { ...o });
    Object.assign(o, mine);
  }
}

/** The fractal's parameters, each driven by one movement. */
const REST = {
  // First hand: one finger per layer of the fractal, thumb = biggest shapes, pinky = finest.
  fold0: 0.25, fold1: 0.25, fold2: 0.25, fold3: 0.25, fold4: 0.25,
  sides: 0.35, // finger fan: how many walls the tunnel has
  bendX: 0, bendY: 0, // palm position: where the tunnel curves
  twist: 0, // hand tilt, or the angle between both hands
  width: 0.45, // closeness, or the distance between both hands
  // Second hand: what the tunnel is made of.
  length: 0.3, // thumb: stretch along the tunnel
  thick: 0.45, // index: thin wires .. heavy blocks
  round: 0.1, // middle: sharp boxes .. round beads
  wave: 0.15, // ring: ripples running down the walls
  hue: 0, // pinky: colour
  speed: 0.4, // palm height: flight speed
};
export type RigValues = typeof REST;
const KEYS = Object.keys(REST) as (keyof RigValues)[];

export class HandRig {
  value: RigValues = { ...REST };
  /** Hands seen right now (0..2). */
  count = 0;
  /** Which role each raw hand of the last frame got (0 = first hand, 1 = second hand). */
  roles: number[] = [];
  readonly first = new Slot();
  readonly second = new Slot();
  private target: RigValues = { ...REST };
  private presence = 0;
  private glow = [0, 0, 0, 0, 0];
  private idleT = 0;
  private lastT = 0;
  // Travel is accumulated here instead of derived from time, so changing the twist, stretch
  // or speed never makes the distance already flown jump.
  private phase = 0;
  private spin = 0;
  private wave = 0;

  setSmoothing(s: number) {
    this.first.setStrength(s);
    this.second.setStrength(s);
  }

  /** A new camera frame. The first hand you raise shapes the layers; the other one joins as second. */
  feed(hands: RawHand[], aspect: number, t: number) {
    const [A, B] = [this.first, this.second];
    this.lastT = t;
    const alive = (s: Slot) => t - s.seen < FORGET;
    if (!alive(A) && alive(B)) {
      // The first hand left and the other one stayed: it takes over the shaping.
      A.swap(B);
      B.seen = -10;
    }
    const d = (s: Slot, h: RawHand) => (alive(s) ? Math.hypot(s.px - h.lm[9].x, s.py - h.lm[9].y) : 0.45);
    this.roles = [];
    if (hands.length === 1) {
      const h = hands[0];
      const toB = alive(B) && d(B, h) < d(A, h);
      this.roles = [toB ? 1 : 0];
    } else if (hands.length >= 2) {
      const [h0, h1] = hands;
      if (!alive(A) && !alive(B)) {
        // Both at once: the hand on the right of the mirrored view goes first.
        this.roles = h0.lm[9].x < h1.lm[9].x ? [0, 1] : [1, 0];
      } else {
        this.roles = d(A, h0) + d(B, h1) <= d(A, h1) + d(B, h0) ? [0, 1] : [1, 0];
      }
    }
    this.roles.forEach((r, i) => (r === 0 ? A : B).feed(hands[i], aspect, t));
    this.count = Math.min(2, hands.length);
    this.retarget(t);
  }

  private retarget(t: number) {
    const a = this.first.pose, b = this.second.pose;
    const g = this.target;
    const hasA = !!a && t - this.first.seen < FORGET;
    const hasB = !!b && t - this.second.seen < FORGET;
    if (hasA && a) {
      a.curl.forEach((c, i) => (g[`fold${i}` as 'fold0'] = c));
      g.sides = a.spread;
      g.bendX = a.x;
      g.bendY = a.y;
      g.width = 0.5 + 0.5 * a.near;
      g.twist = clamp(1.25 * Math.sin(a.roll), -1, 1); // sine: no jump when the hand points down
    }
    if (hasB && b) {
      [g.length, g.thick, g.round, g.wave, g.hue] = b.curl;
      g.speed = 0.5 + 0.5 * b.y;
    }
    if (hasA && hasB && a && b) {
      // Together they hold the tunnel: pull apart to open it, tilt like a wheel to wind it up.
      g.width = clamp((Math.hypot(a.x - b.x, a.y - b.y) - 0.35) / 1.3, 0, 1);
      const [l, r] = a.x < b.x ? [a, b] : [b, a];
      g.twist = clamp(Math.atan2(l.y - r.y, Math.max(0.05, r.x - l.x)) / 0.9, -1, 1);
      g.bendX = (a.x + b.x) / 2;
      g.bendY = (a.y + b.y) / 2;
    }
  }

  /**
   * Every screen frame. Without hands the tunnel keeps folding slowly by itself around `mouse`
   * (the shared sculpt values), so it works with a mouse, touch or nobody at all.
   */
  step(dt: number, now: number, o: { rate: number; mouse: [number, number, number, number]; bass: number }) {
    const here = now - this.lastT < 0.4 && now - Math.max(this.first.seen, this.second.seen) < FORGET;
    this.presence += ((here ? 1 : 0) - this.presence) * (1 - Math.exp(-dt * (here ? 8 : 0.7)));
    if (!here) this.count = 0;
    this.idleT += dt * (1 - this.presence);
    const c = this.idleT;
    const w = (f: number, p: number) => Math.sin(c * f + p);
    const [mx, my, mz, mw] = o.mouse;
    const idle: RigValues = {
      fold0: 0.3 + 0.25 * w(0.11, 0) + 0.5 * mw,
      fold1: 0.35 + 0.3 * w(0.17, 1.7) + 0.5 * mw,
      fold2: 0.35 + 0.3 * w(0.23, 3.1) + 0.5 * mw,
      fold3: 0.35 + 0.3 * w(0.19, 4.4) + 0.5 * mw,
      fold4: 0.35 + 0.3 * w(0.29, 5.9) + 0.5 * mw,
      sides: 0.4 + 0.4 * mz + 0.12 * w(0.07, 2),
      bendX: 0.35 * w(0.13, 0.4) + 0.8 * mx,
      bendY: 0.3 * w(0.1, 2.2) + 0.8 * my,
      twist: 0.4 * w(0.09, 1),
      width: 0.45 + 0.12 * w(0.12, 3.3),
      length: REST.length + 0.12 * w(0.08, 5),
      thick: REST.thick + 0.15 * w(0.14, 2.7),
      round: REST.round,
      wave: REST.wave,
      hue: REST.hue,
      speed: REST.speed,
    };
    const second = now - this.second.seen < FORGET;
    const k = 1 - Math.exp(-dt * 11);
    const slow = 1 - Math.exp(-dt * 1.2);
    KEYS.forEach((key, i) => {
      // The second hand's parameters hold still while only the first hand plays, so every
      // change on screen has a movement behind it.
      const mine = i < 10 || second;
      const goal = here ? (mine ? this.target[key] : this.value[key]) : idle[key];
      const follow = here ? k : slow;
      this.value[key] += (clamp(goal, -1, 1) - this.value[key]) * follow;
    });
    this.glow = this.glow.map((g, i) => {
      const f = this.first.flick[i];
      this.first.flick[i] = f * Math.exp(-dt * 6);
      return g + ((here ? f : 0) - g) * (1 - Math.exp(-dt * (f > g ? 18 : 4)));
    });
    // Fly.
    const v = this.value;
    const dz = o.rate * dt * (0.15 + 2.1 * v.speed);
    this.phase = (this.phase + dz * this.freq) % 2;
    this.spin = wrapPi(this.spin + dz * this.twist);
    this.wave = (this.wave + dz * 1.3 + dt * o.bass) % (2 * Math.PI);
  }

  private get freq() {
    return 0.95 - 0.75 * this.value.length;
  }

  private get twist() {
    return 0.55 * this.value.twist;
  }

  uniforms(o: { time: number; mid: number; beat: number }): Uniforms {
    const v = this.value;
    const folds: Uniforms = {};
    [v.fold0, v.fold1, v.fold2, v.fold3, v.fold4].forEach((f, i) => {
      // Big layers swing less, since they carry all the smaller ones with them.
      const a = 0.1 + f * (1.3 + 0.25 * i) + 0.04 * o.mid * Math.sin(o.time + i);
      const b = f * (0.75 + 0.15 * i);
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      // First the turn in xy, then the one in xz, as one matrix (column by column).
      folds[`uTurn[${i}]`] = [cb * ca, -sa, -sb * ca, cb * sa, ca, -sb * sa, sb, 0, cb];
      // Bending also pulls a layer's parts in towards each other.
      const pull = 1 - 0.5 * f;
      folds[`uOff[${i}]`] = [0.38 * pull, 0.44 * pull, 0.55 * pull];
    });
    const pulse = 1 + 0.12 * o.beat;
    const thick = (0.012 + 0.148 * v.thick * v.thick) * pulse;
    return {
      ...folds,
      uSize: [thick, thick, 0.5 * pulse],
      uFoldA: [v.fold0, v.fold1, v.fold2, v.fold3],
      uFoldB: [v.fold4, v.sides, this.twist, v.width],
      uBend: [v.bendX, v.bendY],
      uStuff: [this.freq, v.thick, v.round, v.wave],
      uRide: [this.phase, this.spin, this.wave, v.hue],
      uGlowA: [this.glow[0], this.glow[1], this.glow[2], this.glow[3]],
      uGlowB: this.glow[4],
    };
  }

  /** Short line under the camera preview. */
  get status() {
    if (!this.count) return 'Show a hand and move your fingers';
    return this.count === 1 ? 'One hand: fingers fold the layers' : 'Two hands: layers + material';
  }
}
