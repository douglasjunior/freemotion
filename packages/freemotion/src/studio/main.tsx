// Entry of `freemotion studio`, served by the Vite dev server with the project's compositions.
import { createRoot } from 'react-dom/client';

import { validateCompositions } from '../runtime/composition.js';
import { setEnvironment } from '../runtime/environment.js';
import { PROJECT_CHANGE_EVENT } from '../shared/project-change.js';

import { startEmbed } from './embed/start.js';
import type { HotImportMeta } from './hot.js';
import { ErrorPanel, Studio } from './studio.js';


setEnvironment({ isStudio: true, isPlayer: false });

const embed = startEmbed();
const root = createRoot(document.getElementById('root')!);

try {
  // Imported here, and not at the top, so that a project that doesn't load leaves the rest working.
  const { default: compositions } = await import('virtual:freemotion/entry');
  root.render(<Studio compositions={validateCompositions(compositions)} embed={embed} />);
} catch (reason) {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  // The next change may fix it.
  (import.meta as HotImportMeta).hot?.on(PROJECT_CHANGE_EVENT, () => location.reload());
  embed?.setError('render', { message: error.message, stack: error.stack });
  root.render(
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#09090d' }}>
      <ErrorPanel error={error} />
    </div>,
  );
}
