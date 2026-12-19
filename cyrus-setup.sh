#!/usr/bin/env bash
# Cyrus runs this in each new worktree after checkout (5 minute limit).
# Failures print clear messages; they don't block the worktree.
set -uo pipefail

for t in node npm cargo; do
  if ! command -v "$t" >/dev/null 2>&1; then
    echo "cyrus-setup: error: '$t' is missing from PATH; cannot set up MakeTools"
    exit 1
  fi
done

if ! npm ci --prefer-offline --no-audit --no-fund; then
  echo "cyrus-setup: error: 'npm ci' failed; node_modules is not usable"
  exit 1
fi

if ! cargo fetch --manifest-path src-tauri/Cargo.toml; then
  echo "cyrus-setup: warning: 'cargo fetch' failed (non-fatal)"
fi

echo "cyrus-setup: ready for ${LINEAR_ISSUE_IDENTIFIER:-unknown issue}"
