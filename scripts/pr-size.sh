#!/usr/bin/env bash
# Warns when a PR changes too many lines (added + deleted) to review
# comfortably. It never fails: some large PRs are legitimate. Tests count.
# Lockfiles and other generated files don't: mark those `linguist-generated`
# in .gitattributes.
#
#   bash scripts/pr-size.sh [base]     (default: origin/main)
set -euo pipefail

BASE="${1:-origin/main}"
LIMIT=400

lines=$(git diff --numstat "$BASE...HEAD" -- . \
  ':(exclude,attr:linguist-generated)' ':(exclude,attr:linguist-generated=true)' \
  | awk '{ n += $1 + $2 } END { print n + 0 }')

if [ "$lines" -gt "$LIMIT" ]; then
  large=true
  echo "::warning title=Large PR::$lines changed lines (limit $LIMIT, generated files not counted). Consider splitting it."
else
  large=false
  echo "$lines changed lines (limit $LIMIT, generated files not counted)."
fi

# Read by .github/workflows/pr-size.yml.
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "large=$large" >> "$GITHUB_OUTPUT"
fi
