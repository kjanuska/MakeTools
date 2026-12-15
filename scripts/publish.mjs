// The last step of .github/workflows/release.yml: puts the installer that
// `npm run tauri build` made, and the latest.json for the app's updater, on a
// GitHub release. Start releases with `npm run release`, not with this.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assetUrl,
  builtInstallerName,
  inAppNotes,
  installerAssetName,
  latestJson,
  notesFromSubjects,
  releasePageUrl,
  releaseRepo,
  tagFor,
} from "./release-lib.mjs";
import { ROOT, currentVersion, git, tauriConfig } from "./version.mjs";

const config = tauriConfig();
const repo = releaseRepo(config.plugins?.updater?.endpoints?.[0]);
const version = currentVersion();
const tag = tagFor(version);

const appNotes = inAppNotes((process.env.RELEASE_SUMMARY ?? "").split("\n"), releasePageUrl(repo, version));
const lastTag = git("tag", "--list", "v*", "--sort=-v:refname").split("\n")[0];
const notes =
  process.env.RELEASE_NOTES?.trim() ||
  notesFromSubjects(git("log", "--format=%s", ...(lastTag ? [`${lastTag}..HEAD`] : ["-20"])).split("\n"));

const releaseDir = join(ROOT, "src-tauri", "target", "release");
const built = join(releaseDir, "bundle", "nsis", builtInstallerName(config.productName, version));
const outDir = join(releaseDir, "upload");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const assetName = installerAssetName(version);
const installer = join(outDir, assetName);
const latest = join(outDir, "latest.json");
const notesFile = join(outDir, "notes.md");
copyFileSync(built, installer);
writeFileSync(
  latest,
  latestJson({
    version,
    notes: appNotes,
    pubDate: new Date().toISOString(),
    signature: readFileSync(`${built}.sig`, "utf8"),
    url: assetUrl(repo, version, assetName),
  }),
);
writeFileSync(notesFile, notes);

const args = ["release", "create", tag, installer, latest, "--repo", repo, "--target", git("rev-parse", "HEAD")];
args.push("--title", `Make Tools ${version}`, "--notes-file", notesFile);
args.push(process.env.RELEASE_PUBLISH === "true" ? "--latest" : "--draft");
execFileSync("gh", args, { cwd: ROOT, stdio: "inherit" });
