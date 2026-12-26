# AGENTS: freemotion

## Overview

**freemotion** makes videos with React. A composition is a React component whose output depends only on the current frame; the package ships the runtime that compositions import, a CLI (`init`, `studio`, `render`, `browser`) and a `<Player>` for web pages.

Everything in the repository is written in **English**: source code, identifiers, tests, comments, documentation and commit messages.

## Repository Structure

The repository is a pnpm monorepo. The root is private (shared ESLint config, `tsconfig.base.json`, CI); the published `freemotion` package lives in `packages/freemotion/`, and every path below is relative to it except `packages/three/`, which is a sibling package.

```text
packages/freemotion/
├── src/
│   ├── index.ts              # Public runtime API (what `import 'freemotion'` gives)
│   ├── runtime/              # Browser code imported by compositions
│   │   ├── frame.tsx         # Frame context: useCurrentFrame, useVideoConfig, FrameProvider
│   │   ├── stage.tsx         # <Stage>: one frame at native size (scoped border-box CSS)
│   │   ├── audio.tsx, audio-registry.ts, video.tsx, freeze.tsx, font.ts
│   │   ├── environment.ts, playback.tsx, context-bridge.tsx, timeline-registry.ts
│   │   ├── sequence.tsx      # <Sequence>, <Series>
│   │   ├── discovery-boundary.tsx
│   │   ├── interpolate.ts, easing.ts, spring.ts, random.ts
│   │   ├── delay-render.ts   # Render holds: delayRender/continueRender/cancelRender
│   │   ├── img.tsx, static-file.ts, absolute-fill.tsx
│   │   ├── composition.ts    # defineComposition, validateCompositions
│   │   ├── player.tsx        # <Player>
│   │   └── scroll.tsx        # useScrollFrame, <ScrollPlayer>, scrollProgress
│   ├── studio/               # Browser apps served/bundled by the CLI
│   │   ├── main.tsx, studio.tsx  # `freemotion studio`
│   │   ├── studio-view.ts    # What the Studio shows and every change to it (pure reducer)
│   │   ├── use-studio-view.ts # Keeps it in React and in the URL, and moves it forward while it plays
│   │   ├── timeline.tsx, scrubber.tsx, timeline-layout.ts, timeline-drag.ts, keys.ts, theme.ts, hot.ts
│   │   ├── timeline-discovery.tsx # Finds every named sequence of a composition for the timeline
│   │   ├── timeline-watch.ts # Keeps the timeline up to date with edits, loaded data and playback
│   │   ├── render-page.tsx   # Page the renderer drives in headless Chromium
│   │   ├── svg-recorder.ts   # Animated SVG: samples the stage's DOM after each frame, embeds styles and resources
│   │   ├── svg-export.ts     # Animated SVG: turns the samples into a <foreignObject> + CSS @keyframes document (pure)
│   │   └── embed/            # The Studio's side of the messages with a page that shows it in an iframe
│   ├── embed/                # `freemotion/embed`: the page's side, one file without imports, and the types of the messages
│   ├── shared/               # Used by the browser and by Node
│   │   ├── render-api.ts     # Contract between render-page (browser) and render.ts (Node)
│   │   └── audio-merge.ts, remote-url.ts, embed-options.ts, studio-events.ts
│   └── node/                 # The CLI (Node only)
│       ├── cli.ts            # bin entry
│       ├── args.ts           # Argument parsing and help texts
│       ├── vite-config.ts    # Vite plugin: virtual entry, runtime alias, studio HTML, render HTML
│       ├── build-errors-plugin.ts # Tells an embedded Studio what keeps the project from compiling
│       ├── failed-updates-plugin.ts # Tells the Studio when a file compiles but throws while it starts, to load it again
│       ├── compile-error.ts  # Finds what doesn't compile in a module and all that it imports
│       ├── render.ts         # Build → preview server → Chromium browsers → ffmpeg
│       ├── video/            # Frame server, decoding and LRU cache
│       ├── audio/            # Audio collection, planning and mixing
│       ├── progress.ts, eta.ts # Terminal and JSON progress, recent rendering speed and time left
│       ├── gl.ts, bundle-cache.ts, glob-directories.ts, public-dir.ts
│       ├── ordered-frames.ts # Parallel capture, in-order consumption, bounded memory
│       ├── memory.ts         # Reads the memory left on the machine and rates it
│       ├── browser-pool.ts   # Browsers of a render: one for each tab that is open
│       ├── tab-pool.ts       # Browser tabs of a render: opens and closes them as memory allows
│       ├── encoder.ts        # The ffmpeg that encodes the frames as they are drawn
│       ├── gif.ts            # GIF encoding from the captured frames, in two passes
│       ├── ffmpeg.ts         # Encoder arguments; finds ffmpeg (flag, env, project's ffmpeg-static, PATH)
│       ├── hardware.ts       # Selects and probes hardware encoders
│       ├── browser.ts, studio.ts, init.ts, project.ts, paths.ts, logger.ts
├── templates/default/        # What `freemotion init` copies (`_gitignore` becomes `.gitignore`)
├── test/                     # e2e suite, in a folder per area (front-end, back-end, cli, three), and its fixtures
├── tsconfig.json             # Type checks src/ and test/ (NodeNext)
├── tsconfig.build.json       # Emits dist/ from src/
└── tsconfig.projects.json    # Type checks templates/ and test/fixtures/ (bundler resolution)

packages/three/               # @free-motion/three (ThreeCanvas)
```

## How the Pieces Fit

