#!/bin/sh
set -eu

app=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# Keep build dependencies outside the app folder: the Holm validator inspects
# the source tree and a local node_modules can exceed its ingestion budget.
work=$(mktemp -d "${TMPDIR:-/tmp}/graphiql-holm-build.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cp -R "$app/client/package.json" "$app/client/package-lock.json" \
  "$app/client/vite.config.mjs" "$app/client/index.html" \
  "$app/client/src" "$app/client/public" "$work/"
# Use the upstream GraphiQL logo on the loading screen without runtime fetching.
mkdir -p "$work/public/resources"
cp "$app/../packages/graphiql/resources/logo.svg" "$work/public/resources/logo.svg"
(
  cd "$work"
  npm ci --no-audit --no-fund
  npm run build -- --outDir "$app/web"
)
