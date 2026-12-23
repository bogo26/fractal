import { BUILD } from '../device';
import { icons } from './icons';
import { DEFAULT_SETTINGS, type ActionsBox, type Settings } from '../settings';
import { FINGER_COLORS, type RigValues } from '../input/handrig';
import type { NowPlaying } from '../input/spotify';
import type { AudioSourceKind } from '../input/audio';

export interface UIHandlers {
  selectScene: (i: number) => void;
  nextPalette: () => void;
  audio: (kind: AudioSourceKind | 'off', file?: File) => void;
  toggleCamera: () => void;
  toggleLargeCamera: () => void;
  /** `width` is a share of the window width; `done` when the drag ends. */
  resizeCamera: (width: number, done: boolean) => void;
  toggleAuto: () => void;
  toggleFly: () => void;
  settingsChanged: (s: Settings) => void;
  /** Store the settings without re-applying them. */
  saveSettings: () => void;
  spotifyConnect: (clientId: string) => void;
  spotifyLogout: () => void;
  spotifyPlayPause: () => void;
  spotifyNext: () => void;
  spotifyPrev: () => void;
  fullscreen: () => void;
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html) el.innerHTML = html;
  return el;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Smallest size the actions list can be dragged to. */
const ACTIONS_MIN_W = 150;
const ACTIONS_MIN_H = 100;

export class UI {
  root: HTMLElement;
  hud: HTMLElement;
  camCanvas: HTMLCanvasElement;
  cameraOn = false;
  private camStatus: HTMLElement;
  private camBox: HTMLElement;
  private camSizeBtn: HTMLButtonElement;
  private sceneName: HTMLElement;
  private sceneSub: HTMLElement;
  private sceneBtns: HTMLButtonElement[] = [];
  private audioBtns: Record<AudioSourceKind, HTMLButtonElement>;
  private camBtn: HTMLButtonElement;
  private autoBtn: HTMLButtonElement;
  private flyBtn: HTMLButtonElement;
  private actions!: HTMLElement;
  private actionsBody!: HTMLElement;
  private actionGesture = '';
  private handBars: { key: keyof RigValues; bar: HTMLElement; row: HTMLElement; second: boolean }[] = [];
  private spotifyBtn: HTMLButtonElement;
  private meterBar: HTMLElement;
  private panel: HTMLElement;
  private dock: HTMLElement;
  private toasts: HTMLElement;
  private np: HTMLElement;
  private npImg: HTMLImageElement;
  private npTitle: HTMLElement;
  private npArtist: HTMLElement;
  private npPlay: HTMLButtonElement;
  private helpModal: HTMLElement;
  private spotifyModal: HTMLElement;
  private welcomeModal: HTMLElement;
  private idleTimer = 0;
  private hidden = false;

