# Logs module spec

Status: **draft, awaiting approval** (interview 2026-12-11).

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
- A line that doesn't match the pattern (none seen so far) is kept as-is. It's attached to the previous line's task, or to the program messages if it comes first, and shown with no time of its own. This handles possible multi-line messages such as stack traces.
- Size: one example log is 109 MB with 381k lines. 307k of those are the same WARN (`Failed '…' -> Your shopping bag cannot currently be ordered …`).

## What the tab does
1. **Logs list.** A Logs entry in the sidebar under Tasks. The file list shows every log from every run folder, **newest first** by the start time in its filename. Each row shows the start date/time. Clicking one opens it instantly with the usual loading spinner (`useFileLoad`).
2. **Tasks in a log.** One row per task: **task ID, site, and the time of its latest line**, with no other stats. Sorted by latest line, **newest first**.
3. **One task's timeline.** Clicking a task shows all of its lines in time order, **newest first**: time, level and message. WARN and ERROR are colored.
   - **Back-to-back repeats are collapsed:** consecutive lines with the same level and message become one row, `×523` with the time range (first–last). Clicking it expands the individual lines.

## Not included (not asked for)
- Editing, deleting or cleaning up logs or run folders.
- Merging tasks across runs.
- Per-task stats (line counts, error counts, last message), filters and text search.
- Watching a log that's still being written. You reopen it to see new lines.

## Open questions
1. "Time of the log" in the task list: I read this as the time of the task's **latest** line, which is also the sort key. Should it be the first line's time, or both (first–last)?
2. Program messages (`CsvUtil`, `Webhook`, …) aren't tied to a task. Should they show as one extra "Program" entry at the top of the task list with the same timeline view, or be left out?
3. Should the site be shown in the task list only, or also as a grouping (tasks listed under a heading per site)?

## Build plan (after approval)
- Rust (file I/O only): `list_logs(jp_dir)`, which returns each `logs/*.log` with its run folder, name and size. Reading uses the existing `read_text`. Nothing writes.
- `src/lib/formats/logs.ts`: a pure parser (line → time/level/site/task/message, date from filename, midnight rollover, unparseable lines), plus grouping by task, sorting, and collapsing repeats.
- `src/modules/logs/`: a store (each log is parsed once and cached by file size and modified time), the task list and the timeline. Long lists use `VirtualBody`.
- Tests:
  - parser: both line kinds, every level, CRLF/LF, last line with or without a newline, empty lines, unparseable and multi-line lines, the midnight rollover, 1 ms out-of-order lines, the date from the filename, and a bad filename
  - grouping: the same task ID in two files stays separate; sorting newest first; repeat collapsing (runs, interrupted runs, level changes)
  - Rust: `list_logs` against a temp folder (skips `jre`, folders without `logs`, and non-`.log` files)
  - UI: the list, the timeline, and expanding a collapsed row
  - real-file tests on `examples/.jp` when present (every line parses, and the counts per task add up to the line total), plus a timing check on the 109 MB log
- Test fixtures are synthetic. The real logs stay in `examples/`, which is git-ignored.
