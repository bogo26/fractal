import './style.css';
import { Renderer, type Uniforms } from './renderer';
import { DeepView, diveTargets, juliaBeta, juliaLoop, toNum, type DeepTarget } from './deep';
import { SCENES } from './shaders/scenes';
import { PALETTES, Palette, lerpPalette } from './palettes';
import { Controls, clamp } from './controls';
import { AudioEngine, type AudioSourceKind } from './input/audio';
import { CameraController } from './input/camera';
import { Spotify, extractColors } from './input/spotify';
import { loadSettings, saveSettings, type Settings } from './settings';
import { UI } from './ui/ui';
import { DebugPanel } from './ui/debug';
import { BUILD, IS_PHONE, CAN_SHARE_TAB } from './device';

const SCENE_FADE = 2.4; // seconds
const PALETTE_FADE = 2.0;
const AUTO_SCENE_EVERY = 55;
const QUALITY_SCALE = { low: 0.4, medium: 0.65, high: 1.0 } as const;

class App {
  private canvas = document.getElementById('stage') as HTMLCanvasElement;
  private renderer: Renderer;
  private controls = new Controls();
  private audio = new AudioEngine();
  private spotify = new Spotify();
  private camera: CameraController;
  private settings: Settings = loadSettings();
  private ui: UI;
  private debug: DebugPanel;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; a: number } | null = null;

  private scene = 0;
  private prevScene = 0;
  private sceneMix = 1;
  private lastSceneChange = 0;

  private palettes: Palette[] = [...PALETTES];
  private paletteIndex = 0;
  private palFrom: Palette = PALETTES[0];
  private palMix = 1;
  private albumPalette: Palette | null = null;

  private time = 0; // visual clock (speed-scaled)
  private clock = 0; // wall clock seconds
  private last = performance.now();
  private frameMs = 16.7;
  private qualityTimer = 0;
  private fastFor = 0;
  private lastInteraction = 0;
  private autopilot = false;
  private hype = 0;
  private slowLevel = 0;
  /** Scenes this device failed to draw; auto-change skips them. */
  private broken = new Set<number>();
  private sceneWatch = 0;
  private contextLost = false;
  private gpu = '';
  private frameErrors = 0;

  // Deep zoom.
  private deepViews = new Map<number, DeepView>();
  private targets: DeepTarget[] | null = null;
  private diveIndex = 0;
  private diveState: 'off' | 'rewind' | 'dive' = 'off';
  private juliaPhase = 0;
  private juliaTarget: DeepTarget | null = null;
  private juliaT = 0;

  // Fly mode: an endless forward flight.
  private fly = false;
  /** Forward speed in log-zoom per second (set each frame from speed, music and beats). */
  private flyRate = 0;
  /** 0..1, eases fly mode in and out so scenes glide between their normal and flying views. */
  private flySm = 0;
  /** Fly-only distance, for scenes that move on their own (tunnels, cathedral). */
  private flyDist = 0;
  /** Total travel, in log-zoom units, for the flying dust. */
  private flyPos = 0;
  private prevLogZoom = 0;
  /** Log-zoom removed by seamless loop jumps this frame (so speed measures stay smooth). */
  private loopShift = 0;
  private speedSm = 0;

  constructor() {
    this.renderer = new Renderer(this.canvas);
    if (IS_PHONE) this.renderer.scale = 0.45;
    this.renderer.resize();
    this.gpu = this.renderer.gpu;
    this.camera = new CameraController(this.controls, {
      nextPalette: () => this.nextPalette('gesture'),
      hype: () => {
        this.hype = 1;
        this.ui.toast('Hype!', false, 900);
      },
      autopilot: () => this.toggleFly(),
      navigate: () => {
        this.autopilot = false;
        this.lastInteraction = this.clock;
      },
    });
    this.camera.options = { hands: this.settings.hands, face: this.settings.face, body: this.settings.body };
    this.audio.sensitivity = this.settings.reactivity;
    this.audio.onEnded = () => {
      this.ui.setAudio(null);
      this.ui.toast('Audio sharing stopped.');
    };

    this.ui = new UI(
      document.getElementById('app')!,
      SCENES.map((s) => s.name),
      this.settings,
      {
        selectScene: (i) => this.selectScene(i, 'ui'),
        nextPalette: () => this.nextPalette('ui'),
        audio: (kind, file) => void this.setAudio(kind, file),
        toggleCamera: () => void this.toggleCamera(),
        toggleLargeCamera: () => this.toggleLargeCamera(),
        resizeCamera: (width, done) => this.resizeCamera(width, done),
        toggleAuto: () => this.toggleAuto(),
        toggleFly: () => this.toggleFly(),
        settingsChanged: (s) => this.applySettings(s),
        saveSettings: () => saveSettings(this.settings),
        spotifyConnect: (id) => void this.spotifyConnect(id),
        spotifyLogout: () => {
          this.spotify.logout();
          this.ui.setSpotifyConnected(false);
          this.dropAlbumPalette();
        },
        spotifyPlayPause: () => this.spotifyCall(() => this.spotify.togglePlay()),
        spotifyNext: () => this.spotifyCall(() => this.spotify.next()),
        spotifyPrev: () => this.spotifyCall(() => this.spotify.previous()),
        fullscreen: () => this.toggleFullscreen(),
      },
      { clientId: this.spotify.clientId, redirectUri: this.spotify.redirectUri, loggedIn: this.spotify.loggedIn },
      { canShareTab: CAN_SHARE_TAB, phone: IS_PHONE },
    );

    this.debug = new DebugPanel(this.controls, this.audio, this.camera, {
      beat: () => this.audio.tap(this.clock),
      hype: () => (this.hype = 1),
      reset: () => this.controls.reset(),
      nextScene: () => this.selectScene((this.scene + 1) % SCENES.length, 'ui'),
      nextPalette: () => this.nextPalette('ui'),
      setSpeed: (v) => {
        this.settings.speed = v;
        saveSettings(this.settings);
      },
      getSpeed: () => this.settings.speed,
      snapshot: () => ({
        scene: SCENES[this.scene].id,
        palette: this.palettes[this.paletteIndex].name,
        controls: this.controls.target,
        speed: this.settings.speed,
      }),
    });

    const params = new URLSearchParams(location.search);
    if (params.has('debug') || localStorage.getItem('fractal.debug') === '1') this.debug.toggle(true);
    const startScene = Number(params.get('scene'));
    if (startScene >= 1 && startScene <= SCENES.length) this.scene = this.prevScene = startScene - 1;
    this.bindContextLoss();
    const crashed = SCENES.findIndex((s) => s.id === localStorage.getItem('fractal.trying'));
    if (crashed >= 0) this.broken.add(crashed);
    const failed = sessionStorage.getItem('fractal.failed');
    if (failed) {
      sessionStorage.removeItem('fractal.failed');
      this.report(`${failed} stopped the graphics chip, so the page was reloaded`);
    }
    if (!this.canShow(this.scene, true)) this.scene = this.prevScene = 0;
    this.watchScene(this.scene);
    this.applySceneLimits();
    this.ui.setScene(this.scene, SCENES[this.scene].name, this.palettes[this.paletteIndex].name);
    this.applyHandMode();
    this.ui.setAuto(this.settings.autoScenes);
    this.ui.setCamera(false);

    this.bindInput();
    this.applySettings(this.settings);
    this.initSpotify();

    if (!params.has('skipintro')) {
      this.ui.showWelcome((choice, cam) => {
        if (choice !== 'none') void this.setAudio(choice);
        if (cam) void this.toggleCamera();
      });
    }

    // Compile the remaining scenes after the first frame so startup stays snappy.
    requestAnimationFrame(() => setTimeout(() => this.renderer.warmAll(), 50));
    requestAnimationFrame(this.loop);
    (window as unknown as { fractal: App }).fractal = this;
  }

  // ---------------------------------------------------------------- actions

  selectScene(i: number, why: 'ui' | 'gesture' | 'auto' | 'key') {
    if (i === this.scene && this.sceneMix >= 1) return;
    if (!this.canShow(i, why !== 'auto')) return;
    this.prevScene = this.scene;
    this.scene = i;
    this.watchScene(i);
    this.sceneMix = 0;
    this.lastSceneChange = this.clock;
    // Each scene frames itself, so start from a clean view.
    this.controls.stopGlide();
    this.controls.target.zoom = 1;
    this.controls.target.panX = 0;
    this.controls.target.panY = 0;
    this.applySceneLimits();
    this.applyHandMode();
    // The heaviest scene starts coarse on phones; auto quality sharpens it if there's headroom.
    if (IS_PHONE && SCENES[i].hands && this.settings.quality === 'auto') {
      this.renderer.scale = Math.min(this.renderer.scale, 0.3);
      this.renderer.resize();
    }
    if (SCENES[i].deep) this.deepView(i).home();
    this.diveState = 'off';
    this.ui.setScene(i, SCENES[i].name, this.palettes[this.paletteIndex].name);
    if (why === 'gesture') this.ui.toast(SCENES[i].name, false, 1200);
  }

  /** Finger-played scenes read the hands their own way and list their own actions. */
  private applyHandMode() {
    const on = !!SCENES[this.scene].hands;
    this.camera.handsOnly = on;
    this.ui.setHandScene(on);
  }

  /** Problems a person may need to send us stay up long enough for a screenshot. */
  private report(what: string, e?: unknown) {
    const why = e ? `: ${(e as Error).message.slice(0, 220)}` : '.';
    this.ui.toast(`${what}${why} [${this.gpu}, version ${BUILD}]`, true, 20000);
  }

  /** Can this device draw the scene? Says why when it can't, instead of stopping the app. */
  private canShow(i: number, tell: boolean) {
    try {
      this.renderer.prepare(i);
      return true;
    } catch (e) {
      console.error(e);
      this.broken.add(i);
      if (tell) this.report(`${SCENES[i].name} can't run on this device`, e);
      return false;
    }
  }

  /**
   * Leave a note while a scene settles in. If the page dies before the note is cleared, the next
   * visit knows which scene did it and keeps auto-change away from it.
   */
  private watchScene(i: number) {
    clearTimeout(this.sceneWatch);
    try {
      localStorage.setItem('fractal.trying', SCENES[i].id);
      this.sceneWatch = window.setTimeout(() => localStorage.removeItem('fractal.trying'), 8000);
    } catch {
      /* storage unavailable */
    }
  }

  /** The graphics chip gave up (usually too much work at once): start it again, lighter. */
  private bindContextLoss() {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.broken.add(this.scene);
      this.report(`The graphics chip stopped on ${SCENES[this.scene].name}. Restarting it`);
      // Some phones never hand it back; a fresh page does.
      const failed = SCENES[this.scene].name;
      setTimeout(() => {
        if (!this.contextLost) return;
        sessionStorage.setItem('fractal.failed', failed);
        location.replace(location.pathname + '?skipintro');
      }, 5000);
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      const scale = Math.max(0.28, this.renderer.scale * 0.6);
      this.renderer = new Renderer(this.canvas);
      this.renderer.scale = scale;
      this.renderer.resize();
      this.contextLost = false;
      if (this.broken.has(this.scene)) {
        this.selectScene(0, 'auto');
        this.sceneMix = 1;
      }
    });
  }

  private applySceneLimits() {
    const def = SCENES[this.scene];
    this.controls.maxZoom = def.maxZoom;
    this.controls.panScale = def.panScale ?? 2.6;
    this.controls.target.zoom = Math.min(this.controls.target.zoom, def.maxZoom);
  }

  private deepView(i: number) {
    let dv = this.deepViews.get(i);
    if (!dv) {
      const d = SCENES[i].deep!;
      dv = new DeepView(d.julia, d.homeX, d.homeY);
      this.deepViews.set(i, dv);
    }
    return dv;
  }

  /** Per-frame deep-zoom work: precision panning, Julia constant, auto-dive, reference orbits. */
  private updateDeep(dt: number, idle: boolean, mid: number): Record<number, Uniforms> {
    const ctl = this.controls;
    const v = ctl.value;
    const out: Record<number, Uniforms> = {};
    for (const idx of new Set([this.prevScene, this.scene])) {
      const def = SCENES[idx];
      if (!def.deep) continue;
      const dv = this.deepView(idx);
      const scale = def.panScale ?? 2.6;
      if (idx === this.scene) {
        if (this.fly && this.diveState === 'dive') {
          // Flying: steering looks around (screen units) instead of leaving the dive line,
          // so the endless loop stays seamless. It drifts back to centre on its own.
          const c = Math.cos(v.rot), sn = Math.sin(v.rot), k = v.zoom / scale;
          dv.lookX = clamp(dv.lookX + (c * v.panX - sn * v.panY) * k, -0.45, 0.45) * Math.exp(-dt * 0.3);
          dv.lookY = clamp(dv.lookY + (sn * v.panX + c * v.panY) * k, -0.45, 0.45) * Math.exp(-dt * 0.3);
        } else {
          // Move the float pan into the high-precision centre and keep the floats near zero.
          dv.pan(v.panX, v.panY);
          const f = Math.exp(-dt * 3);
          dv.lookX *= f;
          dv.lookY *= f;
        }
        ctl.target.panX -= v.panX;
        ctl.target.panY -= v.panY;
        v.panX = 0;
        v.panY = 0;
        dv.zoom = v.zoom;
        // While the autopilot dives, its drifting sculpt fades out so dive targets stay put.
        const idleFade = idle ? clamp(1 - Math.log10(Math.max(1, v.zoom)) / 2, 0, 1) : 1;
        if (dv.julia) {
          // The Julia constant drifts at shallow zoom and freezes as you dive, so deep detail holds still.
          const freeze = clamp(1 - Math.log10(Math.max(1, v.zoom)) / 3, 0, 1);
          this.juliaPhase += dt * this.settings.speed * 0.05 * freeze;
          const goal = this.juliaPhase + v.morph * 2.4;
          this.juliaT += (goal - this.juliaT) * Math.min(1, dt * 3) * freeze;
          const t = this.juliaT;
          const wobble = 1 + freeze * (0.012 * Math.sin(this.time * 0.7) + 0.02 * mid);
          // The open hand bends the constant: strongly near the top, finely (in step with the view) deeper down.
          const reach = idleFade * 0.2 * Math.min(1, Math.pow(Math.max(1, v.zoom), -0.8)) * clamp((8 - Math.log10(Math.max(1, v.zoom))) / 1.5, 0, 1);
          dv.juliaX = (0.5 * Math.cos(t) - 0.25 * Math.cos(2 * t)) * wobble + v.shapeX * reach;
          dv.juliaY = (0.5 * Math.sin(t) - 0.25 * Math.sin(2 * t)) * wobble + v.shapeY * reach;
        } else {
          // Mandelbrot: move the starting point, which bends the whole set (fades out as you dive).
          const reach = idleFade * 0.45 * clamp(1 - Math.log10(Math.max(1, v.zoom)) / 2.5, 0, 1);
          dv.z0x = v.shapeX * reach;
          dv.z0y = v.shapeY * reach;
        }
        this.dive(dt, idle || this.fly, dv);
        dv.zoom = v.zoom; // after the dive: a seamless loop jump may have just changed it
        const aspect = Math.max(this.canvas.width, this.canvas.height) / Math.max(1, Math.min(this.canvas.width, this.canvas.height));
        dv.update(v.zoom, (scale / v.zoom) * aspect, this.clock, false);
      }
      this.renderer.setRef(idx, dv.orbit, dv.version);
      const [ox, oy] = dv.offset();
      out[idx] = {
        uRefLen: dv.orbit?.len ?? 1,
        uMaxIter: DeepView.maxIterFor(Math.max(dv.zoom, dv.loopN ? dv.loopHi : 0)),
        uScale: scale / dv.zoom,
        uOffset: [ox, oy],
        uJulia: dv.julia ? 1 : 0,
        uLoopN: dv.loopN,
        uLook: [dv.lookX, dv.lookY],
      };
    }
    return out;
  }

  /**
   * The dive: glide onto a spot that repeats itself forever and keep zooming in. Once deep
   * enough, the zoom loops seamlessly (jump back by the spot's own repeat factor), so it
   * never ends and never rewinds. Runs when idle, or always in fly mode.
   */
  private dive(dt: number, active: boolean, dv: DeepView) {
    const ctl = this.controls;
    if (!active) {
      this.diveState = 'off';
      dv.loopN = 0;
      return;
    }
    this.targets ??= diveTargets();
    const n = this.targets.length;
    if (this.diveState === 'off') {
      this.diveIndex = (this.diveIndex + 1) % n;
      // Fly mode only goes where the dive can loop forever.
      if (this.fly) for (let i = 0; i < n && !this.targets[this.diveIndex].loop; i++) this.diveIndex = (this.diveIndex + 1) % n;
      this.diveState = ctl.value.zoom > 3 ? 'rewind' : 'dive';
      this.juliaTarget = null;
    }
    let tgt = this.targets[this.diveIndex];
    if (dv.julia) {
      // Julia: dive into the set's repelling fixed point β for the current constant.
      const [x, y] = juliaBeta(dv.juliaX, dv.juliaY);
      this.juliaTarget = { name: 'Julia spiral', x, y, loop: juliaLoop(toNum(x), toNum(y)) };
      tgt = this.juliaTarget;
    }
    if (this.diveState === 'rewind') {
      dv.loopN = 0;
      ctl.target.zoom = 1;
      dv.glideTo(tgt.x, tgt.y, 1 - Math.exp(-dt * 1.5));
      if (ctl.value.zoom < 1.5) this.diveState = 'dive';
      return;
    }
    const rate = this.fly ? this.flyRate : 0.5 * this.settings.speed;
    ctl.target.zoom = Math.min(ctl.maxZoom, ctl.target.zoom * Math.exp(dt * rate));
    if (!this.fly) ctl.target.rot += dt * 0.04;
    const L = tgt.loop;
    if (!L) {
      // A spot that doesn't repeat exactly: dive to the limit, then move on.
      dv.loopN = 0;
      dv.glideTo(tgt.x, tgt.y, 1 - Math.exp(-dt * 2.5));
      if (ctl.value.zoom > ctl.maxZoom * 0.2) {
        this.diveIndex = (this.diveIndex + 1) % n;
        this.diveState = 'rewind';
        if (!dv.julia) this.ui.toast(`Next dive: ${this.targets[this.diveIndex].name}`, false, 2200);
      }
      return;
    }
    // Endless: lock onto the spot, and loop the zoom by a whole number of repeats.
    const Z0 = 1e4;
    const k = Math.max(1, Math.ceil(Math.log(600) / Math.log(L.abs)));
    const F = Math.pow(L.abs, k);
    dv.loopN = k * L.iters;
    dv.loopHi = Z0 * F;
    if (ctl.value.zoom > 200) {
      dv.cx = tgt.x;
      dv.cy = tgt.y;
    } else {
      dv.glideTo(tgt.x, tgt.y, 1 - Math.exp(-dt * 2.5));
    }
    if (ctl.value.zoom >= Z0 * F) {
      ctl.value.zoom /= F;
      ctl.target.zoom /= F;
      // The picture repeats turned by k·arg(ρ); turning the view back by that keeps it identical.
      const da = -k * L.arg;
      ctl.value.rot += da;
      ctl.target.rot += da;
      this.loopShift += Math.log(F);
    }
  }

  nextPalette(why: 'ui' | 'gesture' | 'key' | 'auto') {
    this.setPalette((this.paletteIndex + 1) % this.palettes.length);
    if (why === 'gesture') this.ui.toast(this.palettes[this.paletteIndex].name, false, 1200);
  }

  private setPalette(i: number) {
    this.palFrom = this.currentPalette();
    this.paletteIndex = i;
    this.palMix = 0;
    this.ui.setSceneSub(this.palettes[i].name);
  }

  private currentPalette(): Palette {
    const to = this.palettes[this.paletteIndex];
    return this.palMix >= 1 ? to : lerpPalette(this.palFrom, to, smooth(this.palMix));
  }

  private async setAudio(kind: AudioSourceKind | 'off', file?: File) {
    try {
      if (kind === 'off') this.audio.disconnect();
      else if (kind === 'tab') {
        if (!CAN_SHARE_TAB) throw new Error('This browser cannot share tab audio. Use the mic or a file, or try Chrome / Edge on a computer.');
        await this.audio.useTab();
        this.ui.toast('Listening to the shared tab.');
      } else if (kind === 'mic') {
        await this.audio.useMic();
        this.ui.toast('Listening through the microphone.');
      } else if (kind === 'file' && file) {
        await this.audio.useFile(file);
        this.ui.toast(`Playing ${file.name}`);
      }
    } catch (e) {
      const err = e as Error;
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') this.ui.toast(err.message, true, 6000);
      else this.ui.toast('Audio permission was not given.', true);
    }
    this.ui.setAudio(this.audio.kind);
  }

  private async toggleCamera() {
    if (this.camera.running) {
      this.camera.stop();
      this.ui.setCamera(false);
      return;
    }
    this.ui.setCamera(true);
    try {
      await this.camera.start((msg) => this.ui.setCameraStatus(msg));
      this.ui.toast('Camera on. Press ? to see the gestures.');
    } catch (e) {
      this.camera.stop();
      this.ui.setCamera(false);
      const err = e as Error;
      this.ui.toast(err.name === 'NotAllowedError' ? 'Camera permission was not given.' : `Camera failed: ${err.message}`, true, 6000);
    }
  }

  /** Enlarge the camera preview and keep it on screen, or go back to the small one. */
  private toggleLargeCamera() {
    const s = this.settings;
    s.largeCamera = !s.largeCamera;
    if (s.largeCamera) s.showCamera = true;
    this.ui.setCameraView(s.showCamera, s.largeCamera);
    saveSettings(s);
    if (!this.ui.cameraOn) {
      this.ui.toast(`Large camera view ${s.largeCamera ? 'on. Press C to start the camera.' : 'off'}`, false, 2000);
    }
  }

  /** Dragging the preview's corner: any size you pull it to becomes the large view. */
  private resizeCamera(width: number, done: boolean) {
    const s = this.settings;
    s.cameraWidth = width;
    s.largeCamera = true;
    this.ui.setCameraView(s.showCamera, true);
    if (done) saveSettings(s);
  }

  /** Fly mode: an endless forward flight that keeps going while you steer and sculpt. */
  toggleFly(on = !this.fly) {
    this.fly = on;
    this.autopilot = false;
    this.diveState = 'off';
    this.ui.setFly(on);
    this.ui.toast(on ? 'Fly mode: endless zoom. Steer to look around (Z to stop)' : 'Fly mode off', false, 2000);
  }

  private toggleAuto() {
    this.settings.autoScenes = !this.settings.autoScenes;
    this.ui.setAuto(this.settings.autoScenes);
    saveSettings(this.settings);
    this.ui.toast(this.settings.autoScenes ? 'Auto scene changes on' : 'Auto scene changes off', false, 1500);
  }

  private applySettings(s: Settings) {
    this.settings = s;
    this.audio.sensitivity = s.reactivity;
    this.audio.setSmoothing(s.audioSmoothing);
    this.camera.setSmoothing(s.cameraSmoothing);
    this.camera.gestureSpeed = s.gestureSpeed;
    this.controls.flow = s.flow;
    this.camera.options = { hands: s.hands, face: s.face, body: s.body };
    this.ui.setCameraView(s.showCamera, s.largeCamera);
    this.ui.setActionsVisible(s.showActions);
    if (s.quality !== 'auto') {
      this.renderer.scale = QUALITY_SCALE[s.quality];
      this.renderer.resize();
    }
    if (!s.artPalette) this.dropAlbumPalette();
    else if (this.spotify.nowPlaying?.artUrl) void this.useAlbumArt(this.spotify.nowPlaying.artUrl);
    saveSettings(s);
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (document.fullscreenEnabled && el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).catch(() => this.ui.toast('Fullscreen was blocked by the browser.', true));
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
    } else {
      // iPhone Safari has no page fullscreen; a home-screen install opens fullscreen instead.
      this.ui.toast('For fullscreen on iPhone: Share → Add to Home Screen, then open it from there.', false, 6000);
    }
  }

  // ---------------------------------------------------------------- spotify

  private async initSpotify() {
    try {
      if (await this.spotify.handleRedirect()) this.ui.toast('Connected to Spotify.');
    } catch (e) {
      this.ui.toast((e as Error).message, true, 6000);
    }
    this.spotify.onChange = (np) => {
      this.ui.setNowPlaying(np);
      if (np?.artUrl && this.settings.artPalette) void this.useAlbumArt(np.artUrl);
    };
    if (this.spotify.loggedIn) {
      this.ui.setSpotifyConnected(true);
      this.spotify.startPolling();
    }
  }

  private async spotifyConnect(clientId: string) {
    if (!clientId) {
      this.ui.toast('Paste your Spotify Client ID first.', true);
      return;
    }
    this.spotify.clientId = clientId;
    try {
      await this.spotify.login();
    } catch (e) {
      this.ui.toast((e as Error).message, true);
    }
  }

  private spotifyCall(fn: () => Promise<void>) {
    fn().catch((e: Error) => this.ui.toast(`Spotify: ${e.message}`, true));
  }

  private async useAlbumArt(url: string) {
    try {
      const cols = await extractColors(url);
      const [dark, , bright] = cols;
      const mid = cols[1];
      // Fit a cosine palette that sweeps dark → bright with the middle colour's hue bias.
      const a = [0, 1, 2].map((i) => (dark[i] + bright[i] + mid[i]) / 3) as [number, number, number];
      const b = [0, 1, 2].map((i) => Math.max(0.18, (bright[i] - dark[i]) / 2 + 0.1)) as [number, number, number];
      const d = [0, 1, 2].map((i) => 0.5 + (mid[i] - a[i]) * 0.4) as [number, number, number];
      const pal: Palette = { name: 'Album art', a, b, c: [1, 1, 1], d };
      if (this.albumPalette) this.palettes[this.palettes.length - 1] = pal;
      else this.palettes.push(pal);
      this.albumPalette = pal;
      this.setPalette(this.palettes.length - 1);
    } catch (e) {
      console.warn('[fractal] album colours failed', e);
    }
  }

  private dropAlbumPalette() {
    if (!this.albumPalette) return;
    const wasActive = this.paletteIndex === this.palettes.length - 1;
    this.palettes.pop();
    this.albumPalette = null;
    if (wasActive) this.setPalette(0);
  }

  // ---------------------------------------------------------------- input

  private bindInput() {
    window.addEventListener('resize', () => this.renderer.resize());
    // Leaving normally is not a crash.
    window.addEventListener('pagehide', () => localStorage.removeItem('fractal.trying'));
    const c = this.canvas;
    // One pointer drags; two pointers (touch) pinch to zoom and twist to rotate.
    c.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      c.setPointerCapture(e.pointerId);
      this.pinch = null;
      this.touch();
    });
    c.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (this.pointers.size === 1) {
        const unit = Math.min(c.clientWidth, c.clientHeight);
        const dx = (cur.x - prev.x) / unit, dy = (cur.y - prev.y) / unit;
        if (e.shiftKey) {
          // Shift + drag sculpts the structure, like moving an open hand.
          const t = this.controls.target;
          t.shapeX = clamp(t.shapeX + dx * 2.5, -1, 1);
          t.shapeY = clamp(t.shapeY - dy * 2.5, -1, 1);
        } else {
          this.controls.panBy(-dx, dy);
        }
        // Dragging also stirs the picture where the pointer is.
        this.camera.pointerStir((cur.x - c.clientWidth / 2) / unit, -(cur.y - c.clientHeight / 2) / unit, this.clock);
      }
      this.pointers.set(e.pointerId, cur);
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        if (this.pinch) {
          const unit = Math.min(c.clientWidth, c.clientHeight);
          const sx = ((a.x + b.x) / 2 - c.clientWidth / 2) / unit;
          const sy = -((a.y + b.y) / 2 - c.clientHeight / 2) / unit;
          this.controls.zoomAt(d / Math.max(this.pinch.d, 1), sx, sy);
          let da = ang - this.pinch.a;
          if (da > Math.PI) da -= 2 * Math.PI;
          if (da < -Math.PI) da += 2 * Math.PI;
          this.controls.rotateBy(-da);
        }
        this.pinch = { d, a: ang };
      }
      this.touch();
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      this.pinch = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.shiftKey) {
          // Shift + wheel: spread / close the structure, like fanning your fingers.
          const t = this.controls.target;
          t.shapeZ = clamp(t.shapeZ - (e.deltaY || e.deltaX) * 0.002, -1, 1);
          this.touch();
          return;
        }
        // Zoom towards the cursor, so you can aim at a detail and wheel into it.
        const unit = Math.min(c.clientWidth, c.clientHeight);
        const sx = (e.clientX - c.clientWidth / 2) / unit;
        const sy = -(e.clientY - c.clientHeight / 2) / unit;
        this.controls.zoomAt(Math.exp(-e.deltaY * 0.0015), sx, sy, false);
        this.touch();
      },
      { passive: false },
    );
    c.addEventListener('dblclick', () => this.toggleFullscreen());

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      const ctl = this.controls;
      const digit = '1234567890-='.indexOf(k);
      if (digit >= 0 && digit < SCENES.length) this.selectScene(digit, 'key');
      else if (k === 'ArrowRight' || k === ' ') this.selectScene((this.scene + 1) % SCENES.length, 'key');
      else if (k === 'ArrowLeft') this.selectScene((this.scene + SCENES.length - 1) % SCENES.length, 'key');
      else if (k === 'ArrowUp') ctl.zoomBy(1.25, false);
      else if (k === 'ArrowDown') ctl.zoomBy(0.8, false);
      else if (k === 'q' || k === 'Q') ctl.target.rot += 0.2;
      else if (k === 'e' || k === 'E') ctl.target.rot -= 0.2;
      else if (k === '[') ctl.target.morph = clamp(ctl.target.morph - 0.05, 0, 1);
      else if (k === ']') ctl.target.morph = clamp(ctl.target.morph + 0.05, 0, 1);
      else if (k === 'z' || k === 'Z') this.toggleFly();
      else if (k === 'p' || k === 'P') this.nextPalette('key');
      else if (k === 'c' || k === 'C') void this.toggleCamera();
      else if (k === 'v' || k === 'V') this.toggleLargeCamera();
      else if (k === 'a' || k === 'A') this.toggleAuto();
      else if (k === 'f' || k === 'F') this.toggleFullscreen();
      else if (k === 'h' || k === 'H') this.ui.toggleHidden();
      else if (k === 'r' || k === 'R') ctl.reset();
      else if (k === 't' || k === 'T') this.audio.tap(this.clock);
      else if (k === '?' || k === 'i' || k === 'I') this.ui.toggleHelp();
      else if (k === 'Escape') this.ui.closeAllModals();
      else if (k === '`' || k === 'd' || k === 'D') this.toggleDebug();
      else return;
      e.preventDefault();
      this.touch();
    });
  }

  private touch() {
    this.autopilot = false;
    this.lastInteraction = this.clock;
  }

  // ---------------------------------------------------------------- frame

  /** Keeps the picture running whatever a single frame does: an error moves to a safe scene and says why. */
  private loop = (nowMs: number) => {
    requestAnimationFrame(this.loop);
    try {
      this.frame(nowMs);
      this.frameErrors = 0;
    } catch (e) {
      console.error(e);
      if (this.frameErrors++) return;
      this.report(`${SCENES[this.scene].name} failed`, e);
      this.broken.add(this.scene);
      if (this.scene !== 0) this.selectScene(0, 'auto');
      this.sceneMix = 1;
    }
  };

  private frame(nowMs: number) {
    if (this.contextLost) {
      // Nothing can be drawn until the browser gives the graphics back.
      this.last = nowMs;
      return;
    }
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.last) / 1000));
    this.last = nowMs;
    this.clock += dt;
    this.frameMs += (dt * 1000 - this.frameMs) * 0.08;

    const a = this.audio.update(dt, this.clock);
    this.camera.update(dt, this.clock);
    this.camera.stepStir(dt, this.clock);
    if (this.camera.running) {
      this.camera.drawOverlay(this.ui.camCanvas, this.settings.largeCamera ? 640 : 320);
      this.ui.setCameraStatus(this.camera.status || (this.camera.lastHands.length ? '' : 'Show your hands'));
      if (this.camera.lastHands.length) this.touch();
    }
    const gs = this.camera.lastGestures;
    this.ui.setActionsCamera(this.camera.running, !this.camera.running ? '' : gs.length >= 2 ? 'two' : gs[0] ?? '');
    this.ui.setMeter(a.level);

    const ctl = this.controls;
    this.hype = Math.max(0, this.hype - dt * 0.8);

    // Idle autopilot: gentle drift of shape and angle when nobody is steering.
    const idleFor = SCENES[this.scene].deep && !SCENES[this.scene].deep!.julia ? 4 : 8;
    const idle = (this.autopilot || this.clock - this.lastInteraction > idleFor) && !this.debug.noAutopilot;
    if (idle) {
      ctl.target.morph = 0.5 + 0.42 * Math.sin(this.clock * 0.023 + 1.3);
      ctl.target.rot += dt * 0.01;
      // The structure keeps flowing on its own: slow, never-repeating sculpt drift.
      const c = this.clock;
      ctl.target.shapeX = 0.5 * Math.sin(c * 0.051 + 0.3) + 0.2 * Math.sin(c * 0.127 + 2.0);
      ctl.target.shapeY = 0.5 * Math.sin(c * 0.043 + 2.1) + 0.2 * Math.sin(c * 0.109 + 0.7);
      ctl.target.shapeZ = 0.45 * Math.sin(c * 0.037 + 4.0) + 0.2 * Math.sin(c * 0.093 + 1.1);
      ctl.target.shapeW = 0.3 + 0.3 * Math.sin(c * 0.029 + 5.2);
    }

    const energy = clamp(Math.max(a.level * 0.75 + a.bass * 0.35, ctl.motionEnergy) + this.hype * 0.5, 0, 1.4);
    if (!this.debug.freezeTime) this.time += dt * this.settings.speed * (0.7 + 0.9 * energy);
    // Fly speed: steady forward motion that surges with the music and on every beat.
    const beatNow = Math.min(1, a.beat + this.hype * 0.6);
    // Eased, so beats surge the flight instead of jolting it.
    const flyGoal = 0.75 * this.settings.speed * (0.7 + 0.6 * energy) + 0.6 * beatNow;
    this.flyRate += (flyGoal - this.flyRate) * (1 - Math.exp(-dt * 2.5));
    this.flySm += ((this.fly ? 1 : 0) - this.flySm) * (1 - Math.exp(-dt * 1.4));
    if (this.fly) this.flyDist += this.flyRate * dt;
    ctl.step(dt);
    // Scenes with a subject in one place keep it on screen however you drag.
    const lim = SCENES[this.scene].panLimit;
    if (lim) {
      ctl.target.panX = clamp(ctl.target.panX, lim[0], lim[1]);
      ctl.target.panY = clamp(ctl.target.panY, lim[2], lim[3]);
      ctl.value.panX = clamp(ctl.value.panX, lim[0], lim[1]);
      ctl.value.panY = clamp(ctl.value.panY, lim[2], lim[3]);
    }
    this.loopShift = 0;
    const sceneUniforms = this.updateDeep(dt, idle, a.mid);
    const rig = this.camera.rig;
    const handScene = SCENES.findIndex((s) => s.hands);
    if (this.scene === handScene || (this.prevScene === handScene && this.sceneMix < 1)) {
      const s = ctl.value;
      rig.step(dt, this.clock, {
        rate: 1.3 * this.settings.speed * (0.7 + 0.9 * energy) + (this.fly ? 1.6 * this.flyRate : 0),
        mouse: [s.shapeX, s.shapeY, s.shapeZ, s.shapeW],
        bass: a.bass,
      });
      sceneUniforms[handScene] = rig.uniforms({ time: this.time, mid: a.mid, beat: Math.min(1, a.beat + this.hype * 0.6) });
      this.ui.setHandValues(rig.value, rig.count);
    }

    // How fast we're travelling into the picture (log-zoom per frame), for the speed effects.
    const def = SCENES[this.scene];
    const lz = Math.log(ctl.value.zoom);
    let warp = lz - this.prevLogZoom + this.loopShift;
    this.prevLogZoom = lz;
    if (Math.abs(warp) > 0.5) warp = 0;
    // In the finger-played tunnel the second hand sets the flight speed (0.4 = normal).
    const pace = def.hands ? 0.15 + 2.1 * rig.value.speed : 1;
    if (def.flight) warp += pace * def.flight * this.settings.speed * (0.7 + 0.9 * energy) * dt;
    if (this.fly && !def.deep) warp += this.flyRate * dt;
    this.flyPos += warp;
    this.speedSm += (Math.abs(warp) / dt - this.speedSm) * (1 - Math.exp(-dt * 3));

    // Scene changes: timed, or on a drop (sudden loudness after a quieter stretch).
    this.slowLevel += (a.level - this.slowLevel) * (1 - Math.exp(-dt / 6));
    const sinceChange = this.clock - this.lastSceneChange;
    // Never switch away while someone is playing the scene with their hands.
    const playing = def.hands && this.camera.lastHands.length > 0;
    if (this.settings.autoScenes && this.sceneMix >= 1 && !playing) {
      const drop = a.active && a.bass > 0.85 && this.slowLevel < 0.4 && sinceChange > 20;
      if (sinceChange > (this.fly ? 40 : AUTO_SCENE_EVERY) || drop) {
        let next = (this.scene + 1) % SCENES.length;
        while (this.broken.has(next) && next !== this.scene) next = (next + 1) % SCENES.length;
        this.selectScene(next, 'auto');
        if (Math.random() < 0.35) this.nextPalette('auto');
      }
    }
    this.sceneMix = Math.min(1, this.sceneMix + dt / SCENE_FADE);
    this.palMix = Math.min(1, this.palMix + dt / PALETTE_FADE);

    this.autoQuality(dt);

    const v = ctl.value;
    const st = this.camera.stir;
    const pal = this.currentPalette();
    const beat = Math.min(1, a.beat + this.hype * 0.6);
    this.renderer.render({
      sceneA: this.prevScene,
      sceneB: this.scene,
      mix: smooth(this.sceneMix),
      // Per-frame trail decay, normalised to 60 fps so trails look the same at any frame rate.
      // Fast flight stretches the trails into warp streaks.
      feedback: Math.pow(Math.max(this.settings.trails, Math.min(0.78, 0.35 + 0.25 * this.speedSm)), dt * 60),
      bloom: this.settings.bloom,
      exposure: 1.0,
      flow: this.settings.flow,
      vivid: this.settings.vivid,
      warp,
      speed: Math.min(this.speedSm, 3),
      flyPos: this.flyPos,
      stir: [st.x, st.y, st.vx * dt, st.vy * dt],
      stirAmt: st.amt,
      sceneUniforms,
      uniforms: {
        uTime: this.time,
        uZoom: v.zoom,
        uPan: [v.panX, v.panY],
        uRot: v.rot,
        uTilt: [v.tiltX, v.tiltY],
        uMorph: v.morph,
        uIntensity: clamp(v.intensity + this.camera.jaw * 0.7 + this.hype * 0.5, 0, 1.5),
        uHue: v.hue,
        uEnergy: energy,
        uBass: a.bass,
        uMid: a.mid,
        uHigh: a.high,
        uLevel: a.level,
        uBeat: beat,
        uPalA: pal.a,
        uPalB: pal.b,
        uPalC: pal.c,
        uPalD: pal.d,
        uShape: [v.shapeX, v.shapeY, v.shapeZ, v.shapeW],
        uStir: [st.x, st.y, st.vx, st.vy],
        uStirAmt: st.amt,
        uFlow: this.settings.flow,
        uFlyDist: this.flyDist,
        uFly: this.flySm,
        uSpeed: Math.min(this.speedSm, 3),
      },
    });
    if (this.debug.enabled) {
      const size = this.renderer.sceneSize;
      this.debug.update(dt, {
        fps: 1000 / this.frameMs,
        frameMs: this.frameMs,
        scale: this.renderer.scale,
        sceneW: size.w,
        sceneH: size.h,
        canvasW: this.canvas.width,
        canvasH: this.canvas.height,
        hdr: this.renderer.isHDR,
        sceneName: SCENES[this.scene].name,
        sceneMix: this.sceneMix,
        paletteName: this.palettes[this.paletteIndex].name,
        time: this.time,
        energy,
        audio: a,
        sinceSceneChange: sinceChange,
        autoScenes: this.settings.autoScenes,
      });
    }
  }

  private toggleDebug() {
    this.debug.toggle();
    try {
      localStorage.setItem('fractal.debug', this.debug.enabled ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    this.ui.toast(this.debug.enabled ? 'Debug mode on (D to hide)' : 'Debug mode off', false, 1400);
  }

  /** Lower the internal resolution when frames are slow; raise it when there's headroom. */
  private autoQuality(dt: number) {
    if (this.settings.quality !== 'auto') return;
    this.qualityTimer += dt;
    if (this.frameMs < 18) this.fastFor += dt;
    else this.fastFor = 0;
    if (this.qualityTimer < 0.5) return;
    this.qualityTimer = 0;
    const r = this.renderer;
    let next = r.scale;
    if (this.frameMs > 24) next = Math.max(0.28, r.scale * 0.88);
    else if (this.fastFor > 2.5 && r.scale < 1) {
      next = Math.min(1, r.scale * 1.08);
      this.fastFor = 0;
    }
    if (Math.abs(next - r.scale) > 0.01) {
      r.scale = next;
      r.resize();
    }
  }
}

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

function boot() {
  try {
    const app = new App();
    void app;
  } catch (e) {
    const el = document.getElementById('app')!;
    el.innerHTML = `<div class="loading" style="text-transform:none;letter-spacing:0">${(e as Error).message}</div>`;
    console.error(e);
  }
}

boot();
