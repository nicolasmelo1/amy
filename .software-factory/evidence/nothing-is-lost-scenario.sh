#!/bin/sh
# The `nothing-is-lost` gate's scenario, as a repeatable run.
#
# Usage: nothing-is-lost-scenario.sh [report-path] [--keep]
#
# Installs the executable onto a scratch machine, publishes a workflow whose
# discovery finds one ticket, and drives both: the built packages in
# processes of their own for the concurrency claims, and `amy add` +
# `amy run --max 1` for the pass that used to tick a queue it never
# discovered into.
#
# Nothing here needs a credential and nothing here reaches the internet.
#
# A harness, not the actor. Who invokes it is what the manifest's `actor`
# records, and L3.GATE_HAS_FRESH_EVIDENCE refuses a manifest that credits the
# run to the harness itself.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)

report=${1:-"$repo/.software-factory/evidence/nothing-is-lost-run.json"}
case "$report" in
  --keep) report="$repo/.software-factory/evidence/nothing-is-lost-run.json" ;;
  /*) ;;
  *) report="$PWD/$report" ;;
esac

keep=""
for argument in "$@"; do
  if [ "$argument" = "--keep" ]; then keep="--keep"; fi
done

# By its physical path: on macOS the temporary directory sits behind `/var`,
# and npm writes a `file:` dependency relative to whichever it was handed.
work=$(cd "$(mktemp -d)" && pwd -P)
cleanup() {
  if [ -z "$keep" ]; then rm -rf "$work"; else echo "work kept at $work" >&2; fi
}
trap cleanup EXIT INT TERM

mkdir -p "$work/bin" "$work/home"
AMY_INSTALL_LIB="$work/lib" AMY_TARBALLS="$work/tarballs" "$repo/scripts/install.sh" "$work/bin" >/dev/null
bin="$work/bin/amy"
test -x "$bin" || { echo "the installer produced no command" >&2; exit 1; }

tsx="$repo/node_modules/.bin/tsx"
"$tsx" "$here/lib/publish.ts" "$here/nothing-is-lost/finds-a-ticket" "$work/finds-a-ticket" >/dev/null
test -f "$work/finds-a-ticket/index.js" || { echo "the workflow fixture was not published" >&2; exit 1; }

# npm answers the @amykit names from the tarballs the command install made and
# pins the packed closure they reach — the stand-in installed-plugins uses. From
# the registry, this checkout's core would meet the plugins of the last release.
npm_real=$(command -v npm)
cat > "$work/bin/npm" <<STANDIN
#!/bin/sh
set -eu
args=""
for arg in "\$@"; do
  case "\$arg" in
    @amykit/*)
      stem=\$(printf '%s' "\${arg#@amykit/}" | sed 's/@.*//' | tr '/' '-')
      args="\$args '$work/tarballs/amykit-\$stem-'*'.tgz'"
      ;;
    *) args="\$args '\$arg'" ;;
  esac
done
prefix=""
previous=""
for arg in "\$@"; do
  if [ "\$previous" = "--prefix" ]; then prefix="\$arg"; fi
  previous="\$arg"
done
if [ -n "\$prefix" ] && [ -f "\$prefix/package.json" ]; then
  "$repo/node_modules/.bin/tsx" "$here/lib/pin-packed.ts" "\$prefix/package.json" "$work/tarballs" -- "\$@"
fi
status=0
eval "'$npm_real' \$args" || status=\$?
core="\$prefix/node_modules/@amykit/core"
if [ "\$status" = 0 ] && [ -n "\$prefix" ] && [ -d "\$core" ]; then
  rm -rf "\$core" && mkdir -p "\$core"
  tar xzf $work/tarballs/amykit-core-*.tgz -C "\$core" --strip-components=1
fi
exit "\$status"
STANDIN
chmod +x "$work/bin/npm"
export PATH="$work/bin:$PATH"

export HOME="$work/home"
mkdir -p "$HOME"
cd "$HOME"

NOTHING_IS_LOST_WORKFLOW="$work/finds-a-ticket" "$tsx" "$here/nothing-is-lost/drive.ts" "$here/nothing-is-lost" "$bin" "$report" $keep
