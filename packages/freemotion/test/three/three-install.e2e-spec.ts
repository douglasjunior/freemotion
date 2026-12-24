import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { REPO, run, startStudio } from '../helpers.js';


// Inside the monorepo the packages are workspace links, which Vite never pre-bundles, so this
// installs the packed tarballs with npm into a project created by `freemotion init`, outside the
// repository, the way users get them.
// The real path matters on Windows: the temporary folder may come as a short name (`RUNNER~1`), and
// Vite's dev server refuses to serve files from those.
const WORKSPACE = realpathSync.native(mkdtempSync(join(tmpdir(), 'freemotion-three-install-')));
const PROJECT = join(WORKSPACE, 'app');

/** Goes through a shell because, on Windows, npm and pnpm are scripts that only a shell can start. */
const shell = (command: string, cwd: string) => execSync(command, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });

const tarball = (prefix: string) => join(WORKSPACE, readdirSync(WORKSPACE).find(file => file.startsWith(prefix) && file.endsWith('.tgz'))!);

afterAll(() => rmSync(WORKSPACE, { recursive: true, force: true }));

it('opens a <ThreeCanvas> composition in the studio of a new project', async () => {
  const created = await run(['init', 'app'], WORKSPACE);
  expect(created.code, created.stderr).toBe(0);

  for (const dir of [REPO, join(REPO, '../three')]) {
    shell(`pnpm pack --pack-destination "${WORKSPACE}"`, dir);
  }
  const packages = `"${tarball('freemotion-')}" "${tarball('free-motion-three-')}" three "@react-three/fiber@^9"`;
  shell(`npm install ${packages} --ignore-scripts --no-audit --no-fund --loglevel error`, PROJECT);

  writeFileSync(join(PROJECT, 'src/Cube.tsx'), `import { ThreeCanvas } from '@free-motion/three';
import { useCurrentFrame, useVideoConfig } from 'freemotion';

const Box = () => {
  const frame = useCurrentFrame();
  return <mesh rotation-y={frame / 10}><boxGeometry /><meshBasicMaterial color="red" /></mesh>;
};

export const Cube = () => {
  const { width, height } = useVideoConfig();
  return <ThreeCanvas width={width} height={height} camera={{ position: [0, 0, 3] }}><Box /></ThreeCanvas>;
};
`);
  const compositions = join(PROJECT, 'src/compositions.tsx');
  writeFileSync(compositions, `import { Cube } from './Cube';\n${readFileSync(compositions, 'utf8').replace(
    'export default [helloWorld, story];',
    'export default [helloWorld, story, defineComposition({ id: \'Cube\', component: Cube, fps: 30, width: 128, height: 128, durationInFrames: 30 })];',
  )}`);

  const studio = await startStudio(PROJECT, { cli: join(PROJECT, 'node_modules/freemotion/dist/node/cli.js') });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${studio.url}?composition=Cube`);
    await page.locator('[data-freemotion-stage] canvas').waitFor({ timeout: 60_000 });
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await studio.stop();
  }
}, 600_000);
