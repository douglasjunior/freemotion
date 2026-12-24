import type { StudioMessage, StudioState } from '../../embed/protocol.js';

import { EmbedChannel, type EmbeddedStudio } from './channel.js';
import { CommandRefusal } from './commands.js';


const PAGE = 'http://localhost:4000';

const state: StudioState = {
  compositionId: 'Intro', frame: 0, fps: 30, durationInFrames: 90, playing: false, loop: true, muted: false, range: null,
};

describe('EmbedChannel', () => {
  const page = { postMessage: vi.fn<(message: StudioMessage, origin: string) => void>() };
  let listen: (event: { source: unknown; origin: string; data: unknown }) => void;
  let channel: EmbedChannel;
  let run: ReturnType<typeof vi.fn<EmbeddedStudio['run']>>;

  /** The messages that the page received since the last time, without what is the same in all of them. */
  const received = () => page.postMessage.mock.calls.splice(0).map(([{ source: _source, version: _version, ...event }]) => event);
  const types = () => received().map(({ type }) => type);
  const post = (data: object, { source = page as unknown, origin = PAGE } = {}) =>
    listen({ source, origin, data: { target: 'freemotion-studio', version: 1, ...data } });

  const open = () => {
    channel.setState(state);
    channel.attach({ compositions: [], run });
    post({ type: 'hello' });
    received();
    run.mockClear();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    page.postMessage.mockClear();
    run = vi.fn<EmbeddedStudio['run']>();
    vi.stubGlobal('window', { parent: page, addEventListener: (_: string, listener: typeof listen) => (listen = listener) });
    channel = new EmbedChannel({ version: '1.2.3', origins: [PAGE] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('connection', () => {
    it('says nothing until the page says hello, and then only to that page', () => {
      channel.setState(state);
      channel.attach({ compositions: [], run });
      channel.setTimeline({ compositionId: 'Intro', sequences: [] });
      expect(received()).toEqual([]);

      post({ type: 'hello' });
      expect(page.postMessage.mock.calls.map(([, origin]) => origin)).toEqual([PAGE]);
      expect(received()).toEqual([
        expect.objectContaining({
          type: 'ready', freemotion: '1.2.3', compositions: [], state, timeline: { compositionId: 'Intro', sequences: [] }, error: null,
        }),
      ]);
    });

    it('answers a hello that came first once the Studio is ready', () => {
      post({ type: 'hello' });
      channel.setState(state);
      expect(received()).toEqual([]);
      channel.attach({ compositions: [], run });
      expect(types()).toEqual(['ready']);
    });

    it('answers every hello, as a page sends another after a reload, and forgets what it was picking', () => {
      open();
      post({ type: 'hello' });
      expect(types()).toEqual(['ready']);
      expect(run).toHaveBeenCalledWith({ type: 'cancel-pick' }, state);
    });

    it.each([
      ['another origin', {}, { origin: 'http://localhost:4001' }],
      ['another window', {}, { source: {} }],
      ['another version', { version: 2 }, {}],
      ['another target', { target: 'other' }, {}],
      ['a wrong request id', { requestId: {} }, {}],
    ])('ignores a hello from or for %s', (_, data, from) => {
      channel.setState(state);
      channel.attach({ compositions: [], run });
      post({ type: 'hello', ...data }, from);
      expect(received()).toEqual([]);
    });

    it.each([null, undefined, 'hello', 1])('ignores %s', (data) => {
      expect(() => listen({ source: page, origin: PAGE, data })).not.toThrow();
    });

    it('ignores commands before the hello', () => {
      channel.setState(state);
      channel.attach({ compositions: [], run });
      post({ type: 'pause' });
      expect(run).not.toHaveBeenCalled();
    });
  });

  describe('state', () => {
    beforeEach(open);

    it('sends the state when something other than the frame changes', () => {
      channel.setState({ ...state, muted: true });
      expect(received()).toEqual([{ type: 'state', ...state, muted: true }]);
      channel.setState({ ...state, muted: true, frame: 5 });
      expect(received()).toEqual([{ type: 'frame', compositionId: 'Intro', frame: 5, playing: false }]);
    });

    it('compares ranges by their frames, as a page can send back the one that it received', () => {
      channel.setState({ ...state, range: { from: 1, to: 5 } });
      channel.setState({ ...state, range: { from: 1, to: 5 } });
      expect(types()).toEqual(['state']);
    });

    it('sends the frame 10 times per second while it plays, and always the one where it stops', () => {
      const playing = { ...state, playing: true };
      channel.setState(playing);
      received();

      for (let frame = 1; frame <= 30; frame++) {
        vi.advanceTimersByTime(1000 / 30);
        channel.setState({ ...playing, frame });
      }
      const frames = received().map(event => (event.type === 'frame' ? event.frame : event.type));
      expect(frames.length).toBeGreaterThanOrEqual(7);
      expect(frames.length).toBeLessThanOrEqual(10);

      channel.setState({ ...playing, frame: 31 });
      expect(received()).toEqual([]);
      channel.setState({ ...state, frame: 31 });
      expect(received()).toContainEqual({ type: 'frame', compositionId: 'Intro', frame: 31, playing: false });
    });

    it('sends every frame that someone goes to', () => {
      [10, 11, 12].forEach(frame => channel.setState({ ...state, frame }));
      expect(types()).toEqual(['frame', 'frame', 'frame']);
    });

    it('sends the frame of another composition, even if it is the same one', () => {
      channel.setState({ ...state, frame: 5 });
      received();
      channel.setState({ ...state, compositionId: 'Outro', frame: 5 });
      expect(received()).toContainEqual({ type: 'frame', compositionId: 'Outro', frame: 5, playing: false });
    });

    it('forgets the timeline of the previous composition', async () => {
      channel.setTimeline({ compositionId: 'Intro', sequences: [] });
      channel.setState({ ...state, compositionId: 'Outro' });
      received();
      post({ type: 'get-timeline', requestId: 1 });
      await vi.waitFor(() => expect(page.postMessage).toHaveBeenCalled());
      expect(received()).toEqual([{ type: 'result', requestId: 1, ok: true, value: null }]);
    });
  });

  describe('errors', () => {
    const build = { kind: 'build', message: 'Unexpected token' };
    const render = { kind: 'render', message: 'x is undefined' };

    it('connects a page to a project that does not load', () => {
      post({ type: 'hello' });
      channel.setError('build', { message: build.message });
      expect(received()).toEqual([expect.objectContaining({ type: 'ready', state: null, compositions: [], error: build })]);
    });

    it('tells when an error appears and when there is none, the ones of the build first', () => {
      open();
      channel.setError('build');
      expect(received()).toEqual([]);
      channel.setError('render', { message: render.message });
      channel.setError('build', { message: build.message });
      channel.setError('build', { message: build.message });
      channel.setError('build');
      channel.setError('render');
      expect(received().map(event => event.type === 'error' && event.error)).toEqual([render, build, render, null]);
    });
  });

  describe('commands', () => {
    beforeEach(open);

    const answerTo = async (data: object) => {
      post({ requestId: 'a', ...data });
      await vi.waitFor(() => expect(page.postMessage).toHaveBeenCalled());
      return received()[0];
    };

    it('gives the state', async () => {
      expect(await answerTo({ type: 'get-state' })).toEqual({ type: 'result', requestId: 'a', ok: true, value: state });
    });

    it('runs the others in the Studio and answers with what it gives', async () => {
      run.mockResolvedValue({ audioBlocked: true });
      expect(await answerTo({ type: 'play', from: 3 })).toEqual({ type: 'result', requestId: 'a', ok: true, value: { audioBlocked: true } });
      expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'play', from: 3 }), state);
    });

    it.each([null, { from: 3, to: 9 }])('accepts the range %o', async (range) => {
      expect(await answerTo({ type: 'set', range })).toMatchObject({ ok: true });
      expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ range }), state);
    });

    it('says why it refuses a command', async () => {
      run.mockImplementation(() => {
        throw new CommandRefusal('unknown-composition', 'There is no composition "X".');
      });
      expect(await answerTo({ type: 'select-composition', compositionId: 'X' }))
        .toEqual({ type: 'result', requestId: 'a', ok: false, reason: 'unknown-composition', message: 'There is no composition "X".' });
    });

    it.each(['explode', 'constructor', '__proto__'])('does not support "%s"', async (type) => {
      expect(await answerTo({ type })).toMatchObject({ ok: false, reason: 'unsupported' });
    });

    it.each([
      { type: 'seek' },
      { type: 'seek', frame: '3' },
      { type: 'seek', frame: 1.5 },
      { type: 'seek', frame: NaN },
      { type: 'seek', frame: 1, compositionId: 2 },
      { type: 'select-composition' },
      { type: 'play', to: null },
      { type: 'set', loop: 'yes' },
      { type: 'set', range: { from: 1 } },
      { type: 'set', range: [1, 2] },
      { type: 'pick', mode: 'circle' },
    ])('refuses %o', async (command) => {
      expect(await answerTo(command)).toMatchObject({ ok: false, reason: 'invalid' });
      expect(run).not.toHaveBeenCalled();
    });

    it('picks nothing while there is an error instead of a picture', async () => {
      channel.setError('render', { message: 'x is undefined' });
      received();
      page.postMessage.mockClear();
      expect(await answerTo({ type: 'pick', mode: 'point' })).toMatchObject({ ok: false, reason: 'unavailable' });
    });

    it('answers nothing without a request id', async () => {
      post({ type: 'explode' });
      expect(await answerTo({ type: 'get-state' })).toMatchObject({ requestId: 'a' });
      expect(received()).toEqual([]);
    });

    it('is unavailable without a composition', async () => {
      channel = new EmbedChannel({ version: '1.2.3', origins: [PAGE] });
      channel.attach({ compositions: [], run });
      post({ type: 'hello' });
      received();
      expect(await answerTo({ type: 'pause' })).toMatchObject({ ok: false, reason: 'unavailable' });
    });
  });
});
