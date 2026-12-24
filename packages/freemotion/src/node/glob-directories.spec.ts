import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { findGlobs, globDirectories, resolveGlob, type Glob } from './glob-directories.js';


describe('findGlobs', () => {
  it.each([
    ['one pattern', 'import.meta.glob(\'./shorts/*.json\')', ['./shorts/*.json']],
    ['type arguments', 'import.meta.glob<() => Promise<Short>>(`./shorts/*.json`)', ['./shorts/*.json']],
    ['a list with comments', 'import.meta.glob([\n  \'./a/**/*.json\', // the user\'s\n  /* old */ \'./[b]/*.json\',\n])', ['./a/**/*.json', './[b]/*.json']],
    ['excluded files', 'import.meta.glob([\'./a/*.json\', \'!./a/draft.json\'])', ['./a/*.json']],
    ['several calls', 'import.meta.glob(\'./a/*\'); import.meta.glob(\'./b/*\', { eager: true });', ['./a/*', './b/*']],
    ['none', 'console.log(import.meta.env, \'./a/*\')', []],
  ])('reads %s', (_, code, patterns) => {
    expect(findGlobs(code)).toEqual(patterns.map(pattern => ({ pattern })));
  });

  it('reads the base folder', () => {
    expect(findGlobs('import.meta.glob("./*.json", { eager: true, query: { raw: "" }, base: \'/content\' })'))
      .toEqual([{ pattern: './*.json', base: '/content' }]);
  });
});

describe('resolveGlob', () => {
  const folderOf = async (glob: Glob) => (await resolveGlob(glob, {
    root: '/home/Videos (2026)/app',
    importer: '/home/Videos (2026)/app/src/main.tsx',
    resolveId: async pattern => pattern.startsWith('@/') ? pattern.replace('@', '/home/Videos (2026)/app/src') : undefined,
  }));
  const inApp = (path: string, includesSubfolders = false) => ({ folder: `/home/Videos (2026)/app${path}`, includesSubfolders });

  it.each([
    ['the folder of the module', { pattern: './shorts/*.json' }, inApp('/src/shorts')],
    ['its parent', { pattern: '../shorts/*.json' }, inApp('/shorts')],
    ['the root', { pattern: '/shorts/one.json' }, inApp('/shorts')],
    ['subfolders', { pattern: './shorts/**/*.json' }, inApp('/src/shorts', true)],
    ['an alias', { pattern: '@/shorts/*/*.json' }, inApp('/src/shorts/', true)],
    ['a base in the root', { pattern: './*.json', base: '/content' }, inApp('/content')],
    ['a base next to the module', { pattern: './*.json', base: './content' }, inApp('/src/content')],
  ])('starts from %s, whatever the path of the project has', async (_, glob, expected) => {
    await expect(folderOf(glob)).resolves.toEqual(expected);
  });

  it('ignores what can not be resolved', async () => {
    await expect(folderOf({ pattern: 'unknown/*.json' })).resolves.toBeUndefined();
  });
});

describe('globDirectories', () => {
  let root: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'freemotion-glob-')));
    mkdirSync(join(root, 'shorts/2026'), { recursive: true });
    mkdirSync(join(root, 'shorts/node_modules/package'), { recursive: true });
    mkdirSync(join(root, 'shared/music'), { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const directoriesOf = async (folder: string, includesSubfolders: boolean) =>
    (await globDirectories({ folder: join(root, folder), includesSubfolders })).map(dir => resolve(dir)).sort();
  const inRoot = (...dirs: string[]) => dirs.map(dir => resolve(root, dir));

  it('is the folder, with the subfolders that the glob reaches', async () => {
    await expect(directoriesOf('shorts', false)).resolves.toEqual(inRoot('shorts'));
    await expect(directoriesOf('shorts', true)).resolves.toEqual(inRoot('shorts', 'shorts/2026'));
  });

  it('is only the closest folder that exists while it is missing', async () => {
    await expect(directoriesOf('longs/2026', true)).resolves.toEqual(inRoot('.'));
  });

  it('follows links, even in a loop', async () => {
    symlinkSync(join(root, 'shared'), join(root, 'shorts/linked'), 'junction');
    symlinkSync(join(root, 'shorts'), join(root, 'shared/loop'), 'junction');
    await expect(directoriesOf('shorts', true)).resolves.toEqual(inRoot('shorts', 'shorts/2026', 'shorts/linked', 'shorts/linked/music'));
  });
});
