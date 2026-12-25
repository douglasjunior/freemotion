import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

import { FAILED_START_EVENT, PROJECT_CHANGE_EVENT } from '../../src/shared/studio-events.js';
import { FIXTURE, REPO, startStudio, type Studio } from '../helpers.js';


// The package is a copy in `node_modules`, like the one that npm installs, because Vite treats those
// files differently. Inside the repository, so that it finds its dependencies.
const PROJECT = join(REPO, 'test/.tmp/timeline-e2e');
const PACKAGE = join(PROJECT, 'node_modules/freemotion');
const ENTRY_FILE = join(PROJECT, 'src/compositions.tsx');
const CAPTIONS_FILE = join(PROJECT, 'src/captions.ts');
const ENDING_FILE = join(PROJECT, 'src/timeline-ending.tsx');
const SEQUENCES = ['Scene', 'Opening', 'Broken', 'Loading', 'Ending, with a name that does not fit in its bar', 'Credits', 'Music'];

describe('studio timeline', () => {
  let studio: Studio;
  let browser: Browser;
  let page: Page;
  let requests: string[];
  let logs: string[];
  let errors: string[];

  const bar = (name: string) => page.getByLabel('Sequences').getByRole('button', { name, exact: true });
  const names = () => page.getByLabel('Sequences').getByRole('button').allTextContents();
  const boxes = () => Promise.all(SEQUENCES.map(name => bar(name).boundingBox()));

  beforeAll(async () => {
    rmSync(PROJECT, { recursive: true, force: true });
    for (const path of ['package.json', 'dist']) {
      cpSync(join(REPO, path), join(PACKAGE, path), { recursive: true });
    }
    for (const path of ['src', 'scroll.html']) {
      cpSync(join(FIXTURE, path), join(PROJECT, path), { recursive: true });
    }
    studio = await startStudio(PROJECT, { cli: join(PACKAGE, 'dist/node/cli.js') });
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await studio?.stop();
    rmSync(PROJECT, { recursive: true, force: true });
  });

  beforeEach(async () => {
    requests = [];
    logs = [];
    errors = [];
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('request', request => requests.push(request.url()));
    page.on('console', message => logs.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${studio.url}?composition=Timeline&frame=0`);
    await bar('Credits').waitFor();
  });

  afterEach(async () => {
    await page.close();
  });

  it('shows every sequence with the playhead on the first frame', async () => {
    await expect.poll(names).toEqual(SEQUENCES);
  });

  it('finds the sequences without running effects, loading files or reporting errors', async () => {
    expect(logs).not.toContain('Ending is mounted');
    expect(requests.filter(url => /ending\.(mp4|png|mp3)/.test(url))).toEqual([]);
    expect(errors).toEqual([]);
    await expect.poll(() => page.locator('[data-freemotion-stage]').count()).toBe(1);
  });

  it('keeps the bars in place when a sequence only appears later, and then keeps that one too', async () => {
    const before = await boxes();
    await page.keyboard.press('ArrowRight');
    await bar('Late').waitFor();
    await expect.poll(boxes).toEqual(before);

    await page.keyboard.press('ArrowLeft');
    await page.waitForURL(/frame=0/);
    await expect.poll(names).toEqual(['Late', ...SEQUENCES]);
  });

  it('finds the sequences that were waiting for data once it arrives', async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('captions')));
    await bar('Goodbye').waitFor();
    await expect.poll(async () => (await names()).sort()).toEqual([...SEQUENCES, 'Hello', 'Goodbye'].sort());
  });

  it('goes to the first frame of the sequence that is clicked', async () => {
    await bar('Credits').click();
    await page.waitForURL(/frame=11/);
  });

  it('leaves the other pages of the project as they are when a file fails to start', async () => {
    const source = readFileSync(ENDING_FILE, 'utf8');
    const connection = page.waitForEvent('websocket');
    await page.goto(`${studio.url}scroll.html`);
    await page.locator('[data-freemotion-stage]').first().waitFor();
    const devServer = await connection;
    const received = (event: string) => devServer.waitForEvent('framereceived', ({ payload }) => payload.includes(event));
    const failure = received(FAILED_START_EVENT);
    let change;
    try {
      writeFileSync(ENDING_FILE, `throw new Error('No API key');\n${source}`);
      await failure;
      change = received(PROJECT_CHANGE_EVENT);
    } finally {
      writeFileSync(ENDING_FILE, source);
    }
    await change; // A page that loads again closes this connection.
    expect(await page.locator('[data-freemotion-stage]').count()).toBe(2);
  });

  it('has the scrubber and the sequences on the same line of time', async () => {
    const scrubber = page.getByRole('slider', { name: 'Timeline' });
    const playhead = page.locator('[data-freemotion-playhead]');
    const { y, height } = (await scrubber.boundingBox())!;
    for (const [name, frame] of [['Music', 0], ['Credits', 11], ['Opening', 0]] as const) {
      const { x } = (await bar(name).boundingBox())!;
      await page.mouse.click(x + 1, y + height / 2);
      await expect.poll(() => scrubber.inputValue()).toBe(String(frame));
      await expect.poll(async () => (await playhead.boundingBox())!.x).toBeCloseTo(x, 0);
    }
    const music = (await bar('Music').boundingBox())!;
    await page.mouse.click(music.x + music.width - 1, y + height / 2);
    await expect.poll(() => scrubber.inputValue()).toBe('59');
  });

  it('keeps long names in one line, with the whole name in the title', async () => {
    const long = bar('Ending, with a name that does not fit in its bar');
    await expect.poll(() => long.getAttribute('title')).toBe('Ending, with a name that does not fit in its bar · 10–15');
    expect((await long.boundingBox())!.height).toBe((await bar('Music').boundingBox())!.height);
  });

  it('follows the edits of the project without reloading the page', async () => {
    const source = readFileSync(ENDING_FILE, 'utf8');
    const loads = requests.filter(url => url === page.url()).length;
    try {
      writeFileSync(ENDING_FILE, source.replace('name="Credits"', 'name="Thanks"'));
      await bar('Thanks').waitFor();
      await bar('Credits').waitFor({ state: 'detached' });
      expect(requests.filter(url => url === page.url())).toHaveLength(loads);
    } finally {
      writeFileSync(ENDING_FILE, source);
    }
  });

  it('shows an edit made while the project loads', async () => {
    const source = readFileSync(ENDING_FILE, 'utf8');
    const connection = page.waitForEvent('websocket');
    await page.route('**/timeline-ending.tsx*', async (route) => {
      const response = await route.fetch();
      const update = (await connection).waitForEvent('framereceived', ({ payload }) => payload.includes('"type":"update"'));
      writeFileSync(ENDING_FILE, source.replace('name="Credits"', 'name="Thanks"'));
      await update.catch(() => undefined); // It fails when the Studio loads again before that.
      await route.fulfill({ response });
    }, { times: 1 });
    try {
      await page.reload();
      await bar('Thanks').waitFor();
    } finally {
      writeFileSync(ENDING_FILE, source);
    }
    await bar('Credits').waitFor();
  });

  it('shows the last change of a file that changes twice in a row', async () => {
    const source = readFileSync(ENDING_FILE, 'utf8');
    try {
      const draft = page.waitForResponse(response => response.url().includes('/timeline-ending.tsx?'));
      writeFileSync(ENDING_FILE, source.replace('name="Credits"', 'name="Draft"'));
      await draft;
      writeFileSync(ENDING_FILE, source.replace('name="Credits"', 'name="Final"'));
      await bar('Final').waitFor();
    } finally {
      writeFileSync(ENDING_FILE, source);
    }
    await bar('Credits').waitFor();
  });

  it.each([
    ['the entry', ENTRY_FILE],
    ['a component', ENDING_FILE],
    ['a file without components', CAPTIONS_FILE],
  ])('shows the error when %s compiles but fails to start, and comes back once it is fixed', async (_, file) => {
    const source = readFileSync(file, 'utf8');
    try {
      writeFileSync(file, `throw new Error('No API key');\n${source}`);
      await page.getByText('No API key', { exact: true }).waitFor();
    } finally {
      writeFileSync(file, source);
    }
    await bar('Credits').waitFor();
  });

  it('shows the sequences of the composition that is chosen', async () => {
    await page.getByLabel('Composition').selectOption('Colors');
    await page.getByLabel('Sequences').waitFor({ state: 'detached' });
    await page.getByLabel('Composition').selectOption('Timeline');
    await bar('Credits').waitFor();
    await expect.poll(names).toEqual(SEQUENCES);
  });
});
