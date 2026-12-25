#!/bin/sh
# Installs the codex and hermes that scripts/contracts.ts pins, under
# ~/.local/share/amy-harnesses. `contracts:update` runs both binaries, and a
# clean runner has neither, so the contracts workflow calls this first. It
# needs uv: hermes refuses wheels and `uv tool install`, so it is run from a
# clone of its tag.
#
# On GitHub Actions the directory is added to the job's PATH; anywhere else
# the script fails, naming the line to add, while that directory is not on it.
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
# The version of one entry of the HARNESSES list, the one place it is written.
pinned() {
  sed -n "/name: \"$1\",/,/},/s/.*version: \"\([0-9][0-9.]*\)\".*/\1/p" "$repo/scripts/contracts.ts"
}
codex=$(pinned codex-app-server)
hermes=$(pinned hermes-cli)
if [ -z "$codex" ] || [ -z "$hermes" ]; then
  echo "scripts/contracts.ts pins no version this can read (codex: '$codex', hermes: '$hermes')" >&2
  exit 1
fi
if ! command -v uv >/dev/null 2>&1; then
  echo "hermes is installed with uv, which is not on your PATH: https://docs.astral.sh/uv/" >&2
  exit 1
fi

dir="$HOME/.local/share/amy-harnesses"
# Its own directory, so a codex or hermes already installed here is left alone.
target="$dir/bin"
# From nothing each time, so a second run never meets a half-made clone.
rm -rf "$dir"
mkdir -p "$dir" "$target"

npm install --prefix "$dir/codex" --ignore-scripts "@openai/codex@$codex"

# A clone and not an archive: `hermes --version` reads .git. Its dependencies
# are gated on Python 3.14 and newer.
git clone -q --depth 1 --branch "v$hermes" https://github.com/NousResearch/hermes-agent.git "$dir/hermes-agent"
(cd "$dir/hermes-agent" && uv sync --frozen --no-dev --python 3.14)

ln -sf "$dir/codex/node_modules/.bin/codex" "$target/codex"
ln -sf "$dir/hermes-agent/.venv/bin/hermes" "$target/hermes"
"$target/codex" --version
"$target/hermes" --version
if [ -n "${GITHUB_PATH:-}" ]; then
  echo "$target" >> "$GITHUB_PATH"
else
  case ":$PATH:" in
    *":$target:"*) ;;
    *)
      echo "codex and hermes are in $target, which is not on your PATH; add it:" >&2
      echo "  export PATH=\"$target:\$PATH\"" >&2
      exit 1
      ;;
  esac
fi
