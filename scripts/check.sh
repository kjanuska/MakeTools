#!/usr/bin/env bash
# THE definition of "this change is OK" for MakeTools. CI runs it, and
# CLAUDE.md tells Cyrus to run it before opening a PR. Change the checks here,
# in one place.
set -euo pipefail

npm run typecheck
npm test            # Vitest + cargo test (see package.json)
