import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { AudioAsset } from '../../shared/render-api.js';

import { download, locateAudio } from './audio-files.js';


const assetOf = (src: string): AudioAsset => ({
  id: src, src, startFrame: 0, trimBefore: 0, playbackRate: 1, loop: false, volumes: [[0, 1]],
});

describe('audio files', () => {
  const requests: string[] = [];
  let server: Server;
  let origin: string;
  let dir: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url!;
      requests.push(url);
      if (url.startsWith('/missing.mp3')) {
        res.writeHead(404).end();
      } else if (url === '/moved.mp3') {
        res.writeHead(302, { Location: '/song.mp3' }).end();
      } else if (url === '/stalled.mp3') {
        res.write('half');
      } else if (url === '/live.mp3') {
        const send = () => void (res.destroyed || res.write('more', () => setImmediate(send)));
        send();
      } else if (url === '/busy.mp3' && requests.length < 3) {
        res.writeHead(503).end();
      } else if (url === '/broken.mp3') {
        res.writeHead(200, { 'Content-Length': 100 });
        res.write('half', () => res.destroy());
      } else {
        res.end(`audio of ${url}`);
      }
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  beforeEach(() => {
    requests.length = 0;
    dir = mkdtempSync(join(tmpdir(), 'freemotion-download-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe('locateAudio', () => {
    const publicDir = resolve('/my/project/public');
    const options = () => ({ publicDir, downloadDir: dir, probe: () => ({ hasAudio: true, duration: 1 }) });
    const filesOf = async (...srcs: string[]) => (await locateAudio(srcs.map(assetOf), options())).map(({ src }) => src);

    it('finds local files in the public folder, or where an absolute path says', async () => {
      const absolute = resolve('/music/song.mp3');
      await expect(filesOf('clips/tone.wav', absolute)).resolves.toEqual([join(publicDir, 'clips/tone.wav'), absolute]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it('downloads each URL once, exactly as it was written', async () => {
      const url = `${origin}/my%20song.mp3?token=a%2Fb`;
      const [first, second, other] = await filesOf(url, url, `${origin}/my%20song.mp3?token=c`);

      expect(requests).toEqual(['/my%20song.mp3?token=a%2Fb', '/my%20song.mp3?token=c']);
      expect(second).toBe(first);
      expect(readFileSync(first!, 'utf8')).toBe('audio of /my%20song.mp3?token=a%2Fb');
      expect(readFileSync(other!, 'utf8')).toBe('audio of /my%20song.mp3?token=c');
    });

    it('says what it downloads', async () => {
      const onDownload = vi.fn();
      await locateAudio([assetOf(`${origin}/song.mp3?token=secret`), assetOf('local.mp3')], { ...options(), onDownload });
      expect(onDownload.mock.calls).toEqual([[`${origin}/song.mp3`]]);
    });

    it('fails when the URL has something else', async () => {
      const probe = () => ({ hasAudio: false, duration: 0 });
      await expect(locateAudio([assetOf(`${origin}/login?token=secret`)], { ...options(), probe }))
        .rejects.toThrow(`"${origin}/login" is not an audio file.`);
    });
  });

  describe('download', () => {
    const downloadFrom = (url: string, limits?: Parameters<typeof download>[2]) => download(url, join(dir, 'file'), { retryMs: 0, ...limits });

    it('follows redirects', async () => {
      await downloadFrom(`${origin}/moved.mp3`);
      expect(readFileSync(join(dir, 'file'), 'utf8')).toBe('audio of /song.mp3');
    });

    it('tries again when the server is busy', async () => {
      await downloadFrom(`${origin}/busy.mp3`);
      expect(readFileSync(join(dir, 'file'), 'utf8')).toBe('audio of /busy.mp3');
    });

    it('fails at once when the server refuses, without telling the query of a signed URL', async () => {
      await expect(downloadFrom(`${origin}/missing.mp3?token=secret`)).rejects.toThrow(`could not download "${origin}/missing.mp3": HTTP 404 Not Found.`);
      expect(requests).toHaveLength(1);
    });

    it('fails when the connection keeps dropping halfway', async () => {
      await expect(downloadFrom(`${origin}/broken.mp3`)).rejects.toThrow(/could not download/);
      expect(requests).toHaveLength(3);
    });

    it('fails when the server stops sending', async () => {
      await expect(downloadFrom(`${origin}/stalled.mp3`, { stallMs: 50 })).rejects.toThrow('the server sent nothing for 0.05 seconds.');
      expect(requests).toHaveLength(3);
    });

    it('fails at once when the file never ends', async () => {
      await expect(downloadFrom(`${origin}/live.mp3`, { totalMs: 50 })).rejects.toThrow('it did not finish in 0.05 seconds.');
      expect(requests).toHaveLength(1);
    });

    it('fails at once when the file can not be saved', async () => {
      await expect(download(`${origin}/song.mp3`, join(dir, 'missing/file'))).rejects.toThrow(/ENOENT/);
      expect(requests).toHaveLength(1);
    });

    it('says why it could not connect', async () => {
      const closed = createServer();
      await new Promise<void>(done => closed.listen(0, '127.0.0.1', done));
      const { port } = closed.address() as AddressInfo;
      await new Promise(done => closed.close(done));
      await expect(downloadFrom(`http://127.0.0.1:${port}/song.mp3`)).rejects.toThrow(/ECONNREFUSED/);
    });
  });
});
