// A composition whose sequences are only mounted when the playhead reaches them.
import { defineComposition, Sequence, Series, useCurrentFrame } from 'freemotion';
import { StrictMode, Suspense, use } from 'react';

import { Ending } from './timeline-ending';


const never = new Promise<never>(() => undefined);
const Loading = () => use(never);

const Broken = (): never => {
  throw new Error('This scene is broken');
};

/** Its sequence only exists from the second frame on, on a track that no other sequence uses. */
const Late = () => (useCurrentFrame() > 0 ? <Sequence name="Late" track="clip" durationInFrames={1}><div /></Sequence> : null);

/** The captions arrive when the page gets a `captions` event. */
const captions = new Promise<readonly string[]>((resolve) => {
  window.addEventListener('captions', () => resolve(['Hello', 'Goodbye']), { once: true });
});
const Captions = () => use(captions).map((text, i) => <Sequence key={text} name={text} from={i * 30} durationInFrames={30}><div /></Sequence>);

const Timeline = () => (
  <StrictMode>
    <Sequence name="Music" track="sound"><div /></Sequence>
    <Sequence name="Scene" from={3} durationInFrames={4}><div /></Sequence>
    <Series>
      <Series.Sequence name="Opening" track="scene" durationInFrames={5}><Late /></Series.Sequence>
      <Series.Sequence name="Broken" track="scene" durationInFrames={2}><Broken /></Series.Sequence>
      <Series.Sequence name="Loading" track="scene" durationInFrames={3}><Loading /></Series.Sequence>
      <Series.Sequence name="Ending, with a name that does not fit in its bar" track="scene" durationInFrames={5}><Ending /></Series.Sequence>
    </Series>
    <Suspense><Captions /></Suspense>
  </StrictMode>
);

export default defineComposition({ id: 'Timeline', component: Timeline, fps: 30, width: 64, height: 64, durationInFrames: 60 });