  constructor(
    container: HTMLElement,
    sceneNames: string[],
    private settings: Settings,
    private handlers: UIHandlers,
    spotifyInfo: { clientId: string; redirectUri: string; loggedIn: boolean },
    private device: { canShareTab: boolean; phone: boolean },
  ) {
    this.root = container;
    this.hud = h('div', 'hud');
    container.append(this.hud);

    // Top-left: brand + now playing.
    const tl = h('div', 'top-left');
    tl.append(h('div', 'brand', 'Fractal'));
    this.np = h('div', 'now-playing glass');
    this.npImg = h('img');
    this.npImg.alt = '';
    const npText = h('div', 'np-text');
    this.npTitle = h('div', 'np-title');
    this.npArtist = h('div', 'np-artist');
    npText.append(this.npTitle, this.npArtist);
    const npc = h('div', 'np-controls');
    const prev = h('button', '', icons.prev);
    this.npPlay = h('button', '', icons.pause);
    const next = h('button', '', icons.next);
    prev.title = 'Previous';
    next.title = 'Next';
    prev.onclick = () => handlers.spotifyPrev();
    this.npPlay.onclick = () => handlers.spotifyPlayPause();
    next.onclick = () => handlers.spotifyNext();
    npc.append(prev, this.npPlay, next);
    this.np.append(this.npImg, npText, npc);
    tl.append(this.np);
    this.hud.append(tl);

    // Top-right: scene title.
    const st = h('div', 'scene-title');
    this.sceneName = h('div', 'name');
    this.sceneSub = h('div', 'sub');
    st.append(this.sceneName, this.sceneSub);
    this.hud.append(st);

    // Bottom dock.
    const dock = (this.dock = h('div', 'dock glass'));
    sceneNames.forEach((name, i) => {
      const b = h('button', 'btn scene-chip', `<span class="num">${i + 1}</span><span class="label">${name}</span>`);
      b.title = `${name} (${'1234567890-='[i] ?? ''})`;
      // On phones only the current scene shows; tapping it moves to the next one.
      b.onclick = () => handlers.selectScene(this.device.phone && b.classList.contains('active') ? (i + 1) % sceneNames.length : i);
      this.sceneBtns.push(b);
      dock.append(b);
    });
    dock.append(h('div', 'sep'));
    this.flyBtn = h('button', 'btn fly-btn', `${icons.infinity}<span>Fly</span>`);
    this.flyBtn.title = 'Fly mode: endless zoom (Z, or hold a thumbs up)';
    this.flyBtn.onclick = () => handlers.toggleFly();
    dock.append(this.flyBtn);
    const pal = h('button', 'btn icon', icons.palette);
    pal.title = 'Next palette (P)';
    pal.onclick = () => handlers.nextPalette();
    this.autoBtn = h('button', 'btn icon', icons.auto);
    this.autoBtn.title = 'Auto-change scenes (A)';
    this.autoBtn.onclick = () => handlers.toggleAuto();
    dock.append(pal, this.autoBtn, h('div', 'sep'));

    const fileInput = h('input');
    fileInput.type = 'file';
    fileInput.accept = 'audio/*';
    fileInput.style.display = 'none';
    fileInput.onchange = () => {
      const f = fileInput.files?.[0];
      if (f) handlers.audio('file', f);
      fileInput.value = '';
    };
    const mkAudio = (kind: AudioSourceKind, icon: string, label: string, title: string) => {
      const b = h('button', 'btn', `${icon}<span class="label">${label}</span>`);
      b.title = title;
      b.onclick = () => {
        if (b.classList.contains('active')) handlers.audio('off');
        else if (kind === 'file') fileInput.click();
        else handlers.audio(kind);
      };
      return b;
    };
    this.audioBtns = {
      tab: mkAudio('tab', icons.tab, 'Tab audio', 'Listen to another tab, e.g. Spotify (Chrome / Edge)'),
      mic: mkAudio('mic', icons.mic, 'Mic', 'Listen through the microphone'),
      file: mkAudio('file', icons.file, 'File', 'Play an audio file'),
    };
    const meter = h('div', 'meter');
    this.meterBar = h('i');
    meter.append(this.meterBar);
    if (!device.canShareTab) this.audioBtns.tab.style.display = 'none';
    dock.append(this.audioBtns.tab, this.audioBtns.mic, this.audioBtns.file, meter, fileInput, h('div', 'sep'));

    this.camBtn = h('button', 'btn', `${icons.camera}<span class="label">Camera</span>`);
    this.camBtn.title = 'Camera control (C)';
    this.camBtn.onclick = () => handlers.toggleCamera();
    this.spotifyBtn = h('button', 'btn icon', icons.spotify);
    this.spotifyBtn.title = 'Spotify';
    this.spotifyBtn.onclick = () => this.openModal(this.spotifyModal);
    dock.append(this.camBtn, this.spotifyBtn, h('div', 'sep'));

    const gear = h('button', 'btn icon', icons.settings);
    gear.title = 'Settings';
    gear.onclick = () => this.panel.classList.toggle('show');
    const help = h('button', 'btn icon', icons.help);
    help.title = 'Help (?)';
    help.onclick = () => this.openModal(this.helpModal);
    dock.append(gear, help);
    this.hud.append(dock);

    // Fullscreen: its own button in the top-right corner, so it's never pushed off a narrow dock.
    const fs = h('button', 'fs-btn glass', icons.fullscreen);
    fs.title = 'Fullscreen (F)';
    fs.setAttribute('aria-label', 'Toggle fullscreen');
    fs.onclick = () => handlers.fullscreen();
    const syncFs = () => {
      const on = !!document.fullscreenElement;
      fs.innerHTML = on ? icons.exitFullscreen : icons.fullscreen;
      fs.title = on ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
    };
    document.addEventListener('fullscreenchange', syncFs);
    this.hud.append(fs);

    // Settings panel.
    this.panel = h('div', 'panel glass');
    this.buildPanel();
    this.hud.append(this.panel);

    // Camera preview. It sits beside the HUD, not in it, so the large view can stay when the HUD fades.
    this.camBox = h('div', 'cam glass');
    this.camCanvas = h('canvas');
    this.camCanvas.width = 320;
    this.camCanvas.height = 240;
    this.camStatus = h('div', 'status');
    this.camSizeBtn = h('button', 'cam-size');
    this.bindCameraResize();
    this.camBox.append(this.camCanvas, this.camStatus, this.camSizeBtn);
    container.insertBefore(this.camBox, this.hud);

    this.actions = this.buildActions();
    this.hud.append(this.actions);
    this.bindActionsBox();

    this.toasts = h('div', 'toasts');
    this.hud.append(this.toasts);

    this.helpModal = this.buildHelp();
    this.spotifyModal = this.buildSpotify(spotifyInfo);
    this.welcomeModal = h('div');
    container.append(this.helpModal, this.spotifyModal);

    // Auto-hide the HUD when the mouse rests.
    const wake = () => this.poke();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    this.poke();
  }

