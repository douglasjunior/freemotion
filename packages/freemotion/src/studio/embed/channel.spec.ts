import type { Mock } from 'vitest';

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
  let handlers: { [Type in keyof EmbeddedStudio['handlers']]: Mock<EmbeddedStudio['handlers'][Type]> };

  /** The messages that the page received since the last time, without what is the same in all of them. */
  const received = () => page.postMessage.mock.calls.splice(0).map(([{ source: _source, version: _version, ...event }]) => event);
  const types = () => received().map(({ type }) => type);
  const post = (data: object, { source = page as unknown, origin = PAGE } = {}) =>
    listen({ source, origin, data: { target: 'freemotion-studio', version: 1, ...data } });

  const open = () => {
    channel.setState(state);
    channel.attach({ compositions: [], handlers });
    post({ type: 'hello' });
    received();
    handlers['cancel-pick'].mockClear();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    page.postMessage.mockClear();
    handlers = {
      seek: vi.fn(),
      'select-composition': vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      set: vi.fn(),
      focus: vi.fn(),
      pick: vi.fn(),
      'cancel-pick': vi.fn(),
    };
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
      channel.attach({ compositions: [], handlers });
      channel.setTimeline({ compositionId: 'Intro', sequences: [] });
      expect(received()).toEqual([]);

      post({ type: 'hello' });
      expect(page.postMessage.mock.calls.map(([, origin]) => origin)).toEqual([PAGE]);
      expect(received()).toEqual([
        {
          type: 'ready',
          data: expect.objectContaining({ freemotion: '1.2.3', compositions: [], state, timeline: { compositionId: 'Intro', sequences: [] }, error: null }),
        },
      ]);
    });

    it('answers a hello that came first once the Studio is ready', () => {
      post({ type: 'hello' });
      channel.setState(state);
      expect(received()).toEqual([]);
      channel.attach({ compositions: [], handlers });
      expect(types()).toEqual(['ready']);
    });

    it('answers every hello, as a page sends another after a reload, and forgets what it was picking', () => {
      open();
      post({ type: 'hello' });
      expect(types()).toEqual(['ready']);
      expect(handlers['cancel-pick']).toHaveBeenCalledOnce();
    });

    it.each([
      ['another origin', {}, { origin: 'http://localhost:4001' }],
      ['another window', {}, { source: {} }],
      ['another version', { version: 2 }, {}],
      ['another target', { target: 'other' }, {}],
      ['a wrong request id', { requestId: {} }, {}],
    ])('ignores a hello from or for %s', (_, data, from) => {
      channel.setState(state);
      channel.attach({ compositions: [], handlers });
      post({ type: 'hello', ...data }, from);
      expect(received()).toEqual([]);
    });

    it.each([null, undefined, 'hello', 1])('ignores %s', (data) => {
      expect(() => listen({ source: page, origin: PAGE, data })).not.toThrow();
    });

    it('ignores commands before the hello', () => {
      channel.setState(state);
      channel.attach({ compositions: [], handlers });
      post({ type: 'pause' });
      expect(handlers.pause).not.toHaveBeenCalled();
    });
  });

  describe('state', () => {
    beforeEach(open);

    it('sends the state when something other than the frame changes', () => {
      channel.setState({ ...state, muted: true });
      expect(received()).toEqual([{ type: 'state', data: { ...state, muted: true } }]);
      channel.setState({ ...state, muted: true, frame: 5 });
      expect(received()).toEqual([{ type: 'frame', data: { compositionId: 'Intro', frame: 5, playing: false } }]);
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
        vi.advanceTimersByTime(34); // 30 frames per second
        channel.setState({ ...playing, frame });
      }
      const sent = Array.from({ length: 10 }, (_, i) => ({ type: 'frame', data: { compositionId: 'Intro', frame: 3 * (i + 1), playing: true } }));
      expect(received()).toEqual(sent);

      channel.setState({ ...playing, frame: 31 });
      expect(received()).toEqual([]);
      channel.setState({ ...state, frame: 31 });
      expect(received()).toContainEqual({ type: 'frame', data: { compositionId: 'Intro', frame: 31, playing: false } });
    });

    it('sends every frame that someone goes to', () => {
      [10, 11, 12].forEach(frame => channel.setState({ ...state, frame }));
      expect(types()).toEqual(['frame', 'frame', 'frame']);
    });

    it('sends the frame of another composition, even if it is the same one', () => {
      channel.setState({ ...state, frame: 5 });
      received();
      channel.setState({ ...state, compositionId: 'Outro', frame: 5 });
      expect(received()).toContainEqual({ type: 'frame', data: { compositionId: 'Outro', frame: 5, playing: false } });
    });

    it('forgets the timeline of the previous composition', async () => {
      channel.setTimeline({ compositionId: 'Intro', sequences: [] });
      channel.setState({ ...state, compositionId: 'Outro' });
      received();
      post({ type: 'get-timeline', requestId: 1 });
      await vi.waitFor(() => expect(page.postMessage).toHaveBeenCalled());
      expect(received()).toEqual([{ type: 'result', data: { requestId: 1, ok: true, value: null } }]);
    });
  });

  describe('errors', () => {
    const build = { kind: 'build', message: 'Unexpected token' };
    const render = { kind: 'render', message: 'x is undefined' };

    it('connects a page to a project that does not load', () => {
      post({ type: 'hello' });
      channel.setError('build', { message: build.message });
      expect(received()).toEqual([{ type: 'ready', data: expect.objectContaining({ state: null, compositions: [], error: build }) }]);
    });

    it('tells when an error appears and when there is none, the ones of the build first', () => {
      open();
      channel.setError('build', null);
      expect(received()).toEqual([]);
      channel.setError('render', { message: render.message });
      channel.setError('build', { message: build.message });
      channel.setError('build', { message: build.message });
      channel.setError('build', null);
      channel.setError('render', null);
      expect(received()).toEqual([render, build, render, null].map(data => ({ type: 'error', data })));
    });

    it('tells when the same error moves to another file', () => {
      open();
      const inFile = (file: string) => ({ file, message: build.message });
      channel.setError('build', inFile('src/a.json'));
      channel.setError('build', inFile('src/b.json'));
      expect(received().map(({ data }) => data)).toEqual([{ kind: 'build', ...inFile('src/a.json') }, { kind: 'build', ...inFile('src/b.json') }]);
    });
  });

  describe('commands', () => {
    beforeEach(open);

    const answerTo = async (type: string, data?: object) => {
      post({ type, data, requestId: 'a' });
      await vi.waitFor(() => expect(page.postMessage).toHaveBeenCalled());
      const [answer, ...others] = received();
      expect(others).toEqual([]);
      expect(answer).toMatchObject({ type: 'result', data: { requestId: 'a' } });
      return answer!.data;
    };

    it('gives the state', async () => {
      expect(await answerTo('get-state')).toEqual({ requestId: 'a', ok: true, value: state });
    });

    it('answers with what the Studio gives, or with null', async () => {
      handlers.play.mockResolvedValue({ audioBlocked: true });
      expect(await answerTo('play', { from: 3 })).toEqual({ requestId: 'a', ok: true, value: { audioBlocked: true } });
      expect(handlers.play).toHaveBeenCalledWith({ from: 3 }, state);
      expect(await answerTo('pause')).toEqual({ requestId: 'a', ok: true, value: null });
    });

    it.each([null, { from: 3, to: 9 }])('accepts the range %o', async (range) => {
      expect(await answerTo('set', { range })).toMatchObject({ ok: true });
      expect(handlers.set).toHaveBeenLastCalledWith({ range }, state);
    });

    it('says why the Studio refuses a command', async () => {
      handlers['select-composition'].mockImplementation(() => {
        throw new CommandRefusal('unknown-composition', 'There is no composition "X".');
      });
      expect(await answerTo('select-composition', { compositionId: 'X' }))
        .toEqual({ requestId: 'a', ok: false, reason: 'unknown-composition', message: 'There is no composition "X".' });
    });

    it.each(['explode', 'constructor', '__proto__'])('does not support "%s"', async (type) => {
      expect(await answerTo(type)).toMatchObject({ ok: false, reason: 'unsupported' });
    });

    it.each([
      ['seek', undefined],
      ['seek', { frame: '3' }],
      ['seek', { frame: NaN }],
      ['seek', { frame: 1, compositionId: 2 }],
      ['select-composition', {}],
      ['play', { to: null }],
      ['set', { loop: 'yes' }],
      ['set', { range: { from: 1 } }],
      ['set', { range: [1, 2] }],
      ['pick', { mode: 'circle' }],
    ] as const)('refuses %s with %o', async (type, data) => {
      expect(await answerTo(type, data)).toMatchObject({ ok: false, reason: 'invalid' });
      expect(handlers[type]).not.toHaveBeenCalled();
    });

    it('picks nothing while there is an error instead of a picture', async () => {
      channel.setError('render', { message: 'x is undefined' });
      received();
      expect(await answerTo('pick', { mode: 'point' })).toMatchObject({ ok: false, reason: 'unavailable' });
    });

    it('answers nothing without a request id', async () => {
      post({ type: 'explode' });
      expect(await answerTo('get-state')).toMatchObject({ ok: true });
    });

    it('is unavailable without a composition', async () => {
      channel = new EmbedChannel({ version: '1.2.3', origins: [PAGE] });
      channel.attach({ compositions: [], handlers });
      post({ type: 'hello' });
      received();
      expect(await answerTo('pause')).toMatchObject({ ok: false, reason: 'unavailable' });
    });
  });
});
