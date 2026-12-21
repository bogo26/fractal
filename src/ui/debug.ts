import type { AudioSignals, Controls } from '../controls';
import type { AudioEngine } from '../input/audio';
import type { CameraController } from '../input/camera';

export interface DebugFrame {
  fps: number;
  frameMs: number;
  scale: number;
  sceneW: number;
  sceneH: number;
  canvasW: number;
  canvasH: number;
  hdr: boolean;
  sceneName: string;
  sceneMix: number;
  paletteName: string;
  time: number;
  energy: number;
  audio: AudioSignals;
  sinceSceneChange: number;
  autoScenes: boolean;
}

export interface DebugActions {
  beat: () => void;
  hype: () => void;
  reset: () => void;
  nextScene: () => void;
  nextPalette: () => void;
  setSpeed: (v: number) => void;
  getSpeed: () => number;
  snapshot: () => object;
}

const css = `
.dbg {
  position: fixed; top: 64px; left: 18px; z-index: 5;
  width: 300px; max-height: calc(100vh - 160px); overflow-y: auto;
  padding: 12px 14px; font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #e8e4f4; background: rgba(8, 6, 16, 0.82); border: 1px solid rgba(255,255,255,0.12);
  border-radius: 12px; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  scrollbar-width: thin;
}
.dbg h5 { margin: 10px 0 4px; font-size: 10px; letter-spacing: .14em; text-transform: uppercase; color: #ffcf6b; font-weight: 600; }
.dbg h5:first-child { margin-top: 0; }
.dbg .kv { display: grid; grid-template-columns: 92px 1fr; gap: 0 8px; }
.dbg .kv span:nth-child(odd) { color: rgba(232,228,244,.55); }
.dbg .bar { display: grid; grid-template-columns: 44px 1fr 38px; gap: 6px; align-items: center; margin: 2px 0; }
.dbg .bar i { display: block; height: 6px; border-radius: 3px; background: rgba(255,255,255,.1); overflow: hidden; }
.dbg .bar b { display: block; height: 100%; background: linear-gradient(90deg,#ffcf6b,#ff5fb4); }
.dbg canvas { width: 100%; height: 54px; display: block; margin-top: 4px; border-radius: 6px; background: rgba(255,255,255,.04); }
.dbg .sl { display: grid; grid-template-columns: 70px 1fr 40px; gap: 6px; align-items: center; margin: 3px 0; }
.dbg .sl input { width: 100%; }
.dbg .btns { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.dbg button { font: inherit; color: inherit; padding: 4px 8px; border-radius: 6px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.1); cursor: pointer; }
.dbg button:hover { background: rgba(255,95,180,.25); }
.dbg label.ck { display: flex; gap: 6px; align-items: center; cursor: pointer; margin: 2px 0; }
.dbg .warn { color: #ff8a8a; }
`;

/** Developer overlay: performance, audio analysis, tracking state and live parameter controls. */
export class DebugPanel {
  enabled = false;
  freezeTime = false;
  noAutopilot = false;
  private el: HTMLElement;
  private perf: HTMLElement;
  private audioBars: HTMLElement;
  private spec: HTMLCanvasElement;
  private cam: HTMLElement;
  private ctl: HTMLElement;
  private sliders: { input: HTMLInputElement; out: HTMLElement; get: () => number; fmt: (v: number) => string }[] = [];
  private textTimer = 0;
  private fpsHist: number[] = [];

