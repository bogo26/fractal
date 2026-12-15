// User settings, persisted in localStorage.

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
}

const KEY = 'fractal.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  speed: 1,
  reactivity: 1,
  trails: 0.45,
  bloom: 0.7,
  autoScenes: true,
  artPalette: true,
  quality: 'auto',
  hands: true,
  face: true,
  body: true,
  showCamera: true,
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
