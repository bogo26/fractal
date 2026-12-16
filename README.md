# Fractal

Endless fractals in the browser that dance to your music and follow your hands, face and body through the camera.

- **8 GPU fractal scenes**: Julia Bloom, Mandelbulb (3D), Kaleido Tunnel, Apollonian Cathedral, Neon Forest (a recursive tree over a lake), Burning Armada (the Burning Ship fractal on fire), Hyperbolic Escher (a {7,3} Poincaré-disk tiling gliding through hyperbolic space) and Mandelbox (3D), with smooth crossfades, trails, bloom and 7 colour palettes.
- **Music reactive**: listens to another browser tab (e.g. the Spotify web player), the microphone, or an audio file. Bass, mids, highs and beats drive zoom, shape, colour and glow; tempo is estimated live.
- **Camera control**: MediaPipe hand, face and pose tracking, entirely on your device.
- **Spotify extras** (optional): now playing, play / skip, and a palette taken from the album art.
- **Adjustable smoothing** (Settings): *Sound smoothing* sets how fast levels and beat flashes rise and fall; *Camera smoothing* filters hand, head, mouth and body tracking with a One Euro filter (steady when you hold still, responsive when you move fast).
- Auto quality, auto scene changes (timed and on drops), keyboard, mouse and touch controls.
- **Phones**: touch drag / pinch / twist, mic or file audio (mobile browsers can't share tab audio), lighter tracking by default, portrait-friendly framing.
- **Debug mode**: press `D` (or `` ` ``), or open with `?debug`. Shows FPS, render scale and buffers, audio bands / beat / BPM / spectrum, tracking state and gestures, live control values, plus sliders, freeze-time, fire beat/hype and "copy state".

## Run it

```bash
npm install
npm run dev
```

Open the printed URL in **Chrome or Edge** (tab-audio capture is Chromium-only). Camera access needs `localhost`, `127.0.0.1` or HTTPS.

`npm run build` writes a static site to `dist/`. Pushing to `main` deploys it to GitHub Pages via `.github/workflows/pages.yml` (enable Pages → Source: GitHub Actions in the repo settings).

## Playing

1. Start music in another tab, press **Tab audio**, pick that tab, and keep **Share tab audio** on.
2. Turn on **Camera** and move.

| Gesture | Does |
| --- | --- |
| Pinch + move | Drag the fractal |
| Two hands | Spread to zoom, tilt like a steering wheel to rotate |
| Open palm | Left/right morphs the shape, up/down shifts colour |
| Hold a fist | Next fractal |
| Hold a peace sign | Next palette |
| Turn / nod head | Tilt and orbit the view |
| Open mouth | Boost the glow |
| Move / dance | Adds energy and speed |
| Both hands above head | Hype burst |

Keyboard: `1`–`8` / `←` `→` scenes, `P` palette, drag / wheel / `↑` `↓` pan and zoom, `Q` `E` rotate, `[` `]` morph, `T` tap a beat, `A` auto scenes, `C` camera, `R` reset, `H` hide UI, `F` fullscreen, `D` debug, `?` help.

Touch: drag to pan, pinch to zoom, twist to rotate, tap the scene number to go to the next scene.

## Spotify (optional)

Spotify no longer gives new apps access to track audio analysis, and its players don't expose raw audio, so the visuals always hear Spotify through tab audio. Signing in adds the track info, controls and album-art colours:

1. Create an app at https://developer.spotify.com/dashboard (tick **Web API**). Development-mode apps need the owner to have Spotify Premium.
2. Add your page URL as a Redirect URI, e.g. `http://127.0.0.1:5173/` for local dev (Spotify doesn't accept `localhost`) or your GitHub Pages URL.
3. Click the Spotify button in the app and paste the Client ID.

## Code map

- `src/shaders/scenes.ts`, `scenes2.ts`: the fractal fragment shaders (shared uniforms in `common.ts`)
- `src/shaders/post.ts`: crossfade, trails, bloom, colour grade
- `src/renderer.ts`: WebGL2 pipeline with dynamic resolution
- `src/input/audio.ts`: band analysis, onset detection, BPM
- `src/input/camera.ts`: MediaPipe tracking and gesture mapping
- `src/input/spotify.ts`: PKCE sign-in, now playing, album colours
- `src/main.ts`: app loop, autopilot, keyboard/mouse
- `src/ui/`: interface (`debug.ts` is the debug overlay)
- `src/device.ts`: phone / tab-audio detection
