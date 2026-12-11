// make-engine run logs (`.jp/<run>/logs/app-YYYY-MM-DD_HH-MM-SS.log`). Read-only.
//
// Every line is `[HH:MM:SS.mmm][LEVEL]|source| > message`, where source is
// either `[site][TASK-NNNN]` (a task line) or a plain word such as `CsvUtil`
// (a program line). Times carry no date: it comes from the file name, and a
// day is added each time the clock rolls over midnight. A line that doesn't
// match belongs to the line before it (e.g. a stack trace).
//
// Times are "wall clock" milliseconds: the date and time as written, counted
// as if in UTC, so they're shown back exactly as in the file (no time zone or
// daylight-saving shifts). Format them with the UTC getters.

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A time this far below the line before it means the clock passed midnight. */
const ROLLOVER_MS = DAY_MS / 2;

const LINE_RE = /^\[(\d{2}):(\d{2}):(\d{2})\.(\d{3})\]\[([A-Z]+)\]\|(.*?)\| > ?(.*)$/;
const TASK_SOURCE_RE = /^\[([^\]]*)\]\[([^\]]*)\]$/;
const NAME_RE = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/;

export interface LogLine {
  /** 1-based line number in the file. */
  lineNo: number;
  /** Wall-clock ms (see the top of this file); for a continuation line, its parent's. */
  ms: number;
  /** INFO, WARN, ERROR …; empty for a continuation line. */
  level: string;
  /** The entry (task or program source) the line belongs to. */
  entry: string;
  message: string;
  /** The line exactly as in the file, without its line ending. */
  raw: string;
  /** Didn't match the line format, so it was attached to the line before. */
  continuation: boolean;
}

export interface LogEntry {
  /** The task ID (`TASK-0015`) or the program source (`CsvUtil`). */
  id: string;
  kind: "task" | "program";
  /** Sites of a task's lines (usually one); empty for program entries. */
  sites: string[];
  firstMs: number;
  lastMs: number;
  /** Oldest first, ties in file order. */
  lines: LogLine[];
}

export interface ParsedLog {
  /** Start of the log from its file name (wall-clock ms), or null if the name has no date. */
  startMs: number | null;
  /** Its lines fall on more than one day (passed midnight), so every time shows its date. Never without a date in the name. */
  multiDay: boolean;
  /** Program entries (newest by last line first), then tasks in number order (TASK-0001, TASK-0002 … TASK-0254). */
  entries: LogEntry[];
  lineCount: number;
}

/** Start time from a log file name like `app-2026-12-10_23-44-52.log` (wall-clock ms), or null. */
export function startFromName(name: string): number | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

/** Midnight of the day a wall-clock time falls on. */
const dayOf = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;

/** Splits text into lines without their endings (CRLF or LF); no line for a final ending. */
export function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.endsWith("\r")) lines[i] = l.slice(0, -1);
  }
  return lines;
}

/** Program lines that come before any parseable line. */
export const PREAMBLE_ID = "(start of file)";

