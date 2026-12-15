// Spotify "now playing" + transport controls via the Web API (PKCE, no server).
//
// Spotify no longer lets new apps read track audio analysis, and its players never
// expose raw audio, so the visuals react to the sound through tab capture. This
// module adds the track title / artwork, play/pause/skip, and an artwork-based palette.

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';

const LS = {
  clientId: 'fractal.spotify.clientId',
  token: 'fractal.spotify.token',
  verifier: 'fractal.spotify.verifier',
};

interface TokenSet {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

export interface NowPlaying {
  title: string;
  artist: string;
  artUrl: string | null;
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
  trackId: string;
}

function redirectUri() {
  return location.origin + location.pathname;
}

function b64url(bytes: Uint8Array) {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class Spotify {
  nowPlaying: NowPlaying | null = null;
  onChange: ((np: NowPlaying | null) => void) | null = null;
  private pollTimer = 0;

  get clientId() {
    return localStorage.getItem(LS.clientId) ?? '';
  }

  set clientId(v: string) {
    localStorage.setItem(LS.clientId, v.trim());
  }

  get redirectUri() {
    return redirectUri();
  }

  get loggedIn() {
    return !!this.tokens;
  }

  private get tokens(): TokenSet | null {
    const raw = localStorage.getItem(LS.token);
    return raw ? (JSON.parse(raw) as TokenSet) : null;
  }

  private set tokens(t: TokenSet | null) {
    if (t) localStorage.setItem(LS.token, JSON.stringify(t));
    else localStorage.removeItem(LS.token);
  }

  async login() {
    if (!this.clientId) throw new Error('Add your Spotify Client ID first.');
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(64)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    sessionStorage.setItem(LS.verifier, verifier);
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: redirectUri(),
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
    });
    location.href = `${AUTH_URL}?${params}`;
  }

  logout() {
    this.tokens = null;
    this.stopPolling();
    this.nowPlaying = null;
    this.onChange?.(null);
  }

  /** Finish the OAuth redirect if the page was opened with ?code=… */
  async handleRedirect(): Promise<boolean> {
    const url = new URL(location.href);
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    if (!code && !error) return false;
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    url.searchParams.delete('error');
    history.replaceState(null, '', url.toString());
    if (error) throw new Error(`Spotify sign-in was cancelled (${error}).`);
    const verifier = sessionStorage.getItem(LS.verifier);
    if (!verifier) throw new Error('Spotify sign-in expired. Try again.');
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId,
        grant_type: 'authorization_code',
        code: code!,
        redirect_uri: redirectUri(),
        code_verifier: verifier,
      }),
    });
    if (!res.ok) throw new Error('Spotify sign-in failed: ' + (await res.text()));
    this.storeTokens(await res.json());
    return true;
  }

  private storeTokens(j: { access_token: string; refresh_token?: string; expires_in: number }) {
    this.tokens = {
      access_token: j.access_token,
      refresh_token: j.refresh_token ?? this.tokens?.refresh_token ?? '',
      expires_at: Date.now() + (j.expires_in - 60) * 1000,
    };
  }

  private async accessToken(): Promise<string | null> {
    const t = this.tokens;
    if (!t) return null;
    if (Date.now() < t.expires_at) return t.access_token;
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, grant_type: 'refresh_token', refresh_token: t.refresh_token }),
    });
    if (!res.ok) {
      this.logout();
      return null;
    }
    this.storeTokens(await res.json());
    return this.tokens!.access_token;
  }

  private async api(path: string, init: RequestInit = {}) {
    const token = await this.accessToken();
    if (!token) throw new Error('Not signed in to Spotify.');
    const res = await fetch(API + path, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
    if (res.status === 401) {
      this.logout();
      throw new Error('Spotify session expired. Sign in again.');
    }
    return res;
  }

  startPolling() {
    this.stopPolling();
    const tick = async () => {
      try {
        await this.refreshNowPlaying();
      } catch (e) {
        console.warn('[spotify]', e);
      }
      this.pollTimer = window.setTimeout(tick, 3000);
    };
    void tick();
  }

  stopPolling() {
    clearTimeout(this.pollTimer);
  }

  async refreshNowPlaying() {
    const res = await this.api('/me/player/currently-playing');
    let np: NowPlaying | null = null;
    if (res.status === 200) {
      const j = await res.json();
      const item = j.item;
      if (item) {
        np = {
          title: item.name,
          artist: (item.artists ?? []).map((a: { name: string }) => a.name).join(', '),
          artUrl: item.album?.images?.[0]?.url ?? null,
          isPlaying: !!j.is_playing,
          progressMs: j.progress_ms ?? 0,
          durationMs: item.duration_ms ?? 0,
          trackId: item.id ?? item.uri,
        };
      }
    }
    const changed = np?.trackId !== this.nowPlaying?.trackId || np?.isPlaying !== this.nowPlaying?.isPlaying;
    this.nowPlaying = np;
    if (changed) this.onChange?.(np);
  }

  async togglePlay() {
    const playing = this.nowPlaying?.isPlaying;
    await this.api(playing ? '/me/player/pause' : '/me/player/play', { method: 'PUT' });
    setTimeout(() => void this.refreshNowPlaying(), 300);
  }

  async next() {
    await this.api('/me/player/next', { method: 'POST' });
    setTimeout(() => void this.refreshNowPlaying(), 500);
  }

  async previous() {
    await this.api('/me/player/previous', { method: 'POST' });
    setTimeout(() => void this.refreshNowPlaying(), 500);
  }
}

/**
 * Pull three dominant colours from album art (cover images are served with CORS).
 * Returns colours in 0..1 RGB, sorted dark to bright.
 */
export async function extractColors(url: string): Promise<[number, number, number][]> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 32, 32);
  const data = g.getImageData(0, 0, 32, 32).data;
  // Coarse histogram over a 4x4x4 colour cube, weighted towards saturated colours.
  const buckets = new Map<number, { r: number; g: number; b: number; w: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, gg = data[i + 1] / 255, b = data[i + 2] / 255;
    const max = Math.max(r, gg, b), min = Math.min(r, gg, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const w = 0.2 + sat * sat + max * 0.2;
    const key = (Math.floor(r * 3.99) << 4) | (Math.floor(gg * 3.99) << 2) | Math.floor(b * 3.99);
    const e = buckets.get(key) ?? { r: 0, g: 0, b: 0, w: 0 };
    e.r += r * w; e.g += gg * w; e.b += b * w; e.w += w;
    buckets.set(key, e);
  }
  const top = [...buckets.values()].sort((x, y) => y.w - x.w).slice(0, 3);
  while (top.length < 3) top.push(top[0] ?? { r: 0.5, g: 0.5, b: 0.5, w: 1 });
  return top
    .map((e) => [e.r / e.w, e.g / e.w, e.b / e.w] as [number, number, number])
    .sort((x, y) => x[0] + x[1] + x[2] - (y[0] + y[1] + y[2]));
}
