import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

import { FIXTURE, REPO, startStudio, type Studio } from '../helpers.js';


// The package is a copy in `node_modules`, like the one that npm installs, because Vite treats those
// files differently. Inside the repository, so that it finds its dependencies.
const PROJECT = join(REPO, 'test/.tmp/timeline-e2e');
const PACKAGE = join(PROJECT, 'node_modules/freemotion');
const ENTRY_FILE = join(PROJECT, 'src/compositions.tsx');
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
    cpSync(join(FIXTURE, 'src'), join(PROJECT, 'src'), { recursive: true });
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

  it('shows the error of a project that does not load, and comes back once it is fixed', async () => {
    const source = readFileSync(ENTRY_FILE, 'utf8');
    try {
      const failure = page.waitForEvent('console', message => message.text().includes('No API key'));
      writeFileSync(ENTRY_FILE, `throw new Error('No API key');\n${source}`);
      await failure; // Vite keeps what was open.
      await page.reload();
      await page.getByText('No API key', { exact: true }).waitFor();
    } finally {
      writeFileSync(ENTRY_FILE, source);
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
