import { defineConfig } from 'vitest/config';


const FRONT_END = ['test/{studio,scroll}.e2e-spec.ts'];
const CLI = ['test/{init,browser,cache}.e2e-spec.ts'];
const THREE = ['test/three*.e2e-spec.ts'];

// The e2e suite drives the built CLI (dist/) against real projects: Vite builds, Chromium renders,
// ffmpeg encodes. Each file starts its own browser, so they run one at a time.
// `vitest run` runs every project; CI picks the ones a pull request affects with `--project`. A new
// file belongs to `back-end` unless it is listed above.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    projects: [
      { extends: true, test: { name: 'front-end', include: FRONT_END } },
      {
        extends: true,
        test: {
          name: 'back-end',
          include: ['test/**/*.e2e-spec.ts'],
          exclude: [...FRONT_END, ...CLI, ...THREE],
        },
      },
      { extends: true, test: { name: 'cli', include: CLI } },
      { extends: true, test: { name: 'three', include: THREE } },
    ],
  },
});
