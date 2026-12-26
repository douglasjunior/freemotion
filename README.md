<p align="center">
  <img src=".github/assets/showcase.gif" alt="A freemotion video: the logo springs in, code is typed in an editor while a preview plays the animation it describes, and a terminal renders the video to MP4." width="800">
  <br>
  <sub>This video is a freemotion composition. <a href="https://github.com/douglasjunior/freemotion-examples/tree/main/src/showcase">See its source</a>.</sub>
</p>

<p align="center">
  Write videos as React components. Every frame is a function of time, so you can <b>preview</b> them live in the studio, <b>render</b> them to MP4, WebM, GIF or PNG, and <b>play</b> them inside any web page, even driven by the scroll.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/douglasjunior/freemotion?style=flat-square&color=FF4F7B" alt="MIT License"></a>
  <a href="https://www.npmjs.com/package/freemotion"><img src="https://img.shields.io/npm/v/freemotion?style=flat-square&color=FFB547" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/freemotion"><img src="https://img.shields.io/npm/dt/freemotion?style=flat-square" alt="npm downloads"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20.19-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 20.19">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript strict">
  <img src="https://img.shields.io/badge/built_on-Vite-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Built on Vite">
  <a href="https://github.com/douglasjunior/freemotion/pulls"><img src="https://img.shields.io/badge/PRs-welcome-22C55E?style=flat-square" alt="PRs welcome"></a>
</p>

<p align="center">
  <a href="#-quick-start"><b>Quick Start</b></a> ·
  <a href="#-why-freemotion">Why</a> ·
  <a href="#-how-it-works">How It Works</a> ·
  <a href="#-studio">Studio</a> ·
  <a href="#-rendering">Rendering</a> ·
  <a href="#-player">Player</a> ·
  <a href="#-api">API</a> ·
  <a href="#-coming-from-remotion">Coming from Remotion</a> ·
  <a href="#-examples">Examples</a>
</p>

---

## 🚀 Quick Start

```bash
npx freemotion init my-video
cd my-video
npm install
npm run studio     # preview with hot reload
npm run render     # out/HelloWorld.mp4
npm run page       # a page that plays the Story video as you scroll
```

