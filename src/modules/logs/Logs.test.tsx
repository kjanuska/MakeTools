import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { pickFolder } from "../../lib/dialogs";
import type { LogFileEntry } from "../../lib/fs";
import { searchMatcher, startFromName, type LineGroup, type LogEntry, type LogLine, type LogSearchResult, type LogSummary } from "../../lib/formats/logs";
import { getLogsPath, getMakebotPath, setLogsPath } from "../../lib/settings";
import { guardWindowClose } from "../../lib/window";
import { LogStore, sortLogs } from "./store";

vi.mock("../../lib/settings", () => ({
  getMakebotPath: vi.fn(),
  setMakebotPath: vi.fn(),
  getShortcutOverrides: vi.fn(async () => ({})),
  setShortcutOverrides: vi.fn(async () => {}),
  getSites: vi.fn(async () => []),
  getSiteNotes: vi.fn(async () => ({})),
  getReleases: vi.fn(async () => []),
  setReleases: vi.fn(async () => {}),
  setSiteNotes: vi.fn(async () => {}),
  setSites: vi.fn(async () => {}),
  getLogsPath: vi.fn(),
  setLogsPath: vi.fn(async () => {}),
}));
vi.mock("../../lib/dialogs", () => ({
  pickFolder: vi.fn(),
  confirmAction: vi.fn(),
  askSaveDiscardCancel: vi.fn(),
  showMessage: vi.fn(),
}));
vi.mock("../../lib/window", () => ({ guardWindowClose: vi.fn(), appReady: vi.fn(async () => {}) }));
vi.mock("../../lib/updater", () => ({ currentVersion: vi.fn(async () => "0.1.1"), findUpdate: vi.fn(async () => null) }));

const ROOT = "C:\\Makebot";
const JP = "C:\\Users\\me\\.jp";

// A stand-in for the Rust log commands (src-tauri/src/logs.rs, tested there) over a few records.
interface Rec {
  ms: number;
  level: string;
  kind: LogEntry["kind"];
  id: string;
  site?: string;
  message: string;
}
const ms = (day: number, h: number, m: number, s: number, milli = 0) => Date.UTC(2026, 11, day, h, m, s, milli);
const t = (time: number, id: string, message: string, level = "INFO", site = "us-supreme-com"): Rec => ({ ms: time, level, kind: "task", id, site, message });
const p = (time: number, id: string, message: string, level = "ERROR"): Rec => ({ ms: time, level, kind: "program", id, message });
const raw = (r: Rec) => `[time][${r.level}]|${r.kind === "task" ? `[${r.site}][${r.id}]` : r.id}| > ${r.message}`;

const OLD_LOG: Rec[] = [p(ms(9, 11, 16, 30), "CsvUtil", "old program line"), t(ms(9, 11, 16, 31), "TASK-0001", "old task line", "INFO", "shop-topps-com")];
const NEW_LOG: Rec[] = [
  p(ms(10, 23, 45, 0), "CsvUtil", "error building from 'funko.csv'"),
  t(ms(10, 23, 45, 28, 939), "TASK-0001", "init calculation"),
  t(ms(10, 23, 45, 29), "TASK-0002", "init calculation", "INFO", "www-usmint-gov"),
  t(ms(10, 23, 45, 30), "TASK-0010", "init calculation"),
  t(ms(10, 23, 59, 59, 985), "TASK-0001", "Failed 'x' -> out of stock", "WARN"),
  t(ms(11, 0, 0, 0, 16), "TASK-0001", "Failed 'x' -> out of stock", "WARN"),
  t(ms(11, 0, 0, 1), "TASK-0001", "Failed 'x' -> out of stock", "WARN"),
  t(ms(11, 0, 0, 2), "TASK-0001", "solving checkout h-captcha [1]"),
  p(ms(11, 0, 0, 3), "Webhook", "sent", "INFO"),
];

