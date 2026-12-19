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
2. **Tasks in a log.** One row per task: **task ID and site** only, in **number order** (TASK-0001, TASK-0002 … TASK-0254). Above the list there's just the number of tasks ("254 tasks"). The site is a column.
   - *Changed 2026-12-11 at the user's request:* the first build sorted tasks newest first and had a start–end time column. The time column is gone and tasks are in number order.
   - **Program entries:** each program source (`CsvUtil`, `Webhook`, …) is an entry of its own, **hidden by default**. A "Show program entries (N)" checkbox lists them above the tasks (newest first), with "Program" in the site column. They open the same timeline. Turning the checkbox off closes an open program entry. Search only covers the entries that are listed.
   - **Site filter** (added 2026-12-18, KJ-9: the same task ID is used on several sites, so one row could mix lines from different sites). A row of tabs above the list has **All** (selected when a log opens) and every site found in that log, in name order; other logs' sites never show, and searching doesn't change the tabs. They wrap when there are many.
     - Picking a site lists only the tasks with lines for that site, still in number order. A task ID used on two sites is under both.
     - The site also limits what's beside the list: the timeline and its expanded repeats show only that site's lines (the heading shows just that site), and the search counts and the status line ("N matching lines in M tasks") cover only that site. Switching sites doesn't search again. If the open task has no lines for the new site, its timeline closes.
     - A line that doesn't match the format (a stack trace) belongs to the site of the line before it.
     - Program entries have no site: they're only listed under All (the "Show program entries" checkbox is hidden for a single site). The Site column is also hidden for a single site, as it would repeat the tab.
     - Opening another log starts on All again.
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
- Per-task stats (line counts, error counts, last message), and a filter by level.
- Searching across all logs at once.
- Watching a log that's still being written. Refresh, then reopen it, to see new lines.

## Large logs (2026-12-11, at the user's request)
Logs of 2 GB are normal ("if running for hours with lots of tasks"). The first build read the whole file into the app as text, which can't go past about 512 MB (the JavaScript string limit) and used about 1.4 GB of memory at 2 GB. The parsing moved to Rust, with the user's OK to relax the "Rust does file I/O only" rule for logs:
- Rust reads the log once, in chunks, into an index: each line's offset, length, time, entry and site (about 32 bytes a line since the site was added, ~220 MB for a 2 GB log with 6.9 million lines). The app gets only the entry list. A task's lines (collapsed) and an expanded group's lines are read back from the file by offset when they're shown. A search scans the file in 8 MB chunks.
- The last 2 opened logs stay indexed. A log is indexed again when its size or modified time changed.
- Typing in the search waits 250 ms for a pause, and a newer search stops the one still running. The last result stays shown with "Searching…" until the new one is in.
- Measured on a 2 GB log (the 109 MB example repeated 18 times): indexed in 1.9 s, the biggest task (27k lines) shown in 0.3 s, search in 0.65 s. On the 109 MB example: indexed in 0.11 s.
- **Faster search (2026-12-11, the user found it slow on big logs):** each 8 MB chunk is scanned in one pass, and a line is looked up only where a match is found, instead of matching 11 million lines one by one. Chunks are shared over up to 8 threads. Dev builds (`npm run tauri dev`) are now optimized too (`[profile.dev]` opt-level 1, dependencies 3): unoptimized, a search was about 7× slower and the regex about 25×. On the 3 GB test log (11M lines, 1.5M matching "cloudflare"): 1.36 s → 0.49 s. A test checks the counts against matching each line on its own.
- The Rust parser was checked against the earlier TypeScript one on all 5 example logs (406,641 lines): identical entries, sites, times, lines and collapsed groups. The TypeScript parser was then removed.

## Build notes (2026-12-11)
- Rust, all read-only:
  - `list_logs(dir)` in `fsops.rs` returns each `<run>/logs/*.log` (`name`, `path`, `size`, `modifiedMs`, `run`). It skips `jre` (any case), run folders without `logs`, and non-`.log` files.
  - `src-tauri/src/logs.rs`: `LogIndex` (the parser and index), `LogCache` (app state). Commands: `open_log(path)` returns the summary (`startMs`, `multiDay`, `lineCount`, entries with `id`, `kind`, `sites`, `firstMs`, `lastMs` and `lineCount`). `log_timeline(path, kind, id, site?, query?)` returns an entry's groups oldest first (`level`, `message`, `continuation`, `firstMs`, `lastMs`, `start`, `count`). `log_lines(path, kind, id, site?, query?, start, count)` (the same `site` as the timeline, since `start` and `count` are offsets into the filtered lines) returns an expanded group's lines. `search_log(path, query)` returns matching lines per entry, with the same count split by site and fails with "search cancelled" when a newer search starts. Slow work runs on a blocking thread.
  - Parsing rules are unchanged from the first build. Times are wall-clock ms (the file's date and time counted as UTC). A time more than 12 h below the previous line means midnight passed. A stable sort fixes 1 ms out-of-order lines. Lines are decoded as UTF-8, with any bad bytes shown as `�` (nothing is written back).
- `src/lib/formats/logs.ts`: the shapes Rust sends, `sortEntries` (program sources newest first, then tasks in number order), `compareTaskIds`, `startFromName`, `searchMatcher` (only for marking matches) and the time formatting.
- `src/modules/logs/store.ts`: `LogStore` (a `FileSource` for `useFileLoad`; one `open_log` per file version, keyed by size and modified time), `sortLogs` and `useLogFiles`. Views: `src/modules/logs/LogsViews.tsx`, `logs.css`. Both lists use `VirtualBody`.
- Setting: `logsPath` in `settings.json` (`getLogsPath`/`setLogsPath`).
- Tests:
  - Rust, `src-tauri/src/logs/tests.rs`: the parser (both line kinds, levels, sites, CRLF/LF, BOM, no final newline, empty lines, non-ASCII, near-miss lines, continuations, start-of-file entry, midnight, out-of-order lines, undated names), lines read back byte-exact, timelines and groups, search (case, literal characters, across chunks, cancel), the cache (re-index on change, keeps 2), never writes, and every example log when `examples/.jp` exists (or `LOGS_JP_DIR` is set).
  - Rust, ignored tests to run by hand: `big_log` (timings: `BIG_LOG=<file> cargo test --release big_log -- --ignored --nocapture`) and `dump_examples` (JSON for comparing parsers).
  - Frontend: `src/lib/formats/logs.test.ts` (helpers) and `src/modules/logs/Logs.test.tsx` (UI against a stand-in for the Rust commands: tab, folder prompt, list order, entries, timeline, expand, search with pause and errors, matching-only lines, Settings, read-only commands only, refresh re-reads), plus 3 Rust tests for `list_logs`.
