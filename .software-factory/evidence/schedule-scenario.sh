#!/bin/sh
# The `schedule` gate's scenario, as a repeatable run.
#
# Usage: schedule-scenario.sh [report-path]
#
# Drives the *built* schedule plugin from a separate process, on a clock the
# probe moves, calling the errand workflow's own operation: a job puts one
# task on the queue when it is due, a restart does not put it there twice, and
# a gap the machine slept through is one catch-up under `once` and none under
# `skip`. The unit tests exercise the classes; this exercises the artifacts
# somebody would install. Emits the report .software-factory/evidence/schedule.json cites.
#
# A harness, not the actor. Who invokes it is what the manifest's `actor`
# records, and L3.GATE_HAS_FRESH_EVIDENCE refuses a manifest that credits the
# run to the harness itself.
set -eu

report=${1:-.software-factory/evidence/schedule-run.json}
repo=$(cd "$(dirname "$0")/../.." && pwd)
here=$(cd "$(dirname "$0")" && pwd)
for built in packages/core/dist/index.js plugins/file-queue/dist/index.js plugins/schedule/dist/index.js examples/workflow-errand/dist/index.js; do
  test -f "$repo/$built" || { echo "build it first: npm run build" >&2; exit 1; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

"$repo/node_modules/.bin/tsx" "$here/schedule/probe.ts" "$work" "$repo" "$report"
