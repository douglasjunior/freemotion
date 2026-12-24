import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { REPO, run } from '../helpers.js';


// Inside the monorepo the packages are workspace links, which Vite never pre-bundles, so this
// installs the packed tarballs with npm into a project created by `freemotion init`, outside the
// repository, the way users get them.
// The real path matters on Windows: the temporary folder may come as a short name (`RUNNER~1`), and
// Vite's dev server refuses to serve files from those.
const WORKSPACE = realpathSync.native(mkdtempSync(join(tmpdir(), 'freemotion-three-install-')));
const PROJECT = join(WORKSPACE, 'app');

// On Windows, npm and pnpm are .cmd files, which only a shell can start.
const shell = process.platform === 'win32';

const pack = (dir: string) => {
  execFileSync('pnpm', ['pack', '--pack-destination', WORKSPACE], { cwd: dir, stdio: 'ignore', shell });
};

const tarball = (prefix: string) => join(WORKSPACE, readdirSync(WORKSPACE).find(file => file.startsWith(prefix) && file.endsWith('.tgz'))!);

afterAll(() => rmSync(WORKSPACE, { recursive: true, force: true }));

it('opens a <ThreeCanvas> composition in the studio of a new project', async () => {
  const created = await run(['init', 'app'], WORKSPACE);
  expect(created.code, created.stderr).toBe(0);

  pack(REPO);
  pack(join(REPO, '../three'));
  execFileSync('npm', [
    'install', tarball('freemotion-'), tarball('free-motion-three-'), 'three', '@react-three/fiber@9',
    '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel', 'error',
  ], { cwd: PROJECT, stdio: 'inherit', shell });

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

  const child = spawn(process.execPath, [join(PROJECT, 'node_modules/freemotion/dist/node/cli.js'), 'studio', '--port', '0', '--no-open'], { cwd: PROJECT });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = /Studio ready at (http:\/\/\S+)/.exec(output);
        if (match) resolve(match[1]!);
      });
      child.on('error', reject);
      child.on('exit', code => reject(new Error(`Studio exited with code ${code}:\n${output}`)));
    });
    browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${url}?composition=Cube`);
    await page.locator('[data-freemotion-stage] canvas').waitFor({ timeout: 60_000 });
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit'); // Windows does not delete the folder of a running program.
    }
  }
}, 600_000);
