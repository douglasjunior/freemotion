import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';


const FRONT_END = ['src/{runtime,studio}/**/*.spec.{ts,tsx}'];

// `vitest run` runs every project; CI picks the ones a pull request affects with `--project`.
export default defineConfig({
  resolve: { alias: { freemotion: fileURLToPath(new URL('./src/index.ts', import.meta.url)) } },
  test: {
    globals: true,
    root: './',
    projects: [
      { extends: true, test: { name: 'front-end', include: FRONT_END } },
      {
        extends: true,
        test: {
          name: 'node',
          include: ['src/**/*.spec.{ts,tsx}'],
          exclude: FRONT_END,
          globalSetup: './test/require-ffmpeg.ts',
        },
      },
    ],
  },
});
