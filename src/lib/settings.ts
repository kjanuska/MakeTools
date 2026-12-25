import { LazyStore } from "@tauri-apps/plugin-store";
import type { BindingOverrides } from "./shortcuts";
import type { Release } from "../modules/releases/releases";

const store = new LazyStore("settings.json");
const MAKEBOT_PATH = "makebotPath";
const SHORTCUTS = "shortcuts";
const SITES = "sites";

export async function getMakebotPath(): Promise<string | null> {
  return (await store.get<string>(MAKEBOT_PATH)) ?? null;
}

export async function setMakebotPath(path: string): Promise<void> {
  await store.set(MAKEBOT_PATH, path);
  await store.save();
}

/** Shortcut changes on top of the defaults. */
export async function getShortcutOverrides(): Promise<BindingOverrides> {
  return (await store.get<BindingOverrides>(SHORTCUTS)) ?? {};
}

export async function setShortcutOverrides(overrides: BindingOverrides): Promise<void> {
  await store.set(SHORTCUTS, overrides);
  await store.save();
}

/** The global site list, or null if it was never saved (then it's seeded from the task files). */
export async function getSites(): Promise<string[] | null> {
  return (await store.get<string[]>(SITES)) ?? null;
}

export async function setSites(sites: readonly string[]): Promise<void> {
  await store.set(SITES, [...sites]);
  await store.save();
}

const SITE_NOTES = "siteNotes";

/** Free-text notes per site (global, shared by every task file that uses the site). */
export async function getSiteNotes(): Promise<Record<string, string>> {
  return (await store.get<Record<string, string>>(SITE_NOTES)) ?? {};
}

export async function setSiteNotes(notes: Readonly<Record<string, string>>): Promise<void> {
  await store.set(SITE_NOTES, { ...notes });
  await store.save();
}

const LOGS_PATH = "logsPath";

/** The make-engine `.jp` folder whose run folders hold the logs, or null if never chosen. */
export async function getLogsPath(): Promise<string | null> {
  return (await store.get<string>(LOGS_PATH)) ?? null;
}

export async function setLogsPath(path: string): Promise<void> {
  await store.set(LOGS_PATH, path);
  await store.save();
}

const RELEASES = "releases";

/** Releases per Makebot folder path (so another folder's file names never match). */
type ReleasesByPath = Record<string, unknown>;

/** The releases saved for one Makebot folder; empty if none. Throws if the stored data is unreadable. */
export async function getReleases(makebotPath: string): Promise<Release[]> {
  const all = await store.get<ReleasesByPath>(RELEASES);
  const list = all?.[makebotPath];
  if (list === undefined) return [];
  if (!isReleaseList(list)) throw new Error("the saved releases are in an unexpected format");
  return list;
}

export async function setReleases(makebotPath: string, releases: readonly Release[]): Promise<void> {
  const all = (await store.get<ReleasesByPath>(RELEASES)) ?? {};
  await store.set(RELEASES, { ...all, [makebotPath]: releases.map((r) => ({ ...r, files: [...r.files] })) });
  await store.save();
}

function isReleaseList(v: unknown): v is Release[] {
  return (
    Array.isArray(v) &&
    v.every(
      (r) =>
        r && typeof r.id === "string" && typeof r.name === "string" && Array.isArray(r.files) && r.files.every((f: unknown) => typeof f === "string"),
    )
  );
}
