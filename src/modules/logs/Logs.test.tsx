import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { pickFolder } from "../../lib/dialogs";
import type { LogFileEntry } from "../../lib/fs";
import { getLogsPath, getMakebotPath, setLogsPath } from "../../lib/settings";
import { guardWindowClose } from "../../lib/window";
import { LogStore, sortLogs } from "./store";

vi.mock("../../lib/settings", () => ({
  getMakebotPath: vi.fn(),
  setMakebotPath: vi.fn(),
  getShortcutOverrides: vi.fn(async () => ({})),
  setShortcutOverrides: vi.fn(async () => {}),
  getSites: vi.fn(async () => []),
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
vi.mock("../../lib/window", () => ({ guardWindowClose: vi.fn() }));
vi.mock("../../lib/updater", () => ({ currentVersion: vi.fn(async () => "0.1.1"), findUpdate: vi.fn(async () => null) }));

const ROOT = "C:\\Makebot";
const JP = "C:\\Users\\me\\.jp";

const t = (time: string, id: string, msg: string, level = "INFO", site = "us-supreme-com") =>
  `[${time}][${level}]|[${site}][${id}]| > ${msg}\r\n`;
const p = (time: string, source: string, msg: string, level = "ERROR") => `[${time}][${level}]|${source}| > ${msg}\r\n`;

const OLD_LOG =
  p("11:16:30.000", "CsvUtil", "old program line") + t("11:16:31.000", "TASK-0001", "old task line", "INFO", "shop-topps-com");
const NEW_LOG =
  p("23:45:00.000", "CsvUtil", "error building from 'funko.csv'") +
  t("23:45:28.939", "TASK-0001", "init calculation") +
  t("23:45:29.000", "TASK-0002", "init calculation", "INFO", "www-usmint-gov") +
  t("23:45:30.000", "TASK-0010", "init calculation") +
  t("23:59:59.985", "TASK-0001", "Failed 'x' -> out of stock", "WARN") +
  t("00:00:00.016", "TASK-0001", "Failed 'x' -> out of stock", "WARN") +
  t("00:00:01.000", "TASK-0001", "Failed 'x' -> out of stock", "WARN") +
  t("00:00:02.000", "TASK-0001", "solving checkout h-captcha [1]") +
  p("00:00:03.000", "Webhook", "sent", "INFO");

const logFile = (run: string, name: string, text: string, modifiedMs = 1): LogFileEntry => ({
  name,
  path: `${JP}\\${run}\\logs\\${name}`,
  size: text.length,
  modifiedMs,
  run,
});

let disk: Map<string, { file: LogFileEntry; text: string }>;
let calls: string[];

function backend(files: LogFileEntry[], texts: string[]) {
  disk = new Map(files.map((f, i) => [f.path, { file: f, text: texts[i] }]));
  calls = [];
  mockIPC((cmd, a) => {
    const args = a as Record<string, string>;
    calls.push(cmd);
    switch (cmd) {
      case "list_files":
        return [];
      case "list_logs":
        if (args.dir !== JP) throw "no such folder";
        return [...disk.values()].map((d) => d.file);
      case "read_text":
        return { text: disk.get(args.path)!.text, lineEnding: "crlf", hasBom: false };
      default:
        throw `unexpected command ${cmd}`;
    }
  });
}

const OLD = logFile("426b18cf", "app-2026-12-09_11-16-29.log", OLD_LOG);
const NEW = logFile("33e18deb", "app-2026-12-10_23-44-52.log", NEW_LOG);

beforeEach(() => {
  vi.mocked(getMakebotPath).mockResolvedValue(ROOT);
  vi.mocked(getLogsPath).mockResolvedValue(JP);
  vi.mocked(guardWindowClose).mockResolvedValue(() => {});
  backend([OLD, NEW], [OLD_LOG, NEW_LOG]);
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
    expect(items.map((b) => b.firstElementChild!.textContent)).toEqual(["2026-12-10 23:44:52", "2026-12-09 11:16:29"]);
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
    fireEvent.click(btn("CsvUtil"));
    expect(screen.getByRole("table", { name: "Lines of CsvUtil" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole("table", { name: "Lines of CsvUtil" })).toBeNull();
    expect(screen.getByText("Select a task to see its lines.")).toBeTruthy();
  });

  it("shows a task's lines oldest first, with back-to-back repeats collapsed and expandable", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.click(btn("TASK-0001"));
    // The log runs past midnight, so every time has its date.
    expect(lineRows("TASK-0001")).toEqual([
      ["Dec 10 23:45:28.939", "INFO", "init calculation"],
      ["Dec 10 23:59:59.985 – Dec 11 00:00:01.000", "WARN", "×3 Failed 'x' -> out of stock"],
      ["Dec 11 00:00:02.000", "INFO", "solving checkout h-captcha [1]"],
    ]);
    fireEvent.click(btn("Show 3 repeated lines"));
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
    fireEvent.click(btn("CsvUtil"));
    expect(lineRows("CsvUtil")).toEqual([["Dec 10 23:45:00.000", "ERROR", "error building from 'funko.csv'"]]);
  });

  it("searches the log: only entries with matching lines, matches marked", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this log" }), { target: { value: "H-CAPTCHA" } });
    await waitFor(() => expect(entryRows().map((r) => r[0])).toEqual(["TASK-0001"]));
    expect(screen.getByRole("status").textContent).toBe("1 matching line in 1 task");
    fireEvent.click(btn("TASK-0001"));
    // Only the matching lines by default; the match is marked.
    expect(lineRows("TASK-0001")).toEqual([["Dec 11 00:00:02.000", "INFO", "solving checkout h-captcha [1]"]]);
    expect(screen.getByRole("table", { name: "Lines of TASK-0001" }).querySelector("mark")!.textContent).toBe("h-captcha");
    fireEvent.click(screen.getByRole("checkbox", { name: "Only matching lines" }));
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

  it("keeps tasks of different logs apart, even with the same ID", async () => {
    await openLog("2026-12-09 11:16:29");
    fireEvent.click(btn("TASK-0001"));
    // A log within one day shows times only.
    expect(lineRows("TASK-0001")).toEqual([["11:16:31.000", "INFO", "old task line"]]);
    fireEvent.click(within(logsList()).getByRole("button", { name: /2026-12-10 23:44:52/ }));
    await screen.findByRole("table", { name: "Tasks" });
    expect(screen.queryByRole("table", { name: "Lines of TASK-0001" })).toBeNull();
  });

  it("never writes anything", async () => {
    await openLog("2026-12-10 23:44:52");
    fireEvent.click(btn("TASK-0001"));
    expect(calls.filter((c) => !["list_files", "list_logs", "read_text"].includes(c))).toEqual([]);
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
    const grown = NEW_LOG + t("00:01:00.000", "TASK-0003", "new task");
    disk.set(NEW.path, { file: { ...NEW, size: grown.length, modifiedMs: 2 }, text: grown });
    fireEvent.click(within(logsList()).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(entryRows().map((r) => r[0])).toContain("TASK-0003"));
  });
});

describe("LogStore", () => {
  it("reads once per version of a file", async () => {
    const store = new LogStore();
    await store.load(NEW);
    await store.load(NEW);
    expect(calls.filter((c) => c === "read_text")).toHaveLength(1);
    expect(store.get(NEW.path)!.log.entries).toHaveLength(5);
    await store.load({ ...NEW, modifiedMs: 5 });
    expect(calls.filter((c) => c === "read_text")).toHaveLength(2);
  });

  it("shares one read between overlapping loads", async () => {
    const store = new LogStore();
    await Promise.all([store.load(NEW), store.load(NEW)]);
    expect(calls.filter((c) => c === "read_text")).toHaveLength(1);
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
    const a = logFile("r", "app-2026-12-09_11-16-29.log", "");
    const b = logFile("r", "app-2026-12-10_10-54-31.log", "");
    const c = { ...logFile("r", "weird.log", ""), modifiedMs: Date.UTC(2026, 11, 11) };
    expect(sortLogs([a, c, b]).map((f) => f.name)).toEqual(["weird.log", "app-2026-12-10_10-54-31.log", "app-2026-12-09_11-16-29.log"]);
  });
});
