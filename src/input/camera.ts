import {
  FaceLandmarker,
  HandLandmarker,
  PoseLandmarker,
  type NormalizedLandmark,
  type WasmFileset,
} from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { Controls, clamp } from '../controls';
import { FINGER_COLORS, HandRig } from './handrig';
import { OneEuro, OneEuro2 } from './smoothing';

const MODELS = {
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};

export interface CameraEvents {
  nextPalette: () => void;
  hype: () => void;
  /** Thumbs-up held: fly mode on / off (endless zoom). */
  autopilot: () => void;
  /** Any steering gesture: hand control back to the person. */
  navigate: () => void;
}

export interface TrackingOptions {
  hands: boolean;
  face: boolean;
  body: boolean;
}

type Pt = { x: number; y: number };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

type Gesture = 'fist' | 'thumbs' | 'peace' | 'three' | 'open' | 'point' | 'pinch' | 'other';

/** What a single detected hand is doing this frame. */
interface HandState {
  /** Mirrored so that moving your right hand right moves things right. */
  palm: Pt;
  pinch: boolean;
  pinchPoint: Pt;
  /** Index fingertip (mirrored), used to steer when pointing. */
  tip: Pt;
  /** Apparent hand size: grows as the hand comes closer to the camera. */
  size: number;
  /** Hand roll angle (radians), for twist-to-rotate. */
  roll: number;
  fingers: [boolean, boolean, boolean, boolean]; // index, middle, ring, pinky
  /** Finger fan: -1 fingers together, 0 relaxed, 1 spread wide. */
  spread: number;
  /** How bent the fingers are while the hand is still open: 0 flat, 1 clawed. */
  claw: number;
  gesture: Gesture;
}

