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
import { OneEuro, OneEuro2 } from './smoothing';

const MODELS = {
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};

export interface CameraEvents {
  nextScene: () => void;
  nextPalette: () => void;
  hype: () => void;
}

export interface TrackingOptions {
  hands: boolean;
  face: boolean;
  body: boolean;
}

type Pt = { x: number; y: number };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** What a single detected hand is doing this frame. */
interface HandState {
  /** Mirrored so that moving your right hand right moves things right. */
  palm: Pt;
  pinch: boolean;
  pinchPoint: Pt;
  fingers: [boolean, boolean, boolean, boolean]; // index, middle, ring, pinky
  gesture: 'fist' | 'peace' | 'open' | 'point' | 'pinch' | 'other';
}

function readHand(lm: NormalizedLandmark[]): HandState {
  const m = (p: NormalizedLandmark): Pt => ({ x: 1 - p.x, y: p.y });
  const size = dist(lm[0], lm[9]) + 1e-6;
  const ext = (tip: number, pip: number) => dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.12;
  const fingers: HandState['fingers'] = [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
  const pinch = dist(lm[4], lm[8]) / size < 0.33;
  const count = fingers.filter(Boolean).length;
  let gesture: HandState['gesture'] = 'other';
  if (pinch && !fingers[1]) gesture = 'pinch';
  else if (count === 0) gesture = 'fist';
  else if (fingers[0] && fingers[1] && !fingers[2] && !fingers[3]) gesture = 'peace';
  else if (count === 4) gesture = 'open';
  else if (fingers[0] && count === 1) gesture = 'point';
  const pp = { x: 1 - (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
  return { palm: m(lm[9]), pinch: gesture === 'pinch', pinchPoint: pp, fingers, gesture };
}

/**
 * Camera tracking with MediaPipe (runs fully in the browser, nothing is uploaded).
 *
 * Hands:  pinch + move = drag; two hands = zoom (spread) and rotate (steering wheel);
 *         open palm left/right = morph, up/down = colour; hold a fist = next fractal;
 *         hold a peace sign = next palette.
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
  /** Per-hand gesture names from the last frame (for the debug view). */
  lastGestures: string[] = [];

  // Smoothing: each tracked hand keeps filters for its palm and pinch point.
  private smoothing = 0.5;
  private handTracks: { palm: OneEuro2; pinch: OneEuro2; last: Pt; seen: number }[] = [];
  private tiltX = new OneEuro();
  private tiltY = new OneEuro();
  private jawF = new OneEuro();
  private motionF = new OneEuro();

  /** 0 = raw tracking, 1 = very smooth (more lag). */
  setSmoothing(s: number) {
    this.smoothing = clamp(s, 0, 1);
    for (const f of [this.tiltX, this.tiltY, this.jawF, this.motionF]) f.setStrength(this.smoothing);
    for (const t of this.handTracks) {
      t.palm.setStrength(this.smoothing);
      t.pinch.setStrength(this.smoothing);
    }
  }

  /** Match hands to tracks from previous frames and filter their positions. */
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
        tr = { palm: new OneEuro2(), pinch: new OneEuro2(), last: h.palm, seen: t };
        tr.palm.setStrength(this.smoothing);
        tr.pinch.setStrength(this.smoothing);
        this.handTracks.push(tr);
      }
      tr.last = h.palm;
      tr.seen = t;
      return { ...h, palm: tr.palm.filter(h.palm, t), pinchPoint: tr.pinch.filter(h.pinchPoint, t) };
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
      const hands = this.smoothHands(r.landmarks.map(readHand), ts / 1000);
      this.lastGestures = hands.map((h) => h.gesture);
      this.applyHands(hands, now);
    } else {
      this.lastHands = [];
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

  private applyHands(hands: HandState[], now: number) {
    const c = this.controls;
    if (hands.length >= 2) {
      // Two hands: steering wheel. Distance = zoom, angle = rotation.
      const [a, b] = hands[0].palm.x < hands[1].palm.x ? [hands[0], hands[1]] : [hands[1], hands[0]];
      const d = dist(a.palm, b.palm);
      const ang = Math.atan2(b.palm.y - a.palm.y, b.palm.x - a.palm.x);
      if (!this.twoHandStart) {
        this.twoHandStart = { d, a: ang, zoom: c.target.zoom, rot: c.target.rot };
      } else {
        const ratio = d / Math.max(this.twoHandStart.d, 0.05);
        c.target.zoom = clamp(this.twoHandStart.zoom * Math.pow(ratio, 2.2), 0.3, 4000);
        c.target.rot = this.twoHandStart.rot - (ang - this.twoHandStart.a);
      }
      this.dragFrom = null;
      this.status = 'Two hands: zoom + rotate';
      this.trackHold(null, now);
      return;
    }
    this.twoHandStart = null;
    if (hands.length === 0) {
      this.dragFrom = null;
      this.status = '';
      this.trackHold(null, now);
      return;
    }
    const h = hands[0];
    if (h.pinch) {
      // Pinch and drag the fractal around.
      if (this.dragFrom) {
        const dx = h.pinchPoint.x - this.dragFrom.x;
        const dy = h.pinchPoint.y - this.dragFrom.y;
        c.panBy(-dx * 1.6, dy * 1.6);
      }
      this.dragFrom = h.pinchPoint;
      this.status = 'Pinch: drag';
    } else {
      this.dragFrom = null;
    }
    if (h.gesture === 'open') {
      c.target.morph = clamp((h.palm.x - 0.15) / 0.7, 0, 1);
      c.target.hue = (0.5 - h.palm.y) * 0.8;
      this.status = 'Open hand: morph + colour';
    }
    if (h.gesture === 'fist') this.status = 'Fist: hold for next fractal';
    if (h.gesture === 'peace') this.status = 'Peace: hold for next palette';
    this.trackHold(h.gesture === 'fist' || h.gesture === 'peace' ? h.gesture : null, now);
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
      if (g === 'fist') this.events.nextScene();
      if (g === 'peace') this.events.nextPalette();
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

  /** Draw the mirrored preview with landmarks into a small canvas. */
  drawOverlay(canvas: HTMLCanvasElement) {
    const g = canvas.getContext('2d')!;
    const w = canvas.width, h = canvas.height;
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
      g.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
      g.fill();
    };
    if (this.lastPose) {
      g.strokeStyle = 'rgba(255,200,120,0.8)';
      g.lineWidth = 2;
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
    for (const hand of this.lastHands) {
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 2;
      g.beginPath();
      for (const ch of chains) {
        ch.forEach((i, k) => (k ? g.lineTo(hand[i].x * w, hand[i].y * h) : g.moveTo(hand[i].x * w, hand[i].y * h)));
      }
      g.stroke();
      [4, 8, 12, 16, 20].forEach((i) => dot(hand[i], 3, '#ff6ad5'));
    }
    g.restore();
  }
}
