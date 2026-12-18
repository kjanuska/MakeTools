// Typed wrappers around the Rust file I/O commands (src-tauri/src/lib.rs).
// Shapes must match the serde output tested in src-tauri/src/fsops.rs.
import { invoke } from "@tauri-apps/api/core";
import type { LineGroup, LogEntry, LogLine, LogSearchResult, LogSummary } from "./formats/logs";

export type LineEnding = "none" | "lf" | "crlf" | "mixed";

export interface FileEntry {
  name: string;
  path: string;
  size: number;
  modifiedMs: number;
}

export interface TextFile {
  /** Exact file contents, including a BOM if present. */
  text: string;
  lineEnding: LineEnding;
  hasBom: boolean;
}

export interface BackupEntry {
  id: string;
  createdMs: number;
  size: number;
}

/** Files directly in `dir` with the given extension (no dot), sorted by name. */
export function listFiles(dir: string, extension: string): Promise<FileEntry[]> {
  return invoke("list_files", { dir, extension });
}

/** Reads a file verbatim. Rejects files that are not valid UTF-8. */
export function readText(path: string): Promise<TextFile> {
  return invoke("read_text", { path });
}

/**
 * Writes `text` exactly as given (no line-ending conversion), atomically.
 * The current file is always backed up first.
 */
export function saveText(path: string, text: string): Promise<void> {
  return invoke("save_text", { path, text });
}

/** Backups of `path`, newest first. */
export function listBackups(path: string): Promise<BackupEntry[]> {
  return invoke("list_backups", { path });
}

/** Replaces `path` with a backup. The current version is backed up first. */
export function restoreBackup(path: string, id: string): Promise<void> {
  return invoke("restore_backup", { path, id });
}

/** Contents of a backup, without writing anything (for staging a restore). */
export function readBackup(path: string, id: string): Promise<TextFile> {
  return invoke("read_backup", { path, id });
}

/** Creates a new file with exactly `text`. Fails if the file already exists. */
export function createFile(path: string, text: string): Promise<void> {
  return invoke("create_file", { path, text });
}

/** Renames a file after backing it up. Fails if `to` is another existing file. */
export function renameFile(from: string, to: string): Promise<void> {
  return invoke("rename_file", { from, to });
}

/** Deletes a file after backing it up. */
export function deleteFile(path: string): Promise<void> {
  return invoke("delete_file", { path });
}

export interface LogFileEntry extends FileEntry {
  /** The run folder (under `.jp`) whose `logs` folder holds the file. */
  run: string;
}

/** make-engine's run logs: `<dir>/<run>/logs/*.log` for every run folder but `jre`. Read-only. */
export function listLogs(dir: string): Promise<LogFileEntry[]> {
  return invoke("list_logs", { dir });
}

// ---- Logs (read-only; parsed in Rust, see src-tauri/src/logs.rs) ----

/** Reads a log into Rust's index (again if it changed on disk) and returns its entries. */
export function openLog(path: string): Promise<LogSummary> {
  return invoke("open_log", { path });
}

/** An entry's lines oldest first, back-to-back repeats as one group; only those of `site` and containing `query` if given. */
export function logTimeline(
  path: string,
  kind: LogEntry["kind"],
  id: string,
  site: string | null,
  query: string | null,
): Promise<LineGroup[]> {
  return invoke("log_timeline", { path, kind, id, site, query });
}

/** Lines `start..start + count` of an entry's (site's, matching) lines, oldest first: an expanded group. Same `site` as the timeline. */
export function logLines(
  path: string,
  kind: LogEntry["kind"],
  id: string,
  site: string | null,
  query: string | null,
  start: number,
  count: number,
): Promise<LogLine[]> {
  return invoke("log_lines", { path, kind, id, site, query, start, count });
}

/** Which entries have lines containing `query`. A newer search makes this one fail with "search cancelled". */
export function searchLog(path: string, query: string): Promise<LogSearchResult> {
  return invoke("search_log", { path, query });
}
