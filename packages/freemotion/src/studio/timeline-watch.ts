import type { AnyComposition } from '../runtime/composition.js';
import { getTimelineSnapshot, subscribeTimeline, type TimelineEntry } from '../runtime/timeline-registry.js';

import { discoverTimeline } from './timeline-discovery.js';
import type { TimelineEntries } from './timeline-layout.js';


type HotImportMeta = ImportMeta & {
  readonly hot?: { readonly on: (event: string, listener: () => void) => void; readonly off: (event: string, listener: () => void) => void };
};

/** React Refresh swaps the components of an edited file 16 ms after the file loads. */
const AFTER_REFRESH_MS = 50;

const keyOf = ({ name, track, from, to, depth }: TimelineEntry) => JSON.stringify([name, track, from, to, depth]);

/** Follows the named sequences of a composition through edits, loaded data and playback, until the function it returns is called. */
export function watchTimeline(composition: AnyComposition, onChange: (entries: TimelineEntries) => void): () => void {
  let discovered: readonly TimelineEntry[] | undefined;
  let late: readonly TimelineEntry[] = [];
  let mayFindMore = true;
  let timer: ReturnType<typeof setTimeout>;

  /** Late sequences stay after they unmount. One that changes with the frame only keeps its last position. */
  const addLate = (entries: readonly TimelineEntry[]) => {
    const known = new Set([...discovered ?? [], ...late].map(keyOf));
    const { size } = known;
    for (const entry of entries) {
      if (!known.has(keyOf(entry))) {
        known.add(keyOf(entry));
        late = [...late.filter(({ id }) => id !== entry.id), entry];
      }
    }
    return known.size > size;
  };

  const discover = () => {
    const previous = discovered ?? [];
    discovered = discoverTimeline(composition);
    mayFindMore = discovered.length > previous.length;
    const candidates = [...late, ...getTimelineSnapshot()];
    late = [];
    addLate(candidates);
    onChange({ discovered, late });
  };

  const discoverIn = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(discover, ms);
  };

  const onMounted = () => {
    const { length } = late;
    if (!discovered || !addLate(getTimelineSnapshot())) {
      return;
    }
    onChange({ discovered, late });
    // It may have been waiting for data that is ready now, and then the whole composition is worth another look.
    if (mayFindMore && late.length > length) {
      discoverIn(0);
    }
  };

  const onEdit = () => {
    discovered = undefined;
    late = [];
    discoverIn(AFTER_REFRESH_MS);
  };

  // Vite only provides `hot` to the files that have `import.meta.hot` in their code.
  const hot = (import.meta as HotImportMeta).hot;
  const unsubscribe = subscribeTimeline(onMounted);
  hot?.on('vite:afterUpdate', onEdit);
  discoverIn(0);
  return () => {
    clearTimeout(timer);
    unsubscribe();
    hot?.off('vite:afterUpdate', onEdit);
  };
}
