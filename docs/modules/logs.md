# Logs module spec

Status: **approved 2026-12-11** (interview 2026-12-11; the user answered the open questions and added search).

A read-only tab for make-engine's run logs. The main goal is to see every event of one task in time order. Nothing in this module ever writes, renames or deletes a file.

## Where the logs are
- make-engine keeps its runs in a `.jp` folder, separate from the Makebot data folder:
  ```
  .jp/
    jre/                         (Java runtime, ignored)
    <32-hex run folder>/
      make-engine.exe, jp_rebound_runtime.dll, JPRebound.class, jp_status.txt   (ignored)
      logs/
        app-YYYY-MM-DD_HH-MM-SS.log   (one or more per run folder)
  ```
- **Settings gets its own "Logs folder (.jp)" picker**, like the Makebot folder picker, and remembers it across restarts. Until it's set, the Logs tab shows a "Choose the .jp folder" prompt.
- The app lists `logs/*.log` in every subfolder of `.jp` except `jre`. Any other folder without a `logs` folder is skipped.

## Format
This was observed in the 5 example logs on 2026-12-11: 406,641 lines, and every one matched.
- Plain ASCII (read as UTF-8), CRLF, no BOM.
- Every line is `[HH:MM:SS.mmm][LEVEL]|source| > message`.
  - LEVEL: `INFO`, `WARN` or `ERROR` (any uppercase word is accepted).
  - **Task line:** source is `[site][TASK-NNNN]`, e.g. `|[us-supreme-com][TASK-0015]|`. Sites seen: `us-supreme-com`, `shop-topps-com`, `www-usmint-gov`. One log can contain several sites.
  - **Program line:** source is a plain word, e.g. `|CsvUtil|`, `|DelayChange|`, `|CLOUDFLARE|`, `|FileUtil|`, `|Webhook|` or `|REMOTE|`.
- **Times have no date.** The date comes from the filename (`app-2026-12-10_23-44-52.log` started on 2026-12-10 at 23:44:52). A log can run past midnight (the example runs from 23:45 to 08:32 the next day), so a day is added whenever the time drops by more than 12 hours from the previous line.
- Lines are mostly in time order, but a line can be 1 ms earlier than the one before it. Lines are sorted by full timestamp, and ties keep their file order.
- **Task IDs restart in every run.** `TASK-0001` appears in every log, so a task is one task ID **within one log file**.
- A line that doesn't match the pattern (none seen so far) is kept as-is. It's attached to the previous line's task, or to a "(start of file)" program entry if it comes first, and shown with no time of its own. This handles possible multi-line messages such as stack traces.
- Size: one example log is 109 MB with 381k lines. 307k of those are the same WARN (`Failed '…' -> Your shopping bag cannot currently be ordered …`).

## What the tab does
1. **Logs list.** A Logs tab in the sidebar after Tasks, before Settings. The file list shows every log from every run folder, **newest first** by the start time in its filename (the modified time if the name has none). Each row shows the start date and time and the size; hovering shows `<run>\logs\<file>`. Clicking one opens it at once with the usual loader (`useFileLoad`). Refresh lists again, and a log that grew is read again.
2. **Tasks in a log.** One row per task: **task ID and site** only, in **number order** (TASK-0001, TASK-0002 … TASK-0254). Above the list there's just the number of tasks ("254 tasks"). The site is a column, not a grouping.
   - *Changed 2026-12-11 at the user's request:* the first build sorted tasks newest first and had a start–end time column. The time column is gone and tasks are in number order.
   - **Program entries:** each program source (`CsvUtil`, `Webhook`, …) is an entry of its own, **hidden by default**. A "Show program entries (N)" checkbox lists them above the tasks (newest first), with "Program" in the site column. They open the same timeline. Turning the checkbox off closes an open program entry. Search only covers the entries that are listed.
3. **One entry's timeline** (beside the list). Clicking a task shows all of its lines in time order, **oldest first** (latest at the bottom): time, level and message. WARN and ERROR are colored. In a log that spans more than one day (it ran past midnight), **every** time shows its date (`Dec 10 23:45:28.939`, `Dec 11 00:00:02.000`). A log within one day shows times only.
   - *Changed 2026-12-11 at the user's request:* lines were newest first, and only times after the start day had a date.
   - **Back-to-back repeats are collapsed:** consecutive lines with the same level and message become one row, `×523` with the time range (first–last). Clicking `×523` expands the individual lines under it, and clicking it again hides them.
4. **Search per log** (added 2026-12-11 at the user's request: "searches any word in the log files"). A search box above the log finds plain text, case-insensitive, anywhere in a line (message, time, level, site or task ID).
   - The list shows only entries with a matching line, and the status line says "N matching lines in M tasks" ("entries" while program entries are shown).
   - The open timeline shows only matching lines. An "Only matching lines" checkbox, on by default, brings back the rest. Every match is marked.
   - Ctrl+F (the Find shortcut) focuses the search box while Logs is open, and the Refresh shortcut lists the logs again.
5. **Settings** has a "Logs folder (.jp)" section with the path and Change folder…. Until it's set, the Logs tab shows "Choose .jp folder".

## Not included (not asked for)
- Editing, deleting or cleaning up logs or run folders.
- Merging tasks across runs.
- Per-task stats (line counts, error counts, last message), and filters by site or level.
- Searching across all logs at once.
- Watching a log that's still being written. Refresh, then reopen it, to see new lines.

## Build notes (2026-12-11)
- Rust (file I/O only, read-only): `list_logs(dir)` in `fsops.rs` returns each `<run>/logs/*.log` (`name`, `path`, `size`, `modifiedMs`, `run`). It skips `jre` (any case), run folders without `logs`, and non-`.log` files. Reading uses the existing `read_text`.
- `src/lib/formats/logs.ts` is pure: `parseLog(text, fileName)` returns entries (program sources first, then tasks, each newest first, with their lines oldest first). `multiDay` says whether its lines pass midnight. Also `collapseRepeats` (oldest first), `searchMatcher`/`searchLog` and the time formatting. Times are wall-clock ms (the file's date and time counted as UTC), so they're shown exactly as written. A time more than 12 h below the previous line means midnight passed. A stable sort fixes 1 ms out-of-order lines.
- `src/modules/logs/store.ts`: `LogStore` (a `FileSource` for `useFileLoad`; one read per file version, keyed by size and modified time), `sortLogs` and `useLogFiles`. Views: `src/modules/logs/LogsViews.tsx`, `logs.css`. Both lists use `VirtualBody`.
- Setting: `logsPath` in `settings.json` (`getLogsPath`/`setLogsPath`).
- Speed on the 109 MB example: parsed in about 0.5 s, and a search over all 381k lines takes about 0.13 s.
- Tests: `src/lib/formats/logs.test.ts` (parser, rollover, out-of-order lines, continuations, BOM/LF/CRLF/no final newline, repeats, search, formatting), `logs.real.test.ts` (every example log when `examples/.jp` exists or `LOGS_JP_DIR` is set: each line in exactly one entry, sorted, nothing unparseable, past-midnight log ends on Dec 11), `src/modules/logs/Logs.test.tsx` (tab, folder prompt, list order, entries, timeline, expand, search, Settings, never writes, refresh re-reads) and 3 Rust tests for `list_logs`.
