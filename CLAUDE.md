# MakeTools

Tauri 2 app: Vite + React + TypeScript frontend, Rust in `src-tauri/`.

## Before opening a PR

- Always run `npm run typecheck` and `npm test` (Vitest + `cargo test`), and fix any failures before opening a PR.
- Run `npm run tauri build` only when touching `src-tauri/` config or bundling. On Linux it isn't required: the bundle target is Windows-oriented (releases build on `windows-latest`), so `cargo build` / `cargo test` is enough there.
- A new worktree has no `node_modules`; run `./cyrus-setup.sh` first.