export function parseLog(text: string, fileName: string): ParsedLog {
  const startMs = startFromName(fileName);
  const base = startMs === null ? 0 : dayOf(startMs);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = splitLines(text);

  const entries = new Map<string, LogEntry & { siteSet: Set<string> }>();
  const entryFor = (id: string, kind: LogEntry["kind"]) => {
    const key = `${kind}:${id}`;
    let e = entries.get(key);
    if (!e) {
      e = { id, kind, sites: [], siteSet: new Set(), firstMs: Infinity, lastMs: -Infinity, lines: [] };
      entries.set(key, e);
    }
    return e;
  };

  let day = 0;
  let prevTod = -1;
  let prev: { entry: LogEntry; ms: number } | null = null;
  const unsorted = new Set<LogEntry>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (raw === "") continue;
    const m = LINE_RE.exec(raw);
    if (!m) {
      const entry = prev?.entry ?? entryFor(PREAMBLE_ID, "program");
      const ms = prev?.ms ?? base;
      push(entry, { lineNo: i + 1, ms, level: "", entry: entry.id, message: raw, raw, continuation: true });
      continue;
    }
    const tod = ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4];
    if (prevTod >= 0 && tod < prevTod - ROLLOVER_MS) day++;
    prevTod = tod;
    const ms = base + day * DAY_MS + tod;
    const source = m[6];
    const t = TASK_SOURCE_RE.exec(source);
    const entry = t ? entryFor(t[2], "task") : entryFor(source, "program");
    if (t && !entry.siteSet.has(t[1])) {
      entry.siteSet.add(t[1]);
      entry.sites.push(t[1]);
    }
    push(entry, { lineNo: i + 1, ms, level: m[5], entry: entry.id, message: m[7], raw, continuation: false });
    prev = { entry, ms };
  }

  function push(entry: LogEntry, line: LogLine) {
    const n = entry.lines.length;
    if (n && entry.lines[n - 1].ms > line.ms) unsorted.add(entry);
    entry.lines.push(line);
    if (line.ms < entry.firstMs) entry.firstMs = line.ms;
    if (line.ms > entry.lastMs) entry.lastMs = line.ms;
  }

  // Lines can be a millisecond out of order; a stable sort keeps ties (and continuations) in file order.
  for (const e of unsorted) e.lines.sort((a, b) => a.ms - b.ms);

  const newestFirst = (a: LogEntry, b: LogEntry) => b.lastMs - a.lastMs || a.id.localeCompare(b.id);
  const byTaskNumber = (a: LogEntry, b: LogEntry) => compareTaskIds(a.id, b.id);
  const all = [...entries.values()].map(({ siteSet: _, ...e }) => e as LogEntry);
  return {
    startMs,
    multiDay: startMs !== null && day > 0,
    entries: [...all.filter((e) => e.kind === "program").sort(newestFirst), ...all.filter((e) => e.kind === "task").sort(byTaskNumber)],
    lineCount: all.reduce((n, e) => n + e.lines.length, 0),
  };
}

/** Task IDs in number order: TASK-2 before TASK-0010, whatever the zero padding; other text in plain order. */
export function compareTaskIds(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Back-to-back lines with the same level and message, shown as one row. */
export interface LineGroup {
  /** Oldest first, as shown. */
  lines: LogLine[];
  level: string;
  message: string;
  firstMs: number;
  lastMs: number;
}

/** An entry's lines oldest first, with back-to-back repeats (same level and message) collapsed. */
export function collapseRepeats(oldestFirst: readonly LogLine[]): LineGroup[] {
  const groups: LineGroup[] = [];
  for (const l of oldestFirst) {
    const g = groups[groups.length - 1];
    if (g && g.level === l.level && g.message === l.message) {
      g.lines.push(l);
      g.lastMs = l.ms;
    } else {
      groups.push({ lines: [l], level: l.level, message: l.message, firstMs: l.ms, lastMs: l.ms });
    }
  }
  return groups;
}

/** A case-insensitive matcher for plain text (no wildcards), or null for an empty query. */
export function searchMatcher(query: string): RegExp | null {
  const q = query.trim();
  if (!q) return null;
  return new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

export interface SearchResult {
  /** Matching lines per entry key (see entryKey). */
  matches: Map<string, number>;
  lineCount: number;
}

export const entryKey = (e: Pick<LogEntry, "kind" | "id">) => `${e.kind}:${e.id}`;

/** Which entries have lines containing the search text (anywhere in the raw line). */
export function searchLog(log: ParsedLog, re: RegExp): SearchResult {
  const matches = new Map<string, number>();
  let lineCount = 0;
  for (const e of log.entries) {
    let n = 0;
    for (const l of e.lines) if (re.test(l.raw)) n++;
    if (n) matches.set(entryKey(e), n);
    lineCount += n;
  }
  return { matches, lineCount };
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
