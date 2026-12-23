// User settings, persisted in localStorage.
import { IS_PHONE } from './device';

export interface ActionsBox {
  /** Share of the free width to its left: 0 = left edge, 1 = right edge. */
  x: number;
  /** Top edge as a share of the window height. */
  y: number;
  /** Pixels. 0 = the usual width. */
  w: number;
  /** Pixels. 0 = as tall as its contents. */
  h: number;
}

export interface Settings {
  speed: number;
  reactivity: number;
  trails: number;
  bloom: number;
  autoScenes: boolean;
  artPalette: boolean;
  quality: 'auto' | 'low' | 'medium' | 'high';
  hands: boolean;
  face: boolean;
  body: boolean;
  showCamera: boolean;
  /** Enlarged camera preview that stays on screen when the interface fades. */
  largeCamera: boolean;
  /** Width of the large camera view as a share of the window, set by dragging. 0 = automatic. */
  cameraWidth: number;
  /** On-screen list of everything you can do. */
  showActions: boolean;
  /** Where you put the actions list and how big you made it. null = its usual corner. */
  actionsBox: ActionsBox | null;
  /** 0..1 */
  audioSmoothing: number;
  /** 0..1 */
  cameraSmoothing: number;
  /** Multiplier for how far hand gestures move the view. */
  gestureSpeed: number;
  /** 0..1 liquid flow: trail drift, ripples and momentum. */
  flow: number;
  /** 0..1 colour richness (saturation boost). */
  vivid: number;
}

const KEY = 'fractal.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  speed: 1,
  reactivity: 1,
  trails: 0.6,
  bloom: 0.7,
  autoScenes: true,
  artPalette: true,
  quality: 'auto',
  hands: true,
  face: true,
  // Pose tracking is the heaviest model; phones skip it unless turned on.
  body: !IS_PHONE,
  showCamera: true,
  largeCamera: false,
  cameraWidth: 0,
  // Phones have little room, so the list starts hidden there.
  showActions: !IS_PHONE,
  actionsBox: null,
  // A little smoother than the original fixed values.
  audioSmoothing: 0.55,
  cameraSmoothing: 0.6,
  gestureSpeed: 1,
  flow: 0.55,
  vivid: 0.5,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    /* ignore corrupt settings */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