  private buildPanel() {
    const s = this.settings;
    const p = this.panel;
    p.append(h('h3', '', 'Visuals'));
    const slider = (key: 'speed' | 'reactivity' | 'trails' | 'bloom' | 'audioSmoothing' | 'cameraSmoothing' | 'gestureSpeed' | 'flow' | 'vivid', label: string, min: number, max: number, step: number, fmt: (v: number) => string) => {
      const row = h('div', 'row');
      const lab = h('label', '', `<span class="lname">${label}</span><span>${fmt(s[key])}</span>`);
      const reset = h('button', 'reset', icons.reset);
      reset.title = 'Reset to default';
      reset.setAttribute('aria-label', `Reset ${label} to default`);
      lab.firstElementChild!.append(reset);
      const inp = h('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(s[key]);
      const sync = () => {
        (lab.lastChild as HTMLElement).textContent = fmt(s[key]);
        reset.classList.toggle('show', Math.abs(s[key] - DEFAULT_SETTINGS[key]) > step / 2);
      };
      inp.oninput = () => {
        s[key] = Number(inp.value);
        sync();
        this.handlers.settingsChanged(s);
      };
      reset.onclick = (e) => {
        e.preventDefault();
        s[key] = DEFAULT_SETTINGS[key];
        inp.value = String(s[key]);
        sync();
        this.handlers.settingsChanged(s);
      };
      sync();
      row.append(lab, inp);
      p.append(row);
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    slider('speed', 'Speed', 0.1, 2.5, 0.05, (v) => `${v.toFixed(2)}×`);
    slider('reactivity', 'Music reactivity', 0, 2, 0.05, pct);
    const smoothLabel = (v: number) => (v < 0.2 ? 'Snappy' : v < 0.45 ? 'Light' : v < 0.7 ? 'Smooth' : v < 0.9 ? 'Silky' : 'Floaty');
    slider('audioSmoothing', 'Sound smoothing', 0, 1, 0.01, smoothLabel);
    slider('trails', 'Trails', 0, 0.95, 0.01, pct);
    slider('bloom', 'Glow', 0, 1.6, 0.05, pct);
    slider('flow', 'Liquid flow', 0, 1, 0.01, pct);
    slider('vivid', 'Colour richness', 0, 1, 0.01, pct);

    const qrow = h('div', 'row');
    qrow.append(h('label', '', '<span>Quality</span><span></span>'));
    const qbtns = h('div');
    qbtns.style.display = 'flex';
    qbtns.style.gap = '4px';
    (['auto', 'low', 'medium', 'high'] as const).forEach((q) => {
      const b = h('button', 'btn' + (s.quality === q ? ' active' : ''), q[0].toUpperCase() + q.slice(1));
      b.style.flex = '1';
      b.style.justifyContent = 'center';
      b.style.height = '30px';
      b.onclick = () => {
        s.quality = q;
        qbtns.querySelectorAll('.btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        this.handlers.settingsChanged(s);
      };
      qbtns.append(b);
    });
    qrow.append(qbtns);
    p.append(qrow);

    const toggle = (key: 'autoScenes' | 'artPalette' | 'hands' | 'face' | 'body' | 'showCamera' | 'largeCamera' | 'showActions', label: string) => {
      const l = h('label', 'toggle', `<span>${label}</span>`);
      const inp = h('input');
      inp.type = 'checkbox';
      inp.checked = s[key];
      inp.dataset.key = key;
      inp.onchange = () => {
        s[key] = inp.checked;
        // Asking for the large view means you want to see it.
        if (key === 'largeCamera' && s.largeCamera) s.showCamera = true;
        this.handlers.settingsChanged(s);
        if (key === 'autoScenes') this.setAuto(s.autoScenes);
        if (key === 'showActions') this.setActionsVisible(s.showActions);
      };
      l.append(inp, h('span', 'sw'));
      p.append(l);
    };
    toggle('autoScenes', 'Auto-change scenes');
    toggle('artPalette', 'Colours from album art');
    toggle('showActions', 'Show actions list');
    p.append(h('h3', '', 'Camera tracking'));
    slider('cameraSmoothing', 'Camera smoothing', 0, 1, 0.01, smoothLabel);
    slider('gestureSpeed', 'Gesture speed', 0.3, 2.5, 0.05, (v) => v.toFixed(2) + '×');
    toggle('hands', 'Hands & fingers');
    toggle('face', 'Face & head');
    toggle('body', 'Body movement');
    toggle('showCamera', 'Show camera preview');
    toggle('largeCamera', 'Large camera view (stays on screen)');

    // Reset everything. Asks for a second tap so a stray tap can't wipe your setup.
    const resetAll = h('button', 'btn reset-all', `${icons.reset}<span>Reset all to defaults</span>`);
    let armed = 0;
    resetAll.onclick = () => {
      if (!armed) {
        resetAll.classList.add('armed');
        resetAll.lastElementChild!.textContent = 'Tap again to reset everything';
        armed = window.setTimeout(() => {
          armed = 0;
          resetAll.classList.remove('armed');
          resetAll.lastElementChild!.textContent = 'Reset all to defaults';
        }, 3000);
        return;
      }
      clearTimeout(armed);
      armed = 0;
      Object.assign(s, DEFAULT_SETTINGS);
      this.handlers.settingsChanged(s);
      this.setAuto(s.autoScenes);
      const scroll = p.scrollTop;
      p.replaceChildren();
      this.buildPanel();
      p.scrollTop = scroll;
      this.toast('Settings reset to defaults', false, 1600);
    };
    p.append(resetAll, h('div', 'build', `Version ${BUILD}`));
  }

  private modalShell(cls = '') {
    const wrap = h('div', 'modal-wrap');
    const m = h('div', 'modal glass ' + cls);
    wrap.append(m);
    wrap.addEventListener('pointerdown', (e) => {
      if (e.target === wrap && cls !== 'welcome') this.closeModal(wrap);
    });
    const close = h('button', 'btn icon close', icons.close);
    close.onclick = () => this.closeModal(wrap);
    if (cls !== 'welcome') m.append(close);
    return { wrap, m };
  }

  private buildHelp() {
    const { wrap, m } = this.modalShell();
    m.insertAdjacentHTML(
      'beforeend',
      `<h2>How to play</h2>
      <p>Play music in another tab and press <b>Tab audio</b>, then turn on the <b>Camera</b> and move.</p>
      <h4>Hands</h4>
      <div class="help-grid">
        <span class="g">Point a finger</span><span>Fly that way (further from centre = faster)</span>
        <span class="g">Open palm</span><span>Sculpt: move it around, fan or close your fingers, bend them into a claw, and the fractal reshapes</span>
        <span class="g">Palm push / pull</span><span>Zoom in and out; twist it to rotate</span>
        <span class="g">Move any hand</span><span>Stirs the picture like paint</span>
        <span class="g">Pinch + move</span><span>Grab and drag the fractal</span>
        <span class="g">Three fingers</span><span>Left/right morphs the shape, up/down shifts colour</span>
        <span class="g">Two hands</span><span>Spread to zoom, tilt like a steering wheel to rotate</span>
        <span class="g">Hold a peace sign</span><span>Next palette</span>
        <span class="g">Hold a thumbs up</span><span>Fly mode on / off: an endless dive</span>
      </div>
      <h4>Living Tunnel (scene 12): every finger counts</h4>
      <p>No poses here, and your face is ignored. Each finger and each hand movement drives its own part of the fractal, all at once.</p>
      <div class="help-grid">
        <span class="g">First hand, fingers</span><span>Each finger folds one layer: thumb the biggest shapes, pinky the finest detail</span>
        <span class="g">First hand, fan</span><span>Number of walls</span>
        <span class="g">First hand, move / tilt</span><span>Curves the tunnel / winds it up</span>
        <span class="g">First hand, push / pull</span><span>Tunnel width</span>
        <span class="g">Second hand, fingers</span><span>Thumb stretch, index thickness, middle roundness, ring ripples, pinky colour</span>
        <span class="g">Second hand, height</span><span>Flight speed</span>
        <span class="g">Both hands</span><span>Pull apart to open the tunnel, tilt like a wheel to wind it up</span>
      </div>
      <h4>Face & body</h4>
      <div class="help-grid">
        <span class="g">Turn / nod head</span><span>Tilt and orbit the view</span>
        <span class="g">Open mouth</span><span>Boost the glow</span>
        <span class="g">Move / dance</span><span>Adds energy and speed</span>
        <span class="g">Both hands up</span><span>Hype burst</span>
      </div>
      <h4>Touch</h4>
      <div class="help-grid">
        <span class="g">Drag</span><span>Pan</span>
        <span class="g">Pinch / twist</span><span>Zoom and rotate</span>
        <span class="g">Actions list</span><span>Drag its title to move it, its sides or lower corners to resize it (turn it on in Settings)</span>
        <span class="g">Double tap</span><span>Fullscreen (where the browser allows it)</span>
      </div>
      <h4>Keyboard & mouse</h4>
      <div class="help-grid">
        <span><kbd>1</kbd>–<kbd>0</kbd> <kbd>-</kbd> <kbd>=</kbd> <kbd>←</kbd><kbd>→</kbd></span><span>Pick / cycle fractals</span>
        <span><kbd>Z</kbd></span><span>Fly mode: endless zoom (steer to look around)</span>
        <span><kbd>P</kbd></span><span>Next palette</span>
        <span><kbd>Drag</kbd> <kbd>Wheel</kbd> <kbd>↑</kbd><kbd>↓</kbd></span><span>Pan and zoom (flick to glide)</span>
        <span><kbd>Shift</kbd>+<kbd>Drag</kbd> / <kbd>Wheel</kbd></span><span>Sculpt the shape / spread it</span>
        <span><kbd>Q</kbd> <kbd>E</kbd></span><span>Rotate</span>
        <span><kbd>[</kbd> <kbd>]</kbd></span><span>Morph</span>
        <span><kbd>T</kbd></span><span>Tap a beat</span>
        <span><kbd>A</kbd></span><span>Auto-change scenes</span>
        <span><kbd>C</kbd></span><span>Camera on/off</span>
        <span><kbd>V</kbd></span><span>Large camera view, always on screen (drag its corner button to resize)</span>
        <span><kbd>R</kbd></span><span>Reset view</span>
        <span><kbd>Drag</kbd> the actions list</span><span>By its title to move it, by its sides or lower corners to resize it</span>
        <span><kbd>H</kbd></span><span>Hide the interface</span>
        <span><kbd>D</kbd> <kbd>\`</kbd></span><span>Debug mode (also <code>?debug</code> in the URL)</span>
        <span><kbd>F</kbd></span><span>Fullscreen</span>
      </div>
      <p>Tab audio works in Chrome and Edge on a computer: pick the tab that is playing and leave <b>Share tab audio</b> on. Phones can't share tab audio, so use the mic (play music out loud) or a file. Camera tracking runs on your device; no video leaves the browser.</p>`,
    );
    return wrap;
  }

  private buildSpotify(info: { clientId: string; redirectUri: string; loggedIn: boolean }) {
    const { wrap, m } = this.modalShell();
    m.insertAdjacentHTML(
      'beforeend',
      `<h2>Spotify</h2>
      <p>The visuals hear Spotify through <b>Tab audio</b>: open <a href="https://open.spotify.com" target="_blank" rel="noopener">the Spotify web player</a> in another tab, press Tab audio, and pick that tab.</p>
      <p>Signing in adds the track and artwork here, play / skip buttons, and colours taken from the album art. Spotify needs your own free developer app for that (Premium account required):</p>
      <p>1. Create an app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a>, ticking <b>Web API</b>.<br/>
      2. Add this Redirect URI: <code class="redir"></code><br/>
      3. Paste the app's Client ID below.</p>`,
    );
    (m.querySelector('.redir') as HTMLElement).textContent = info.redirectUri;
    const inp = h('input');
    inp.type = 'text';
    inp.placeholder = 'Client ID';
    inp.value = info.clientId;
    inp.spellcheck = false;
    const row = h('div', 'cta-row');
    const connect = h('button', 'cta primary', `<strong>${info.loggedIn ? 'Reconnect' : 'Sign in with Spotify'}</strong><span>Opens Spotify's sign-in page</span>`);
    connect.onclick = () => this.handlers.spotifyConnect(inp.value.trim());
    row.append(connect);
    if (info.loggedIn) {
      const out = h('button', 'cta', '<strong>Sign out</strong><span>Forget the Spotify session</span>');
      out.onclick = () => {
        this.handlers.spotifyLogout();
        this.closeModal(wrap);
      };
      row.append(out);
    }
    m.append(inp, row);
    return wrap;
  }

  showWelcome(onChoice: (choice: 'tab' | 'mic' | 'none', camera: boolean) => void) {
    const { wrap, m } = this.modalShell('welcome');
    m.insertAdjacentHTML(
      'beforeend',
      `<h1>Fractal</h1>
      <p>Endless fractals that dance to your music and follow your hands, face and body.</p>`,
    );
    const row = h('div', 'cta-row');
    const tab = h('button', 'cta primary', '<strong>Listen to a tab</strong><span>Spotify, YouTube, SoundCloud… (Chrome / Edge)</span>');
    const mic = h(
      'button',
      'cta' + (this.device.canShareTab ? '' : ' primary'),
      this.device.canShareTab
        ? '<strong>Use the microphone</strong><span>Music in the room</span>'
        : '<strong>Use the microphone</strong><span>Play music out loud, or from another device</span>',
    );
    const none = h('button', 'cta', '<strong>Just look</strong><span>Pick a source later</span>');
    if (this.device.canShareTab) row.append(tab);
    row.append(mic, none);
    const camToggle = h('label', 'toggle', '<span>Control with my camera</span>');
    const camInp = h('input');
    camInp.type = 'checkbox';
    camInp.checked = true;
    camToggle.append(camInp, h('span', 'sw'));
    m.append(row, camToggle);
    const done = (c: 'tab' | 'mic' | 'none') => {
      this.closeModal(wrap);
      wrap.remove();
      onChoice(c, camInp.checked);
    };
    tab.onclick = () => done('tab');
    mic.onclick = () => done('mic');
    none.onclick = () => done('none');
    this.welcomeModal = wrap;
    this.root.append(wrap);
    this.openModal(wrap);
  }

  private openModal(m: HTMLElement) {
    m.classList.add('show');
  }

  private closeModal(m: HTMLElement) {
    m.classList.remove('show');
  }

  closeAllModals() {
    [this.helpModal, this.spotifyModal].forEach((m) => this.closeModal(m));
    this.panel.classList.remove('show');
  }

  toggleHelp() {
    this.helpModal.classList.toggle('show');
  }

  get modalOpen() {
    return [this.helpModal, this.spotifyModal, this.welcomeModal].some((m) => m.classList.contains('show'));
  }

  toggleHidden() {
    this.hidden = !this.hidden;
    this.hud.style.display = this.hidden ? 'none' : '';
    this.camBox.style.display = this.hidden ? 'none' : '';
  }

  private poke() {
    this.hud.classList.remove('idle');
    document.body.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (this.panel.classList.contains('show') || this.modalOpen) return;
      this.hud.classList.add('idle');
      document.body.classList.add('idle');
    }, 3500);
  }

  setScene(index: number, name: string, sub: string) {
    this.sceneBtns.forEach((b, i) => b.classList.toggle('active', i === index));
    this.sceneName.textContent = name;
    this.sceneSub.textContent = sub;
  }

  setSceneSub(sub: string) {
    this.sceneSub.textContent = sub;
  }

  setAudio(kind: AudioSourceKind | null) {
    (Object.keys(this.audioBtns) as AudioSourceKind[]).forEach((k) => this.audioBtns[k].classList.toggle('active', k === kind));
  }

  setMeter(level: number) {
    this.meterBar.style.height = `${Math.round(Math.min(1, level) * 100)}%`;
  }

  /** Camera on or starting up. */
  setCamera(on: boolean) {
    this.cameraOn = on;
    this.camBtn.classList.toggle('active', on);
    this.camBox.classList.toggle('show', on && this.settings.showCamera);
  }

  /** Tap the corner button to switch size, or drag it to resize. */
  private bindCameraResize() {
    const b = this.camSizeBtn;
    let start: { id: number; x: number; y: number; w: number } | null = null;
    let dragged = false;
    b.addEventListener('pointerdown', (e) => {
      if (start || e.button !== 0) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, w: this.camCanvas.clientWidth };
      dragged = false;
      b.setPointerCapture(e.pointerId);
    });
    b.addEventListener('pointermove', (e) => {
      if (e.pointerId !== start?.id) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!dragged && Math.hypot(dx, dy) < 8) return;
      dragged = true;
      // The box is pinned at its bottom-left, so its corner slides along the picture's diagonal.
      const aspect = this.camCanvas.width / this.camCanvas.height;
      const wanted = start.w + (aspect * (dx * aspect - dy)) / (aspect * aspect + 1);
      this.handlers.resizeCamera(Math.min(1, Math.max(110, wanted) / window.innerWidth), false);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== start?.id) return;
      start = null;
      if (!dragged) return;
      // Store the size actually shown, which the window may have limited.
      this.handlers.resizeCamera(this.camCanvas.clientWidth / window.innerWidth, true);
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.onclick = (e) => {
      // A drag also ends in a click; keyboard clicks (detail 0) are always a tap.
      if (dragged && e.detail !== 0) return;
      this.handlers.toggleLargeCamera();
    };
  }