- **One runtime instance.** The Vite plugin aliases `freemotion` to `dist/index.js`, and the studio and render page import the runtime by relative path inside `dist/`. Both resolve to the same files, so the project's components and the host share one React context and one render-hold registry. React is deduped for the same reason.
- **Everything derives from the frame.** Runtime code never keeps time on its own (no timers or CSS animations). The renderer draws frames in parallel tabs and in any order; the studio and the player jump to arbitrary frames.
- **Rendering pipeline** (`src/node/render.ts`): Vite build to a temp dir with `render-page` as input, `renderHtmlPlugin` writes `index.html`, Vite preview serves it, each tab `mount()`s the composition and, per frame, `setFrame()` renders with `flushSync`, waits for fonts, holds, images and two animation frames, then the tab is captured through CDP `Page.captureScreenshot` with `optimizeForSpeed` (several times faster than `page.screenshot`, same pixels). `produceInOrder` feeds PNGs to ffmpeg in order.
- **Video and audio.** A separate local frame server decodes video with ffmpeg, serves frames with CORS, and bounds decoded data with an LRU cache. Tabs collect audio assets and per-frame envelopes; the Node pipeline merges the observations, mixes tracks in batches with ffmpeg, and muxes audio with the video.
- **Render resources.** The machine must never run out of memory, whatever the composition: `MemoryMonitor` rates what is left, `TabPool` opens and closes tabs by it, `FrameService` limits the video decoders, and every ffmpeg runs with a bounded number of threads. Anything that grows with the length of a video or the number of assets needs a limit. The renderer recycles tabs after a configurable number of frames. `BrowserPool` gives each tab a browser of its own, because the tabs of one browser wait for each other to be captured. Bundle builds are cached and project public assets are served without copying. `--gl` selects Chromium's WebGL backend; `swangle` supports headless software rendering.
- **Three.** `useContextBridge` passes frame and playback contexts into the R3F reconciler. Environment and render holds are module state and cross reconcilers only when the runtime is shared. `ThreeCanvas` advances R3F from the composition frame and holds rendering during loading and drawing.
- **Animated SVG** (`--format svg`): one tab, frames in order; after each `setFrame()` the page records the stage's DOM (`svg-recorder.ts`) and at the end builds the file (`svg-export.ts`): the markup inside a `<foreignObject>`, and every value that changed between frames as `@keyframes` stepping at the frame rate. Elements are written once per contiguous run of frames they are rendered in, and what is inside them starts with a negative `animation-delay`, because Chromium only starts animations once every ancestor is displayed. No ffmpeg.
- **Studio state.** `updateView` (`studio/studio-view.ts`) has the rules for the frame, playback, loop, mute and the selected range. The keyboard, the buttons, the timeline and the page around the Studio only send it actions.
- **Studio timeline.** `discoverTimeline` draws the composition once, off screen and with every `<Sequence>` open, in a tree that React never finishes: no effect runs, so media and WebGL stay closed. Sequences report themselves through `TimelineContext`; the mounted ones also do it through `timeline-registry.ts`, which covers those that depend on the frame.
- **Embedding.** With `--embed-origin`, `EmbedChannel` (`studio/embed/channel.ts`) exchanges `postMessage`s with the page around the Studio: it keeps the last state, timeline and error, answers `hello` with all of them, and runs the commands with the handlers of `useEmbed`. That hook has all that the Studio needs to know about embedding, and reports its state from effects, so that messages never add a render. `src/embed/protocol.ts` has the types of both sides. Any new message goes there, in the README tables and in the client.
- **Errors must fail the render.** Render errors are caught through `onUncaughtError` in the render page; any `pageerror` in a tab also aborts.

## Conventions

- Audio identities must be stable across tabs and arbitrary frame order; do not use React `useId` for cross-tab asset identity.
- The repository uses pnpm workspaces (`pnpm-workspace.yaml`); keep the core and `packages/three` build and tests working together.
- ESM everywhere; relative imports in `src/` use the `.js` extension (NodeNext). Templates and fixtures use bundler resolution and extensionless imports.
- Style is enforced by ESLint with `@stylistic` (no Prettier). Run `pnpm lint:fix` before committing.
- `spring()` and `measureSpring()` return the same values as Remotion's.
- Public API changes go together with the README (API table, examples) and tests.
- Unit tests live next to the code as `*.spec.ts(x)` and run in Node; React output is checked with `renderToStaticMarkup`. Specs that run ffmpeg directly use `hasFfmpeg` from `test/ffmpeg.ts`. `test/temp-dir.ts` gives each run its own `tmpdir()` and deletes it in the end, so specs don't clean what they create there. Anything that needs Chromium or the CLI belongs in `test/<area>/*.e2e-spec.ts`, which runs against `dist/`. That suite runs on Linux, macOS and Windows, so it can't depend on Unix commands or paths.
- Tests never wait for a fixed time (`sleep`, `waitForTimeout`, forced delays): wait for the condition with `waitFor`, `act`, `find*` or Playwright's locators. What a page shows is read with `expect.poll`, never once, because it can change a moment later.
- Pull requests run only the tests they affect; pushes to `main` run all of them. `.github/scripts/select-tests.js` maps paths to e2e areas, and a path it does not list runs everything.
- Error messages are written for the user of the CLI: say what is wrong and what to do.

## Commands

| Command | What it does |
|---|---|
| `pnpm build` | Compiles the core and workspace packages |
| `pnpm ts` | Type checks the core, workspaces, templates and fixtures |
| `pnpm lint` / `pnpm lint:fix` | ESLint |
| `pnpm test` | Core and workspace unit tests |
| `pnpm test:e2e` | Builds, then runs the CLI against `packages/freemotion/test/fixtures/basic` (renders, studio, scroll page) and a fresh `init` project (needs ffmpeg) |
