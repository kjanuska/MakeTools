// The Logs tab: make-engine's run logs, newest first; in a log, its tasks in
// number order (program sources on request), each with its lines oldest first.
// A site tab above the list limits it, its lines and the search counts to one site. Read-only.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoadingNote, LoadingPanel, useFileLoad } from "../../components/LoadingPanel";
import { VirtualBody } from "../../components/table/VirtualBody";
import { formatSize } from "../../lib/format";
import {
  entryKey,
  formatLogStart,
  formatLogTime,
  searchMatcher,
  startFromName,
  type LineGroup,
  type LogEntry,
  type LogLine,
  type LogSearchResult,
  type LogSummary,
} from "../../lib/formats/logs";
import { logLines, logTimeline, searchLog, type LogFileEntry } from "../../lib/fs";
import type { LogList as LogListData, LogStore } from "./store";
import "./logs.css";

/** How a log is named in the list and its heading: its start time, or the file name if that has none. */
export function logTitle(file: { name: string }): string {
  const start = startFromName(file.name);
  return start === null ? file.name : formatLogStart(start);
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// ---- The list of logs (in the file-list column) ----

interface ListProps {
  list: LogListData;
  dir: string | null;
  selectedPath: string | null;
  onSelect: (file: LogFileEntry) => void;
  onRefresh: () => void;
}

export function LogList({ list, dir, selectedPath, onSelect, onRefresh }: ListProps) {
  const { files, error } = list;
  return (
    <section className="file-list" aria-label="Logs">
      <div className="file-list-head">
        <span />
        {dir && <button onClick={onRefresh}>Refresh</button>}
      </div>
      {error && (
        <p className="error">
          Couldn't list {dir}: {error}
        </p>
      )}
      {files && files.length === 0 && <p className="muted">No logs.</p>}
      {files && files.length > 0 && (
        <>
          <div className="file-list-columns">
            <span>Log (started)</span>
            <span>Size</span>
          </div>
          <ul>
            {files.map((f) => (
              <li key={f.path}>
                <button
                  className="file-item"
                  aria-current={f.path === selectedPath ? "true" : undefined}
                  title={`${f.run}\\logs\\${f.name}`}
                  onClick={() => onSelect(f)}
                >
                  <span>{logTitle(f)}</span>
                  <span className="muted file-count">{formatSize(f.size)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ---- Main area without an open log ----

export function LogsHome({ dir, onChooseFolder }: { dir: string | null; onChooseFolder: () => void }) {
  if (!dir) {
    return (
      <div className="logs-home">
        <h2>Logs</h2>
        <p>Choose make-engine's .jp folder (the one with a folder per run, each with a logs folder).</p>
        <button onClick={onChooseFolder}>Choose .jp folder</button>
      </div>
    );
  }
  return <p className="muted">Select a log.</p>;
}

/** The Logs section of Settings. */
export function LogsSettings({ dir, onChange }: { dir: string | null; onChange: () => void }) {
  return (
    <section aria-label="Logs folder">
      <h3>Logs folder (.jp)</h3>
      <p className="path">{dir ?? <span className="muted">Not chosen</span>}</p>
      <button onClick={onChange}>{dir ? "Change folder…" : "Choose folder…"}</button>
    </section>
  );
}

// ---- One log ----

interface ViewProps {
  file: LogFileEntry;
  store: LogStore;
  /** Bumped to focus the search box. */
  findRequest: number;
}

export function LogView({ file, store, findRequest }: ViewProps) {
  const { entry, error, ready } = useFileLoad(store, file);
  const title = logTitle(file);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const firstFind = useRef(findRequest);
  useEffect(() => {
    if (findRequest !== firstFind.current) searchRef.current?.focus();
  }, [findRequest, entry !== undefined]);

  if (!entry) return <LoadingPanel name={title} error={error} />;
  return (
    <div className="log-view">
      <div className="editor-head">
        <h2>{title}</h2>
        <span className="muted" title={file.path}>
          {file.run}\logs\{file.name} · {formatSize(file.size)}
        </span>
      </div>
      <div className="toolbar">
        <input
          ref={searchRef}
          type="search"
          className="log-search"
          aria-label="Search this log"
          placeholder="Search this log…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
      </div>
      {ready ? <LogBody path={file.path} log={entry.log} query={query} /> : <LoadingNote label={title} />}
    </div>
  );
}

/** Typing pauses this long before a search starts (it reads the whole log). */
export const SEARCH_DELAY_MS = 250;

/** A finished search: its text and which entries match. */
interface Applied {
  query: string;
  result: LogSearchResult;
}

/**
 * Runs the search in Rust once typing pauses, and gives the last finished one.
 * While a new one runs, the last result stays (`searching` is true).
 */
function useLogSearch(path: string, query: string) {
  const [applied, setApplied] = useState<Applied | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim();
  const settled = applied === null ? q === "" : applied.query === q;
  useEffect(() => {
    setError(null);
    if (q === "") {
      setApplied(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      searchLog(path, q)
        .then((result) => !stale && setApplied({ query: q, result }))
        .catch((e) => {
          // A newer search took over.
          if (!stale && !String(e).includes("cancelled")) setError(String(e));
        });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [path, q]);
  return { applied, searching: !settled && error === null, error };
}

/** Every site in the log, whatever the search: the tabs don't change while typing. */
function logSites(log: LogSummary): string[] {
  const sites = new Set<string>();
  for (const e of log.entries) if (e.kind === "task") for (const s of e.sites) sites.add(s);
  return [...sites].sort((a, b) => a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0));
}

function SiteTabs({ sites, site, onSelect }: { sites: readonly string[]; site: string | null; onSelect: (s: string | null) => void }) {
  return (
    <div className="view-tabs site-tabs" role="tablist" aria-label="Sites">
      {[null, ...sites].map((s) => (
        <button key={s ?? "\0all"} role="tab" aria-selected={s === site} title={s ?? undefined} onClick={() => onSelect(s)}>
          {s ?? "All"}
        </button>
      ))}
    </div>
  );
}

function LogBody({ path, log, query }: { path: string; log: LogSummary; query: string }) {
  const search = useLogSearch(path, query);
  const applied = search.applied;
  const re = useMemo(() => (applied ? searchMatcher(applied.query) : null), [applied]);
  // null is "All". Sites only come from this log, and the view is keyed by log, so it starts on All.
  const [site, setSite] = useState<string | null>(null);
  const sites = useMemo(() => logSites(log), [log]);
  // Matching lines per entry: within the selected site, if any (entries with none are left out).
  const counts = useMemo(() => {
    if (!applied) return null;
    const out = new Map<string, number>();
    for (const m of applied.result.matches) {
      const n = site === null ? m.count : (m.sites.find((s) => s.site === site)?.count ?? 0);
      if (n > 0) out.set(entryKey(m), n);
    }
    return out;
  }, [applied, site]);
  // Program entries (CsvUtil, Webhook, …) are hidden until asked for, and have no site: they're only under All.
  const [showProgram, setShowProgram] = useState(false);
  const listed = useMemo(() => {
    if (site !== null) return log.entries.filter((e) => e.kind === "task" && e.sites.includes(site));
    return showProgram ? log.entries : log.entries.filter((e) => e.kind === "task");
  }, [log, showProgram, site]);
  const shown = useMemo(() => (counts ? listed.filter((e) => counts.has(entryKey(e))) : listed), [listed, counts]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey === null ? undefined : listed.find((e) => entryKey(e) === selectedKey);
  const [onlyMatching, setOnlyMatching] = useState(true);
  const tasks = site === null ? log.entries.filter((e) => e.kind === "task").length : listed.length;
  const programs = log.entries.filter((e) => e.kind === "program").length;
  const matchingLines = counts ? shown.reduce((n, e) => n + (counts.get(entryKey(e)) ?? 0), 0) : 0;
  const what = showProgram && site === null ? (["entry", "entries"] as const) : (["task", "tasks"] as const);

  return (
    <>
      <SiteTabs sites={sites} site={site} onSelect={setSite} />
      <div className="log-summary">
        <span className="muted" role="status">
          {counts
            ? `${plural(matchingLines, "matching line", "matching lines")} in ${plural(shown.length, what[0], what[1])}`
            : plural(tasks, "task", "tasks")}
        </span>
        {search.searching && (
          <span className="muted log-searching">
            <span className="spinner" aria-hidden="true" /> Searching…
          </span>
        )}
        {search.error && <span className="error">Search failed: {search.error}</span>}
        {site === null && (
          <label>
            <input type="checkbox" checked={showProgram} onChange={(e) => setShowProgram(e.target.checked)} /> Show program
            entries{programs > 0 && ` (${programs.toLocaleString("en-US")})`}
          </label>
        )}
      </div>
      <div className="log-body">
        <div className="log-pane log-entries-pane">
          <EntryTable entries={shown} showSite={site === null} selectedKey={selected ? selectedKey : null} onSelect={setSelectedKey} />
        </div>
        <div className="log-pane log-lines-pane">
          {selected ? (
            <Timeline
              key={selectedKey}
              path={path}
              entry={selected}
              site={site}
              withDate={log.multiDay}
              query={applied?.query ?? null}
              re={re}
              onlyMatching={onlyMatching}
              onOnlyMatching={setOnlyMatching}
            />
          ) : (
            <p className="muted">Select a task to see its lines.</p>
          )}
        </div>
      </div>
    </>
  );
}

const timeRange = (first: number, last: number, withDate: boolean, withMs: boolean) =>
  first === last
    ? formatLogTime(first, withDate, withMs)
    : `${formatLogTime(first, withDate, withMs)} – ${formatLogTime(last, withDate, withMs)}`;

interface EntryTableProps {
  entries: readonly LogEntry[];
  /** The Site column; left out when one site is selected. */
  showSite: boolean;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

const EntryTable = memo(function EntryTable({ entries, showSite, selectedKey, onSelect }: EntryTableProps) {
  if (entries.length === 0) return <p className="muted">Nothing matches.</p>;
  return (
    <table className="overview-table log-table" aria-label="Tasks">
      <thead>
        <tr>
          <th>Task</th>
          {showSite && <th>Site</th>}
        </tr>
      </thead>
      <VirtualBody
        items={entries}
        colSpan={showSite ? 2 : 1}
        renderRow={(e) => {
          const key = entryKey(e);
          return (
            <tr
              key={key}
              className={`log-entry${e.kind === "program" ? " program" : ""}`}
              aria-selected={key === selectedKey}
              onClick={() => onSelect(key)}
            >
              <td>
                <button className="link" onClick={(ev) => (ev.stopPropagation(), onSelect(key))}>
                  {e.id}
                </button>
              </td>
              {showSite && <td>{e.kind === "program" ? <span className="muted">Program</span> : e.sites.join(", ")}</td>}
            </tr>
          );
        }}
      />
    </table>
  );
});

type Row =
  | { kind: "group"; group: LineGroup; index: number }
  | { kind: "line"; line: LogLine; group: number }
  | { kind: "loading"; group: number; error?: string };

interface TimelineProps {
  path: string;
  entry: LogEntry;
  /** Only this site's lines, or null for all. */
  site: string | null;
  withDate: boolean;
  /** The finished search's text, or null. */
  query: string | null;
  re: RegExp | null;
  onlyMatching: boolean;
  onOnlyMatching: (v: boolean) => void;
}

function Timeline({ path, entry, site, withDate, query, re, onlyMatching, onOnlyMatching }: TimelineProps) {
  const filter = query !== null && onlyMatching ? query : null;
  // The groups for the current filter; null while they're read.
  const [loaded, setLoaded] = useState<{ site: string | null; filter: string | null; groups: LineGroup[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setError(null);
    logTimeline(path, entry.kind, entry.id, site, filter)
      .then((groups) => !stale && setLoaded({ site, filter, groups }))
      .catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [path, entry.kind, entry.id, site, filter]);
  const groups = loaded && loaded.site === site && loaded.filter === filter ? loaded.groups : null;
  const groupsNow = useRef(groups);
  groupsNow.current = groups;

  // Lines of expanded groups, by group index: undefined while they're read.
  const [expanded, setExpanded] = useState<ReadonlyMap<number, LogLine[] | undefined | string>>(new Map());
  // Groups change with the search, so what was open no longer lines up.
  useEffect(() => setExpanded(new Map()), [groups]);

  const toggle = (i: number) => {
    if (!groups) return;
    if (expanded.has(i)) {
      setExpanded((m) => {
        const next = new Map(m);
        next.delete(i);
        return next;
      });
      return;
    }
    setExpanded((m) => new Map(m).set(i, undefined));
    const g = groups[i];
    const asked = groups;
    // Lines that come in after the groups changed (a new search) belong to old groups: dropped.
    const put = (v: LogLine[] | string) =>
      setExpanded((m) => (m.has(i) && groupsNow.current === asked ? new Map(m).set(i, v) : m));
    logLines(path, entry.kind, entry.id, site, filter, g.start, g.count).then(put, (e) => put(String(e)));
  };

  const rows = useMemo(() => {
    const out: Row[] = [];
    groups?.forEach((group, index) => {
      out.push({ kind: "group", group, index });
      if (group.count > 1 && expanded.has(index)) {
        const lines = expanded.get(index);
        if (Array.isArray(lines)) for (const line of lines) out.push({ kind: "line", line, group: index });
        else out.push({ kind: "loading", group: index, error: lines });
      }
    });
    return out;
  }, [groups, expanded]);

  return (
    <div className="timeline">
      <div className="timeline-head">
        <h3>
          {entry.id}
          {entry.kind === "task" && entry.sites.length > 0 && (
            <span className="muted"> · {site === null ? entry.sites.join(", ") : site}</span>
          )}
        </h3>
        {query !== null && (
          <label>
            <input type="checkbox" checked={onlyMatching} onChange={(e) => onOnlyMatching(e.target.checked)} /> Only
            matching lines
          </label>
        )}
      </div>
      {error ? (
        <p className="error">Couldn't read the lines: {error}</p>
      ) : !groups ? (
        <LoadingNote label={`${entry.id} lines`} />
      ) : rows.length === 0 ? (
        <p className="muted">No matching lines.</p>
      ) : (
        <table className="overview-table log-table log-lines" aria-label={`Lines of ${entry.id}`}>
          <thead>
            <tr>
              <th>Time</th>
              <th>Level</th>
              <th>Message</th>
            </tr>
          </thead>
          <VirtualBody
            items={rows}
            colSpan={3}
            renderRow={(r) =>
              r.kind === "group" ? (
                <GroupRow
                  key={`g${r.index}`}
                  group={r.group}
                  withDate={withDate}
                  re={re}
                  open={expanded.has(r.index)}
                  onToggle={() => toggle(r.index)}
                />
              ) : r.kind === "line" ? (
                <LineRow key={`l${r.group}-${r.line.index}`} line={r.line} withDate={withDate} re={re} nested />
              ) : (
                <tr key={`w${r.group}`} className="log-line repeat-line">
                  <td colSpan={3} className={r.error ? "error" : "muted"}>
                    {r.error ? `Couldn't read the lines: ${r.error}` : "Loading lines…"}
                  </td>
                </tr>
              )
            }
          />
        </table>
      )}
    </div>
  );
}

const levelClass = (level: string) => (level ? ` level-${level.toLowerCase()}` : "");

function GroupRow(props: { group: LineGroup; withDate: boolean; re: RegExp | null; open: boolean; onToggle: () => void }) {
  const { group, withDate, re, open, onToggle } = props;
  const n = group.count;
  if (n === 1) {
    const { firstMs: ms, level, message, continuation } = group;
    return <LineRow line={{ index: group.start, ms, level, message, continuation }} withDate={withDate} re={re} />;
  }
  return (
    <tr className={`log-line repeat${levelClass(group.level)}`}>
      <td className="log-time">{timeRange(group.firstMs, group.lastMs, withDate, true)}</td>
      <td className="log-level">{group.level}</td>
      <td className="log-message">
        <button
          className="repeat-count"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} ${n.toLocaleString("en-US")} repeated lines`}
          onClick={onToggle}
        >
          ×{n.toLocaleString("en-US")}
        </button>{" "}
        <Highlight text={group.message} re={re} />
      </td>
    </tr>
  );
}

function LineRow(props: { line: LogLine; withDate: boolean; re: RegExp | null; nested?: boolean }) {
  const { line, withDate, re, nested } = props;
  const cls = `log-line${line.continuation ? " continuation" : ""}${nested ? " repeat-line" : ""}${levelClass(line.level)}`;
  return (
    <tr className={cls}>
      <td className="log-time">{line.continuation ? "" : formatLogTime(line.ms, withDate)}</td>
      <td className="log-level">{line.level}</td>
      <td className="log-message">
        <Highlight text={line.message} re={re} />
      </td>
    </tr>
  );
}

/** The text with every search match marked. */
function Highlight({ text, re }: { text: string; re: RegExp | null }): ReactNode {
  if (!re) return text;
  const parts = text.split(new RegExp(`(${re.source})`, "gi"));
  if (parts.length === 1) return text;
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}
