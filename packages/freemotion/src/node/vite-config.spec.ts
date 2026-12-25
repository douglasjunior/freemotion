import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin, PluginOption } from 'vite';

import { PROJECT_CHANGE_EVENT } from '../shared/studio-events.js';

import { RUNTIME_ENTRY } from './paths.js';
import { createViteConfig, ENTRY_MODULE, freemotionPlugin, renderHtmlPlugin, threeOptimizeDeps } from './vite-config.js';


const names = (plugins: PluginOption[] | undefined): string[] =>
  (plugins ?? []).flat(Infinity as 1).flatMap(plugin => (plugin && typeof plugin === 'object' && 'name' in plugin ? [plugin.name] : []));

describe('freemotionPlugin', () => {
  const plugin = freemotionPlugin('/project/src/compositions.tsx');

  it('tells the Studio about the changes in what the project uses, and not about other files, such as the images of a render', () => {
    const { handler } = plugin.hotUpdate as { handler: (options: { modules: object[] }) => void };
    const send = vi.fn();
    const change = (modules: object[]) => handler.call({ environment: { name: 'client', hot: { send } } }, { modules });
    change([]);
    expect(send).not.toHaveBeenCalled();
    change([{}]);
    expect(send).toHaveBeenCalledWith({ type: 'custom', event: PROJECT_CHANGE_EVENT });
  });

  it('points the virtual entry at the project file', () => {
    const resolveId = plugin.resolveId as (id: string) => string | undefined;
    expect(resolveId(ENTRY_MODULE)).toBe('/project/src/compositions.tsx');
    expect(resolveId('react')).toBeUndefined();
  });

  it('aliases freemotion to the shared runtime and dedupes React', () => {
    const config = (plugin.config as (config: object) => { resolve: { alias: { find: RegExp; replacement: string }[]; dedupe: string[] } })({ root: '/project' });
    expect(config.resolve.alias[0]).toEqual({ find: /^freemotion$/, replacement: RUNTIME_ENTRY });
    expect(config.resolve.dedupe).toEqual(['react', 'react-dom', 'three', '@react-three/fiber', '@free-motion/three']);
  });
});

describe('file watching', () => {
  const watchOf = (watch?: object | null) => {
    const config = freemotionPlugin('/x').config as (config: object) => { server: { watch: unknown } };
    return config({ root: '/project', server: { watch } }).server.watch;
  };

  it('waits for files to be complete, with the options of the project', () => {
    expect(watchOf()).toEqual({ awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 } });
    expect(watchOf({ usePolling: true })).toMatchObject({ usePolling: true, awaitWriteFinish: { stabilityThreshold: 50 } });
    expect(watchOf({ awaitWriteFinish: false })).toEqual({ awaitWriteFinish: false });
  });

  it('stays off in a project that turns it off', () => {
    expect(watchOf(null)).toBeNull();
  });
});

describe('threeOptimizeDeps', () => {
  it('pre-bundles three and React Three Fiber only when @free-motion/three is installed', () => {
    const missing = () => {
      throw new Error('Cannot find module');
    };
    expect(threeOptimizeDeps('/project', missing)).toEqual([]);
    expect(threeOptimizeDeps('/project', name => `/project/node_modules/${name}/index.js`))
      .toEqual(['@free-motion/three > three', '@free-motion/three > @react-three/fiber']);
  });
});

describe('embedding', () => {
  it('follows the build errors only when a page can hear about them', async () => {
    const pluginsWith = async (embedOrigins?: string[]) =>
      names((await createViteConfig({ root: '/project', entry: '/x', command: 'serve', configFile: false, embedOrigins })).plugins);
    expect(await pluginsWith()).not.toContain('freemotion:build-errors');
    expect(await pluginsWith(['http://localhost:4000'])).toContain('freemotion:build-errors');
  });
});

describe('renderHtmlPlugin', () => {
  it('emits an index.html for the entry chunk and its styles', () => {
    const emitted: { fileName: string; source: string }[] = [];
    const generateBundle = renderHtmlPlugin().generateBundle as (this: unknown, options: unknown, bundle: object) => void;
    const context = {
      emitFile: (file: { fileName: string; source: string }) => emitted.push(file),
      error: (message: string) => {
        throw new Error(message);
      },
    };
    generateBundle.call(context, {}, {
      'assets/render-page-abc.js': { type: 'chunk', isEntry: true, fileName: 'assets/render-page-abc.js' },
      'assets/vendor-def.js': { type: 'chunk', isEntry: false, fileName: 'assets/vendor-def.js' },
      'assets/style-123.css': { type: 'asset', fileName: 'assets/style-123.css' },
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.fileName).toBe('index.html');
    expect(emitted[0]!.source).toContain('<script type="module" src="/assets/render-page-abc.js"></script>');
    expect(emitted[0]!.source).toContain('<link rel="stylesheet" href="/assets/style-123.css" />');
  });
});

describe('createViteConfig', () => {
  it('adds React and freemotion', async () => {
    const config = await createViteConfig({ root: '/project', entry: '/project/src/compositions.tsx', command: 'serve', configFile: false });
    const plugins = names(config.plugins);
    expect(plugins.some(name => name.startsWith('vite:react'))).toBe(true);
    expect(plugins).toContain('freemotion');
    expect(config.configFile).toBe(false);
  });

  it('merges the project config without adding React twice', async () => {
    const root = mkdtempSync(join(tmpdir(), 'freemotion-vite-'));
    writeFileSync(join(root, 'vite.config.mjs'), `
      export default {
        resolve: { alias: { '@': '/src' } },
        plugins: [{ name: 'vite:react-babel' }, { name: 'custom' }],
      };
    `);
    const config = await createViteConfig({ root, entry: join(root, 'src/compositions.tsx'), command: 'build' });
    const plugins = names(config.plugins);
    expect(plugins.filter(name => name.startsWith('vite:react'))).toEqual(['vite:react-babel']);
    expect(plugins).toEqual(expect.arrayContaining(['custom', 'freemotion']));
    expect(config.resolve?.alias).toMatchObject({ '@': '/src' });
  });

  it('keeps a plugin object shape', () => {
    const plugin: Plugin = freemotionPlugin('/x');
    expect(plugin.enforce).toBe('pre');
  });
});
