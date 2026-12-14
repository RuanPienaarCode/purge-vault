#!/bin/bash
# Deploy the built artifacts into the vault and PROVE they landed (sha256).
# The vault comes from PURGE_VAULT_PATH.
# Deploying does not enable the plugin: do that in Obsidian.
set -euo pipefail
cd "$(dirname "$0")/.."
VAULT="${PURGE_VAULT_PATH:?set PURGE_VAULT_PATH to the vault folder}"
[ -d "$VAULT/.obsidian" ] || { echo "no .obsidian folder in $VAULT — is that a vault?" >&2; exit 1; }
DEST="$VAULT/.obsidian/plugins/purge"
[ -f main.js ] || { echo "main.js missing — run npm run build first" >&2; exit 1; }
stale=$(find src -type f -newer main.js | sort)
[ -z "$stale" ] || { echo "main.js is older than src/ — run npm run build first:" >&2; echo "$stale" >&2; exit 1; }
npm test >/dev/null || { echo "tests fail — not deploying. Run npm test." >&2; exit 1; }
mkdir -p "$DEST"
fail=0
for f in main.js styles.css manifest.json; do
  cp "$f" "$DEST/$f"
  a=$(shasum -a 256 "$f" | cut -d' ' -f1); b=$(shasum -a 256 "$DEST/$f" | cut -d' ' -f1)
  if [ "$a" = "$b" ]; then echo "  ok   $f  $a"; else echo "  DRIFT $f" >&2; fail=1; fi
done
[ "$fail" = 0 ] || exit 1
echo "Deployed to $DEST"
echo "In Obsidian: Settings → Community plugins → enable 'Purge', or reload it if it is already on."
