import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  loadConfigFromFile,
  mergeConfig,
  normalizePath,
  searchForWorkspaceRoot,
  type InlineConfig,
  type Plugin,
  type PluginOption,
} from 'vite';

import { EMBED_OPTIONS_ID, type EmbedOptions } from '../shared/embed-options.js';
import { PROJECT_CHANGE_EVENT } from '../shared/studio-events.js';

import { buildErrorsPlugin } from './build-errors-plugin.js';
import { failedUpdatesPlugin } from './failed-updates-plugin.js';
import { packageVersion, PACKAGE_ROOT, RUNTIME_ENTRY, STUDIO_ENTRY } from './paths.js';


export const ENTRY_MODULE = 'virtual:freemotion/entry';

/**
 * Tells about a changed file once it stops changing. Otherwise the watcher ignores a change that comes
 * less than 50 ms after another, as when a formatter runs on save, and the studio keeps the old one.
 */
const WAIT_FOR_COMPLETE_FILES = { stabilityThreshold: 50, pollInterval: 10 };

const fsUrl = (path: string) => `/@fs/${normalizePath(path).replace(/^\//, '')}`;

const page = (title: string, head: string, body: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${title}</title>
    ${head}
  </head>
  <body style="margin: 0">
    <div id="root"></div>
    ${body}
  </body>
</html>
`;

/** Without any origin there is nothing in the page, and the studio neither listens nor speaks. */
function embedOptions(origins: readonly string[]): string {
  const options: EmbedOptions = { version: packageVersion(), origins };
  return origins.length > 0 ? `<script type="application/json" id="${EMBED_OPTIONS_ID}">${JSON.stringify(options)}</script>` : '';
}

const resolveFrom = (root: string) => (name: string) => createRequire(join(root, 'package.json')).resolve(name);

/**
 * `@free-motion/three` is excluded from pre-bundling so it shares the runtime, which also hides
 * its imports from the dependency scanner. Pre-bundle `three` and `@react-three/fiber` through it:
 * otherwise their CommonJS dependencies (`use-sync-external-store` through `zustand`) reach the
 * browser untransformed, and `three` would be bundled twice.
 */
export function threeOptimizeDeps(root: string, resolve: (name: string) => string = resolveFrom(root)): string[] {
  try {
    resolve('@free-motion/three');
  } catch {
    return [];
  }
  return ['@free-motion/three > three', '@free-motion/three > @react-three/fiber'];
}

/**
 * Wires a project into freemotion: `virtual:freemotion/entry` points at the project's entry file,
 * `freemotion` resolves to the same runtime the studio uses (one React context, one render-hold
 * registry), and the dev server answers `/` with the studio, which talks to the pages of `embedOrigins`
 * that show it in an iframe.
 */
export function freemotionPlugin(entry: string, embedOrigins: readonly string[] = []): Plugin {
  return {
    name: 'freemotion',
    enforce: 'pre',
    config(config) {
      const root = config.root ?? process.cwd();
      return {
        resolve: {
          alias: [{ find: /^freemotion$/, replacement: RUNTIME_ENTRY }],
          dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@free-motion/three'],
        },
        optimizeDeps: {
          entries: [entry],
          include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', ...threeOptimizeDeps(root)],
          exclude: ['freemotion', '@free-motion/three'],
        },
        server: {
          fs: { allow: [searchForWorkspaceRoot(root), PACKAGE_ROOT] },
          watch: config.server?.watch === null ? null : { awaitWriteFinish: WAIT_FOR_COMPLETE_FILES, ...config.server?.watch },
        },
      };
    },
    resolveId(id) {
      return id === ENTRY_MODULE ? entry : undefined;
    },
    hotUpdate: {
      order: 'post', // Vite's own plugins say which modules a new file changes.
      handler({ modules }) {
        if (this.environment.name === 'client' && modules.length > 0) {
          this.environment.hot.send({ type: 'custom', event: PROJECT_CHANGE_EVENT });
        }
      },
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0];
        if (req.method !== 'GET' || (path !== '/' && path !== '/index.html')) {
          next();
          return;
        }
        try {
          const html = page('freemotion studio', embedOptions(embedOrigins), `<script type="module" src="${fsUrl(STUDIO_ENTRY)}"></script>`);
          res.setHeader('Content-Type', 'text/html');
          res.end(await server.transformIndexHtml(req.url!, html));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

/** Emits `index.html` for the render build, pointing at the entry chunk and every stylesheet. */
export function renderHtmlPlugin(): Plugin {
  return {
    name: 'freemotion:render-html',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.values(bundle);
      const entry = files.find(file => file.type === 'chunk' && file.isEntry);
      if (!entry) {
        this.error('freemotion: the render build produced no entry chunk.');
      }
      const styles = files
        .filter(file => file.fileName.endsWith('.css'))
        .map(file => `<link rel="stylesheet" href="/${file.fileName}" />`)
        .join('\n    ');
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: page('freemotion render', styles, `<script type="module" src="/${entry.fileName}"></script>`),
      });
    },
  };
}

function pluginNames(plugins: readonly PluginOption[] | undefined): string[] {
  return (plugins ?? []).flatMap((plugin): string[] => {
    if (Array.isArray(plugin)) {
      return pluginNames(plugin);
    }
    return plugin && typeof plugin === 'object' && 'name' in plugin ? [plugin.name] : [];
  });
}

export type ViteConfigOptions = {
  readonly root: string;
  readonly entry: string;
  readonly command: 'serve' | 'build';
  /** A Vite config file to merge, `false` to ignore it. Default: the project's `vite.config.*`, if any. */
  readonly configFile?: string | false;
  /** Origins of the pages that can control the studio from around an iframe. */
  readonly embedOrigins?: readonly string[];
};

export type FreemotionViteConfig = InlineConfig & {
  readonly configDependencies?: readonly string[];
};

/**
 * The Vite config for a project: its own `vite.config.*` (for aliases, CSS tooling, extra plugins),
 * plus React and the freemotion plugin. React is only added when the project didn't add it.
 */
export async function createViteConfig({ root, entry, command, configFile, embedOrigins = [] }: ViteConfigOptions): Promise<FreemotionViteConfig> {
  const loaded = configFile === false
    ? null
    : await loadConfigFromFile({ command, mode: command === 'build' ? 'production' : 'development' }, configFile, root, 'silent');
  const user = loaded?.config ?? {};
  const hasReact = pluginNames(user.plugins).some(name => name.startsWith('vite:react'));
  const configDependencies = loaded ? Array.from(new Set([loaded.path, ...loaded.dependencies])) : [];
  return mergeConfig(user, {
    root,
    configFile: false,
    clearScreen: false,
    plugins: [
      ...(hasReact ? [] : [react()]),
      freemotionPlugin(entry, embedOrigins),
      failedUpdatesPlugin(),
      ...(embedOrigins.length > 0 ? [buildErrorsPlugin(entry)] : []),
    ],
    configDependencies,
  } satisfies FreemotionViteConfig);
}
