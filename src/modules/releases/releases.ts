// Releases: named groups of task files (e.g. "9am"). Pure functions only; every
// function returns a new list and never mutates its input.
//
// Rules:
// - A release name is trimmed, non-empty and unique, compared case-insensitively
//   ("9AM" and "9am" clash), since the names are free-form text shown side by side.
// - `files` holds task file NAMES as listed in the folder (e.g. "303.csv"), never
//   paths. File names are compared case-insensitively too (Windows file names are).
// - A file belongs to at most one release.

export interface Release {
  id: string;
  name: string;
  files: string[];
}

export type Result<T> = { ok: true; releases: Release[]; value: T } | { ok: false; error: string };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function nameError(name: string, releases: readonly Release[], exceptId?: string): string | null {
  if (name === "") return "Enter a name.";
  if (releases.some((r) => r.id !== exceptId && same(r.name, name))) return `A release named "${name}" already exists.`;
  return null;
}

/** The release that has `file`, or undefined. */
export function releaseOf(releases: readonly Release[], file: string): Release | undefined {
  return releases.find((r) => r.files.some((f) => same(f, file)));
}

export function createRelease(releases: readonly Release[], name: string, id: string): Result<Release> {
  const n = name.trim();
  const error = nameError(n, releases);
  if (error) return { ok: false, error };
  if (releases.some((r) => r.id === id)) return { ok: false, error: "That release id is already in use." };
  const release: Release = { id, name: n, files: [] };
  return { ok: true, releases: [...releases, release], value: release };
}

export function renameRelease(releases: readonly Release[], id: string, name: string): Result<null> {
  if (!releases.some((r) => r.id === id)) return { ok: false, error: "That release no longer exists." };
  const n = name.trim();
  const error = nameError(n, releases, id);
  if (error) return { ok: false, error };
  return { ok: true, releases: releases.map((r) => (r.id === id ? { ...r, name: n } : r)), value: null };
}

export function deleteRelease(releases: readonly Release[], id: string): Release[] {
  return releases.filter((r) => r.id !== id);
}

/**
 * Adds files to a release. Nothing is added if any file is already in another
 * release (the error names them); files already in this release are skipped.
 */
export function addFiles(releases: readonly Release[], id: string, files: readonly string[]): Result<null> {
  const target = releases.find((r) => r.id === id);
  if (!target) return { ok: false, error: "That release no longer exists." };
  const taken = files.filter((f) => {
    const owner = releaseOf(releases, f);
    return owner !== undefined && owner.id !== id;
  });
  if (taken.length) {
    const list = taken.map((f) => `${f} (in ${releaseOf(releases, f)!.name})`).join(", ");
    return { ok: false, error: `Already in another release: ${list}.` };
  }
  const next = [...target.files];
  for (const f of files) if (!next.some((x) => same(x, f))) next.push(f);
  return { ok: true, releases: releases.map((r) => (r.id === id ? { ...r, files: next } : r)), value: null };
}

export function removeFile(releases: readonly Release[], id: string, file: string): Release[] {
  return releases.map((r) => (r.id === id ? { ...r, files: r.files.filter((f) => !same(f, file)) } : r));
}

/** A task file was renamed: it stays in its release, in the same place. */
export function renameFileIn(releases: readonly Release[], from: string, to: string): Release[] {
  if (!releaseOf(releases, from)) return releases as Release[];
  return releases.map((r) => ({ ...r, files: r.files.map((f) => (same(f, from) ? to : f)) }));
}

/** A task file was deleted: it leaves its release. */
export function deleteFileIn(releases: readonly Release[], file: string): Release[] {
  if (!releaseOf(releases, file)) return releases as Release[];
  return releases.map((r) => ({ ...r, files: r.files.filter((f) => !same(f, file)) }));
}
