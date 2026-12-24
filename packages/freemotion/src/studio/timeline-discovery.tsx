import { use } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import type { AnyComposition } from '../runtime/composition.js';
import { DiscoveryBoundary } from '../runtime/discovery-boundary.js';
import { FrameProvider } from '../runtime/frame.js';
import { TimelineContext, type TimelineEntry } from '../runtime/timeline-registry.js';


const NeverReady = ({ promise }: { readonly promise: Promise<never> }) => use(promise);

type DiscoveryProps = {
  readonly composition: AnyComposition;
  /** Called each time React draws the composition from the start, as it does again after an error. */
  readonly onStart: () => (entry: TimelineEntry) => void;
};

const Discovery = ({ composition: { component: Composition, defaultProps, ...config }, onStart }: DiscoveryProps) => (
  <TimelineContext value={{ depth: 0, from: 0, to: config.durationInFrames, discover: onStart() }}>
    <FrameProvider config={config} frame={0}>
      <DiscoveryBoundary><Composition {...defaultProps} /></DiscoveryBoundary>
    </FrameProvider>
  </TimelineContext>
);

/**
 * Finds the named sequences of a composition, wherever the playhead is.
 *
 * It draws the composition once with all its sequences open, next to a component that never gets
 * ready. React only runs effects once everything around them is ready, so none of the project runs:
 * no sound, video or WebGL is opened. The elements belong to a document that is not on screen, which
 * does not load their files either. Only what the project puts in the page itself, with a portal, does.
 */
export function discoverTimeline(composition: AnyComposition): TimelineEntry[] {
  // By id, because <StrictMode> draws every component twice.
  let entries = new Map<string, TimelineEntry>();
  const onStart = () => {
    const found = new Map<string, TimelineEntry>();
    entries = found;
    return (entry: TimelineEntry) => void found.set(entry.id, entry);
  };

  // React keeps what waits for a promise as long as the promise exists, so each discovery has its own.
  const never = new Promise<never>(() => undefined);
  // The player reports the errors of the project, when it draws the frame that has them.
  const ignore = () => undefined;
  const container = document.implementation.createHTMLDocument().createElement('div');
  const root = createRoot(container, { onCaughtError: ignore, onUncaughtError: ignore, onRecoverableError: ignore });
  flushSync(() => root.render(
    <DiscoveryBoundary>
      <Discovery composition={composition} onStart={onStart} />
      <NeverReady promise={never} />
    </DiscoveryBoundary>,
  ));
  root.unmount();
  return [...entries.values()];
}