  setCameraView(showPreview: boolean, large: boolean) {
    this.camBox.classList.toggle('show', this.cameraOn && showPreview);
    this.camBox.classList.toggle('large', large);
    const width = this.settings.cameraWidth;
    this.camBox.classList.toggle('sized', width > 0);
    this.camBox.style.setProperty('--cam-width', `${width * 100}vw`);
    this.camSizeBtn.innerHTML = large ? icons.shrink : icons.enlarge;
    this.camSizeBtn.title = large ? 'Small camera view (V). Drag to resize' : 'Large camera view, always on screen (V). Drag to resize';
    this.camSizeBtn.setAttribute('aria-label', 'Large camera view');
    this.camSizeBtn.setAttribute('aria-pressed', String(large));
    this.syncToggle('showCamera', showPreview);
    this.syncToggle('largeCamera', large);
  }

  setCameraStatus(text: string) {
    this.camStatus.textContent = text;
  }

  /**
   * The actions list: what you can do right now. Hand gestures show while the camera
   * is on; the touch or keyboard list depends on the device.
   */
  private buildActions(): HTMLElement {
    const el = h('div', 'actions glass');
    const row = (g: string, what: string, gesture = '') =>
      `<div class="act"${gesture ? ` data-g="${gesture}"` : ''}><span class="k">${g}</span><span>${what}</span></div>`;
    const hands =
      `<div class="act-sec cam-only poses"><h4>Hands</h4>` +
      row('Open palm', 'Sculpt: move, fan, claw', 'open') +
      row('Palm push / pull', 'Zoom in / out', 'open') +
      row('Palm twist', 'Rotate', 'open') +
      row('Point', 'Fly that way', 'point') +
      row('Pinch + move', 'Drag', 'pinch') +
      row('Three fingers', 'Shape + colour', 'three') +
      row('Two hands', 'Zoom + rotate', 'two') +
      row('Hold peace', 'Next palette', 'peace') +
      row('Hold thumbs up', 'Fly mode', 'thumbs') +
      `</div><div class="act-sec cam-only poses"><h4>Face & body</h4>` +
      row('Turn head', 'Tilt the view') +
      row('Open mouth', 'Glow') +
      row('Dance', 'Energy') +
      row('Hands above head', 'Hype burst') +
      `</div>`;
    const touch =
      `<div class="act-sec keys"><h4>Touch</h4>` +
      row('Drag', 'Pan (flick to glide)') +
      row('Pinch / twist', 'Zoom / rotate') +
      row('Tap scene number', 'Next scene') +
      row('∞ Fly', 'Endless zoom') +
      `</div>`;
    const keys =
      `<div class="act-sec keys"><h4>Keys & mouse</h4>` +
      row('Drag / wheel', 'Pan / zoom') +
      row('Shift + drag', 'Sculpt') +
      row('Shift + wheel', 'Spread') +
      row('Z', 'Fly mode (endless)') +
      row('1–0  ← →', 'Scenes') +
      row('P', 'Palette') +
      row('Q E', 'Rotate') +
      row('[ ]', 'Morph') +
      row('C', 'Camera') +
      row('V', 'Large camera view') +
      row('R', 'Reset view') +
      row('H', 'Hide all') +
      row('?', 'Help') +
      `</div>`;
    // Finger-played scenes: one row per movement, with a live bar.
    const live = (key: keyof RigValues, k: string, what: string, second = false, color = '#fff') =>
      `<div class="act live" data-key="${key}"${second ? ' data-second' : ''} style="--c:${color}"><span class="k"><i class="tip"></i>${k}</span><span>${what}<i class="bar"><b></b></i></span></div>`;
    const names = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
    const sizes = ['Folds the biggest shapes', 'Folds the big shapes', 'Folds the medium shapes', 'Folds the small shapes', 'Folds the finest detail'];
    const fingers =
      `<div class="act-sec cam-only fingers"><h4>First hand: shape</h4>` +
      names.map((n, i) => live(`fold${i}` as 'fold0', n, sizes[i], false, FINGER_COLORS[i])).join('') +
      live('sides', 'Fan fingers', 'Number of walls') +
      live('bendX', 'Move', 'Curves the tunnel') +
      live('width', 'Push / pull', 'Tunnel width') +
      live('twist', 'Tilt', 'Winds it up') +
      `</div><div class="act-sec cam-only fingers"><h4>Second hand: material</h4>` +
      live('length', 'Thumb', 'Stretch', true) +
      live('thick', 'Index', 'Wires to blocks', true) +
      live('round', 'Middle', 'Boxes to beads', true) +
      live('wave', 'Ring', 'Ripples', true) +
      live('hue', 'Pinky', 'Colour', true) +
      live('speed', 'Raise / lower', 'Flight speed', true) +
      `</div>`;
    el.innerHTML =
      `<div class="act-head" title="Drag to move">${icons.grip}<span>Actions</span>` +
      `<button class="act-reset" title="Back to its usual place and size" aria-label="Put the actions list back">${icons.reset}</button></div>` +
      `<div class="act-body"><div class="act-list">${hands + fingers + (this.device.phone ? touch : keys)}</div></div>` +
      ['w', 'e', 's', 'sw', 'se'].map((d) => `<i class="act-size ${d}" data-dir="${d}"></i>`).join('');
    el.querySelectorAll<HTMLElement>('.act.live').forEach((row) =>
      this.handBars.push({ key: row.dataset.key as keyof RigValues, bar: row.querySelector('b')!, row, second: 'second' in row.dataset }),
    );
    return el;
  }

