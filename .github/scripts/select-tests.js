// Chooses which tests CI runs, printed as step outputs. Pull requests run the tests affected by the
// files they change; anything else, such as a push to main, runs everything.
import { execFileSync } from 'node:child_process';


/**
 * The e2e areas (folders of packages/freemotion/test) affected by each path. Changing any path that
 * is not listed runs all of them: the runtime, for example, is used by every area.
 */
const AREAS_BY_PATH = {
  'README.md': [],
  'AGENTS.md': [],
  'CLAUDE.md': [],
  LICENSE: [],
  'docs/': [],
  '.github/assets/': [],

  'packages/three/README.md': [],
  'packages/three/': ['three'],

  'packages/freemotion/src/embed/': ['front-end'],
  'packages/freemotion/src/studio/embed/': ['front-end', 'three'],
  'packages/freemotion/src/studio/hot.': ['front-end', 'three'],
  'packages/freemotion/src/studio/keys.': ['front-end', 'three'],
  'packages/freemotion/src/studio/main.': ['front-end', 'three'],
  'packages/freemotion/src/studio/scrubber.': ['front-end', 'three'],
  'packages/freemotion/src/studio/studio': ['front-end', 'three'],
  'packages/freemotion/src/studio/theme.': ['front-end', 'three'],
  'packages/freemotion/src/studio/timeline': ['front-end', 'three'],
  'packages/freemotion/src/studio/use-studio-view.': ['front-end', 'three'],
  'packages/freemotion/src/node/build-errors-plugin.': ['front-end'],
  'packages/freemotion/src/node/compile-error.': ['front-end', 'three'],
  'packages/freemotion/src/node/failed-updates-plugin.': ['front-end', 'three'],
  'packages/freemotion/src/node/audio/': ['back-end'],
  'packages/freemotion/src/node/video/': ['back-end'],
  'packages/freemotion/src/node/init.': ['cli', 'three'],

  'packages/freemotion/test/front-end/': ['front-end'],
  'packages/freemotion/test/back-end/': ['back-end'],
  'packages/freemotion/test/cli/': ['cli'],
  'packages/freemotion/test/three/': ['three'],
};

function areasOf(file) {
  const path = Object.keys(AREAS_BY_PATH).find(prefix => file.startsWith(prefix));
  return path && AREAS_BY_PATH[path];
}

function selectTests() {
  const everything = { needed: true, unit: '', e2e: '' };
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') {
    return everything;
  }

  // GitHub checks out the merge of the pull request into its base, which is the first parent.
  const base = 'HEAD^1';
  const diff = execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD'], { encoding: 'utf8' });
  const areasByFile = diff.trim().split('\n').map(areasOf);
  if (areasByFile.includes(undefined)) {
    return everything;
  }

  const areas = [...new Set(areasByFile.flat())];
  return {
    needed: areas.length > 0,
    unit: `--changed ${base}`,
    e2e: areas.map(area => `--project ${area}`).join(' '),
  };
}

for (const [name, value] of Object.entries(selectTests())) {
  console.log(`${name}=${value}`);
}
