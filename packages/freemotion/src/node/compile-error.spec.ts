import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, normalizePath, type Plugin, type ViteDevServer } from 'vite';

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

  /** A plugin with a module that is not a file, and that fails. */
  const brokenModule = {
    name: 'broken-module',
    resolveId: (id: string) => id === 'virtual:broken' ? `\0${id}` : null,
    load: (id: string) => {
      if (id === '\0virtual:broken') {
        throw new Error('It broke');
      }
    },
  };

  /** A plugin that fails because of another file, and gives its path from the folder of the project. */
  const template: Plugin = {
    name: 'template',
    transform(_, id) {
      if (id.endsWith('.template')) {
        this.error({ message: 'Unknown color', loc: { file: 'colors.txt', line: 1, column: 0 } });
      }
    },
  };

  beforeAll(async () => {
    root = join(mkdtempSync(join(tmpdir(), 'freemotion-compile-')), 'project');
    mkdirSync(root);
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [brokenModule, template],
      css: { postcss: { plugins: [scanner()] } },
      server: { middlewareMode: true, ws: false },
    });
  });

  afterAll(() => server.close());

  const changed = (name: string) => server.moduleGraph.onFileChange(normalizePath(join(root, name)));

  const errorOf = async (files: Record<string, string>) => {
    for (const [name, code] of Object.entries(files)) {
      writeFileSync(join(root, name), code);
      changed(name);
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
    ['style', 'style.css', '@import "./missing.css";'],
  ])('finds the error of a %s file that another one imports, and says which file it is', async (_, name, code) => {
    await expect(errorOf({ 'entry.js': 'import "./middle.js";', 'middle.js': `import "./${name}";`, [name]: code }))
      .resolves.toEqual({ file: name, error: expect.any(Error) });
  });

  it('finds which file has the error when a style brings others into it', async () => {
    await expect(errorOf({ 'entry.js': 'import "./style.css";', 'style.css': '@import "./colors.css";', 'colors.css': 'a { color: red;' }))
      .resolves.toMatchObject({ file: 'colors.css' });
  });

  it('finds which file has the error when a plugin gives a relative path', async () => {
    await expect(errorOf({ 'entry.js': 'import "./card.template";', 'card.template': '', 'colors.txt': '' })).resolves.toMatchObject({ file: 'colors.txt' });
  });

  it('finds which file is missing when one that the project uses is deleted', async () => {
    const files = { 'entry.js': 'import "./deleted.js";', 'deleted.js': '' };
    await expect(errorOf(files)).resolves.toBeNull();
    rmSync(join(root, 'deleted.js'));
    changed('deleted.js');
    await expect(errorOf({})).resolves.toMatchObject({ file: 'deleted.js' });
  });

  it('gives the path of a file outside the project', async () => {
    await expect(errorOf({ 'entry.js': 'import "../shared.json";', '../shared.json': '["Hello"' })).resolves.toMatchObject({ file: '../shared.json' });
  });

  it('gives no file for a module that a plugin makes up', async () => {
    await expect(errorOf({ 'entry.js': 'import "virtual:broken";' })).resolves.toEqual({ file: undefined, error: expect.any(Error) });
  });

  it('does not mind a file that a style tool only reads', async () => {
    await expect(errorOf({ 'entry.js': 'import "./style.css";', 'style.css': 'a { color: red; }', 'unused.ts': 'const = ;' })).resolves.toBeNull();
    const { client } = server.environments;
    expect(client.moduleGraph.getModulesByFile(join(root, 'unused.ts'))?.size).toBe(1);
  });
});
