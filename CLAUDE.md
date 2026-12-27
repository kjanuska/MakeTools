# MakeTools

Tauri 2 app: Vite + React + TypeScript frontend, Rust in `src-tauri/`.

## Before opening a PR

- Always run `bash scripts/check.sh` (typecheck, Vitest and `cargo test`) and fix every failure. Don't open a PR with failing checks.
- Run `npm run tauri build` only when touching `src-tauri/` config or bundling. On Linux it isn't required: the bundle target is Windows-oriented (releases build on `windows-latest`), so `cargo build` / `cargo test` is enough there.
- A new worktree has no `node_modules`; run `./cyrus-setup.sh` first.
- Keep the PR focused on its ticket. Mention the Linear issue ID in the PR title or description.
- In the PR description, say what changed, why, and how you verified it.
