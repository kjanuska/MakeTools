# Versions, releases and auto-update

## Version number
The version is `major.minor.<commit count>`, for example `0.1.72`. `major.minor` comes from `version` in `src-tauri/tauri.conf.json`, and the patch number is `git rev-list --count HEAD`. That means every commit gets a higher version, and nothing has to be edited by hand.
- `npm run app-version` prints the current version.
- `npm run tauri dev` and `npm run tauri build` stamp it into the app (`scripts/tauri.mjs`). Settings → Updates shows it.
- For a big release, bump `major.minor` in `tauri.conf.json` (for example to `0.2.0`). The patch keeps counting commits, so the version still goes up.
- The `version` in `package.json` and `Cargo.toml` isn't used.

## How clients get updates
- On start, the app fetches `latest.json` from the updater endpoint in `tauri.conf.json` (`plugins.updater.endpoints`). If that version is newer, it asks "Update now / Later" and shows the short in-app notes with a link to the full ones.
- Update now first goes through the usual Save all / Discard / Cancel prompt for unsaved changes (Cancel postpones the update). It then downloads the installer, checks its signature, installs it and restarts. A progress modal covers the app meanwhile: a bar while downloading (indeterminate if the size is unknown), then a "restarting" message. It can't be dismissed. If the download or install fails, the modal closes, "Update failed" is shown, and the update stays available in Settings.
- Later keeps an "Update to X" button in Settings → Updates. That section also has "Check for updates".
- A failed check on start (for example when offline) is silent. A manual check shows the error.
- Clients only see a version once its release is published. Commits and draft releases don't reach them.

## One-time setup
1. **Signing key.** It's at `~/.tauri/make-tools.key`, outside the repo, with no password. It was generated on 2026-10-06, and its public key is in `tauri.conf.json`. **Back it up.** If it's lost, installed apps reject every future update, and clients have to reinstall by hand. Never commit it. GitHub Actions signs with a copy in the repo secret `TAURI_SIGNING_PRIVATE_KEY`, set with `gh secret set TAURI_SIGNING_PRIVATE_KEY --repo kjanuska/MakeTools < ~/.tauri/make-tools.key` (in PowerShell: `Get-Content -Raw $HOME\.tauri\make-tools.key | gh secret set TAURI_SIGNING_PRIVATE_KEY --repo kjanuska/MakeTools`).
2. **GitHub repo for releases:** [kjanuska/MakeTools](https://github.com/kjanuska/MakeTools), which also holds the code and is `origin`. Clients download without logging in, so it has to stay **public**. If it ever goes private, move the releases to a separate public repo and change the endpoint in `tauri.conf.json`.
3. Install the GitHub CLI and log in: `winget install GitHub.cli` (Mac: `brew install gh`), then `gh auth login`.
4. Clients need one manual install of a build that contains the updater (the first release). After that, updates arrive automatically.

## Publishing a release
`npm run release` works from any OS: it starts a GitHub Actions workflow (`.github/workflows/release.yml`) that builds and signs the installer on Windows. Commit and push to `main` first.
```
npm run release -- --summary "Big files open much faster" --summary "New app icon"
npm run release -- --summary "..." --notes "Full notes for GitHub"
npm run release -- --summary "..." --skip-tests
npm run release -- --summary "..." --draft
```
Once the build and its tests pass, the release is published and clients are offered the update on their next start. If anything fails, nothing is published.

With `--draft`, the result is a draft release, which clients don't see. Download its installer from the GitHub releases page and try it on Windows, then publish it:
```
gh release edit v0.1.100 --repo kjanuska/MakeTools --draft=false --latest
```

There are two sets of notes:
- **In the app** (`--summary`, required, one per bullet): a few short bullets about what users will see or feel, like "Big files open much faster". No technical details, no filler. The update prompt shows them, followed by a "Full release notes" link that opens the GitHub release in the browser (`tauri-plugin-opener`, allowed for `https://github.com/*` only). Apps from before 0.1.86 show the link as plain text.
- **On GitHub** (`--notes`, optional): the full, detailed notes. Without `--notes`, they're the commit subjects since the last release tag.

The script (`scripts/release.mjs`) refuses if there are uncommitted changes, if the commit isn't the latest on `origin/main`, or if this version already has a release or a draft. Then it starts the workflow, which:
1. Checks out that commit with the full history (the version is the commit count).
2. Runs `npm test`.
3. Builds the signed NSIS installer.
4. Writes `latest.json` and creates the GitHub release `v<version>` with both files (`scripts/publish.mjs`). GitHub creates the tag when the release is published.

The pure parts (version, names, `latest.json`) are in `scripts/release-lib.mjs` and are tested in `scripts/release-lib.test.mjs`.
