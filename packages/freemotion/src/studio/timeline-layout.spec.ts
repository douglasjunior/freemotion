import type { SequenceTrack, TimelineEntry } from '../runtime/timeline-registry.js';

import { layoutTimeline } from './timeline-layout.js';


const entryOf = (name: string, from: number, to: number, rest: Partial<TimelineEntry> = {}): TimelineEntry =>
  ({ id: name, name, from, to, depth: 0, ...rest });

/** Names in each row of each lane. */
const layout = (discovered: readonly TimelineEntry[], late: readonly TimelineEntry[] = []) =>
  layoutTimeline({ discovered, late }).map(({ track, rows }) => [track, rows.map(row => row.map(({ name }) => name))]);

it('gives each track its own lane, in a fixed order', () => {
  expect(layout([
    entryOf('music', 0, 100, { track: 'sound' }),
    entryOf('intro', 0, 50, { track: 'scene' }),
    entryOf('title', 0, 50, { track: 'text' }),
    entryOf('other', 0, 50),
  ])).toEqual([
    [undefined, [['other']]],
    ['scene', [['intro']]],
    ['text', [['title']]],
    ['sound', [['music']]],
  ]);
});

it('shows a track that does not exist with the sequences without one', () => {
  expect(layout([entryOf('song', 0, 50, { track: 'music' as SequenceTrack })])).toEqual([[undefined, [['song']]]]);
});

it('puts the sequences that overlap in different rows, the outer one first', () => {
  expect(layout([
    entryOf('inner', 0, 30, { depth: 1 }),
    entryOf('second', 50, 100),
    entryOf('first', 0, 50),
  ])).toEqual([[undefined, [['first', 'second'], ['inner']]]]);
});

it('puts the late sequences above the others, without moving them', () => {
  const discovered = [entryOf('scene', 20, 40, { track: 'scene' }), entryOf('music', 0, 80, { track: 'sound' })];
  const lanes = [['scene', [['scene']]], ['sound', [['music']]]];
  expect(layout(discovered)).toEqual(lanes);
  expect(layout(discovered, [entryOf('late', 0, 30, { track: 'scene' })])).toEqual([[undefined, [['late']]], ...lanes]);
});

it('is empty without sequences', () => {
  expect(layout([])).toEqual([]);
});
