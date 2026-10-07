# Versions, releases and auto-update

## Version number
The version is `major.minor.<commit count>`, for example `0.1.72`. `major.minor` comes from `version` in `src-tauri/tauri.conf.json`, and the patch number is `git rev-list --count HEAD`. That means every commit gets a higher version, and nothing has to be edited by hand.
- `npm run app-version` prints the current version.
- `npm run tauri dev` and `npm run tauri build` stamp it into the app (`scripts/tauri.mjs`). Settings → Updates shows it.
- For a big release, bump `major.minor` in `tauri.conf.json` (for example to `0.2.0`). The patch keeps counting commits, so the version still goes up.
- The `version` in `package.json` and `Cargo.toml` isn't used.

## How clients get updates
- On start, the app fetches `latest.json` from the updater endpoint in `tauri.conf.json` (`plugins.updater.endpoints`). If that version is newer, it asks "Update now / Later" and shows the short in-app notes with a link to the full ones.
- Update now first goes through the usual Save all / Discard / Cancel prompt for unsaved changes (Cancel postpones the update). It then downloads the installer, checks its signature, installs it and restarts.
- Later keeps an "Update to X" button in Settings → Updates. That section also has "Check for updates".
- A failed check on start (for example when offline) is silent. A manual check shows the error.
- Clients only see a version once it's published with `npm run release`. Commits on their own don't reach them.

## One-time setup
1. **Signing key.** It's at `~/.tauri/make-tools.key`, outside the repo, with no password. It was generated on 2026-10-06, and its public key is in `tauri.conf.json`. **Back it up.** If it's lost, installed apps reject every future update, and clients have to reinstall by hand. Never commit it.
2. **GitHub repo for releases:** [kjanuska/MakeTools](https://github.com/kjanuska/MakeTools), which also holds the code and is `origin`. Clients download without logging in, so it has to stay **public**. If it ever goes private, move the releases to a separate public repo and change the endpoint in `tauri.conf.json`.
3. Install the GitHub CLI and log in: `winget install GitHub.cli`, then `gh auth login`.
4. Clients need one manual install of a build that contains the updater (the first release). After that, updates arrive automatically.

## Publishing a release
```
npm run release -- --summary "Big files open much faster" --summary "New app icon"
npm run release -- --summary "..." --notes "Full notes for GitHub"
npm run release -- --summary "..." --skip-tests
```

There are two sets of notes:
- **In the app** (`--summary`, required, one per bullet): a few short bullets about what users will see or feel, like "Big files open much faster". No technical details, no filler. The update prompt shows them, followed by a "Full release notes" link that opens the GitHub release in the browser (`tauri-plugin-opener`, allowed for `https://github.com/*` only). Apps from before 0.1.86 show the link as plain text.
- **On GitHub** (`--notes`, optional): the full, detailed notes. Without `--notes`, they're the commit subjects since the last release tag.

The script:
1. Refuses if there are uncommitted changes, or if this version was already released.
2. Runs `npm test`.
3. Builds the signed NSIS installer.
4. Writes `latest.json`.
5. Creates the GitHub release `v<version>` with both files.
6. Tags the commit locally.

The files are staged in `src-tauri/target/release/upload/`. The pure parts (version, names, `latest.json`) are in `scripts/release-lib.mjs` and are tested in `scripts/release-lib.test.mjs`.
