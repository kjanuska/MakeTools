// The Logs tab: make-engine's run logs, newest first; in a log, its tasks in
// number order (program sources on request), each with its lines oldest first. Read-only.
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoadingNote, LoadingPanel, useFileLoad } from "../../components/LoadingPanel";
import { VirtualBody } from "../../components/table/VirtualBody";
import { formatSize } from "../../lib/format";
import {
  collapseRepeats,
  entryKey,
  formatLogStart,
  formatLogTime,
  searchLog,
  searchMatcher,
  startFromName,
  type LineGroup,
  type LogEntry,
  type LogLine,
  type ParsedLog,
} from "../../lib/formats/logs";
import type { LogFileEntry } from "../../lib/fs";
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
      {ready ? <LogBody log={entry.log} query={query} /> : <LoadingNote label={title} />}
    </div>
  );
}

function LogBody({ log, query }: { log: ParsedLog; query: string }) {
  const deferred = useDeferredValue(query);
  const re = useMemo(() => searchMatcher(deferred), [deferred]);
  const result = useMemo(() => (re ? searchLog(log, re) : null), [log, re]);
  // Program entries (CsvUtil, Webhook, …) are hidden until asked for.
  const [showProgram, setShowProgram] = useState(false);
  const listed = useMemo(() => (showProgram ? log.entries : log.entries.filter((e) => e.kind === "task")), [log, showProgram]);
  const shown = useMemo(
    () => (result ? listed.filter((e) => result.matches.has(entryKey(e))) : listed),
    [listed, result],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = selectedKey === null ? undefined : listed.find((e) => entryKey(e) === selectedKey);
  const [onlyMatching, setOnlyMatching] = useState(true);
  const tasks = log.entries.filter((e) => e.kind === "task").length;
  const programs = log.entries.length - tasks;
  const matchingLines = result ? shown.reduce((n, e) => n + (result.matches.get(entryKey(e)) ?? 0), 0) : 0;
  const what = showProgram ? (["entry", "entries"] as const) : (["task", "tasks"] as const);

  return (
    <>
      <div className="log-summary">
        <span className="muted" role="status">
          {result
            ? `${plural(matchingLines, "matching line", "matching lines")} in ${plural(shown.length, what[0], what[1])}`
            : plural(tasks, "task", "tasks")}
        </span>
        <label>
          <input type="checkbox" checked={showProgram} onChange={(e) => setShowProgram(e.target.checked)} /> Show program
          entries{programs > 0 && ` (${programs.toLocaleString("en-US")})`}
        </label>
      </div>
      <div className="log-body">
        <div className="log-pane log-entries-pane">
          <EntryTable entries={shown} selectedKey={selected ? selectedKey : null} onSelect={setSelectedKey} />
        </div>
        <div className="log-pane log-lines-pane">
          {selected ? (
            <Timeline
              key={selectedKey}
              entry={selected}
              withDate={log.multiDay}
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
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

const EntryTable = memo(function EntryTable({ entries, selectedKey, onSelect }: EntryTableProps) {
  if (entries.length === 0) return <p className="muted">Nothing matches.</p>;
  return (
    <table className="overview-table log-table" aria-label="Tasks">
      <thead>
        <tr>
          <th>Task</th>
          <th>Site</th>
        </tr>
      </thead>
      <VirtualBody
        items={entries}
        colSpan={2}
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
              <td>{e.kind === "program" ? <span className="muted">Program</span> : e.sites.join(", ")}</td>
            </tr>
          );
        }}
      />
    </table>
  );
});

type Row = { kind: "group"; group: LineGroup; index: number } | { kind: "line"; line: LogLine; group: number };

interface TimelineProps {
  entry: LogEntry;
  withDate: boolean;
  re: RegExp | null;
  onlyMatching: boolean;
  onOnlyMatching: (v: boolean) => void;
}

function Timeline({ entry, withDate, re, onlyMatching, onOnlyMatching }: TimelineProps) {
  const filtering = re !== null && onlyMatching;
  const groups = useMemo(
    () => collapseRepeats(filtering ? entry.lines.filter((l) => re.test(l.raw)) : entry.lines),
    [entry, re, filtering],
  );
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  // Collapsed rows change with the search, so what was open no longer lines up.
  useEffect(() => setExpanded(new Set()), [groups]);
  const rows = useMemo(() => {
    const out: Row[] = [];
    groups.forEach((group, index) => {
      out.push({ kind: "group", group, index });
      if (group.lines.length > 1 && expanded.has(index)) for (const line of group.lines) out.push({ kind: "line", line, group: index });
    });
    return out;
  }, [groups, expanded]);

  const toggle = (i: number) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(i)) next.add(i);
      return next;
    });

  return (
    <div className="timeline">
      <div className="timeline-head">
        <h3>
          {entry.id}
          {entry.kind === "task" && entry.sites.length > 0 && <span className="muted"> · {entry.sites.join(", ")}</span>}
        </h3>
        {re && (
          <label>
            <input type="checkbox" checked={onlyMatching} onChange={(e) => onOnlyMatching(e.target.checked)} /> Only
            matching lines
          </label>
        )}
      </div>
      {rows.length === 0 ? (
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
              ) : (
                <LineRow key={`l${r.group}-${r.line.lineNo}`} line={r.line} withDate={withDate} re={re} nested />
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
  const n = group.lines.length;
  if (n === 1) return <LineRow line={group.lines[0]} withDate={withDate} re={re} />;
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
    <tr className={cls} title={`Line ${line.lineNo}`}>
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