function summary(recs: Rec[], name: string): LogSummary {
  const entries = new Map<string, LogEntry>();
  for (const r of recs) {
    const key = `${r.kind}:${r.id}`;
    const e = entries.get(key) ?? { id: r.id, kind: r.kind, sites: [], firstMs: r.ms, lastMs: r.ms, lineCount: 0 };
    if (r.site && !e.sites.includes(r.site)) e.sites.push(r.site);
    e.lastMs = r.ms;
    e.lineCount++;
    entries.set(key, e);
  }
  const days = new Set(recs.map((r) => Math.floor(r.ms / 86_400_000)));
  return { startMs: startFromName(name), multiDay: days.size > 1, lineCount: recs.length, entries: [...entries.values()] };
}
const linesOf = (recs: Rec[], kind: string, id: string, site: string | null, query: string | null) => {
  const re = query ? searchMatcher(query) : null;
  return recs.filter((r) => r.kind === kind && r.id === id && (site === null || r.site === site) && (!re || re.test(raw(r))));
};
const toLine = (r: Rec, index: number): LogLine => ({ index, ms: r.ms, level: r.level, message: r.message, continuation: false });
function timeline(lines: Rec[]): LineGroup[] {
  const out: LineGroup[] = [];
  lines.forEach((r, i) => {
    const g = out[out.length - 1];
    if (g && g.level === r.level && g.message === r.message) {
      g.count++;
      g.lastMs = r.ms;
    } else out.push({ level: r.level, message: r.message, continuation: false, firstMs: r.ms, lastMs: r.ms, start: i, count: 1 });
  });
  return out;
}

const logFile = (run: string, name: string, recs: Rec[], modifiedMs = 1): LogFileEntry => ({
  name,
  path: `${JP}\\${run}\\logs\\${name}`,
  size: recs.length * 100,
  modifiedMs,
  run,
});

let disk: Map<string, { file: LogFileEntry; recs: Rec[] }>;
let calls: string[];
let callArgs: { cmd: string; args: Record<string, unknown> }[];

function backend(files: LogFileEntry[], logs: Rec[][]) {
  disk = new Map(files.map((f, i) => [f.path, { file: f, recs: logs[i] }]));
  calls = [];
  callArgs = [];
  mockIPC((cmd, a) => {
    const args = a as Record<string, string & number>;
    calls.push(cmd);
    callArgs.push({ cmd, args });
    const log = () => disk.get(args.path)!;
    switch (cmd) {
      case "list_files":
        return [];
      case "list_logs":
        if (args.dir !== JP) throw "no such folder";
        return [...disk.values()].map((d) => d.file);
      case "open_log":
        return summary(log().recs, log().file.name);
      case "log_timeline":
        return timeline(linesOf(log().recs, args.kind, args.id, args.site, args.query));
      case "log_lines":
        return linesOf(log().recs, args.kind, args.id, args.site, args.query)
          .map(toLine)
          .slice(args.start, args.start + args.count);
      case "search_log": {
        const re = searchMatcher(args.query)!;
        const matches = new Map<string, LogSearchResult["matches"][number]>();
        let lineCount = 0;
        for (const r of log().recs) {
          if (!re.test(raw(r))) continue;
          lineCount++;
          const m = matches.get(r.kind + r.id) ?? { id: r.id, kind: r.kind, count: 0, sites: [] };
          m.count++;
          if (r.site) {
            const s = m.sites.find((x) => x.site === r.site) ?? m.sites[m.sites.push({ site: r.site, count: 0 }) - 1];
            s.count++;
          }
          matches.set(r.kind + r.id, m);
        }
        return { matches: [...matches.values()], lineCount };
      }
      default:
        throw `unexpected command ${cmd}`;
    }
  });
}

// One task ID on two sites.
const SHARED_LOG: Rec[] = [
  t(ms(10, 10, 0, 1), "TASK-0001", "start a", "INFO", "a-com"),
  t(ms(10, 10, 0, 2), "TASK-0001", "start b", "INFO", "b-com"),
  t(ms(10, 10, 0, 3), "TASK-0001", "retry", "WARN", "a-com"),
  t(ms(10, 10, 0, 4), "TASK-0001", "retry", "WARN", "a-com"),
  t(ms(10, 10, 0, 5), "TASK-0002", "only b", "INFO", "b-com"),
  t(ms(10, 10, 0, 6), "TASK-0003", "start a", "INFO", "a-com"),
  p(ms(10, 10, 0, 7), "CsvUtil", "start of the program"),
];
const SHARED = logFile("5a5a5a5a", "app-2026-12-10_10-00-00.log", SHARED_LOG);
const OLD = logFile("426b18cf", "app-2026-12-09_11-16-29.log", OLD_LOG);
const NEW = logFile("33e18deb", "app-2026-12-10_23-44-52.log", NEW_LOG);

