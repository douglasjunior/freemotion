import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

import { failedUpdatesPlugin } from './failed-updates-plugin.js';


describe('failedUpdatesPlugin', () => {
  let root: string;
  let server: ViteDevServer;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'freemotion-updates-'));
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [failedUpdatesPlugin()],
      server: { middlewareMode: true, ws: false },
    });
  });

  afterAll(() => server.close());

  const served = async (file: string, code: string) => {
    writeFileSync(join(root, file), code);
    return (await server.environments.client.transformRequest(`/${file}`))!.code;
  };

  it.each(['import.meta.hot.accept();', 'import.meta.hot?.accept();'])('watches the modules that update on their own, with %s', async (code) => {
    await expect(served('scene.js', code)).resolves.toContain('freemotion:failed-update');
  });

  it('leaves the others as they are, because an audio worklet can\'t load what Vite adds for updates', async () => {
    await expect(served('worklet.js', 'registerProcessor(\'gain\', class {});')).resolves.not.toContain('import.meta.hot');
  });
});
