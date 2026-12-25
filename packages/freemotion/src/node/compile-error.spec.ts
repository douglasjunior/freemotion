import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

import { findCompileError } from './compile-error.js';


describe('findCompileError', () => {
  let root: string;
  let server: ViteDevServer;

  /** A style tool that reads the scripts to know which styles they use, as Tailwind does. */
  const scanner = () => ({
    postcssPlugin: 'scanner',
    Once: (_: unknown, { result }: { result: { messages: object[] } }) => {
      result.messages.push({ type: 'dependency', plugin: 'scanner', file: join(root, 'unused.ts') });
    },
  });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'freemotion-compile-'));
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      css: { postcss: { plugins: [scanner()] } },
      server: { middlewareMode: true, ws: false },
    });
  });

  afterAll(() => server.close());

  const errorOf = async (files: Record<string, string>) => {
    for (const [name, code] of Object.entries(files)) {
      writeFileSync(join(root, name), code);
      server.moduleGraph.onFileChange(join(root, name));
    }
    const { client } = server.environments;
    return findCompileError(client, await client.moduleGraph.ensureEntryFromUrl('/entry.js'));
  };

  it('finds nothing when everything compiles, also with files that import each other', async () => {
    await expect(errorOf({ 'entry.js': 'import "./scene.js";', 'scene.js': 'import "./entry.js";' })).resolves.toBeNull();
  });

  it.each([
    ['script', 'scene.ts', 'const = ;'],
    ['data', 'texts.json', '["Hello"'],
  ])('finds the error of a %s file that another one imports', async (_, name, code) => {
    await expect(errorOf({ 'entry.js': 'import "./middle.js";', 'middle.js': `import "./${name}";`, [name]: code })).resolves.toBeInstanceOf(Error);
  });

  it('does not mind a file that a style tool only reads', async () => {
    await expect(errorOf({ 'entry.js': 'import "./style.css";', 'style.css': 'a { color: red; }', 'unused.ts': 'const = ;' })).resolves.toBeNull();
    const { client } = server.environments;
    expect(client.moduleGraph.getModulesByFile(join(root, 'unused.ts'))?.size).toBe(1);
  });
});