  constructor(
    private controls: Controls,
    private audio: AudioEngine,
    private camera: CameraController,
    private actions: DebugActions,
  ) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    this.el = document.createElement('div');
    this.el.className = 'dbg';
    this.el.style.display = 'none';
    this.el.innerHTML = `
      <h5>Performance</h5><div class="kv dbg-perf"></div>
      <h5>Audio</h5><div class="abars"></div><canvas width="560" height="108"></canvas>
      <h5>Camera</h5><div class="kv dbg-cam"></div>
      <h5>Controls</h5><div class="kv dbg-ctl"></div>
      <h5>Tweak</h5><div class="tweak"></div>
      <div class="btns"></div>`;
    document.body.append(this.el);
    this.perf = this.el.querySelector('.dbg-perf')!;
    this.audioBars = this.el.querySelector('.abars')!;
    this.spec = this.el.querySelector('canvas')!;
    this.cam = this.el.querySelector('.dbg-cam')!;
    this.ctl = this.el.querySelector('.dbg-ctl')!;
    this.buildTweaks(this.el.querySelector('.tweak')!);
    this.buildButtons(this.el.querySelector('.btns')!);
  }

  private buildTweaks(root: HTMLElement) {
    const t = this.controls.target;
    const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt = (v: number) => v.toFixed(2)) => {
      const row = document.createElement('div');
      row.className = 'sl';
      row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}"><span></span>`;
      const input = row.querySelector('input')!;
      const out = row.lastElementChild as HTMLElement;
      input.oninput = () => {
        set(Number(input.value));
        out.textContent = fmt(Number(input.value));
      };
      root.append(row);
      this.sliders.push({ input, out, get, fmt });
    };
    slider('morph', 0, 1, 0.001, () => t.morph, (v) => (t.morph = v));
    slider('sculpt x', -1, 1, 0.01, () => t.shapeX, (v) => (t.shapeX = v));
    slider('sculpt y', -1, 1, 0.01, () => t.shapeY, (v) => (t.shapeY = v));
    slider('spread', -1, 1, 0.01, () => t.shapeZ, (v) => (t.shapeZ = v));
    slider('claw', 0, 1, 0.01, () => t.shapeW, (v) => (t.shapeW = v));
    slider('intensity', 0, 1.5, 0.01, () => t.intensity, (v) => (t.intensity = v));
    slider('hue', -1, 1, 0.005, () => t.hue, (v) => (t.hue = v));
    slider('log zoom', -1, 6, 0.01, () => Math.log10(t.zoom), (v) => (t.zoom = Math.pow(10, v)));
    slider('rotation', -3.15, 3.15, 0.01, () => t.rot, (v) => (t.rot = v));
    slider('tilt x', -1, 1, 0.01, () => t.tiltX, (v) => (t.tiltX = v));
    slider('tilt y', -1, 1, 0.01, () => t.tiltY, (v) => (t.tiltY = v));
    slider('speed', 0, 3, 0.05, () => this.actions.getSpeed(), (v) => this.actions.setSpeed(v));

    const ck = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const l = document.createElement('label');
      l.className = 'ck';
      l.innerHTML = `<input type="checkbox"> ${label}`;
      const i = l.querySelector('input')!;
      i.checked = get();
      i.onchange = () => set(i.checked);
      root.append(l);
    };
    ck('Freeze time', () => this.freezeTime, (v) => (this.freezeTime = v));
    ck('No idle autopilot', () => this.noAutopilot, (v) => (this.noAutopilot = v));
  }

  private buildButtons(root: HTMLElement) {
    const btn = (label: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = fn;
      root.append(b);
    };
    btn('Beat', this.actions.beat);
    btn('Hype', this.actions.hype);
    btn('Next scene', this.actions.nextScene);
    btn('Next palette', this.actions.nextPalette);
    btn('Reset view', this.actions.reset);
    btn('Copy state', () => {
      const json = JSON.stringify(this.actions.snapshot(), null, 2);
      navigator.clipboard?.writeText(json).catch(() => undefined);
      console.log('[fractal] state', json);
    });
  }

  toggle(force?: boolean) {
    this.enabled = force ?? !this.enabled;
    this.el.style.display = this.enabled ? '' : 'none';
    if (!this.enabled) {
      this.freezeTime = false;
      this.noAutopilot = false;
      this.el.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((i) => (i.checked = false));
    }
  }

  update(dt: number, f: DebugFrame) {
    if (!this.enabled) return;
    this.fpsHist.push(1 / dt);
    if (this.fpsHist.length > 120) this.fpsHist.shift();
    this.drawSpectrum(f.audio);
    this.textTimer += dt;
    if (this.textTimer < 0.1) return;
    this.textTimer = 0;

    const minFps = Math.min(...this.fpsHist);
    const kv = (rows: [string, string][]) => rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
    this.perf.innerHTML = kv([
      ['fps', `${f.fps.toFixed(0)} <span style="opacity:.5">(min ${minFps.toFixed(0)})</span>`],
      ['frame', `${f.frameMs.toFixed(1)} ms`],
      ['render scale', `${(f.scale * 100).toFixed(0)}%`],
      ['scene buffer', `${f.sceneW}×${f.sceneH}`],
      ['canvas', `${f.canvasW}×${f.canvasH}`],
      ['float buffers', f.hdr ? 'yes' : '<span class="warn">no (bloom off)</span>'],
      ['scene', `${f.sceneName}${f.sceneMix < 1 ? ` (fade ${(f.sceneMix * 100).toFixed(0)}%)` : ''}`],
      ['palette', f.paletteName],
      ['auto scenes', f.autoScenes ? `on, ${f.sinceSceneChange.toFixed(0)}s in` : 'off'],
      ['time', f.time.toFixed(1)],
    ]);

    const a = f.audio;
    const bar = (k: string, v: number) =>
      `<div class="bar"><span>${k}</span><i><b style="width:${Math.min(100, v * 100).toFixed(0)}%"></b></i><span>${v.toFixed(2)}</span></div>`;
    this.audioBars.innerHTML =
      `<div class="kv"><span>source</span><span>${this.audio.kind ?? 'none'}</span><span>bpm</span><span>${this.audio.bpm || '–'}</span></div>` +
      bar('bass', a.bass) + bar('mid', a.mid) + bar('high', a.high) + bar('level', a.level) + bar('beat', a.beat) + bar('energy', f.energy);

    const c = this.camera;
    this.cam.innerHTML = kv(
      c.running
        ? [
            ['running', 'yes'],
            ['hands', `${c.lastHands.length} ${c.lastGestures.length ? `(${c.lastGestures.join(', ')})` : ''}`],
            ['face', c.lastFace ? 'tracked' : '–'],
            ['body', c.lastPose ? 'tracked' : '–'],
            ['jaw open', c.jaw.toFixed(2)],
            ['motion', this.controls.motionEnergy.toFixed(2)],
            ['status', c.status || '–'],
            ['fingers 1', c.rig.first.pose?.curl.map((x) => x.toFixed(1)).join(' ') ?? '–'],
            ['fingers 2', c.rig.second.pose?.curl.map((x) => x.toFixed(1)).join(' ') ?? '–'],
          ]
        : [['running', 'no (press C)']],
    );

    const v = this.controls.value;
    this.ctl.innerHTML = kv([
      ['zoom', v.zoom.toFixed(3)],
      ['pan', `${v.panX.toFixed(4)}, ${v.panY.toFixed(4)}`],
      ['rotation', v.rot.toFixed(3)],
      ['tilt', `${v.tiltX.toFixed(2)}, ${v.tiltY.toFixed(2)}`],
      ['morph', v.morph.toFixed(3)],
      ['intensity', v.intensity.toFixed(2)],
      ['hue', v.hue.toFixed(3)],
      ['sculpt', `${v.shapeX.toFixed(2)}, ${v.shapeY.toFixed(2)}, ${v.shapeZ.toFixed(2)}, ${v.shapeW.toFixed(2)}`],
      ['stir', `${c.stir.amt.toFixed(2)} @ ${c.stir.vx.toFixed(2)}, ${c.stir.vy.toFixed(2)}`],
    ]);

    // Keep sliders in sync with whatever else is driving the controls, unless being dragged.
    for (const s of this.sliders) {
      if (document.activeElement === s.input) continue;
      const val = s.get();
      s.input.value = String(val);
      s.out.textContent = s.fmt(val);
    }
  }

  private drawSpectrum(a: AudioSignals) {
    const g = this.spec.getContext('2d')!;
    const w = this.spec.width, h = this.spec.height;
    g.clearRect(0, 0, w, h);
    const spec = this.audio.spectrum;
    if (!spec.length) return;
    // Log-frequency layout so bass gets room.
    const n = 96;
    const bw = w / n;
    for (let i = 0; i < n; i++) {
      const f0 = Math.floor(Math.pow(spec.length, i / n));
      const f1 = Math.max(f0 + 1, Math.floor(Math.pow(spec.length, (i + 1) / n)));
      let m = 0;
      for (let j = f0; j < f1 && j < spec.length; j++) m = Math.max(m, spec[j]);
      const bh = (m / 255) * h;
      g.fillStyle = `hsl(${320 - (i / n) * 140}, 90%, ${55 + a.beat * 25}%)`;
      g.fillRect(i * bw, h - bh, bw - 1, bh);
    }
  }
}
