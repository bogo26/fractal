# Fractal

Endless fractals in the browser that dance to your music and follow your hands, face and body through the camera.

- **12 GPU scenes**: Julia Bloom (deep zoom), Mandelbulb (3D), Kaleido Tunnel, Apollonian Cathedral, Neon Forest (a recursive tree over a lake), Burning Armada (the Burning Ship fractal on fire), Hyperbolic Escher (a {7,3} Poincaré-disk tiling gliding through hyperbolic space), Mandelbox (3D), Deep Dive (the Mandelbrot set with endless zoom), Infinity Tunnel (fly forever down a corridor bored through an endless glowing sponge), Infinite Bloom (endlessly nested mandalas) and Living Tunnel (a folded neon corridor you play with your fingers), with smooth crossfades, trails, bloom and 11 colour palettes.
- **Deep zoom**: Deep Dive and Julia Bloom use perturbation rendering (a high-precision BigInt reference orbit on the CPU, float deltas on the GPU) so you can zoom to about 10^30. Left alone, Deep Dive auto-dives into spirals at Misiurewicz points and moves on to the next one; Julia Bloom dives toward its repelling fixed point.
- **Fly mode** (`∞ Fly` button, `Z`, or hold a thumbs up): an endless forward flight. Deep Dive and Julia Bloom loop their zoom seamlessly at self-similar points (zooming by the point's own repeat factor and turning by its angle shows the identical picture), so the dive never ends and never rewinds. Speed surges with the music and on every beat; steering looks around without leaving the dive. Fly mode stays on the scene you're on, and every scene flies its own way: Mandelbulb and Mandelbox skim low over their surfaces, Neon Forest dives forever into the spiral where each branch repeats the tree, Burning Armada dives from the whole ship into the little ship on its mast, Hyperbolic Escher glides endlessly through its tiling, and the tunnels fly forward.
- **Sense of speed**: whenever you travel into the picture, trails stretch into warp streaks, dust streams past on three parallax layers, and a radial blur and wide-lens stretch grow with speed.
- **Sculpting**: an open hand reshapes each fractal's structure, not just the view: Julia constant and Mandelbrot start point, Mandelbulb power and twist, kaleidoscope folds, tree branching, Burning Ship folds (into its Celtic cousin), hyperbolic tiles from {7,3} to {10,3}, Mandelbox radii and fold. Left alone, the structure keeps drifting.
- **Living Tunnel** (scene 12, `=`) reads your hands its own way: no poses, face and body ignored. Every finger and hand movement is measured continuously and drives its own parameter, all at once (see [Playing the Living Tunnel](#playing-the-living-tunnel)). Auto scene changes wait while your hands are in view.
- **Flow and colour** (Settings): *Liquid flow* sets how trails curl and drift, how much the picture ripples, and how long flicks glide; *Colour richness* boosts saturation. Deep scenes add relief lighting and stripe detail; 3D scenes colour by orbit traps.
- **Music reactive**: listens to another browser tab (e.g. the Spotify web player), the microphone, or an audio file. Bass, mids, highs and beats drive zoom, shape, colour and glow; tempo is estimated live.
- **Camera control**: MediaPipe hand, face and pose tracking, entirely on your device.
- **Large camera view** (button on the preview, `V`, or Settings): enlarges the camera preview and keeps it on screen while the rest of the interface fades away. Drag the button to resize it; tap it to switch between small and large.
- **Spotify extras** (optional): now playing, play / skip, and a palette taken from the album art.
- **Adjustable smoothing** (Settings): *Sound smoothing* sets how fast levels and beat flashes rise and fall; *Camera smoothing* filters hand, head, mouth and body tracking with a One Euro filter (steady when you hold still, responsive when you move fast).
- Auto quality, auto scene changes (timed and on drops), keyboard, mouse and touch controls.
- **Phones**: touch drag / pinch / twist, mic or file audio (mobile browsers can't share tab audio), lighter tracking by default, portrait-friendly framing.
- **Actions list** (Settings → Show actions list): an on-screen list of everything you can do; the hand section appears while the camera is on and lights up the gesture you are making. On by default on desktop, off on phones. Drag its title to move it, and its sides, bottom edge or lower corners to resize it; the text grows with the width. The place and size are remembered, and the arrow in its title puts it back.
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
| Point a finger | Fly that way (further from centre = faster) |
| Open palm | Sculpt: move it, fan or close your fingers, bend them into a claw, and the fractal's structure reshapes |
| Palm push / pull / twist | Zoom in, zoom out, rotate |
| Move any hand | Stirs the picture and its trails like paint |
| Pinch + move | Grab and drag the fractal |
| Three fingers | Left/right morphs the shape, up/down shifts colour |
| Two hands | Spread to zoom, tilt like a steering wheel to rotate |
| Hold a peace sign | Next palette |
| Hold a thumbs up | Fly mode on / off (endless zoom) |
| Turn / nod head | Tilt and orbit the view |
| Open mouth | Boost the glow |
| Move / dance | Adds energy and speed |
| Both hands above head | Hype burst |

### Playing the Living Tunnel

The first hand you raise shapes the fractal, which is made of five layers, each smaller than the last. The other hand changes what it is made of. Fingertips in the camera preview, the bars in the actions list and the light in the tunnel share one colour per finger.

| Movement | First hand | Second hand |
| --- | --- | --- |
| Bend thumb | Folds the biggest shapes | Stretches the tunnel |
| Bend index | Folds the big shapes | Thin wires to heavy blocks |
| Bend middle | Folds the medium shapes | Sharp boxes to round beads |
| Bend ring | Folds and lights the small shapes | Ripples down the walls |
| Bend pinky | Folds and lights the finest detail | Shifts the colours |
| Fan the fingers | Number of walls | |
| Move | Curves the tunnel | Up / down: flight speed |
| Push / pull | Tunnel width (with two hands: pull them apart) | |
| Tilt | Winds the tunnel up (with two hands: like a wheel) | |

In the other scenes, one hand is enough to pan, zoom, rotate and sculpt. Flicks keep gliding (momentum). *Gesture speed* in Settings scales how far gestures move the view.

Keyboard: `1`–`0` `-` `=` / `←` `→` scenes, `Z` fly mode, `Shift`+drag sculpt, `Shift`+wheel spread, `P` palette, drag / wheel / `↑` `↓` pan and zoom, `Q` `E` rotate, `[` `]` morph, `T` tap a beat, `A` auto scenes, `C` camera, `V` large camera view, `R` reset, `H` hide UI, `F` fullscreen, `D` debug, `?` help.

Touch: drag to pan, pinch to zoom, twist to rotate, tap the scene number to go to the next scene.

## Spotify (optional)

Spotify no longer gives new apps access to track audio analysis, and its players don't expose raw audio, so the visuals always hear Spotify through tab audio. Signing in adds the track info, controls and album-art colours:

1. Create an app at https://developer.spotify.com/dashboard (tick **Web API**). Development-mode apps need the owner to have Spotify Premium.
2. Add your page URL as a Redirect URI, e.g. `http://127.0.0.1:5173/` for local dev (Spotify doesn't accept `localhost`) or your GitHub Pages URL.
3. Click the Spotify button in the app and paste the Client ID.

## Code map

- `src/shaders/scenes.ts`, `scenes2.ts`, `scenes3.ts`, `scenes4.ts`: the fractal fragment shaders (shared uniforms in `common.ts`)
- `src/shaders/post.ts`: crossfade, trails, bloom, colour grade
- `src/renderer.ts`: WebGL2 pipeline with dynamic resolution
- `src/input/audio.ts`: band analysis, onset detection, BPM
- `src/deep.ts`: BigInt reference orbits, Misiurewicz / Julia targets, deep view state
- `src/shaders/deep.ts`: perturbation iteration shared by the deep scenes
- `src/input/camera.ts`: MediaPipe tracking and gesture mapping
- `src/input/handrig.ts`: finger-by-finger hand reading for the Living Tunnel (scenes with `hands: true`)
- `src/input/spotify.ts`: PKCE sign-in, now playing, album colours
- `src/main.ts`: app loop, autopilot, keyboard/mouse
- `src/ui/`: interface (`debug.ts` is the debug overlay)
- `src/device.ts`: phone / tab-audio detection
