import type { AnyComposition } from '../runtime/composition.js';

import { highlightedRange, initialView, updateView, type StudioView, type StudioViewAction } from './studio-view.js';


const composition = (id: string, durationInFrames: number): AnyComposition =>
  ({ id, component: () => null, defaultProps: {}, width: 64, height: 64, fps: 30, durationInFrames });

describe('updateView', () => {
  const intro = composition('Intro', 60);
  const outro = composition('Outro', 10);
  const start = initialView(intro, 0);

  /** The view after some actions, one after the other. */
  const after = (view: StudioView, ...actions: StudioViewAction[]) => actions.reduce(updateView, view);

  describe('seek', () => {
    it.each([[12, 12], [-5, 0], [1000, 59], [1.6, 2]])('to %d shows frame %d, paused', (frame, shown) => {
      expect(after(start, { type: 'play' }, { type: 'seek', frame })).toMatchObject({ frame: shown, playing: false });
    });
  });

  describe('playback', () => {
    it('repeats with loop and stops at the last frame without it', () => {
      const playing = after({ ...start, frame: 58 }, { type: 'play' });
      expect(after(playing, { type: 'advance', frames: 1 })).toMatchObject({ frame: 59, playing: true });
      expect(after(playing, { type: 'advance', frames: 3 })).toMatchObject({ frame: 1, playing: true });
      expect(after(playing, { type: 'toggle-loop' }, { type: 'advance', frames: 3 })).toMatchObject({ frame: 59, playing: false });
    });

    it('plays only a part, even with loop, and all of it the next time', () => {
      const part = after(start, { type: 'play', from: 20, to: 30 });
      expect(part).toMatchObject({ frame: 20, playing: true });
      const over = after(part, { type: 'advance', frames: 15 });
      expect(over).toMatchObject({ frame: 29, playing: false });
      expect(after(over, { type: 'toggle-play' }, { type: 'advance', frames: 15 })).toMatchObject({ frame: 44, playing: true });
    });

    it('starts over from the last frame, unless it is asked for', () => {
      const last = after(start, { type: 'seek', frame: 59 });
      expect(after(last, { type: 'toggle-play' })).toMatchObject({ frame: 0, playing: true });
      expect(after(last, { type: 'play', from: 59 })).toMatchObject({ frame: 59, playing: true });
    });
  });

  describe('show', () => {
    it('goes to the closest frame of the other composition and forgets what belonged to the previous one', () => {
      const part = after(start, { type: 'set', range: { from: 5, to: 8 } }, { type: 'play', from: 40, to: 50 });
      const shown = after(part, { type: 'show', composition: outro });
      expect(shown).toMatchObject({ composition: outro, frame: 0, playing: true, range: null });
      expect(after(shown, { type: 'advance', frames: 12 })).toMatchObject({ frame: 2, playing: true });
    });

    it('plays a shorter composition from the start, also without loop', () => {
      const playing = after({ ...start, frame: 40, loop: false }, { type: 'play' });
      const shown = after(playing, { type: 'show', composition: outro });
      expect(shown).toMatchObject({ frame: 0, playing: true });
      expect(after(shown, { type: 'advance', frames: 12 })).toMatchObject({ frame: 9, playing: false });
    });

    it('goes to the last frame when it is paused', () => {
      expect(after(start, { type: 'show', composition: outro, frame: 40 })).toMatchObject({ frame: 9, playing: false });
    });

    it('keeps the range in the same composition', () => {
      const range = { from: 5, to: 8 };
      expect(after(start, { type: 'set', range }, { type: 'show', composition: intro, frame: 3 })).toMatchObject({ frame: 3, range });
    });
  });

  describe('range', () => {
    const range = { from: 5, to: 10 };
    const selected = after(start, { type: 'set', range });

    it('goes from the first dragged frame to the one after the last, in any direction', () => {
      const dragging = after(selected, { type: 'start-drag', frame: 30 }, { type: 'move-drag', frame: 25 });
      expect(highlightedRange(dragging)).toEqual({ from: 25, to: 31 });
      expect(dragging.range).toEqual(range);
      expect(after(dragging, { type: 'end-drag', frame: 20 })).toMatchObject({ range: { from: 20, to: 31 }, drag: null, frame: 0 });
    });

    it('does not change with a click or when the pointer only passes by', () => {
      expect(after(selected, { type: 'start-drag', frame: 30 }, { type: 'end-drag', frame: 30 })).toEqual(selected);
      expect(after(selected, { type: 'move-drag', frame: 30 }, { type: 'end-drag', frame: 40 })).toEqual(selected);
    });

    it('is given up one step at a time: the drag and then the range', () => {
      const dragging = after(selected, { type: 'start-drag', frame: 30 }, { type: 'move-drag', frame: 40 });
      const cancelled = after(dragging, { type: 'cancel' });
      expect(cancelled).toEqual(selected);
      expect(after(cancelled, { type: 'end-drag', frame: 45 })).toEqual(selected);
      expect(after(cancelled, { type: 'cancel' })).toEqual(start);
    });
  });

  it('does nothing in a project without compositions', () => {
    const empty = initialView(undefined, 0);
    expect(after(empty, { type: 'play' }, { type: 'seek', frame: 3 })).toBe(empty);
  });
});
