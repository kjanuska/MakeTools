// `npm run release -- --summary "Faster loading" [--summary "..."] [--notes "Full notes"] [--draft] [--skip-tests]`
//
// --summary (one per bullet, required): the few things users will notice,
// shown in the app's update prompt with a link to the full notes. --notes: the
// full notes on the GitHub release (default: the commit subjects).
// --draft: leave a draft to try first, instead of offering it to users right away.
//
// Starts .github/workflows/release.yml, which builds the signed installer for
// the current commit on Windows and creates the GitHub release, so this works
// from any OS. Needs the GitHub CLI (`gh auth login`), see docs/RELEASING.md.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { inAppNotes, releasePageUrl, releaseRepo, tagFor } from "./release-lib.mjs";
import { ROOT, currentVersion, git, tauriConfig } from "./version.mjs";

function fail(msg) {
  console.error(`\nRelease stopped: ${msg}`);
  process.exit(1);
}

function gh(args, options) {
  return spawnSync("gh", args, { cwd: ROOT, encoding: "utf8", ...options });
}

function main() {
  const { values } = parseArgs({
    options: {
      summary: { type: "string", multiple: true, default: [] },
      notes: { type: "string", default: "" },
      draft: { type: "boolean", default: false },
      "skip-tests": { type: "boolean", default: false },
    },
  });
  if (!values.summary.some((s) => s.trim())) {
    throw new Error('add --summary "..." (one per bullet): the few things users will notice, for the in-app update prompt.');
  }

  const repo = releaseRepo(tauriConfig().plugins?.updater?.endpoints?.[0]);
  if (gh(["auth", "status"]).status !== 0) {
    throw new Error("the GitHub CLI isn't installed or logged in. Install it (https://cli.github.com) and run `gh auth login`.");
  }

  // GitHub builds what's pushed, so it has to be exactly what's here.
  if (git("status", "--porcelain")) throw new Error("there are uncommitted changes. Commit and push them first.");
  git("fetch", "--quiet", "--tags", "origin", "main");
  const commit = git("rev-parse", "HEAD");
  if (commit !== git("rev-parse", "origin/main")) {
    throw new Error("this commit isn't the latest one on origin/main. Push or pull first.");
  }

  const version = currentVersion();
  const tag = tagFor(version);
  if (git("tag", "--list", tag)) throw new Error(`${tag} was already released. Make a commit first.`);
  if (gh(["release", "view", tag, "--repo", repo]).status === 0) {
    throw new Error(`${tag} already has a draft. Publish it, or delete it first: gh release delete ${tag} --repo ${repo}`);
  }

  console.log(`Releasing Make Tools ${version} to ${repo}\n\nIn the app:\n${inAppNotes(values.summary, releasePageUrl(repo, version))}\n`);

  const inputs = {
    commit,
    summary: values.summary.join("\n"),
    notes: values.notes,
    draft: String(values.draft),
    skip_tests: String(values["skip-tests"]),
  };
  const started = gh(["workflow", "run", "release.yml", "--repo", repo, "--ref", "main", "--json"], {
    input: JSON.stringify(inputs),
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (started.status !== 0) throw new Error("couldn't start the release workflow.");

  console.log(`\nGitHub is building it: https://github.com/${repo}/actions/workflows/release.yml`);
  console.log(
    values.draft
      ? `It will be a draft. Try its installer, then publish it:\n  gh release edit ${tag} --repo ${repo} --draft=false --latest`
      : "Installed apps will offer it once the build finishes.",
  );
}

try {
  main();
} catch (e) {
  fail(e.message);
}
