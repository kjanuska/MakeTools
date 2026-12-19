import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

export interface AvailableUpdate {
  version: string;
  notes: string;
  /** The full release notes on GitHub, if the release links them. */
  notesUrl: string | null;
  /** Downloads the installer. Progress is 0–1, or null if the size is unknown. */
  download(onProgress: (fraction: number | null) => void): Promise<void>;
  /** Installs what `download` fetched and restarts. On Windows the installer closes the app. */
  install(): Promise<void>;
}

// The last line of the release notes links the full notes (scripts/release-lib.mjs).
const FULL_NOTES_LINE = /(?:^|\n)\s*Full release notes: (https:\/\/github\.com\/\S+)\s*$/;

/** Splits the trailing "Full release notes: <url>" line off the notes. */
export function splitNotes(body: string | undefined): {
  notes: string;
  notesUrl: string | null;
} {
  const text = body?.trim() ?? "";
  const m = FULL_NOTES_LINE.exec(text);
  if (!m) return { notes: text, notesUrl: null };
  return { notes: text.slice(0, m.index).trim(), notesUrl: m[1] };
}

/** The running app's version (0.1.<commit count>, see scripts/version.mjs). */
export function currentVersion(): Promise<string> {
  return getVersion();
}

/** Asks the release server for a newer version. Null if this one is the latest. */
export async function findUpdate(): Promise<AvailableUpdate | null> {
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    ...splitNotes(update.body),
    async download(onProgress) {
      let total: number | undefined;
      let done = 0;
      await update.download((e) => {
        if (e.event === "Started") {
          total = e.data.contentLength;
          onProgress(total ? 0 : null);
        } else if (e.event === "Progress") {
          done += e.data.chunkLength;
          onProgress(total ? Math.min(1, done / total) : null);
        }
      });
    },
    async install() {
      await update.install();
      // On Windows the installer usually closes the app before this point.
      await relaunch();
    },
  };
}