beforeEach(() => {
  vi.mocked(getMakebotPath).mockResolvedValue(ROOT);
  vi.mocked(getLogsPath).mockResolvedValue(JP);
  vi.mocked(guardWindowClose).mockResolvedValue(() => {});
  backend([OLD, NEW, SHARED], [OLD_LOG, NEW_LOG, SHARED_LOG]);
});

const btn = (name: string | RegExp) => screen.getByRole("button", { name });
const logsList = () => screen.getByRole("region", { name: "Logs" });

async function openLogs() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Logs" }));
  return within(logsList());
}

async function openLog(name: string) {
  const list = await openLogs();
  fireEvent.click(await list.findByRole("button", { name: new RegExp(name) }));
  return screen.findByRole("table", { name: "Tasks" });
}

const entryRows = () =>
  within(screen.getByRole("table", { name: "Tasks" }))
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));

/** Clicks an entry and waits for its lines (read from Rust). */
async function openEntry(id: string) {
  fireEvent.click(btn(id));
  await screen.findByRole("table", { name: `Lines of ${id}` });
}

const lineRows = (id: string) =>
  within(screen.getByRole("table", { name: `Lines of ${id}` }))
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));

describe("Logs tab", () => {
  it("is a sidebar tab with its own icon, after the modules", async () => {
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "Modules" });
    const labels = within(nav).getAllByRole("button").map((b) => b.textContent);
    expect(labels.slice(-2)).toEqual(["Logs", "Settings"]);
    expect(btn("Logs").querySelector('svg[data-icon="logs"]')).not.toBeNull();
  });

  it("asks for the .jp folder when none is chosen, then remembers it", async () => {
    vi.mocked(getLogsPath).mockResolvedValue(null);
    vi.mocked(pickFolder).mockResolvedValue(JP);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Logs" }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose .jp folder" }));
    await waitFor(() => expect(setLogsPath).toHaveBeenCalledWith(JP));
    expect(await within(logsList()).findByRole("button", { name: /2026-12-10 23:44:52/ })).toBeTruthy();
  });

  it("lists every run's logs newest first, by the start time in the name", async () => {
    const list = await openLogs();
    await list.findByRole("button", { name: /2026-12-10 23:44:52/ });
    const items = list.getAllByRole("button").filter((b) => b.className.includes("file-item"));
    expect(items.map((b) => b.firstElementChild!.textContent)).toEqual(["2026-12-10 23:44:52", "2026-12-10 10:00:00", "2026-12-09 11:16:29"]);
    expect(items[0].title).toBe("33e18deb\\logs\\app-2026-12-10_23-44-52.log");
  });

  it("shows an error when the folder can't be listed", async () => {
    vi.mocked(getLogsPath).mockResolvedValue("C:\\nope");
    await openLogs();
    expect(await screen.findByText(/Couldn't list C:\\nope/)).toBeTruthy();
  });

  it("lists every task in number order with its site, and only the number of tasks", async () => {
    await openLog("2026-12-10 23:44:52");
    const head = within(screen.getByRole("table", { name: "Tasks" })).getAllByRole("columnheader");
    expect(head.map((h) => h.textContent)).toEqual(["Task", "Site"]);
    expect(entryRows()).toEqual([
      ["TASK-0001", "us-supreme-com"],
      ["TASK-0002", "www-usmint-gov"],
      ["TASK-0010", "us-supreme-com"],
    ]);
    expect(screen.getByRole("status").textContent).toBe("3 tasks");
  });

  it("hides program entries until the toggle is on, then lists them above the tasks", async () => {
    await openLog("2026-12-10 23:44:52");
    const toggle = screen.getByRole("checkbox", { name: "Show program entries (2)" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.queryByRole("button", { name: "CsvUtil" })).toBeNull();
    fireEvent.click(toggle);
    expect(entryRows()).toEqual([
      ["Webhook", "Program"],
      ["CsvUtil", "Program"],
      ["TASK-0001", "us-supreme-com"],
      ["TASK-0002", "www-usmint-gov"],
      ["TASK-0010", "us-supreme-com"],
    ]);
    expect(screen.getByRole("status").textContent).toBe("3 tasks");
    // Turning it off again closes an open program entry.
    await openEntry("CsvUtil");
    expect(screen.getByRole("table", { name: "Lines of CsvUtil" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole("table", { name: "Lines of CsvUtil" })).toBeNull();
    expect(screen.getByText("Select a task to see its lines.")).toBeTruthy();
  });

  it("shows a task's lines oldest first, with back-to-back repeats collapsed and expandable", async () => {
    await openLog("2026-12-10 23:44:52");
    await openEntry("TASK-0001");
    // The log runs past midnight, so every time has its date.
    expect(lineRows("TASK-0001")).toEqual([
      ["Dec 10 23:45:28.939", "INFO", "init calculation"],
      ["Dec 10 23:59:59.985 – Dec 11 00:00:01.000", "WARN", "×3 Failed 'x' -> out of stock"],
      ["Dec 11 00:00:02.000", "INFO", "solving checkout h-captcha [1]"],
    ]);
    fireEvent.click(btn("Show 3 repeated lines"));
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(6));
    expect(lineRows("TASK-0001").slice(1, 5)).toEqual([
      ["Dec 10 23:59:59.985 – Dec 11 00:00:01.000", "WARN", "×3 Failed 'x' -> out of stock"],
      ["Dec 10 23:59:59.985", "WARN", "Failed 'x' -> out of stock"],
      ["Dec 11 00:00:00.016", "WARN", "Failed 'x' -> out of stock"],
      ["Dec 11 00:00:01.000", "WARN", "Failed 'x' -> out of stock"],
    ]);
    fireEvent.click(btn("Hide 3 repeated lines"));
    expect(lineRows("TASK-0001")).toHaveLength(3);
  });

  it("shows a program entry's lines the same way", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.click(screen.getByRole("checkbox", { name: /Show program entries/ }));
    await openEntry("CsvUtil");
    expect(lineRows("CsvUtil")).toEqual([["Dec 10 23:45:00.000", "ERROR", "error building from 'funko.csv'"]]);
  });

  it("searches the log: only entries with matching lines, matches marked", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "H-CAPTCHA" } });
    await waitFor(() => expect(entryRows().map((r) => r[0])).toEqual(["TASK-0001"]));
    expect(screen.getByRole("status").textContent).toBe("1 matching line in 1 task");
    await openEntry("TASK-0001");
    // Only the matching lines by default; the match is marked.
    expect(lineRows("TASK-0001")).toEqual([["Dec 11 00:00:02.000", "INFO", "solving checkout h-captcha [1]"]]);
    expect(screen.getByRole("table", { name: "Lines of TASK-0001" }).querySelector("mark")!.textContent).toBe("h-captcha");
    fireEvent.click(screen.getByRole("checkbox", { name: "Only matching lines" }));
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(3));
    expect(lineRows("TASK-0001")).toHaveLength(3);
  });

  it("searches any part of the line, such as the task ID or site", async () => {
    await openLog("2026-12-10 23:44:52");
    const box = screen.getByRole("searchbox", { name: "Search this log" });
    fireEvent.change(box, { target: { value: "usmint" } });
    await waitFor(() => expect(entryRows().map((r) => r[0])).toEqual(["TASK-0002"]));
    fireEvent.change(box, { target: { value: "nothing like this" } });
    expect(await screen.findByText("Nothing matches.")).toBeTruthy();
    fireEvent.change(box, { target: { value: "" } });
    await waitFor(() => expect(entryRows()).toHaveLength(3));
  });

  it("searches program entries only while they're shown", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "funko" } });
    expect(await screen.findByText("Nothing matches.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("0 matching lines in 0 tasks");
    fireEvent.click(screen.getByRole("checkbox", { name: /Show program entries/ }));
    expect(entryRows().map((r) => r[0])).toEqual(["CsvUtil"]);
    expect(screen.getByRole("status").textContent).toBe("1 matching line in 1 entry");
  });

  it("searches once typing pauses, not on every key, showing Searching… meanwhile", async () => {
    await openLog("2026-12-10 23:44:52");
    const box = screen.getByRole("searchbox", { name: "Search this log" });
    for (const v of ["c", "ca", "cap", "capt"]) fireEvent.change(box, { target: { value: v } });
    expect(screen.getByText("Searching…")).toBeTruthy();
    await waitFor(() => expect(entryRows().map((r) => r[0])).toEqual(["TASK-0001"]));
    expect(screen.queryByText("Searching…")).toBeNull();
    expect(callArgs.filter((c) => c.cmd === "search_log").map((c) => c.args.query)).toEqual(["capt"]);
    expect(callArgs.find((c) => c.cmd === "search_log")!.args.path).toBe(NEW.path);
  });

  it("asks Rust for only the matching lines while searching, and for all of them otherwise", async () => {
    await openLog("2026-12-10 23:44:52");
    await openEntry("TASK-0001");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "stock" } });
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(1));
    fireEvent.click(screen.getByRole("checkbox", { name: "Only matching lines" }));
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(3));
    const asked = callArgs.filter((c) => c.cmd === "log_timeline").map((c) => [c.args.kind, c.args.id, c.args.query]);
    expect(asked).toEqual([
      ["task", "TASK-0001", null],
      ["task", "TASK-0001", "stock"],
      ["task", "TASK-0001", null],
    ]);
  });

  it("shows a search that failed", async () => {
    await openLog("2026-12-10 23:44:52");
    mockIPC((cmd) => {
      if (cmd === "search_log") throw "disk error";
      throw `unexpected command ${cmd}`;
    });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "x" } });
    expect(await screen.findByText("Search failed: disk error")).toBeTruthy();
    expect(screen.queryByText("Searching…")).toBeNull();
  });

  it("keeps tasks of different logs apart, even with the same ID", async () => {
    await openLog("2026-12-09 11:16:29");
    await openEntry("TASK-0001");
    // A log within one day shows times only.
    expect(lineRows("TASK-0001")).toEqual([["11:16:31.000", "INFO", "old task line"]]);
    fireEvent.click(within(logsList()).getByRole("button", { name: /2026-12-10 23:44:52/ }));
    await screen.findByRole("table", { name: "Tasks" });
    expect(screen.queryByRole("table", { name: "Lines of TASK-0001" })).toBeNull();
  });

  it("never writes anything", async () => {
    await openLog("2026-12-10 23:44:52");
    await openEntry("TASK-0001");
    fireEvent.click(btn("Show 3 repeated lines"));
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(6));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "cart" } });
    await screen.findByText("Nothing matches.");
    // Only the read-only commands: nothing is read whole, and nothing is written.
    const readOnly = ["list_files", "list_logs", "open_log", "log_timeline", "log_lines", "search_log"];
    expect(calls.filter((c) => !readOnly.includes(c))).toEqual([]);
    expect(calls).not.toContain("read_text");
  });

  it("shows the logs folder in Settings and changes it there", async () => {
    vi.mocked(pickFolder).mockResolvedValue("D:\\other\\.jp");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    const section = await screen.findByRole("region", { name: "Logs folder" });
    expect(within(section).getByText(JP)).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "Change folder…" }));
    await waitFor(() => expect(setLogsPath).toHaveBeenCalledWith("D:\\other\\.jp"));
    expect(await within(section).findByText("D:\\other\\.jp")).toBeTruthy();
  });

  it("leaves Logs for a module, and from Settings comes back with the log open", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.click(btn("Settings"));
    fireEvent.click(btn("Logs"));
    expect(await screen.findByRole("table", { name: "Tasks" })).toBeTruthy();
    // Clicking Logs again goes back to the list.
    fireEvent.click(btn("Logs"));
    expect(await screen.findByText("Select a log.")).toBeTruthy();
    fireEvent.click(btn("Tasks"));
    expect(screen.queryByRole("region", { name: "Logs" })).toBeNull();
    expect(btn("Tasks").getAttribute("aria-current")).toBe("page");
    expect(btn("Logs").getAttribute("aria-current")).toBeNull();
  });

  it("reads a log again after Refresh when it grew", async () => {
    await openLog("2026-12-10 23:44:52");
    const grown = [...NEW_LOG, t(ms(11, 0, 1, 0), "TASK-0003", "new task")];
    disk.set(NEW.path, { file: { ...NEW, size: NEW.size + 100, modifiedMs: 2 }, recs: grown });
    fireEvent.click(within(logsList()).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(entryRows().map((r) => r[0])).toContain("TASK-0003"));
  });
});

