#!/usr/bin/env bash
# Prints the test areas a pull request affects, or every area on any other event. Needs the merge
# commit that GitHub checks out for pull requests and its parents (`fetch-depth: 2`).
#
# Only paths known to affect a single area narrow the run. Anything else runs every area: the runtime,
# for one, is used by the studio, the renderer and @free-motion/three alike.
set -euo pipefail

ALL='front-end back-end cli three'

if [[ "${GITHUB_EVENT_NAME:-}" != pull_request ]]; then
  echo "$ALL"
  exit
fi

files=$(git diff --name-only --no-renames HEAD^1 HEAD)
areas=''
while IFS= read -r file; do
  case "$file" in
    *.md | docs/* | LICENSE | .github/assets/*)
      ;;
    packages/three/*)
      areas+=' three' ;;
    packages/freemotion/src/studio/main.tsx | packages/freemotion/src/studio/studio.* | \
    packages/freemotion/src/studio/timeline* | packages/freemotion/src/studio/keys.* | \
    packages/freemotion/test/studio.e2e-spec.ts | packages/freemotion/test/scroll.e2e-spec.ts)
      areas+=' front-end' ;;
    packages/freemotion/src/node/audio/* | packages/freemotion/src/node/video/* | \
    packages/freemotion/src/node/ffmpeg.* | packages/freemotion/src/node/ordered-frames.*)
      areas+=' back-end' ;;
    packages/freemotion/src/node/init.* | packages/freemotion/test/init.e2e-spec.ts | \
    packages/freemotion/test/browser.e2e-spec.ts | packages/freemotion/test/cache.e2e-spec.ts)
      areas+=' cli' ;;
    *)
      echo "$ALL"
      exit ;;
  esac
done <<< "$files"

# In a fixed order, without repetitions.
for area in $ALL; do
  if [[ " $areas " == *" $area "* ]]; then
    echo "$area"
  fi
done | paste -sd ' ' -
