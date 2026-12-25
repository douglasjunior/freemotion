import { defineConfig } from 'vitest/config';


/** Each area is a folder in test/, and a project that `--project <area>` runs on its own. */
const AREAS = ['front-end', 'back-end', 'cli', 'three'];

// The e2e suite drives the built CLI (dist/) against real projects: Vite builds, Chromium renders,
// ffmpeg encodes. Each file starts its own browser, so they run one at a time.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    globalSetup: './test/temp-dir.ts',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // The longest that `expect.poll` waits for its condition.
    expect: { poll: { timeout: 30_000 } },
    fileParallelism: false,
    projects: AREAS.map(area => ({
      extends: true,
      test: { name: area, include: [`test/${area}/**/*.e2e-spec.ts`] },
    })),
  },
});
