// make-engine run logs (`.jp/<run>/logs/app-YYYY-MM-DD_HH-MM-SS.log`), read-only.
//
// Logs can be gigabytes, so they're read and parsed in Rust (src-tauri/src/logs.rs),
// which sends only what's shown: the entries, one entry's lines, search counts.
// This file has the shapes it sends and the helpers the views use.
//
// Times are "wall clock" milliseconds: the date and time as written in the
// log, counted as if in UTC, so they're shown back exactly as in the file.
// Format them with the UTC getters (formatLogTime).

export const DAY_MS = 24 * 60 * 60 * 1000;

/** A task (`TASK-0015`) or a program source (`CsvUtil`) of a log. */
export interface LogEntry {
  id: string;
  kind: "task" | "program";
  /** Sites of a task's lines (usually one); empty for program entries. */
  sites: string[];
  firstMs: number;
  lastMs: number;
  lineCount: number;
}

export interface LogSummary {
  /** Start of the log from its file name, or null if the name has no date. */
  startMs: number | null;
  /** Its lines pass midnight, so every time shows its date. */
  multiDay: boolean;
  lineCount: number;
  entries: LogEntry[];
}

/** Back-to-back lines of an entry with the same level and message, shown as one row. */
export interface LineGroup {
  level: string;
  message: string;
  /** A line that didn't match the log format (it belongs to the line before). */
  continuation: boolean;
  firstMs: number;
  lastMs: number;
  /** Where the group starts among the entry's (matching) lines, and how many it has. */
  start: number;
  count: number;
}

export interface LogLine {
  /** The line's place among the log's lines (unique within a log). */
  index: number;
  ms: number;
  level: string;
  message: string;
  continuation: boolean;
}

export interface LogSearchResult {
  matches: { id: string; kind: LogEntry["kind"]; count: number; sites: { site: string; count: number }[] }[];
  lineCount: number;
}

export const entryKey = (e: Pick<LogEntry, "kind" | "id">) => `${e.kind}:${e.id}`;

/** Task IDs in number order: TASK-2 before TASK-0010, whatever the zero padding; other text in plain order. */
export function compareTaskIds(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Program entries first (newest by last line first), then tasks in number order. */
export function sortEntries(entries: readonly LogEntry[]): LogEntry[] {
  const newestFirst = (a: LogEntry, b: LogEntry) => b.lastMs - a.lastMs || a.id.localeCompare(b.id);
  return [
    ...entries.filter((e) => e.kind === "program").sort(newestFirst),
    ...entries.filter((e) => e.kind === "task").sort((a, b) => compareTaskIds(a.id, b.id)),
  ];
}

const NAME_RE = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/;

/** Start time from a log file name like `app-2026-12-10_23-44-52.log` (wall-clock ms), or null. */
export function startFromName(name: string): number | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

/**
 * The text to mark in shown lines: plain text, case-insensitive, no wildcards
 * (the search itself runs in Rust with the same rules). Null for empty text.
 */
export function searchMatcher(query: string): RegExp | null {
  const q = query.trim();
  if (!q) return null;
  return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A wall-clock time as `HH:MM:SS.mmm` (or without ms), with the date in front
 * (`Dec 10 `) when `withDate` is set: every time of a log that spans days.
 */
export function formatLogTime(ms: number, withDate: boolean, withMs = true): string {
  const d = new Date(ms);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const full = withMs ? `${time}.${pad(d.getUTCMilliseconds(), 3)}` : time;
  if (!withDate) return full;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${full}`;
}

/** A log's start time for the file list: `2026-12-10 23:44:52`. */
export function formatLogStart(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