describe("LogStore", () => {
  it("reads once per version of a file", async () => {
    const store = new LogStore();
    await store.load(NEW);
    await store.load(NEW);
    expect(calls.filter((c) => c === "open_log")).toHaveLength(1);
    expect(store.get(NEW.path)!.log.entries).toHaveLength(5);
    await store.load({ ...NEW, modifiedMs: 5 });
    expect(calls.filter((c) => c === "open_log")).toHaveLength(2);
  });

  it("shares one read between overlapping loads", async () => {
    const store = new LogStore();
    await Promise.all([store.load(NEW), store.load(NEW)]);
    expect(calls.filter((c) => c === "open_log")).toHaveLength(1);
  });

  it("sorts the entries for showing: program sources, then tasks in number order", async () => {
    const store = new LogStore();
    await store.load(NEW);
    expect(store.get(NEW.path)!.log.entries.map((e) => e.id)).toEqual(["Webhook", "CsvUtil", "TASK-0001", "TASK-0002", "TASK-0010"]);
  });

  it("keeps read errors", async () => {
    mockIPC(() => {
      throw "denied";
    });
    const store = new LogStore();
    await store.load(NEW);
    expect(store.get(NEW.path)).toBeUndefined();
    expect(store.loadError(NEW.path)).toBe("denied");
  });

  it("sorts logs newest first, falling back to the modified time", () => {
    const a = logFile("r", "app-2026-12-09_11-16-29.log", []);
    const b = logFile("r", "app-2026-12-10_10-54-31.log", []);
    const c = { ...logFile("r", "weird.log", []), modifiedMs: Date.UTC(2026, 11, 11) };
    expect(sortLogs([a, c, b]).map((f) => f.name)).toEqual(["weird.log", "app-2026-12-10_10-54-31.log", "app-2026-12-09_11-16-29.log"]);
  });
});