/** aspect = video width / height, so angles measured in normalised coordinates are true angles. */
function readHand(lm: NormalizedLandmark[], aspect = 4 / 3): HandState {
  const m = (p: NormalizedLandmark): Pt => ({ x: 1 - p.x, y: p.y });
  const v3 = (a: number, b: number) => [(lm[b].x - lm[a].x) * aspect, lm[b].y - lm[a].y, (lm[b].z - lm[a].z) * aspect];
  const len3 = (v: number[]) => Math.hypot(v[0], v[1], v[2]) + 1e-9;
  // Fan angle between the index and pinky fingers.
  const fi = v3(5, 8), fp = v3(17, 20);
  const fan = Math.acos(clamp((fi[0] * fp[0] + fi[1] * fp[1] + fi[2] * fp[2]) / (len3(fi) * len3(fp)), -1, 1));
  const spread = clamp((fan - 0.5) / 0.4, -1, 1);
  // Straightness: knuckle-to-tip distance over the length along the finger's joints.
  let straight = 0;
  for (const [mcp, pip, dip, tipI] of [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]) {
    const along = len3(v3(mcp, pip)) + len3(v3(pip, dip)) + len3(v3(dip, tipI));
    straight += len3(v3(mcp, tipI)) / along / 4;
  }
  const claw = clamp((0.96 - straight) / 0.2, 0, 1);
  const size = dist(lm[0], lm[9]) + 1e-6;
  const ext = (tip: number, pip: number) => dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.12;
  const fingers: HandState['fingers'] = [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
  const pinch = dist(lm[4], lm[8]) / size < 0.33;
  const count = fingers.filter(Boolean).length;
  // Thumb sticks out (far from the index knuckle) and points up.
  const thumbOut = dist(lm[4], lm[5]) / size > 0.6;
  const thumbUp = thumbOut && lm[4].y < lm[3].y && lm[3].y < lm[2].y && lm[4].y < lm[5].y - size * 0.3;
  let gesture: Gesture = 'other';
  if (pinch && !fingers[1]) gesture = 'pinch';
  else if (count === 0) gesture = thumbUp ? 'thumbs' : 'fist';
  else if (fingers[0] && fingers[1] && !fingers[2] && !fingers[3]) gesture = 'peace';
  else if (fingers[0] && fingers[1] && fingers[2] && !fingers[3]) gesture = 'three';
  else if (count === 4) gesture = 'open';
  else if (fingers[0] && count === 1) gesture = 'point';
  const pp = { x: 1 - (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
  const w = m(lm[0]), k = m(lm[9]);
  const roll = Math.atan2(k.x - w.x, w.y - k.y); // 0 = fingers straight up
  return { palm: m(lm[9]), pinch: gesture === 'pinch', pinchPoint: pp, tip: m(lm[8]), size, roll, fingers, spread, claw, gesture };
}

/** One hand followed across frames: smoothed positions plus a debounced gesture. */
class HandTrack {
  palm = new OneEuro2();
  pinch = new OneEuro2();
  tip = new OneEuro2();
  size = new OneEuro();
  roll = new OneEuro();
  spread = new OneEuro();
  claw = new OneEuro();
  last: Pt;
  seen = 0;
  stable: Gesture;
  private cand: Gesture;
  private candFrames = 0;

  constructor(h: HandState) {
    this.last = h.palm;
    this.stable = h.gesture;
    this.cand = h.gesture;
  }

  setStrength(s: number) {
    [this.palm, this.pinch, this.tip].forEach((f) => f.setStrength(s));
    [this.size, this.roll, this.spread, this.claw].forEach((f) => f.setStrength(s));
  }

  update(h: HandState, t: number): HandState {
    this.last = h.palm;
    this.seen = t;
    // A new gesture must hold for a few frames before it takes over (no flicker between poses).
    if (h.gesture === this.cand) this.candFrames++;
    else {
      this.cand = h.gesture;
      this.candFrames = 1;
    }
    const need = this.cand === 'pinch' || this.stable === 'pinch' ? 2 : 3;
    if (this.cand !== this.stable && this.candFrames >= need) this.stable = this.cand;
    const g = this.stable;
    return {
      ...h,
      gesture: g,
      pinch: g === 'pinch',
      palm: this.palm.filter(h.palm, t),
      pinchPoint: this.pinch.filter(h.pinchPoint, t),
      tip: this.tip.filter(h.tip, t),
      size: this.size.filter(h.size, t),
      roll: this.roll.filter(h.roll, t),
      spread: this.spread.filter(h.spread, t),
      claw: this.claw.filter(h.claw, t),
    };
  }
}

/**
 * Camera tracking with MediaPipe (runs fully in the browser, nothing is uploaded).
 *
 * One hand (full navigation):
 *   point (index finger) = steer: the view flies towards your fingertip, faster further out;
 *   open palm = sculpt: move it around, spread or close your fingers, bend them into a claw,
 *               and the fractal's structure reshapes (each scene maps these its own way);
 *               push towards the camera to zoom in, pull back to zoom out, twist to rotate;
 *   any hand = stirs the picture: moving it drags the fractal and its trails like paint;
 *   pinch + move = grab and drag precisely;
 *   three fingers = left/right morphs the shape, up/down shifts colour;
 *   hold a peace sign = next palette; hold a thumbs-up = fly mode on / off.
 * Two hands: spread to zoom, tilt like a steering wheel to rotate.
 * Face:   turn / nod your head = tilt the view; open your mouth = intensity.
 * Body:   moving around adds energy; both hands above your head = hype burst.
 */
export class CameraController {
  video: HTMLVideoElement;
  private hands: HandLandmarker | null = null;
  private face: FaceLandmarker | null = null;
  private pose: PoseLandmarker | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private frame = 0;
  running = false;
  options: TrackingOptions = { hands: true, face: true, body: true };

  // Gesture memory.
  private dragFrom: Pt | null = null;
  private twoHandStart: { d: number; a: number; zoom: number; rot: number } | null = null;
  private holdGesture: string | null = null;
  private holdSince = 0;
  private holdFired = false;
  private prevPose: Pt[] | null = null;
  private hypeCooldown = 0;

  // Latest results, for the overlay.
  lastHands: NormalizedLandmark[][] = [];
  lastFace: NormalizedLandmark[] | null = null;
  lastPose: NormalizedLandmark[] | null = null;
  status = '';
  jaw = 0;
  /** Finger-by-finger control for scenes that use it. */
  readonly rig = new HandRig();
  /** Set by scenes played with the fingers: poses do nothing, and face and body are ignored. */
  handsOnly = false;
  /** Per-hand gesture names from the last frame (for the debug view). */
  lastGestures: string[] = [];

  // Smoothing: each tracked hand keeps filters for its palm and pinch point.
  private smoothing = 0.5;
  private handTracks: HandTrack[] = [];
  /** Multiplier for how fast steering / zoom / rotate gestures move the view. */
  gestureSpeed = 1;
  private lastDetectT = 0;
  // One-hand gesture anchors (set when a gesture starts).
  private openRef: { size: number; roll: number; rot: number } | null = null;
  /**
   * Stir: where the main hand is (screen units from the centre, y up) and how fast it moves.
   * Shaders drag the fractal and the trails along with it, like a hand through paint.
   */
  stir = { x: 0, y: 0, vx: 0, vy: 0, amt: 0 };
  private stirPrev: { x: number; y: number; t: number } | null = null;
  private stirSeen = -1;
  private tiltX = new OneEuro();
  private tiltY = new OneEuro();
  private jawF = new OneEuro();
  private motionF = new OneEuro();

  /** 0 = raw tracking, 1 = very smooth (more lag). */
  setSmoothing(s: number) {
    this.smoothing = clamp(s, 0, 1);
    for (const f of [this.tiltX, this.tiltY, this.jawF, this.motionF]) f.setStrength(this.smoothing);
    for (const t of this.handTracks) t.setStrength(this.smoothing);
    this.rig.setSmoothing(this.smoothing);
  }

  /** Match hands to tracks from previous frames, filter their positions and debounce gestures. */
  private smoothHands(hands: HandState[], t: number): HandState[] {
    this.handTracks = this.handTracks.filter((tr) => t - tr.seen < 0.35);
    const free = [...this.handTracks];
    return hands.map((h) => {
      let best = -1;
      let bestD = 0.3;
      free.forEach((tr, i) => {
        const d = dist(tr.last, h.palm);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      let tr = best >= 0 ? free.splice(best, 1)[0] : undefined;
      if (!tr) {
        tr = new HandTrack(h);
        tr.setStrength(this.smoothing);
        this.handTracks.push(tr);
      }
      return tr.update(h, t);
    });
  }

  constructor(private controls: Controls, private events: CameraEvents) {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
  }

  async start(onProgress: (msg: string) => void) {
    onProgress('Asking for the camera…');
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();

    onProgress('Loading tracking models…');
    // Self-hosted wasm bundled by Vite, so no CDN is needed for the runtime.
    const fileset: WasmFileset = { wasmLoaderPath, wasmBinaryPath };
    const delegate = 'GPU' as const;
    const [hands, face, pose] = await Promise.all([
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.hand, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minTrackingConfidence: 0.5,
      }),
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.face, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }),
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.pose, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
      }),
    ]);
    this.hands = hands;
    this.face = face;
    this.pose = pose;
    this.running = true;
    onProgress('');
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.hands?.close();
    this.face?.close();
    this.pose?.close();
    this.hands = this.face = this.pose = null;
    this.lastHands = [];
    this.lastFace = null;
    this.lastPose = null;
    this.handTracks = [];
    this.openRef = null;
    [this.tiltX, this.tiltY, this.jawF, this.motionF].forEach((f) => f.reset());
    this.controls.target.tiltX = 0;
    this.controls.target.tiltY = 0;
  }

  /** Run detectors on the newest video frame and apply the results. */
  update(dt: number, now: number) {
    if (!this.running || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    const ts = performance.now();
    this.frame++;
    this.hypeCooldown = Math.max(0, this.hypeCooldown - dt);

    if (this.options.hands && this.hands) {
      const r = this.hands.detectForVideo(this.video, ts);
      this.lastHands = r.landmarks;
      const t = ts / 1000;
      const hdt = clamp(t - this.lastDetectT, 0.001, 0.1);
      this.lastDetectT = t;
      const aspect = this.video.videoWidth / Math.max(1, this.video.videoHeight) || 4 / 3;
      // Always fed, so the rig is ready the moment its scene fades in.
      this.rig.feed(r.landmarks.map((lm, i) => ({ lm, world: r.worldLandmarks[i] })), aspect, now);
      const hands = this.smoothHands(r.landmarks.map((lm) => readHand(lm, aspect)), t);
      this.lastGestures = hands.map((h) => h.gesture);
      if (this.handsOnly) this.playHands(hands, now);
      else this.applyHands(hands, now, hdt);
    } else {
      this.lastHands = [];
    }
    if (this.handsOnly) {
      // Skipping face and body also leaves more time for tracking the fingers.
      this.lastFace = null;
      this.lastPose = null;
      this.prevPose = null;
      this.jaw = 0;
      this.controls.target.tiltX = 0;
      this.controls.target.tiltY = 0;
      return;
    }
    // Stagger the heavier models across frames to keep the visuals smooth.
    if (this.options.face && this.face && this.frame % 2 === 0) {
      const r = this.face.detectForVideo(this.video, ts);
      this.lastFace = r.faceLandmarks[0] ?? null;
      const m = r.facialTransformationMatrixes?.[0]?.data;
      const shapes = r.faceBlendshapes?.[0]?.categories;
      if (m) this.applyHead(m, ts / 1000);
      if (shapes) {
        const jaw = shapes.find((c) => c.categoryName === 'jawOpen')?.score ?? 0;
        this.jaw = clamp(this.jawF.filter(jaw, ts / 1000), 0, 1);
      }
    } else if (!this.options.face) {
      this.lastFace = null;
      this.jaw = 0;
    }
    if (this.options.body && this.pose && this.frame % 3 === 1) {
      const r = this.pose.detectForVideo(this.video, ts);
      this.lastPose = r.landmarks[0] ?? null;
      if (this.lastPose) this.applyPose(this.lastPose, ts / 1000);
    } else if (!this.options.body) {
      this.lastPose = null;
    }
  }

  /** Screen-unit offset from the centre for a mirrored camera point (x right, y up). */
  private toScreen(p: Pt): [number, number] {
    const unit = Math.min(innerWidth, innerHeight);
    return [((p.x - 0.5) * innerWidth) / unit, (-(p.y - 0.5) * innerHeight) / unit];
  }

  /** Finger-played scenes: no poses, only the stir; the rig does the rest. */
  private playHands(hands: HandState[], now: number) {
    this.trackStir(hands, now);
    this.dragFrom = null;
    this.openRef = null;
    this.twoHandStart = null;
    this.trackHold(null, now);
    this.status = this.rig.status;
  }

  applyHands(hands: HandState[], now: number, dt = 1 / 30) {
    const c = this.controls;
    const speed = this.gestureSpeed;
    this.trackStir(hands, now);
    if (hands.length >= 2) {
      // Two hands: steering wheel. Distance = zoom (towards the midpoint), angle = rotation.
      const [a, b] = hands[0].palm.x < hands[1].palm.x ? [hands[0], hands[1]] : [hands[1], hands[0]];
      const d = dist(a.palm, b.palm);
      const ang = Math.atan2(b.palm.y - a.palm.y, b.palm.x - a.palm.x);
      if (!this.twoHandStart) {
        this.twoHandStart = { d, a: ang, zoom: c.target.zoom, rot: c.target.rot };
      } else {
        const ratio = d / Math.max(this.twoHandStart.d, 0.05);
        const want = this.twoHandStart.zoom * Math.pow(ratio, 2.2 * speed);
        const [sx, sy] = this.toScreen({ x: (a.palm.x + b.palm.x) / 2, y: (a.palm.y + b.palm.y) / 2 });
        c.zoomAt(want / c.target.zoom, sx, sy);
        c.rotateTo(this.twoHandStart.rot - (ang - this.twoHandStart.a));
      }
      this.dragFrom = null;
      this.openRef = null;
      this.status = 'Two hands: zoom + rotate';
      this.events.navigate();
      this.trackHold(null, now);
      return;
    }
    this.twoHandStart = null;
    if (hands.length === 0) {
      this.dragFrom = null;
      this.openRef = null;
      this.status = '';
      this.trackHold(null, now);
      return;
    }
    const h = hands[0];

    // Pinch: grab and drag, 1:1 with the hand.
    if (h.gesture === 'pinch') {
      if (this.dragFrom) {
        const [x0, y0] = this.toScreen(this.dragFrom);
        const [x1, y1] = this.toScreen(h.pinchPoint);
        c.panBy(-(x1 - x0) * 1.3, -(y1 - y0) * 1.3);
      }
      this.dragFrom = h.pinchPoint;
      this.status = 'Pinch: drag';
      this.events.navigate();
    } else {
      this.dragFrom = null;
    }

    // Point: fly towards the fingertip. Dead zone in the middle, smooth power curve outside.
    if (h.gesture === 'point') {
      const [sx, sy] = this.toScreen(h.tip);
      const r = Math.hypot(sx, sy);
      const dead = 0.08;
      if (r > dead) {
        const k = Math.pow(Math.min(1, (r - dead) / 0.5), 1.6) * 1.1 * speed;
        c.panBy((sx / r) * k * dt, (sy / r) * k * dt);
      }
      this.status = r > dead ? 'Point: steering' : 'Point: move your finger off-centre to steer';
      this.events.navigate();
    }

    // Open palm: sculpt the fractal (position, finger spread, claw), push / pull to zoom, twist to rotate.
    if (h.gesture === 'open') {
      c.target.shapeX = clamp((h.palm.x - 0.5) * 2.6, -1, 1);
      c.target.shapeY = clamp((0.5 - h.palm.y) * 2.6, -1, 1);
      c.target.shapeZ = h.spread;
      c.target.shapeW = h.claw;
      if (!this.openRef) this.openRef = { size: h.size, roll: h.roll, rot: c.target.rot };
      const rel = Math.log(h.size / this.openRef.size); // >0 closer, <0 further
      const dead = 0.07;
      const push = Math.sign(rel) * Math.max(0, Math.abs(rel) - dead);
      if (push !== 0) {
        const [sx, sy] = this.toScreen(h.palm);
        c.zoomAt(Math.exp(push * 4.5 * speed * dt), sx * 0.5, sy * 0.5);
      }
      let twist = h.roll - this.openRef.roll;
      if (Math.abs(twist) < 0.1) twist = 0;
      else twist -= Math.sign(twist) * 0.1;
      c.rotateTo(this.openRef.rot - twist * 1.2);
      this.status = push > 0 ? 'Palm: zooming in' : push < 0 ? 'Palm: zooming out' : 'Palm: sculpting (move, spread, claw)';
      this.events.navigate();
    } else {
      this.openRef = null;
    }

    if (h.gesture === 'three') {
      c.target.morph = clamp((h.palm.x - 0.15) / 0.7, 0, 1);
      c.target.hue = (0.5 - h.palm.y) * 0.8;
      this.status = 'Three fingers: morph + colour';
    }
    if (h.gesture === 'peace') this.status = `Peace: hold for next palette ${this.holdPct(now)}`;
    if (h.gesture === 'thumbs') this.status = `Thumbs up: hold to fly ${this.holdPct(now)}`;
    const holdable = h.gesture === 'peace' || h.gesture === 'thumbs';
    this.trackHold(holdable ? h.gesture : null, now);
  }

  private trackStir(hands: HandState[], now: number) {
    if (!hands.length) {
      this.stirPrev = null;
      return;
    }
    const h = hands[0];
    const p = h.gesture === 'pinch' ? h.pinchPoint : h.gesture === 'point' ? h.tip : h.palm;
    const [x, y] = this.toScreen(p);
    this.stirTo(x, y, now);
  }

  /** Stir from a mouse or finger drag (screen units from the centre, y up). */
  pointerStir(x: number, y: number, now: number) {
    if (this.stirPrev && now - this.stirPrev.t > 0.2) this.stirPrev = null;
    this.stirTo(x, y, now);
  }

  private stirTo(x: number, y: number, now: number) {
    const st = this.stir;
    if (this.stirPrev) {
      const dt = clamp(now - this.stirPrev.t, 1 / 120, 0.2);
      const vx = clamp((x - this.stirPrev.x) / dt, -4, 4);
      const vy = clamp((y - this.stirPrev.y) / dt, -4, 4);
      st.vx += (vx - st.vx) * 0.5;
      st.vy += (vy - st.vy) * 0.5;
    }
    st.x = x;
    st.y = y;
    this.stirPrev = { x, y, t: now };
    this.stirSeen = now;
  }

  /** Per screen frame: the stir fades in while a hand is seen and calms down when it stops. */
  stepStir(dt: number, now: number) {
    const st = this.stir;
    const present = now - this.stirSeen < 0.3;
    st.amt += ((present ? 1 : 0) - st.amt) * (1 - Math.exp(-dt * (present ? 4 : 1.5)));
    if (now - this.stirSeen > 0.08) {
      const k = Math.exp(-dt * 6);
      st.vx *= k;
      st.vy *= k;
    }
  }

  private holdPct(now: number) {
    if (this.holdFired) return '✓';
    const p = Math.min(1, (now - this.holdSince) / 0.7);
    return '▮'.repeat(Math.round(p * 5)) + '▯'.repeat(5 - Math.round(p * 5));
  }

  private trackHold(g: string | null, now: number) {
    if (g !== this.holdGesture) {
      this.holdGesture = g;
      this.holdSince = now;
      this.holdFired = false;
      return;
    }
    if (g && !this.holdFired && now - this.holdSince > 0.7) {
      this.holdFired = true;
      if (g === 'peace') this.events.nextPalette();
      if (g === 'thumbs') this.events.autopilot();
    }
  }

  private applyHead(m: number[], t = performance.now() / 1000) {
    // Column-major 4x4: R[row][col] = m[col * 4 + row].
    const yaw = Math.atan2(m[8], m[10]);
    const pitch = Math.asin(clamp(-m[9], -1, 1));
    // Mirror yaw to match the mirrored preview; ±35° maps to the full range.
    this.controls.target.tiltX = this.tiltX.filter(clamp(-yaw / 0.6, -1, 1), t);
    this.controls.target.tiltY = this.tiltY.filter(clamp(-pitch / 0.5, -1, 1), t);
  }

  private applyPose(lm: NormalizedLandmark[], t: number) {
    // Upper body joints: shoulders, elbows, wrists, hips.
    const idx = [11, 12, 13, 14, 15, 16, 23, 24];
    const pts = idx.map((i) => ({ x: lm[i].x, y: lm[i].y }));
    if (this.prevPose) {
      let motion = 0;
      pts.forEach((p, i) => (motion += dist(p, this.prevPose![i])));
      const e = clamp(this.motionF.filter(clamp(motion * 4, 0, 1), t), 0, 1);
      this.controls.motionEnergy = Math.max(this.controls.motionEnergy, e);
    }
    this.prevPose = pts;
    const handsUp = lm[15].y < lm[0].y - 0.05 && lm[16].y < lm[0].y - 0.05 && (lm[15].visibility ?? 1) > 0.5;
    if (handsUp && this.hypeCooldown === 0) {
      this.hypeCooldown = 1.5;
      this.events.hype();
    }
  }

  /** Draw the mirrored preview with landmarks. `size` is the canvas's longer side in pixels. */
  drawOverlay(canvas: HTMLCanvasElement, size: number) {
    // Follow the camera's own shape: phones held upright give a portrait picture.
    const aspect = this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 4 / 3;
    const w = Math.round(aspect >= 1 ? size : size * aspect);
    const h = Math.round(aspect >= 1 ? size / aspect : size);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.setProperty('--aspect', String(w / h));
    }
    const k = size / 320;
    const g = canvas.getContext('2d')!;
    g.save();
    g.clearRect(0, 0, w, h);
    g.translate(w, 0);
    g.scale(-1, 1);
    g.globalAlpha = 0.55;
    if (this.video.readyState >= 2) g.drawImage(this.video, 0, 0, w, h);
    g.globalAlpha = 1;
    const dot = (p: NormalizedLandmark, r: number, color: string) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(p.x * w, p.y * h, r * k, 0, Math.PI * 2);
      g.fill();
    };
    if (this.lastPose) {
      g.strokeStyle = 'rgba(255,200,120,0.8)';
      g.lineWidth = 2 * k;
      const bones = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];
      g.beginPath();
      for (const [a, b] of bones) {
        g.moveTo(this.lastPose[a].x * w, this.lastPose[a].y * h);
        g.lineTo(this.lastPose[b].x * w, this.lastPose[b].y * h);
      }
      g.stroke();
    }
    if (this.lastFace) {
      for (let i = 0; i < this.lastFace.length; i += 6) dot(this.lastFace[i], 0.8, 'rgba(160,220,255,0.7)');
    }
    const chains = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
    this.lastHands.forEach((hand, n) => {
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 2 * k;
      g.beginPath();
      for (const ch of chains) {
        ch.forEach((i, k) => (k ? g.lineTo(hand[i].x * w, hand[i].y * h) : g.moveTo(hand[i].x * w, hand[i].y * h)));
      }
      g.stroke();
      // Finger-played scenes: each fingertip shows the colour of the layer it folds.
      const first = this.handsOnly && this.rig.roles[n] === 0;
      [4, 8, 12, 16, 20].forEach((i, f) => dot(hand[i], first ? 5 : 3, first ? FINGER_COLORS[f] : this.handsOnly ? '#fff' : '#ff6ad5'));
    });
    g.restore();
  }
}