  /** Drag the header to move the list; drag its sides, bottom or lower corners to resize it. */
  private bindActionsBox() {
    const el = this.actions;
    this.actionsBody = el.querySelector<HTMLElement>('.act-body')!;
    let start: { id: number; x: number; y: number; dir: string; left: number; top: number; w: number; h: number } | null = null;
    let dragged = false;

    const down = (e: PointerEvent) => {
      if (start || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      const grip = e.currentTarget as HTMLElement;
      const r = el.getBoundingClientRect();
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, dir: grip.dataset.dir ?? '', left: r.left, top: r.top, w: r.width, h: r.height };
      dragged = false;
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== start?.id) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!dragged && Math.hypot(dx, dy) < 4) return;
      dragged = true;
      el.classList.add('dragging');
      const { dir } = start;
      const area = this.actionsArea();
      const old = this.settings.actionsBox;
      const box: ActionsBox = { x: 0, y: 0, w: old?.w ?? 0, h: old?.h ?? 0 };
      let { left, top, w } = start;
      if (!dir) {
        left = clamp(left + dx, area.left, area.right - w);
        top = clamp(top + dy, area.top, area.bottom - start.h);
      } else if (dir.includes('e')) {
        box.w = w = clamp(w + dx, ACTIONS_MIN_W, area.right - left);
      } else if (dir.includes('w')) {
        const right = left + w;
        box.w = w = clamp(w - dx, ACTIONS_MIN_W, right - area.left);
        left = right - w;
      }
      box.x = clamp((left - area.left) / Math.max(1, area.right - area.left - w), 0, 1);
      box.y = top / window.innerHeight;
      if (dir.includes('s')) box.h = clamp(start.h + dy, ACTIONS_MIN_H, area.bottom - top);
      this.settings.actionsBox = box;
      this.placeActions();
      // Pulled past its last row: let it follow its contents, which change with the camera and scene.
      if (dir.includes('s') && this.actionsBody.scrollHeight <= this.actionsBody.clientHeight) box.h = 0;
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== start?.id) return;
      start = null;
      el.classList.remove('dragging');
      if (dragged) this.handlers.saveSettings();
    };
    el.querySelectorAll<HTMLElement>('.act-head, .act-size').forEach((grip) => {
      grip.addEventListener('pointerdown', down);
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
    el.querySelector<HTMLButtonElement>('.act-reset')!.onclick = () => {
      this.settings.actionsBox = null;
      this.placeActions();
      this.handlers.saveSettings();
    };
    this.actionsBody.addEventListener('scroll', () => this.markActionsOverflow(), { passive: true });
    window.addEventListener('resize', () => this.placeActions());
    // The rows change with the camera and scene, so keep the list inside the window as it grows.
    new ResizeObserver(() => this.placeActions()).observe(el.querySelector('.act-list')!);
  }

  /** Where the actions list may go: the window, minus notches and the dock. */
  private actionsArea() {
    const gap = 8;
    const inset = getComputedStyle(this.hud);
    return {
      left: gap + parseFloat(inset.paddingLeft),
      top: gap + parseFloat(inset.paddingTop),
      right: window.innerWidth - gap - parseFloat(inset.paddingRight),
      bottom: this.dock.offsetTop - gap,
    };
  }

  /** Put the actions list where the settings say, kept inside the window. */
  private placeActions() {
    const el = this.actions;
    const box = this.settings.actionsBox;
    el.classList.toggle('placed', !!box);
    el.classList.toggle('sized', !!box?.w);
    if (!box) {
      el.removeAttribute('style');
    } else if (el.offsetWidth) {
      const area = this.actionsArea();
      const room = area.bottom - area.top;
      if (box.w) el.style.setProperty('--w', `${clamp(box.w, ACTIONS_MIN_W, area.right - area.left)}px`);
      el.style.maxHeight = `${box.h ? Math.min(box.h, room) : room}px`;
      el.style.left = `${area.left + box.x * Math.max(0, area.right - area.left - el.offsetWidth)}px`;
      el.style.top = `${clamp(box.y * window.innerHeight, area.top, area.bottom - el.offsetHeight)}px`;
    }
    this.markActionsOverflow();
  }

  /** Fade the last rows while there is more to scroll to. */
  private markActionsOverflow() {
    const b = this.actionsBody;
    b.classList.toggle('more', b.scrollTop + b.clientHeight < b.scrollHeight - 2);
  }

  /** Swap the pose list for the finger list. */
  setHandScene(on: boolean) {
    this.actions.classList.toggle('hand-scene', on);
  }

  setHandValues(v: RigValues, hands: number) {
    if (!this.actions.classList.contains('show')) return;
    for (const { key, bar, row, second } of this.handBars) {
      const signed = key === 'bendX' || key === 'twist';
      const x = signed ? 0.5 + 0.5 * v[key] : v[key];
      bar.style.transform = `scaleX(${Math.min(1, Math.max(0, x)).toFixed(3)})`;
      row.classList.toggle('off', hands < (second ? 2 : 1));
    }
  }

  setActionsVisible(on: boolean) {
    this.actions.classList.toggle('show', on);
    this.placeActions();
  }

  /** Camera on: show the hand section and light up the gesture being made. */
  setActionsCamera(on: boolean, gesture: string) {
    this.actions.classList.toggle('cam-on', on);
    if (gesture === this.actionGesture) return;
    this.actionGesture = gesture;
    this.actions.querySelectorAll<HTMLElement>('.act[data-g]').forEach((r) => r.classList.toggle('on', r.dataset.g === gesture));
  }

  setFly(on: boolean) {
    this.flyBtn.classList.toggle('active', on);
  }

  setAuto(on: boolean) {
    this.autoBtn.classList.toggle('active', on);
    this.syncToggle('autoScenes', on);
  }

  /** Keep a settings switch in step when its value changes elsewhere. */
  private syncToggle(key: keyof Settings, on: boolean) {
    const inp = this.panel.querySelector<HTMLInputElement>(`input[data-key="${key}"]`);
    if (inp) inp.checked = on;
  }

  setSpotifyConnected(on: boolean) {
    this.spotifyBtn.classList.toggle('active', on);
  }

  setNowPlaying(np: NowPlaying | null) {
    this.np.classList.toggle('show', !!np);
    if (!np) return;
    if (np.artUrl && this.npImg.src !== np.artUrl) this.npImg.src = np.artUrl;
    this.npImg.style.display = np.artUrl ? '' : 'none';
    this.npTitle.textContent = np.title;
    this.npArtist.textContent = np.artist;
    this.npPlay.innerHTML = np.isPlaying ? icons.pause : icons.play;
  }

  toast(msg: string, error = false, ms = 3800) {
    const t = h('div', 'toast glass' + (error ? ' error' : ''));
    t.textContent = msg;
    this.toasts.append(t);
    setTimeout(() => {
      t.style.transition = 'opacity 0.4s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 400);
    }, ms);
  }
}