describe("Site filter", () => {
  const SHARED_TITLE = "2026-12-10 10:00:00";
  const tabs = () => within(screen.getByRole("tablist", { name: "Sites" })).getAllByRole("tab");
  const tabNames = () => tabs().map((t) => t.textContent);
  const pickSite = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
  const ids = () => entryRows().map((r) => r[0]);
  const search = (text: string) => fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: text } });
  const status = () => screen.getByRole("status").textContent;

  it("lists All and every site of this log only, starting on All", async () => {
    await openLog(SHARED_TITLE);
    expect(tabNames()).toEqual(["All", "a-com", "b-com"]);
    expect(screen.getByRole("tab", { name: "All" }).getAttribute("aria-selected")).toBe("true");
    expect(ids()).toEqual(["TASK-0001", "TASK-0002", "TASK-0003"]);
    expect(entryRows()[0]).toEqual(["TASK-0001", "a-com, b-com"]);
    expect(status()).toBe("3 tasks");
  });

  it("lists only the tasks that have lines for the selected site, in number order", async () => {
    await openLog(SHARED_TITLE);
    pickSite("a-com");
    expect(ids()).toEqual(["TASK-0001", "TASK-0003"]);
    expect(status()).toBe("2 tasks");
    // The Site column would only repeat the tab.
    expect(screen.queryByRole("columnheader", { name: "Site" })).toBeNull();
    pickSite("b-com");
    expect(ids()).toEqual(["TASK-0001", "TASK-0002"]);
    pickSite("All");
    expect(screen.getByRole("columnheader", { name: "Site" })).toBeTruthy();
    expect(ids()).toEqual(["TASK-0001", "TASK-0002", "TASK-0003"]);
  });

  it("shows only the selected site's lines of a task used on two sites, repeats included", async () => {
    await openLog(SHARED_TITLE);
    pickSite("a-com");
    await openEntry("TASK-0001");
    expect(lineRows("TASK-0001").map((r) => r[2])).toEqual(["start a", "×2 retry"]);
    fireEvent.click(btn("Show 2 repeated lines"));
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(4));
    expect(lineRows("TASK-0001").map((r) => r[2])).toEqual(["start a", "×2 retry", "retry", "retry"]);
    pickSite("b-com");
    await waitFor(() => expect(lineRows("TASK-0001").map((r) => r[2])).toEqual(["start b"]));
    expect(screen.getByRole("heading", { name: /TASK-0001/ }).textContent).toBe("TASK-0001 · b-com");
    pickSite("All");
    await waitFor(() => expect(lineRows("TASK-0001")).toHaveLength(3));
    const asked = callArgs.filter((c) => c.cmd === "log_timeline" || c.cmd === "log_lines").map((c) => [c.cmd, c.args.site]);
    expect(asked).toEqual([
      ["log_timeline", "a-com"],
      ["log_lines", "a-com"],
      ["log_timeline", "b-com"],
      ["log_timeline", null],
    ]);
  });

  it("closes the open task's timeline when the site has no lines of it", async () => {
    await openLog(SHARED_TITLE);
    await openEntry("TASK-0003");
    pickSite("b-com");
    expect(screen.queryByRole("table", { name: "Lines of TASK-0003" })).toBeNull();
    expect(screen.getByText("Select a task to see its lines.")).toBeTruthy();
  });

  it("limits the search to the selected site, and keeps every site in the tabs", async () => {
    await openLog(SHARED_TITLE);
    search("start");
    await waitFor(() => expect(status()).toBe("3 matching lines in 2 tasks"));
    expect(ids()).toEqual(["TASK-0001", "TASK-0003"]);
    pickSite("b-com");
    expect(status()).toBe("1 matching line in 1 task");
    expect(ids()).toEqual(["TASK-0001"]);
    expect(tabNames()).toEqual(["All", "a-com", "b-com"]);
    // No new search is needed to switch sites.
    expect(callArgs.filter((c) => c.cmd === "search_log")).toHaveLength(1);
    search("only");
    await waitFor(() => expect(ids()).toEqual(["TASK-0002"]));
    pickSite("a-com");
    expect(await screen.findByText("Nothing matches.")).toBeTruthy();
    expect(status()).toBe("0 matching lines in 0 tasks");
    expect(tabNames()).toEqual(["All", "a-com", "b-com"]);
  });

  it("keeps program entries under All only", async () => {
    await openLog(SHARED_TITLE);
    fireEvent.click(screen.getByRole("checkbox", { name: /Show program entries/ }));
    expect(ids()).toContain("CsvUtil");
    pickSite("a-com");
    expect(ids()).toEqual(["TASK-0001", "TASK-0003"]);
    expect(screen.queryByRole("checkbox", { name: /Show program entries/ })).toBeNull();
    pickSite("All");
    expect(ids()).toContain("CsvUtil");
  });

  it("starts on All with that log's own sites when another log is opened", async () => {
    await openLog(SHARED_TITLE);
    pickSite("b-com");
    fireEvent.click(within(logsList()).getByRole("button", { name: /2026-12-10 23:44:52/ }));
    await screen.findByRole("table", { name: "Tasks" });
    expect(tabNames()).toEqual(["All", "us-supreme-com", "www-usmint-gov"]);
    expect(screen.getByRole("tab", { name: "All" }).getAttribute("aria-selected")).toBe("true");
  });
});
