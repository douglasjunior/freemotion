import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium, type Browser, type FrameLocator, type Page, type WebSocket } from 'playwright-core';

import type { connectStudio, PickMode, StudioConnection, StudioError, StudioFrame, StudioPick, StudioSelection, StudioSnapshot, StudioState, StudioTimeline } from '../../src/embed/index.js';
import { BUILD_ERROR_EVENT } from '../../src/shared/studio-events.js';
import { FIXTURE, REPO, startStudio, type Studio } from '../helpers.js';


const CLIENT = join(REPO, 'dist/embed/index.js');
const PROJECT = join(REPO, 'test/.tmp/embed-e2e');
const ENTRY = join(PROJECT, 'src/compositions.tsx');
const OTHER = join(PROJECT, 'src/shot-mix.tsx');
const TIMELINE = join(PROJECT, 'src/timeline.tsx');
const ENDING = join(PROJECT, 'src/timeline-ending.tsx');

type Received = {
  ready: StudioSnapshot[];
  state: StudioState[];
  frame: StudioFrame[];
  timeline: StudioTimeline[];
  select: StudioSelection[];
  error: (StudioError | null)[];
};

declare global {
  interface Window {
    received: Received;
    studio: StudioConnection;
    connect: typeof connectStudio;
  }
}

/** The page around the Studio, as strict as a page without a bundler can be. */
const PAGE = `<!doctype html>
<meta charset="utf-8">
<input id="chat">
<iframe id="studio" width="1000" height="700" referrerpolicy="no-referrer"></iframe>
<script type="module" src="/page.js"></script>`;

const PAGE_SCRIPT = `
import { connectStudio } from '/embed.js';
const params = new URLSearchParams(location.search);
const iframe = document.querySelector('iframe');
const received = window.received = { ready: [], state: [], frame: [], timeline: [], select: [], error: [] };
iframe.src = params.get('studio');
window.connect = connectStudio;
window.studio = connectStudio(iframe, {
  origin: new URL(iframe.src).origin,
  onReady: event => received.ready.push(event),
  onState: event => received.state.push(event),
  onFrame: event => received.frame.push(event),
  onTimeline: event => received.timeline.push(event),
  onSelect: event => received.select.push(event),
  onError: event => received.error.push(event),
});`;