The new project has two compositions to start from: `HelloWorld` (springs, `interpolate()`, a `<Sequence>`) and `Story` (steps chained with `<Series>`), plus a small Vite page in `page/` that plays `Story` with [`<ScrollPlayer>`](#scroll-driven-video).

You only need **Node.js 20.19+** (or 22.12+). New projects come with [`ffmpeg-static`](https://www.npmjs.com/package/ffmpeg-static), which downloads an ffmpeg binary into the project, and the headless Chromium used for rendering is downloaded automatically on the first render.

<details>
<summary><b>About ffmpeg and its license</b></summary>

freemotion encodes videos by running ffmpeg as a separate program. It looks for it in this order: `--ffmpeg <path>`, the `FREEMOTION_FFMPEG` environment variable, the project's `ffmpeg-static` package, and finally `ffmpeg` on your `PATH`. Prefer a system install? Remove `ffmpeg-static` and run `brew install ffmpeg`, `sudo apt install ffmpeg` or `winget install ffmpeg`.

The ffmpeg binaries that `ffmpeg-static` downloads are GPL-licensed. They live in your project as a regular dependency: freemotion doesn't ship, bundle or link them, so freemotion itself stays MIT, and the videos you render are yours under any license you like. The GPL only matters if you redistribute the ffmpeg binary itself, for example inside an app or a Docker image you publish.

</details>

## 💡 Why freemotion?

- ⚛️ **It's just React.** Components, props, hooks, CSS, SVG, fonts and any npm package. If it renders in a browser, it renders in your video.
- 🎞️ **Frame-perfect by design.** Everything derives from `useCurrentFrame()`. Any frame can be drawn on its own, in any order, so renders are deterministic and run in parallel.
- ⚡ **Fast.** Several headless browsers capture frames at once and stream them straight into ffmpeg. The 10-second, 720p video above renders in about 5 seconds on a laptop.
- 🔥 **A live studio.** Scrub the timeline, step frame by frame, switch compositions and see every edit instantly with hot reload.
- 🌐 **Plays on the web, too.** `<Player>` runs any composition inside a React page, and `<ScrollPlayer>` turns the page scroll into the timeline: scroll down to play, up to rewind.
- 🧩 **Built on Vite.** Your `vite.config`, aliases, CSS tooling and plugins keep working. `public/` files are served as they are.
- 🆓 **MIT, all of it.** The studio, the renderer and the player are free for any use, at any company size. No tiers, no seats, no render fees.
- 🔁 **A familiar API.** Coming from Remotion? `useCurrentFrame`, `interpolate`, `spring`, `Sequence` and friends have the same names. [See the differences](#-coming-from-remotion).

## 🧠 How It Works

A **composition** is a React component plus its size, frame rate and duration. Your project exports a list of them:

```tsx
// src/compositions.tsx
import { defineComposition } from 'freemotion';

import { Intro } from './Intro';

export default [
  defineComposition({
    id: 'Intro',
    component: Intro,
    defaultProps: { title: 'Hello' },
    fps: 30,
    width: 1920,
    height: 1080,
    durationInFrames: 150, // 5 seconds
  }),
];
```

Inside the component, read the current frame and compute everything from it:

```tsx
// src/Intro.tsx
import { AbsoluteFill, interpolate, Sequence, spring, useCurrentFrame, useVideoConfig } from 'freemotion';

export const Intro = ({ title }: { title: string }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const scale = spring({ frame, fps, config: { damping: 12 } });
  const opacity = interpolate(frame, [0, 20], [0, 1], { extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ background: '#0b0b12', alignItems: 'center', justifyContent: 'center' }}>
      <h1 style={{ color: 'white', fontSize: 140, opacity, transform: `scale(${scale})` }}>{title}</h1>
      <Sequence from={45}>
        {/* Inside a Sequence, useCurrentFrame() starts at 0 on frame 45. */}
        <Subtitle />
      </Sequence>
    </AbsoluteFill>
  );
};
```

No timers, no `useEffect` animations, no CSS transitions: the frame **is** the time. That's what lets the studio jump to any frame, the renderer draw frames in parallel, and a web page scrub the video with the scroll.

Under the hood:

| | |
|---|---|
| **`freemotion studio`** | Starts a Vite dev server whose home page is the studio, with your compositions loaded and hot reload on. |
| **`freemotion render`** | Bundles the project with Vite, opens it in several headless browsers and, for each frame, draws it, waits for fonts, images and [`delayRender()`](#async-data-delayrender) holds, captures a PNG and pipes it to ffmpeg, in order. For an [animated SVG](#animated-svg), one tab records the DOM of every frame instead. |
| **`<Player>`** | Draws a composition inside your own React app, scaled to fit its container. |

## 🎬 Studio

```bash
npx freemotion studio [options]
```

<p align="center">
  <img src=".github/assets/studio.png" alt="The freemotion studio: a composition picker in the header, the video in the middle, the timeline below it, and the play, loop and mute buttons at the bottom." width="800">
</p>

### CLI Options

| Option | Description |
|---|---|
| `--port <number>` | Port to listen on (default: `3000`, the next free one if taken) |
| `--host <address>` | Address to listen on (`0.0.0.0` exposes it on the network) |
| `--open` | Open the browser |
| `--no-open` | Do not open the browser |
| `--entry <file>` | File that exports the compositions (default: `src/compositions.tsx`) |
| `--config <file>` | Vite config to merge (default: `vite.config.*` in the project) |
| `--no-config` | Ignore the project's Vite config |
| `--embed-origin <origin>` | Page that can [show the studio in an iframe and control it](#controlling-the-studio-from-the-page). Repeat it for more than one. |

Named `<Sequence name="Scene">` and `<Series.Sequence name="Scene">` components appear as clickable tracks in the Studio timeline. The whole composition is there from the start, nested sequences included. Give them a `track` (`scene`, `clip`, `text` or `sound`) to show each kind on its own track:

```tsx
<Sequence name="Intro" track="scene" durationInFrames={90}>
  <Sequence name="Title" track="text" from={15}>…</Sequence>
</Sequence>
```

Sequences that depend on the current frame or on data loaded in an effect, and the ones inside `<ThreeCanvas>`, are added when the playhead reaches them.

### Keyboard Shortcuts

| Key | Action |
|---|---|
| <kbd>Space</kbd> | Play / pause |
| <kbd>←</kbd> <kbd>→</kbd> | Previous / next frame |
| <kbd>Shift</kbd> + <kbd>←</kbd> <kbd>→</kbd> | One second back / forward |
| <kbd>Home</kbd> <kbd>End</kbd> | First / last frame |
| <kbd>L</kbd> | Toggle loop |
| <kbd>M</kbd> | Toggle mute |

The URL keeps the composition and the frame (`?composition=Intro&frame=42`), so reloading or sharing a link lands on the same picture. Compositions with a `folder` are grouped in the picker.

### Embedding in an iframe

The studio can be embedded in an `<iframe>` (e.g. preview and review panels on another port):
- Framing is allowed without `X-Frame-Options` or `frame-ancestors` restrictions.
- Keyboard shortcuts continue to work inside the iframe once focused (the studio focuses its window on mount, on hover, and on clicking inside the player area). With `--embed-origin` it only does it on a click, so that a text field of the page keeps the keyboard.
- Embedding the studio in an `<iframe>` on a different origin requires `allow="autoplay"` on the `<iframe>` element for preview audio playback.
- On startup, the CLI prints stable ready lines to stdout:
  ```text
  freemotion studio running at http://localhost:3000/
  Studio ready at http://localhost:3000/
  ```

### Controlling the studio from the page

Start the studio with the origin of the page, and connect to it with `freemotion/embed`:

```bash
npx freemotion studio --embed-origin http://localhost:4000
```

```html
<iframe id="studio" src="http://localhost:3000/" allow="autoplay"></iframe>
```

```ts
import { connectStudio } from 'freemotion/embed';

const studio = connectStudio(document.querySelector<HTMLIFrameElement>('#studio')!, {
  origin: 'http://localhost:3000',
  onReady: ({ compositions }) => listCompositions(compositions),
  onFrame: ({ compositionId, frame }) => showPosition(compositionId, frame),
  onSelect: ({ sequence }) => showDetails(sequence),
  onError: error => showProblem(error), // null when there is none
});

playButton.onclick = () => studio.play({ from: 120, to: 240 });
```

Commands work from `onReady` on, and give a promise.

`freemotion/embed` has no dependencies and works without a bundler: serve the file that `import.meta.resolve('freemotion/embed')` gives and load it with `<script type="module">`. Every time is in frames, and a fraction goes to the closest one; divide by the `fps` of the state to get seconds. Connect once to each iframe: it follows the studio when it reloads.

When the studio connects, it calls `onReady` and then `onState`, `onTimeline` and `onError` with what there is at that moment. After that:

| Handler | When it is called |
|---|---|
| `onReady(snapshot)` | The studio reloaded, as when the list of compositions changes. The snapshot has the compositions, the state, the timeline and the error, if there is one. |
| `onState(state)` | The composition, `playing`, `loop`, `muted` or `range` changed. The person selects a `range` by dragging over the timeline with <kbd>Shift</kbd>, and clears it with <kbd>Esc</kbd>. |
| `onFrame({ compositionId, frame, playing })` | The frame changed: up to 10 times per second during playback, and always for the frame where it stops. |
| `onTimeline({ compositionId, sequences })` | The studio found the named sequences, or they changed. Each has a `name`, a `track`, and goes from `from` to the frame before `to`. |
| `onSelect({ compositionId, sequence })` | Someone clicked a sequence of the timeline. |
| `onError(error)` | The project does not compile (`kind: 'build'`, and `file` is the path from the folder of the project), compiles but fails to start (`'load'`) or has a composition that fails to draw (`'render'`). `null` when it works again. |

| Command | What it does |
|---|---|
| `seek(frame, compositionId?)` | Pauses and goes to the closest frame that exists. |
| `selectComposition(compositionId, frame?)` | Pauses and shows a composition. |
| `play({ from?, to? }?)` | Plays, or only until the frame before `to`. From the last frame it starts over, unless there is a `from`. Gives `{ audioBlocked }`: browsers may not allow sound before the person uses the studio, and then it plays without it. |
| `pause()` | Pauses. |
| `set({ loop?, muted?, range? })` | Changes the options. `range: { from, to }` highlights a part of the timeline, and `null` clears it. |
| `pick('point' \| 'area')` | Pauses, gives the keyboard to the studio and waits for the person to click or drag over the picture. Gives `{ compositionId, frame, x, y }`, and `width` and `height` for an area, from 0 to 1 of the picture. |
| `cancelPick()` | Stops waiting. <kbd>Esc</kbd> does it too, and the `pick` fails with `cancelled`. |
| `getState()`, `getTimeline()` | Give what `onState` and `onTimeline` receive. |
| `focus()` | Gives the keyboard to the studio. |
| `close()` | Stops listening to the studio. |

A command that can't be done fails with a `StudioCommandError`, whose `reason` is `unknown-composition`, `invalid`, `cancelled`, `unavailable` (the project has no compositions or does not load), `unsupported` or `disconnected`.

<details>
<summary><b>The messages behind it</b></summary>

`freemotion/embed` wraps `postMessage`, and its types describe every message (`StudioMessage` and `PageMessage`):

- The page sends `{ target: 'freemotion-studio', version: 1, type, data?, requestId? }`. The first one is `hello`, again every time the iframe loads. The others are the commands: `seek`, `select-composition`, `play`, `pause`, `set`, `pick`, `cancel-pick`, `get-state`, `get-timeline` and `focus`.
- The studio sends `{ source: 'freemotion-studio', version: 1, type, data }`: `ready`, `state`, `frame`, `timeline`, `select`, `error`, and a `result` for each command with a `requestId`.

The studio only listens to the page around it, if its origin is one of `--embed-origin`, and says nothing before its `hello`. Without `--embed-origin` it neither listens nor sends anything.

</details>

## 📦 Rendering

```bash
npx freemotion render Intro                      # out/Intro.mp4
npx freemotion render Intro -o promo.webm        # VP9 WebM
npx freemotion render Intro -o promo.gif         # animated GIF
npx freemotion render Intro -o promo.gif --scale 0.5 --every-nth-frame 2   # half size, 15 fps
npx freemotion render Intro -o banner.svg        # animated SVG, no ffmpeg needed
npx freemotion render Intro --frame 60           # out/Intro.png, a still
npx freemotion render Intro --frames 0-89        # only the first 3 seconds
npx freemotion render Intro --scale 2            # twice the width and height
npx freemotion render Intro --props '{"title":"Launch day"}'
npx freemotion render --all                      # every composition, to out/
```

| Format | Encoder | Notes |
|---|---|---|
| `.mp4` | H.264 / H.265, yuv420p, CRF 18/20 | Tagged BT.709, `+faststart` for the web. Width and height must be even. |
| `.webm` | VP9, CRF 32 | Supports alpha with `yuva420p`. Needs an ffmpeg built with `libvpx`. |
| `.mov` | ProRes / H.264 | ProRes HQ by default, supports alpha with ProRes 4444 (`yuva444p10le`). |
| `.gif` | Palette per video | For lighter files, shrink it with `--scale 0.5` and drop frames with `--every-nth-frame 2`. |
| `.png` | Lossless | A single frame (`--frame`). ffmpeg is only needed to read a `<Video>`. |
| `.svg` | CSS keyframes | A vector file that plays by itself, in browsers and GitHub READMEs. ffmpeg is only needed to read a `<Video>`. See [Animated SVG](#animated-svg). |

<details>
<summary><b>All render options</b></summary>

```text
-o, --output <file>         Output file, for a single composition (.mp4, .webm, .mov, .gif, .png or .svg)
--out-dir <dir>             Folder for <id>.<format> files (default: out)
--all                       Render every composition
--format <format>           mp4, webm, mov, gif, png or svg (default: from --output, else mp4; png with --frame)
--frame <n>                 Render a still image of frame n
--frames <a-b>              Render only frames a to b (inclusive)
--every-nth-frame <n>       Keep one frame out of every n, at 1/n of the frame rate (lighter GIFs and SVGs)
--no-loop                   GIF and SVG: stop on the last frame instead of starting over
--props <json|file>         Props merged over defaultProps, as JSON or a path to a .json file
--scale <n>                 Pixel density: 2 renders at twice the width and height (default: 1)
--image-format <format>     Frame capture format: png or jpeg (default: png)
--jpeg-quality <n>          JPEG quality between 1 and 100 (default: 92)
--codec <codec>             Video codec: h264, h265, vp9 or prores (default: by format)
--pixel-format <format>     Pixel format (default: yuv420p)
--prores-profile <profile>  ProRes profile: proxy, lt, standard, hq, 4444, 4444-xq (default: hq)
--crf <n>                   Quality for mp4/webm, lower is better (default: 18 for h264, 20 for h265, 32 for vp9)
--video-bitrate <rate>      Target bitrate for h264, h265 or vp9 (minimum 1k, e.g. 8M or 5000k)
--hardware-acceleration <mode>  disable, if-possible or required (default: disable)
--audio-codec <codec>       Audio codec: aac (default for mp4/mov) or opus (default for webm)
--muted                     Mute all audio in the rendered video
--silent-audio              Add a silent audio track when no audio is present (or when --muted)
--overwrite                 Overwrite existing output files (default: true, use --no-overwrite to prevent)
--concurrency <n>           Most browsers rendering in parallel; fewer when memory runs low (default: half the CPU cores, up to 8)
--recycle-tabs <n>          Recreate each tab after n frames to bound memory (default: 1000; 0 disables)
--timeout <ms>              Maximum wait time for delayRender holds in ms (default: 30000)
--video-cache-mb <mb>       Memory limit for decoded video frames in MB (default: 512)
--gl <backend>              WebGL backend: angle, swangle, egl, swiftshader, vulkan
--no-download               Fail if the browser is not installed instead of downloading it
--entry <file>              File that exports the compositions (default: src/compositions.tsx)
--config <file>             Vite config to merge (default: vite.config.* in the project)
--no-config                 Ignore the project's Vite config
--no-build-cache            Rebuild compositions instead of using the cached bundle
--ffmpeg <path>             ffmpeg binary (default: $FREEMOTION_FFMPEG, the project's ffmpeg-static, or ffmpeg on PATH)
--browser-executable <path> Chromium/Chrome to use instead of the bundled headless shell
--progress <mode>           Report machine-readable progress on stdout (json)
--quiet                     Only print errors
```

</details>

### Hardware acceleration

Use `--hardware-acceleration if-possible` to try the hardware encoder and log the reason for any software fallback. Use `required` to fail if the encoder cannot start at the requested frame size and settings. When the settings allow hardware encoding, freemotion tests the encoder with one frame. Hardware acceleration speeds up encoding, not drawing the frames, so the gain depends on the video. On an Apple M5, 10 seconds of game footage took 9 seconds to render instead of 19 at 1080p, and 31 instead of 68 at 4K. Simple animations, which are quick to encode, took about the same time.

- **macOS** uses Apple VideoToolbox for H.264 (`yuv420p`), H.265 (`yuv420p` or `yuv420p10le`) and ProRes (`yuv422p10le` or `yuva444p10le` for 4444 profiles). VideoToolbox is verified on Apple silicon. Use `--video-bitrate` for H.264 or H.265 on Intel Macs.
- **Linux and Windows** use NVIDIA NVENC for H.264 (`yuv420p`) and H.265 (`yuv420p` or `yuv420p10le`). It is verified on Windows and on Linux under WSL. On Linux, the `ffmpeg-static` of new projects is built without NVENC: install ffmpeg on the system and pass `--ffmpeg ffmpeg`.

With hardware encoding, H.264 and H.265 default to VideoToolbox quality 70 or NVENC CQ 19. Quality and file size vary by encoder and content. Pass `--video-bitrate 8M` to set a target bitrate for H.264, H.265 or VP9 in place of CRF. ProRes uses its selected profile to determine quality. Explicit `--crf` uses software with `if-possible` and fails with `required`. GIF, PNG and SVG cannot use `required`.

### Memory

Rendering a video or a GIF adapts to the memory the machine has left, so a heavy composition takes longer instead of freezing the computer:

- It starts with one headless browser and opens the others, up to `--concurrency`, while there is room for one more besides the memory it keeps free. When memory runs low it closes them, down to one, and waits before opening them again. The first time either happens in a video, it says that it is rendering with fewer browsers.
- At most four videos are decoded at a time, and one when memory is low. A composition can show more: they take turns, and it takes longer.
- ffmpeg uses a limited number of threads, since each one holds frames in memory.
- If memory is still about to run out with a single browser, the render stops with an error. Close other programs or render at a smaller size with `--scale`.

It keeps 15% of the memory free, up to 4 GB. On **WSL** that is a share of the memory of the Linux virtual machine, [half of what Windows has by default](https://learn.microsoft.com/windows/wsl/wsl-config#main-wsl-settings). If Windows itself runs out of memory while rendering, lower `memory` in `.wslconfig`.

### Machine-readable progress (`--progress json`)

The terminal shows the frame count, recent frames per second and estimated time left while rendering.

When running inside automated tools or dashboards, pass `--progress json` to emit one JSON object per line on `stdout`. Human informational logs and warnings are routed to `stderr`, keeping `stdout` strictly machine-parseable JSON lines (JSONL).

```bash
npx freemotion render Intro --progress json
```

Events emitted on `stdout`:

| Event | Meaning |
|---|---|
| `{"phase":"bundle","status":"start"|"done"}` | Vite bundle build start and completion |
| `{"phase":"render","id":"Intro","done":12,"total":60}` | Browser frames captured (~4/s and final) |
| `{"phase":"encode","id":"Intro","done":10,"total":60}` | Frames delivered to ffmpeg (~4/s and final) |
| `{"phase":"audio","id":"Intro"}` | Audio track processing |
| `{"phase":"mux","id":"Intro"}` | Audio and video multiplexing |
| `{"phase":"done","id":"Intro","output":"out/Intro.mp4","frames":60,"seconds":2.1}` | Composition finished rendering |
| `{"phase":"error","message":"..."}` | Render failed |

### Animated SVG

```bash
npx freemotion render Banner -o banner.svg                  # loops, like a GIF
npx freemotion render Banner -o banner.svg --no-loop        # plays once and stays on the last frame
npx freemotion render Banner -o banner.svg --frame 30       # a still, as vectors
```

The same composition, the same frames, as one `.svg` file: text stays text, edges stay sharp at any size, and the file is usually far smaller than a GIF. Put it in a README with `<img src="banner.svg">`, in a web page inline or as `<img>`, or anywhere else a browser engine draws SVG.

How it's made: the renderer draws every frame as usual, but instead of a screenshot it records the DOM of the stage. Whatever changed from one frame to the next (an inline style, an SVG attribute, an element that mounted or unmounted, a text that counts) becomes CSS `@keyframes` that step at the frame rate; the rest is written once. The markup goes inside a `<foreignObject>`, so it is the HTML your components produced, along with the stylesheets, the images and the font faces it uses, embedded as `data:` URLs so the file stands alone.

What to know:

- **It needs a browser engine.** Chrome, Edge, Firefox and Safari from 2024 on play it, inline or as `<img>`. Design tools such as Inkscape, Illustrator or Figma don't render `<foreignObject>`, and `<img>` can't run scripts, which is why everything is CSS.
- **Size grows with change.** A value that moves every frame costs one keyframe per frame. Elements whose attributes CSS can't animate (a `<path d>` that morphs, an `<img src>` that swaps) are written once per distinct value. `--every-nth-frame 2` halves all of it. Fonts are embedded only for the faces and the characters the video uses, but a font family can still weigh a few hundred KB.
- **Not everything survives.** `<canvas>` is captured as one image per frame (heavy), `<video>` and WebGL don't play, shadow DOM is not recorded, and stylesheet rules must target elements inside the composition (`body` and `html` don't exist in the file). Where the composition paints nothing, the SVG is transparent, where a video would be white.
- **Timing is frame-exact.** Each keyframe holds for one frame of the original frame rate, like the video. The `--scale`, `--crf` and `--concurrency` options don't apply.

### Browser and WebGL (`--gl`, `browser ensure`, `--no-download`)

To control browser downloads in CI or headless environments and support WebGL (such as Three.js / React Three Fiber):

- **`freemotion browser ensure`**: downloads or verifies the bundled Chromium headless shell ahead of time and exits with 0.
  ```bash
  npx freemotion browser ensure
  ```
- **`--no-download`**: disables automatic on-demand downloads during `freemotion render`. If the browser is missing, it fails fast with an explicit error:
  ```bash
  npx freemotion render MyVideo --no-download
  ```
- **`--gl <backend>`**: selects the WebGL rendering backend for Chromium. On headless Linux machines without physical GPUs, `swangle` uses SwiftShader software rasterization under ANGLE.

| Backend | Chromium flags | Renderer (`WEBGL_debug_renderer_info`) | Notes |
|---|---|---|---|
| `angle` | `--use-gl=angle --use-angle=gl` | ANGLE / SwiftShader or GPU driver | Default ANGLE on systems with OpenGL. Breaks headless 2D capture on GPU-less Linux. |
| `swangle` | `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` | ANGLE (Google, SwiftShader) | Software rasterizer via SwiftShader under ANGLE. Recommended for headless CI and environments without GPU. |
| `egl` | `--use-gl=egl` | ANGLE / EGL driver | Native EGL backend. |
| `swiftshader` | `--use-gl=swiftshader --enable-unsafe-swiftshader` | SwiftShader | Direct SwiftShader software GL. |
| `vulkan` | `--use-angle=vulkan --use-vulkan=native --disable-vulkan-fallback-to-gl-for-testing` | Native Vulkan driver | Hardware Vulkan backend without GL fallback. Requires native GPU Vulkan support. |

### Tips for identical renders everywhere

- **Bundle your fonts** with a package such as [`@fontsource`](https://fontsource.org) instead of relying on fonts installed on the machine. The renderer waits for every font face to load.
- **Derive everything from the frame.** CSS animations, transitions and timers run on the wall clock and won't match between tabs. Use `interpolate()` and `spring()` instead.
- **Use `random(seed)`** instead of `Math.random()`: the same seed gives the same number in every tab and on every machine.
- **Wait for async data** with [`delayRender()`](#async-data-delayrender).
- **Concurrent renders:** freemotion caches bundle builds under `node_modules/.cache/freemotion` across renders. When running concurrent render processes on the same project (e.g. parallel CI workers on one machine), pass `--no-build-cache` to give each process an isolated temporary directory.

## 🌐 Player

Play a composition inside any React app. It fits the width of its container and keeps the aspect ratio.

```tsx
import { Player } from 'freemotion';

import { intro } from './compositions';

// Plays by itself, in a loop:
<Player composition={intro} autoPlay />

// Or controlled: you choose the frame (from a slider, a timer, the scroll…):
<Player composition={intro} frame={frame} inputProps={{ title: 'Hi' }} />
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `composition` | `Composition` | | What to play, from `defineComposition()`. |
| `inputProps` | `Partial<Props>` | | Merged over the composition's `defaultProps`. |
| `frame` | `number` | | Controlled mode: the frame to draw. Rounded and clamped. |
| `playing` | `boolean` | | Controlled mode: whether the player is actively playing. |
| `muted` | `boolean` | `false` | Whether preview audio is muted. |
| `autoPlay` | `boolean` | `false` | Uncontrolled mode: start playing on mount. |
| `loop` | `boolean` | `true` | Uncontrolled mode: start over at the end. |
| `playbackRate` | `number` | `1` | Uncontrolled mode: speed multiplier. |
| `onFrameChange` | `(frame) => void` | | Uncontrolled mode: called on every new frame. |
| `style`, `className` | | | Applied to the container. |

### Scroll-driven video

`<ScrollPlayer>` renders a tall section with the player stuck to the viewport. While the section scrolls by, the scroll position picks the frame; when it ends, the video leaves with the page. Wheel steps are eased so the motion glides, and `prefers-reduced-motion` turns the easing off.

```tsx
import { ScrollPlayer } from 'freemotion';

<ScrollPlayer composition={intro} scrollLength="500vh" />
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `composition`, `inputProps` | | | As in `<Player>`. |
| `scrollLength` | CSS height | `'400vh'` | Height of the section: the longer, the slower the video advances. |
| `smoothing` | `number` (ms) | `120` | How long the shown frame takes to catch up with the scroll. `0` follows it exactly. |
| `width` | CSS width | fits the viewport | Width of the player. |
| `onFrameChange` | `(frame) => void` | | Called with the frame shown, e.g. to sync captions outside the video. |
| `stickyStyle`, `playerStyle`, `className` | | | Styles of the sticky box, the player and the section. |
| `children` | `ReactNode` | | Rendered in the sticky box, below the player. |

For your own layout, `useScrollFrame()` returns the frame and you place the `<Player>`:

```tsx
const target = useRef<HTMLDivElement>(null);
const frame = useScrollFrame(target, intro.durationInFrames, {
  range: 'visible',      // 'sticky' (default): while a tall section scrolls by
                         // 'visible': from entering the viewport to leaving it
  container: scrollBox,  // an element that scrolls, instead of the page
  axis: 'x',             // horizontal scrolling
  smoothing: 0,
});

<div ref={target}><Player composition={intro} frame={frame} /></div>
```

The [examples repository](https://github.com/douglasjunior/freemotion-examples/tree/main/web) has a complete page.

## 📚 API

Everything is exported from `freemotion`.

| Export | What it does |
|---|---|
| `defineComposition(definition)` | Declares a composition: `id`, `component`, `defaultProps`, `fps`, `width`, `height`, `durationInFrames` and an optional `folder`. |
| `getEnvironment()` | Execution environment: `{ isStudio, isRendering, isPlayer }`. |
| `useCurrentFrame()` | The frame being drawn. Relative to the start of the enclosing `<Sequence>`. |
| `useContextBridge()` | Captures frame and playback contexts for a separate React renderer. |
| `usePlayback()` | Playback state: `{ playing, muted }`. |
| `usePremounting()` | Whether the component is mounted early before its window to preload assets. |
| `useVideoConfig()` | `{ fps, width, height, durationInFrames }` of the composition. |
| `interpolate(input, inputRange, outputRange, options?)` | Maps a value between ranges, segment by segment, with `easing` and `extrapolateLeft`/`extrapolateRight` (`'extend'`, `'clamp'`, `'identity'` or `'wrap'`). |
| `spring({ frame, fps, config?, from?, to?, delay?, durationInFrames?, durationRestThreshold?, reverse? })` | A physical spring from `from` to `to`. `config`: `damping` (10), `mass` (1), `stiffness` (100), `overshootClamping` (false). `durationInFrames` stretches or shrinks the movement to last that many frames, and `reverse` plays it backwards. |
| `measureSpring({ fps, config?, threshold? })` | How many frames a spring takes to settle within `threshold` (0.005, or 0.5% of the travel) of its target. |
| `Easing` | `linear`, `ease`, `quad`, `cubic`, `poly(n)`, `sin`, `circle`, `exp`, `elastic(b)`, `back(s)`, `bounce`, `bezier(x1, y1, x2, y2)` and the modifiers `in`, `out`, `inOut`. |
| `<AbsoluteFill>` | A full-size, absolutely positioned flex column. The basic layer. |
| `<Sequence from durationInFrames name? track? premountFor? layout>` | Shifts time for its children, optionally preloading before `from` with `premountFor`. `name` and `track` show it in the Studio timeline. |
| `<Series>` / `<Series.Sequence durationInFrames offset name? track?>` | Plays sequences one after the other. A negative `offset` overlaps them. |
| `<Freeze frame active?>` | Freezes time for its children at `frame`. Inside it, `<Video>` displays the frozen frame and `<Audio>` stays silent. |
| `<Img>` | An `<img>` that holds the render until it has loaded. |
| `<Audio src volume? loop? playbackRate? trimBefore? trimAfter? muted?>` | Declares an audio track synchronized with playback and mixed during render. |
| `<Video src trimBefore? playbackRate? transparent? volume?>` | Renders a video. In render mode, extracts exact frames from the video frame server. In preview mode, synchronizes an HTML `<video>` element. |
| `loadFont({ family, url, weight?, style?, display? })` | Loads a font via `FontFace`, holds the render until ready, and adds it to `document.fonts`. |
| `staticFile(path)` | URL of a file in `public/`, respecting Vite's `base`. |
| `delayRender(label?)` / `continueRender(handle)` / `cancelRender(error)` | Hold the render while something asynchronous loads. |
| `random(seed)` | A deterministic number in `[0, 1)` for a seed. |
| `<Player>` | Plays a composition in a web page. [See above](#-player). |
| `<ScrollPlayer>` / `useScrollFrame(target, durationInFrames, options?)` | Drive a composition with the page scroll or any scrolling element. [See above](#scroll-driven-video). |
| `scrollProgress(start, size, viewport, range?)` | The scroll math behind them, as a pure function, for custom integrations. |
| `<Stage config frame>` | Draws one frame at native size. The building block of the player, the studio and the renderer. |

### Video: `<Video>`

`<Video>` embeds video clips into compositions:

```tsx
import { Video, staticFile } from 'freemotion';

export const Clip = () => (
  <Video
    src={staticFile('clip.mp4')}
    trimBefore={30}
    playbackRate={1}
    volume={frame => (frame < 15 ? frame / 15 : 1)}
  />
);
```

- **Dual-mode synchronization**: In preview (Studio and `<Player>`), renders a synchronized HTML `<video>` element with seamless scrub and playback. In render mode (`freemotion render`), requests exact decoded frames from the built-in HTTP frame server, guaranteeing frame-accurate renders without dropped frames.
- **Volume control**: Accepts a constant number between `0` and `1`, or a dynamic function `(frame: number) => number` for fades, dips, and custom curves.
- **Transparency**: With `transparent`, the render pipeline extracts RGBA frames (e.g. from ProRes 4444 or VP9 alpha videos). In preview mode, alpha playback depends on browser support: Chromium supports WebM VP9 with alpha; QuickTime ProRes 4444 with alpha is rendered with an opaque background in browsers that do not natively decode ProRes alpha channels.

### Audio: `<Audio>`

`<Audio>` embeds audio tracks into compositions:

```tsx
import { Audio, staticFile } from 'freemotion';

export const Soundtrack = () => (
  <Audio
    src={staticFile('music.mp3')}
    volume={frame => (frame < 30 ? frame / 30 : 1)}
    loop
  />
);
```

- **Render pipeline**: In render mode, `<Audio>` registers audio assets and records their volume envelope across frames. The Node CLI collects and mixes all audio tracks via FFmpeg.
- **Remote files**: `src` can also be an `http(s)` URL. The render downloads it once per composition, before mixing, and fails if it can't or if it isn't audio. The URL must be the same on every frame, so get signed URLs beforehand and pass them with `--props`.
- **Preview playback**: In the Studio and `<Player>`, `<Audio>` imperatively synchronizes an HTML5 audio element with playback. Scrubbing is silent, and volume values above 1 saturate at 1.0 during preview due to browser `HTMLMediaElement` volume limits (full gain is applied during render mixing).
- **Volume control**: Can be a fixed number or a dynamic function `(frame: number) => number` evaluated against the component's local frame.
- **Nested sequences**: Automatically tracks offsets across nested `<Sequence>` components.

### Freezing time: `<Freeze>`

`<Freeze>` locks time for its children at a specific frame:

```tsx
import { Freeze, Video, staticFile } from 'freemotion';

export const StillShot = () => (
  <Freeze frame={45}>
    <Video src={staticFile('clip.mp4')} />
  </Freeze>
);
```

- **Frozen state**: Children observe `useCurrentFrame() === frame` regardless of the parent frame.
- **Video & Audio**: `<Video>` locks on the specified frame and remains paused in preview; `<Audio>` tracks remain silent and do not register audio during render.
- **Toggle with `active`**: Set `active={false}` (default `true`) to pass the dynamic parent frame through untouched.

### Async data: `delayRender()`

```tsx
const [data, setData] = useState<Data | null>(null);
const [handle] = useState(() => delayRender('Loading stats'));

useEffect(() => {
  fetch(staticFile('stats.json'))
    .then(response => response.json())
    .then((json) => {
      setData(json);
      continueRender(handle);
    })
    .catch(cancelRender);
}, [handle]);
```

The renderer waits until every hold is released before capturing a frame. A hold that isn't released within 30 seconds fails the render with its label (configure it with `delayRender(label, { timeoutInMilliseconds })` or globally via the `--timeout <ms>` CLI flag).

### Custom fonts: `loadFont()`

Call `loadFont()` at the module top level to register and load a font before rendering:

```tsx
import { loadFont, staticFile } from 'freemotion';

loadFont({
  family: 'Inter',
  url: staticFile('inter.woff2'),
  weight: 400,
});
```

`loadFont()` creates a `FontFace`, adds it to `document.fonts`, and takes a render hold until the font is loaded. Duplicate calls with identical parameters are reused. In non-browser environments (SSR, Node tests), it resolves immediately.

## 🔁 Coming from Remotion?

| Remotion | freemotion |
|---|---|
| `registerRoot` / `<Composition>` | Default-export an array of `defineComposition()` values. |
| `OffthreadVideo` | `<Video>`: exact decoded frames during render, HTML video in preview. |
| `Html5Audio` | `<Audio>`: frame-based volume and render mixing. |
| `getRemotionEnvironment()` | `getEnvironment()` (`isStudio`, `isRendering`, `isPlayer`). |
| `@remotion/three` | `@free-motion/three` and `<ThreeCanvas>`. |
| `@remotion/fonts` | `loadFont({ family, url, ... })`. |
| `remotion.config.ts` | CLI flags such as `--codec`, `--concurrency`, `--gl` and `--scale`. |
| `npx remotion render <entry> <id> <out>` | `npx freemotion render <id> -o <out> --entry <entry>`. |
| Audio `startFrom` / `endAt` | `<Audio trimBefore={...} trimAfter={...}>` (frames). `<Video>` supports `trimBefore`, but not `trimAfter`. |
| Remotion Player | `<Player composition={composition} />`; control with `frame`, `playing` and `muted`. |

The following names are retained when moving imports from `remotion` to `freemotion`: `AbsoluteFill`, `Sequence`, `Series`, `Img`, `interpolate`, `spring`, `measureSpring`, `Easing`, `random`, `staticFile`, `useCurrentFrame`, `useVideoConfig`, `delayRender`, `continueRender` and `cancelRender`. Check component props when migrating: freemotion does not implement every Remotion prop. `<Composition>` is replaced by `defineComposition()` and is not a drop-in component.

Common configuration migrations:

| Remotion configuration | freemotion render flag |
|---|---|
| `Config.setCrf(...)` | `--crf` |
| `Config.setVideoBitrate(...)` | `--video-bitrate` |
| `Config.setHardwareAcceleration(...)` | `--hardware-acceleration` |
| `Config.setCodec(...)` | `--codec` |
| `Config.setConcurrency(...)` | `--concurrency` |
| `Config.setOverwriteOutput(...)` | `--overwrite` / `--no-overwrite` |
| `Config.setPixelFormat(...)` | `--pixel-format` |
| `Config.setImageFormat(...)` | `--image-format` |
| `Config.setChromiumOpenGlRenderer(...)` | `--gl` (select a supported backend) |
| `Config.setQuality(...)` | `--jpeg-quality` for JPEG frame capture |

To port a project:

1. Install `freemotion`, React 19 and React DOM 19. Replace runtime imports, then replace `OffthreadVideo` and `Html5Audio` with `Video` and `Audio`.
2. Export compositions from `src/compositions.tsx` using `defineComposition`, including dimensions, fps, duration, component and default props. Move assets to `public/` and reference them with `staticFile()`.
3. Replace font loaders with `loadFont`, and translate render configuration into CLI flags. For 3D, install `@free-motion/three`, `three` and `@react-three/fiber` 9, then use `ThreeCanvas` with the composition width and height.
4. Run `freemotion studio --no-open`, inspect audio and named sequence tracks, and render representative frames and videos. Use `--gl swangle` on headless machines without a GPU.

`showInTimeline` and `pauseWhenBuffering` are not supported. Named sequences appear in the Studio timeline. `calculateMetadata()` and cloud rendering are not implemented.

### 3D with React Three Fiber

`@free-motion/three` provides `<ThreeCanvas width={width} height={height}>` for frame-driven R3F scenes. It accepts `camera`, `gl`, `onCreated`, styles and other Canvas props; the frame loop is controlled by freemotion. Install its peer dependencies `three`, `@react-three/fiber` 9, React 19 and React DOM 19. Suspense holds rendering until assets load. See the [package guide](packages/three/README.md) for a complete example. On headless systems, use `freemotion render MyComposition --gl swangle`.

freemotion is an independent project and is not affiliated with Remotion.

## 🧪 Examples

**[douglasjunior/freemotion-examples](https://github.com/douglasjunior/freemotion-examples)** has the video at the top of this page, the banner, a bar chart that loads its data with `delayRender()`, and a page where the video plays as you scroll.

## 🗺️ Roadmap

- [x] Audio tracks and `<Audio>`
- [x] Transparent output (ProRes 4444, VP9 with alpha)
- [x] `<Video>` with frame-accurate seeking
- [ ] A render button and a props editor in the studio
- [ ] More `freemotion init` templates

Ideas and pull requests are welcome: [open an issue](https://github.com/douglasjunior/freemotion/issues).

## 🤝 Contributing

1. Read [`AGENTS.md`](AGENTS.md) for the architecture and conventions.
2. Fork the repository and create a topic branch.
3. Make sure `pnpm ts`, `pnpm lint`, `pnpm test` and `pnpm test:e2e` pass. The e2e suite renders real videos, so it needs ffmpeg on your `PATH`.
4. Write commit messages following [Conventional Commits](https://www.conventionalcommits.org/) in English and open a pull request.

## ⭐ Star History

If freemotion saved you a render bill, consider giving it a star. It helps other people find the project.

<a href="https://star-history.com/#douglasjunior/freemotion&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=douglasjunior/freemotion&type=Date&theme=dark">
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=douglasjunior/freemotion&type=Date" width="600">
  </picture>
</a>

## 📄 License

[MIT](LICENSE) © Douglas Nassif Roma Junior

---

## 🌐 Author & More Projects

<p align="center">
  <a href="https://douglasjunior.work">
    <img src="docs/portfolio-banner.svg" alt="Discover more open source projects by Douglas Junior" width="800" />
  </a>
</p>

<p align="center">
  Discover more open-source libraries, creative animation engines, and developer tools at <a href="https://douglasjunior.work"><b>douglasjunior.work</b></a>.
</p>