describe('a page that embeds the studio', () => {
  const server = createServer((req, res) => {
    const path = req.url!.split('?')[0];
    res.setHeader('Content-Security-Policy', 'script-src \'self\'');
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html').end(PAGE);
    } else {
      res.setHeader('Content-Type', 'text/javascript').end(path === '/embed.js' ? readFileSync(CLIENT) : PAGE_SCRIPT);
    }
  });
  let origin: string;
  let studio: Studio;
  let browser: Browser;
  let page: Page;
  let inside: FrameLocator;
  /** The Studio's connection to its server. */
  let devServer: WebSocket;

  const last = <Name extends keyof Received>(name: Name) => page.evaluate(key => window.received[key].at(-1), name) as Promise<Received[Name][number] | undefined>;
  const count = (name: keyof Received) => page.evaluate(key => window.received[key].length, name);
  const compositionIds = async () => (await last('ready'))?.compositions.map(({ id }) => id);
  const state = () => page.evaluate(() => window.studio.getState());
  const openPage = async (search = '?composition=Timeline&frame=0', url = studio.url) => {
    await page.goto(`${origin}/?studio=${encodeURIComponent(`${url}${search}`)}`);
    inside = page.frameLocator('#studio');
  };
  const connected = async () => {
    await page.waitForFunction(() => window.received?.ready.length > 0);
  };

  beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    rmSync(PROJECT, { recursive: true, force: true });
    cpSync(join(FIXTURE, 'src'), join(PROJECT, 'src'), { recursive: true });
    studio = await startStudio(PROJECT, { args: ['--embed-origin', origin] });
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await studio?.stop();
    server.close();
    rmSync(PROJECT, { recursive: true, force: true });
  });

  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1100, height: 800 }, hasTouch: true });
    page.on('websocket', socket => (devServer = socket));
  });

  afterEach(async () => {
    await page.close();
  });

  describe('connected', () => {
    beforeEach(async () => {
      await openPage();
      await connected();
    });

    it('receives the compositions, the state and the timeline', async () => {
      const ready = await last('ready');
      expect(ready!.compositions.map(({ id }) => id)).toContain('Colors');
      expect(ready!.compositions.find(({ id }) => id === 'Asset')).toMatchObject({ folder: 'Assets', width: 64, fps: 30, durationInFrames: 1 });
      expect(ready!.state).toMatchObject({ compositionId: 'Timeline', frame: 0, playing: false, loop: true, muted: false });
      expect(ready!.error).toBeNull();

      await expect.poll(() => last('timeline')).toMatchObject({
        sequences: expect.arrayContaining([{ name: 'Credits', track: 'text', from: 11, to: 15 }]),
      });
    });

    it('goes to a frame and to another composition', async () => {
      await page.evaluate(() => window.studio.seek(12));
      await inside.getByText('frame 12 / 59').waitFor();
      await expect.poll(() => last('frame')).toMatchObject({ frame: 12, playing: false });

      await page.evaluate(() => window.studio.seek(1000));
      await inside.getByText('frame 59 / 59').waitFor();

      await page.evaluate(() => window.studio.selectComposition('Colors', 3));
      await inside.getByText('frame 3 / 9').waitFor();
      await expect.poll(() => last('state')).toMatchObject({ compositionId: 'Colors' });
      await expect.poll(state).toMatchObject({ compositionId: 'Colors', frame: 3 });
    });

    it('runs commands in order, without waiting for each one', async () => {
      const { compositionId, frame, playing } = await page.evaluate(() => {
        void window.studio.selectComposition('Colors');
        void window.studio.seek(3);
        void window.studio.play();
        return window.studio.getState();
      });
      expect({ compositionId, playing }).toEqual({ compositionId: 'Colors', playing: true });
      expect(frame).toBeGreaterThanOrEqual(3);
    });

    it('follows what the person does in the studio', async () => {
      await inside.getByRole('button', { name: 'Credits' }).click();
      await expect.poll(() => last('frame')).toMatchObject({ frame: 11 });
      await expect.poll(() => last('select')).toMatchObject({ compositionId: 'Timeline', sequence: { name: 'Credits', from: 11, to: 15 } });

      await inside.getByRole('button', { name: 'Mute (M)' }).click();
      await expect.poll(() => last('state')).toMatchObject({ muted: true });
    });

    it('plays a part of the composition and stops at its last frame', async () => {
      await page.evaluate(() => window.studio.play({ from: 20, to: 30 }));
      await expect.poll(() => last('frame')).toMatchObject({ frame: 29, playing: false });
      const frames = await page.evaluate(() => window.received.frame.map(({ frame }) => frame));
      expect(Math.min(...frames)).toBeGreaterThanOrEqual(20);
      await inside.getByText('frame 29 / 59').waitFor();
    });

    it('plays, pauses and changes the options', async () => {
      await page.evaluate(() => window.studio.play());
      await expect.poll(() => last('state')).toMatchObject({ playing: true });
      await page.evaluate(() => window.studio.pause());
      await page.evaluate(() => window.studio.set({ loop: false, muted: true }));
      await expect.poll(state).toMatchObject({ playing: false, loop: false, muted: true });
    });

    it('tells whether the browser blocks the sound', async () => {
      const play = () => page.evaluate(() => window.studio.play());
      expect(await play()).toEqual({ audioBlocked: true });
      await inside.getByRole('button', { name: 'Pause (space)' }).click();
      expect(await play()).toEqual({ audioBlocked: false });
    });

    it('explains why a command is refused', async () => {
      const refusal = (command: 'composition' | 'range') => page.evaluate(which => (
        which === 'composition' ? window.studio.selectComposition('Missing') : window.studio.play({ from: 10, to: 10 })
      ).then(() => null, error => [error.name, error.reason, error.message]), command);
      expect(await refusal('composition')).toEqual(['StudioCommandError', 'unknown-composition', 'There is no composition "Missing".']);
      expect(await refusal('range')).toEqual(['StudioCommandError', 'invalid', 'There are no frames between "from" and "to".']);
    });

    it('leaves the keyboard to the page until someone clicks the studio or the page gives it', async () => {
      await page.locator('#chat').focus();
      await inside.locator('main').hover();
      await page.keyboard.type('a b');
      await expect.poll(() => page.locator('#chat').inputValue()).toBe('a b');
      await expect.poll(state).toMatchObject({ playing: false });

      await page.evaluate(() => window.studio.focus());
      await page.keyboard.press('ArrowRight');
      await inside.getByText('frame 1 / 59').waitFor();

      await page.locator('#chat').focus();
      await inside.locator('main').click();
      await page.keyboard.press('ArrowRight');
      await inside.getByText('frame 2 / 59').waitFor();
    });

    describe('range', () => {
      const highlight = () => inside.locator('[data-freemotion-range]');

      /** Drags over the timeline, from and to a part of the composition between 0 and 1. */
      const drag = async (from: number, to: number) => {
        const music = (await inside.getByRole('button', { name: 'Music' }).boundingBox())!; // It lasts as long as the composition.
        const y = music.y + music.height / 2;
        await page.mouse.move(music.x + music.width * from, y);
        await page.mouse.down();
        await page.mouse.move(music.x + music.width * to, y, { steps: 4 });
        await page.mouse.up();
      };

      it('is selected by dragging with Shift, without moving the playhead', async () => {
        await page.keyboard.down('Shift');
        await drag(0.755, 0.255);
        await page.keyboard.up('Shift');
        await expect.poll(() => last('state')).toMatchObject({ frame: 0, range: { from: 15, to: 46 } });
        expect(await count('select')).toBe(0);

        await page.keyboard.press('Escape');
        await highlight().waitFor({ state: 'detached' });
        await expect.poll(() => last('state')).toMatchObject({ range: null });
      });

      it('is selected from the space beside the sequences', async () => {
        await page.keyboard.down('Shift');
        await drag(1.01, 0.505);
        await page.keyboard.up('Shift');
        await expect.poll(() => last('state')).toMatchObject({ range: { from: 30, to: 60 } });
      });

      it('is not selected when Esc is pressed before the end', async () => {
        const music = (await inside.getByRole('button', { name: 'Music' }).boundingBox())!;
        await inside.locator('main').click();
        await page.keyboard.down('Shift');
        await page.mouse.move(music.x + 10, music.y + 5);
        await page.mouse.down();
        await page.mouse.move(music.x + 300, music.y + 5);
        await highlight().waitFor();
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await page.keyboard.up('Shift');
        await expect.poll(state).toMatchObject({ range: null });
      });

      it('is not selected without Shift', async () => {
        await drag(0.2, 0.5);
        await expect.poll(state).toMatchObject({ range: null });
      });

      it('is shown and cleared by the page, and belongs to one composition', async () => {
        await page.evaluate(() => window.studio.set({ range: { from: 30, to: 90 } }));
        await highlight().waitFor();
        await expect.poll(state).toMatchObject({ frame: 0, range: { from: 30, to: 60 } });

        await page.evaluate(() => window.studio.set({ range: null }));
        await highlight().waitFor({ state: 'detached' });

        await page.evaluate(() => window.studio.set({ range: { from: 0, to: 5 } }));
        await page.evaluate(() => window.studio.selectComposition('Colors'));
        await expect.poll(state).toMatchObject({ range: null });
      });
    });

    describe('pick', () => {
      const layer = () => inside.locator('[data-freemotion-pick]');

      /** Asks for a point or an area, and gives what the page receives in the end. */
      const pick = async (mode: PickMode) => {
        const picked = page.evaluate(value => window.studio.pick(value).catch(error => error.reason), mode);
        await layer().waitFor();
        return { picked };
      };
      const positionOf = async (x: number, y: number) => {
        const box = (await layer().boundingBox())!;
        return [box.x + box.width * x, box.y + box.height * y] as const;
      };

      beforeEach(async () => {
        await page.evaluate(() => window.studio.seek(3));
      });

      it('gives the point that is clicked, from 0 to 1, and the frame', async () => {
        const { picked } = await pick('point');
        await page.mouse.click(...await positionOf(0.25, 0.75));
        const { x, y, ...rest } = await picked as StudioPick;
        expect(rest).toEqual({ compositionId: 'Timeline', frame: 3 });
        expect(x).toBeCloseTo(0.25, 1);
        expect(y).toBeCloseTo(0.75, 1);
        await layer().waitFor({ state: 'detached' });
      });

      it('gives the area that is dragged, inside the picture', async () => {
        const { picked } = await pick('area');
        await page.mouse.move(...await positionOf(0.5, 0.5));
        await page.mouse.down();
        await page.mouse.move(...await positionOf(1.5, 0.1), { steps: 3 });
        await page.mouse.up();
        const { x, y, width, height } = await picked as Required<StudioPick>;
        expect(x).toBeCloseTo(0.5, 1);
        expect(y).toBeCloseTo(0.1, 1);
        expect(x + width).toBe(1);
        expect(height).toBeCloseTo(0.4, 1);
      });

      it.each(['click', 'tap'] as const)('does not let the composition receive the %s', async (action) => {
        const received = () => inside.locator('html').evaluate(({ dataset }) => dataset.received);
        await inside.locator('[data-freemotion-stage]').evaluate((stage) => {
          ['pointerdown', 'mousedown', 'click'].forEach(type => stage.addEventListener(type, () => {
            document.documentElement.dataset.received = type;
          }));
        });
        const { picked } = await pick('point');
        const point = await positionOf(0.5, 0.5);
        await (action === 'tap' ? page.touchscreen.tap(...point) : page.mouse.click(...point));
        await picked;
        // The next one does reach it, after whatever was left of the first one.
        expect(await received()).toBeUndefined();
        await page.mouse.click(...point);
        expect(await received()).toBe('click');
      });

      it('does not cover the studio after the page disconnects', async () => {
        const { picked } = await pick('area');
        await page.evaluate(() => window.studio.close());
        expect(await picked).toBe('disconnected');
        await layer().waitFor({ state: 'detached' });
      });

      it('is cancelled with Esc, by the page and by another pick', async () => {
        const first = await pick('point');
        await page.keyboard.press('Escape');
        expect(await first.picked).toBe('cancelled');
        await layer().waitFor({ state: 'detached' });

        const second = await pick('point');
        await page.evaluate(() => window.studio.cancelPick());
        expect(await second.picked).toBe('cancelled');
        await layer().waitFor({ state: 'detached' });

        const third = await pick('point');
        const fourth = await pick('area');
        expect(await third.picked).toBe('cancelled');
        await inside.locator('[data-freemotion-pick="area"]').waitFor();
        await page.evaluate(() => window.studio.cancelPick());
        expect(await fourth.picked).toBe('cancelled');
      });
    });

    it('connects again when the list of compositions changes', async () => {
      const source = readFileSync(ENTRY, 'utf8');
      try {
        writeFileSync(ENTRY, source.replace('id: \'Held\'', 'id: \'Renamed\''));
        await expect.poll(compositionIds).toContain('Renamed');
        await page.evaluate(() => window.studio.seek(4));
      } finally {
        writeFileSync(ENTRY, source);
      }
      await expect.poll(compositionIds).toContain('Held');
    });

    it('tells when the project stops compiling and when it works again', async () => {
      const source = readFileSync(ENDING, 'utf8');
      try {
        writeFileSync(ENDING, `${source}\nconst = ;`);
        await expect.poll(() => last('error')).toMatchObject({ kind: 'build', message: expect.stringContaining('timeline-ending.tsx') });

        // A change in another file does not fix this one.
        const checked = devServer.waitForEvent('framereceived', ({ payload }) => payload.includes(BUILD_ERROR_EVENT));
        writeFileSync(OTHER, `${readFileSync(OTHER, 'utf8')}\n`);
        await checked;
        await state(); // The Studio answers in order, so what it had to say about the error came before.
        expect(await last('error')).toMatchObject({ kind: 'build' });
      } finally {
        writeFileSync(ENDING, source);
      }
      await expect.poll(() => last('error')).toBeNull();
    });

    it.each(['captions.ts', 'captions.json'])('keeps what is on the screen when %s, that a component uses, does not compile', async (name) => {
      const file = join(PROJECT, 'src', name);
      const source = readFileSync(file, 'utf8');
      await page.evaluate(() => window.studio.set({ muted: true }));
      try {
        writeFileSync(file, `${source}\nconst = ;`);
        await expect.poll(() => last('error')).toMatchObject({ kind: 'build', file: `src/${name}` });
      } finally {
        writeFileSync(file, source);
      }
      await expect.poll(() => last('error')).toBeNull();
      await expect.poll(state).toMatchObject({ muted: true });
      expect(await count('ready')).toBe(1);
    });

    it('still reports a file that breaks while another one is fixed', async () => {
      const ending = readFileSync(ENDING, 'utf8');
      const other = readFileSync(OTHER, 'utf8');
      try {
        writeFileSync(ENDING, `${ending}\nconst = ;`);
        await expect.poll(() => last('error')).toMatchObject({ message: expect.stringContaining('timeline-ending.tsx') });

        writeFileSync(ENDING, ending);
        writeFileSync(OTHER, `${other}\nconst = ;`);
        await expect.poll(() => last('error')).toMatchObject({ kind: 'build', message: expect.stringContaining('shot-mix.tsx') });
      } finally {
        writeFileSync(ENDING, ending);
        writeFileSync(OTHER, other);
      }
      await expect.poll(() => last('error')).toBeNull();
    });

    it('does not mind a file with an error that the project no longer uses', async () => {
      const source = readFileSync(TIMELINE, 'utf8');
      const ending = readFileSync(ENDING, 'utf8');
      try {
        writeFileSync(ENDING, `${ending}\nconst = ;`);
        await expect.poll(() => last('error')).toMatchObject({ kind: 'build' });
        writeFileSync(TIMELINE, source.replace('import { Ending } from \'./timeline-ending\';', 'const Ending = () => null;'));
        await expect.poll(() => last('error')).toBeNull();
      } finally {
        writeFileSync(ENDING, ending);
        writeFileSync(TIMELINE, source);
      }
    });

    it('tells when a composition fails to draw and when it works again', async () => {
      const source = readFileSync(ENDING, 'utf8');
      await page.evaluate(() => window.studio.seek(12));
      try {
        writeFileSync(ENDING, source.replace('  return (', '  if (Date.now()) throw new Error(\'It broke\');\n  return ('));
        await expect.poll(() => last('error')).toMatchObject({ kind: 'render', compositionId: 'Timeline', message: 'It broke' });

        // An edit that leaves it broken is not a moment when it works.
        writeFileSync(ENDING, source.replace('  return (', '  if (Date.now()) throw new Error(\'Still broken\');\n  return ('));
        await expect.poll(() => last('error')).toMatchObject({ message: 'Still broken' });
        expect(await page.evaluate(() => window.received.error.map(error => error?.message ?? null))).toEqual([null, 'It broke', 'Still broken']);
      } finally {
        writeFileSync(ENDING, source);
      }
      await expect.poll(() => last('error')).toBeNull();
    });
  });

  it('connects to a project that does not compile, and again once it is fixed', async () => {
    const source = readFileSync(ENTRY, 'utf8');
    await openPage();
    await connected();
    try {
      writeFileSync(ENTRY, `${source}\nconst = ;`);
      await expect.poll(() => last('error')).toMatchObject({ kind: 'build' });
      await page.reload();
      await connected();
      await expect.poll(() => last('ready')).toMatchObject({ compositions: [], state: null, error: { kind: 'build' } });
    } finally {
      writeFileSync(ENTRY, source);
    }
    await expect.poll(() => last('ready')).toMatchObject({ state: { compositionId: 'Timeline' }, error: null });
  });

  it('tells when a file compiles but fails to start, and when it works again', async () => {
    const source = readFileSync(ENDING, 'utf8');
    await openPage();
    await connected();
    try {
      writeFileSync(ENDING, `throw new Error('No API key');\n${source}`);
      await expect.poll(() => last('error')).toMatchObject({ kind: 'load', message: 'No API key' });
    } finally {
      writeFileSync(ENDING, source);
    }
    await expect.poll(() => last('ready')).toMatchObject({ state: { compositionId: 'Timeline' }, error: null });
  });

  it('connects to a studio that is already open, and stops when it is closed', async () => {
    await openPage();
    await connected();
    await page.evaluate(origin => new Promise<void>((resolve) => {
      window.studio.close();
      window.studio = window.connect(document.querySelector('iframe')!, { origin, onReady: () => resolve() });
    }), new URL(studio.url).origin);
    const framesBefore = await count('frame');
    await page.evaluate(() => window.studio.seek(11));
    await expect.poll(state).toMatchObject({ frame: 11 });
    expect(await count('frame')).toBe(framesBefore);
  });

  it('does not take the answers to a connection that was closed', async () => {
    await openPage();
    await connected();
    const answer = await page.evaluate(origin => new Promise<StudioState>((resolve) => {
      // The answer to `play` takes longer, because the Studio has to try the sound.
      window.studio.play().catch(() => undefined);
      window.studio.close();
      const next = window.connect(document.querySelector('iframe')!, { origin, onReady: () => resolve(next.getState()) });
    }), new URL(studio.url).origin);
    expect(answer).toMatchObject({ compositionId: 'Timeline' });
  });

  it('refuses commands when the iframe is gone', async () => {
    await openPage();
    await connected();
    const reason = await page.evaluate(() => {
      document.querySelector('iframe')!.remove();
      return window.studio.getState().catch(error => error.reason);
    });
    expect(reason).toBe('disconnected');
  });

  it('receives nothing from a studio that does not allow it', async () => {
    const other = await startStudio(PROJECT, { args: ['--embed-origin', 'http://localhost:1'] });
    try {
      await openPage(undefined, other.url);
      await inside.getByRole('button', { name: 'Credits' }).click();
      await inside.getByText('frame 11 / 59').waitFor();
      expect(await count('ready')).toBe(0);
    } finally {
      await other.stop();
    }
  });
});
