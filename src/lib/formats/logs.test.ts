import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  PREAMBLE_ID,
  collapseRepeats,
  compareTaskIds,
  entryKey,
  formatLogStart,
  formatLogTime,
  parseLog,
  searchLog,
  searchMatcher,
  splitLines,
  startFromName,
  type LogLine,
} from "./logs";

const NAME = "app-2026-12-10_10-54-31.log";
const START = Date.UTC(2026, 11, 10, 10, 54, 31);
const at = (h: number, m: number, s: number, ms = 0, day = 10) => Date.UTC(2026, 11, day, h, m, s, ms);

const task = (time: string, id: string, msg: string, level = "INFO", site = "us-supreme-com") =>
  `[${time}][${level}]|[${site}][${id}]| > ${msg}`;
const prog = (time: string, source: string, msg: string, level = "ERROR") => `[${time}][${level}]|${source}| > ${msg}`;

const crlf = (...lines: string[]) => lines.map((l) => l + "\r\n").join("");
const byId = (text: string, id: string, name = NAME) => parseLog(text, name).entries.find((e) => e.id === id)!;

describe("startFromName", () => {
  it("reads the start date and time from the file name", () => {
    expect(startFromName("app-2026-12-10_23-44-52.log")).toBe(Date.UTC(2026, 11, 10, 23, 44, 52));
  });
  it("is null for a name without a valid date", () => {
    expect(startFromName("app.log")).toBeNull();
    expect(startFromName("app-2026-13-10_23-44-52.log")).toBeNull();
    expect(startFromName("app-2026-12-10_24-00-00.log")).toBeNull();
  });
});

describe("splitLines", () => {
  it("splits CRLF and LF without a line for the final ending", () => {
    expect(splitLines("a\r\nb\r\n")).toEqual(["a", "b"]);
    expect(splitLines("a\nb")).toEqual(["a", "b"]);
    expect(splitLines("a\r\nb\nc")).toEqual(["a", "b", "c"]);
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\r\n\r\nb")).toEqual(["a", "", "b"]);
  });
});

describe("parseLog", () => {
  it("parses task and program lines", () => {
    const text = crlf(
      prog("10:54:36.016", "CsvUtil", "error building from 'funko.csv' record at line `1` -> `x`: invalid entries"),
      task("10:54:39.931", "TASK-0015", "init calculation"),
      task("10:54:40.002", "TASK-0015", "Failed 'x' -> out of stock", "WARN"),
    );
    const log = parseLog(text, NAME);
    expect(log.startMs).toBe(START);
    expect(log.lineCount).toBe(3);
    const csv = log.entries.find((e) => e.id === "CsvUtil")!;
    expect(csv).toMatchObject({ kind: "program", sites: [], firstMs: at(10, 54, 36, 16), lastMs: at(10, 54, 36, 16) });
    expect(csv.lines[0]).toEqual({
      lineNo: 1,
      ms: at(10, 54, 36, 16),
      level: "ERROR",
      entry: "CsvUtil",
      message: "error building from 'funko.csv' record at line `1` -> `x`: invalid entries",
      raw: prog("10:54:36.016", "CsvUtil", "error building from 'funko.csv' record at line `1` -> `x`: invalid entries"),
      continuation: false,
    });
    const t = log.entries.find((e) => e.id === "TASK-0015")!;
    expect(t).toMatchObject({ kind: "task", sites: ["us-supreme-com"], firstMs: at(10, 54, 39, 931), lastMs: at(10, 54, 40, 2) });
    expect(t.lines.map((l) => [l.lineNo, l.level, l.message])).toEqual([
      [2, "INFO", "init calculation"],
      [3, "WARN", "Failed 'x' -> out of stock"],
    ]);
  });

  it("groups every line of a task ID, whatever is between them", () => {
    const text = crlf(
      task("11:00:00.000", "TASK-0001", "a"),
      task("11:00:00.001", "TASK-0002", "b"),
      prog("11:00:00.002", "Webhook", "sent"),
      task("11:00:00.003", "TASK-0001", "c"),
    );
    expect(byId(text, "TASK-0001").lines.map((l) => l.message)).toEqual(["a", "c"]);
    expect(byId(text, "TASK-0002").lines.map((l) => l.message)).toEqual(["b"]);
  });

  it("accepts any uppercase level", () => {
    const text = crlf(task("11:00:00.000", "TASK-0001", "x", "DEBUG"), task("11:00:00.001", "TASK-0001", "y", "ERROR"));
    expect(byId(text, "TASK-0001").lines.map((l) => l.level)).toEqual(["DEBUG", "ERROR"]);
  });

  it("keeps every site a task's lines name, in first-seen order", () => {
    const text = crlf(
      task("11:00:00.000", "TASK-0001", "a", "INFO", "shop-topps-com"),
      task("11:00:00.001", "TASK-0001", "b", "INFO", "www-usmint-gov"),
      task("11:00:00.002", "TASK-0001", "c", "INFO", "shop-topps-com"),
    );
    expect(byId(text, "TASK-0001").sites).toEqual(["shop-topps-com", "www-usmint-gov"]);
  });

  it("reads LF files, a missing final newline, a BOM and empty lines alike", () => {
    const lines = [task("11:00:00.000", "TASK-0001", "a"), task("11:00:01.000", "TASK-0001", "b")];
    const expected = parseLog(crlf(...lines), NAME).entries;
    const msgs = (text: string) => parseLog(text, NAME).entries.map((e) => e.lines.map((l) => [l.ms, l.message]));
    const want = expected.map((e) => e.lines.map((l) => [l.ms, l.message]));
    expect(msgs(lines.join("\n") + "\n")).toEqual(want);
    expect(msgs(lines.join("\r\n"))).toEqual(want);
    expect(msgs("﻿" + crlf(...lines))).toEqual(want);
    expect(msgs(crlf(lines[0], "", lines[1], ""))).toEqual(want);
    expect(parseLog("", NAME)).toEqual({ startMs: START, multiDay: false, entries: [], lineCount: 0 });
  });

  it("keeps the raw line without its line ending, and non-ASCII text", () => {
    const line = task("11:00:00.000", "TASK-0001", "Größe → 10½ \"quoted\" | pipe > arrow");
    const l = byId(crlf(line), "TASK-0001").lines[0];
    expect(l.raw).toBe(line);
    expect(l.message).toBe("Größe → 10½ \"quoted\" | pipe > arrow");
  });

  it("attaches lines that don't match the format to the line before, with its time", () => {
    const text = crlf(
      task("11:00:00.000", "TASK-0001", "exception"),
      "java.lang.RuntimeException: boom",
      "\tat x.y(Z.java:1)",
      task("11:00:00.500", "TASK-0002", "ok"),
      "[not a time][INFO]|x| > y",
    );
    const t1 = byId(text, "TASK-0001");
    expect(t1.lines.map((l) => [l.lineNo, l.continuation, l.level, l.message, l.ms])).toEqual([
      [1, false, "INFO", "exception", at(11, 0, 0)],
      [2, true, "", "java.lang.RuntimeException: boom", at(11, 0, 0)],
      [3, true, "", "\tat x.y(Z.java:1)", at(11, 0, 0)],
    ]);
    expect(byId(text, "TASK-0002").lines.map((l) => [l.continuation, l.message])).toEqual([
      [false, "ok"],
      [true, "[not a time][INFO]|x| > y"],
    ]);
  });

  it("puts unmatched lines before any matched line in a start-of-file entry", () => {
    const text = crlf("garbage", task("11:00:00.000", "TASK-0001", "a"));
    const pre = byId(text, PREAMBLE_ID);
    expect(pre).toMatchObject({ kind: "program", firstMs: at(0, 0, 0) });
    expect(pre.lines[0]).toMatchObject({ continuation: true, message: "garbage", lineNo: 1 });
  });

  it("adds a day each time the clock passes midnight", () => {
    const text = crlf(
      task("23:59:59.985", "TASK-0001", "a"),
      task("00:00:00.016", "TASK-0001", "b"),
      task("08:32:12.726", "TASK-0001", "c"),
      task("23:59:59.000", "TASK-0001", "d"),
      task("00:00:01.000", "TASK-0001", "e"),
    );
    const t = byId(text, "TASK-0001", "app-2026-12-10_23-44-52.log");
    expect(t.lines.map((l) => l.ms)).toEqual([
      at(23, 59, 59, 985),
      at(0, 0, 0, 16, 11),
      at(8, 32, 12, 726, 11),
      at(23, 59, 59, 0, 11),
      at(0, 0, 1, 0, 12),
    ]);
    expect(t.lastMs - t.firstMs).toBeGreaterThan(DAY_MS);
  });

  it("marks a log whose lines pass midnight as spanning days", () => {
    const sameDay = crlf(task("10:00:00.000", "TASK-0001", "a"), task("23:59:59.999", "TASK-0001", "b"));
    expect(parseLog(sameDay, NAME).multiDay).toBe(false);
    const pastMidnight = crlf(task("23:59:59.985", "TASK-0001", "a"), prog("00:00:00.016", "Webhook", "b"));
    expect(parseLog(pastMidnight, "app-2026-12-10_23-44-52.log").multiDay).toBe(true);
    // Without a date in the name there's no date to show.
    expect(parseLog(pastMidnight, "app.log").multiDay).toBe(false);
  });

  it("doesn't take a slightly earlier line for midnight, and sorts it into place", () => {
    const text = crlf(
      task("23:50:25.602", "TASK-0001", "a"),
      task("23:50:25.601", "TASK-0001", "b"),
      task("23:50:25.601", "TASK-0001", "c"),
    );
    const t = byId(text, "TASK-0001");
    // Sorted by time; equal times keep file order.
    expect(t.lines.map((l) => l.message)).toEqual(["b", "c", "a"]);
    expect(t.lines.map((l) => l.ms)).toEqual([at(23, 50, 25, 601), at(23, 50, 25, 601), at(23, 50, 25, 602)]);
  });

  it("keeps a continuation after its parent when sorting", () => {
    const text = crlf(
      task("10:00:00.002", "TASK-0001", "a"),
      task("10:00:00.001", "TASK-0001", "b"),
      "trace of b",
    );
    expect(byId(text, "TASK-0001").lines.map((l) => l.message)).toEqual(["b", "trace of b", "a"]);
  });

  it("works without a date in the file name (times only)", () => {
    const log = parseLog(crlf(task("10:00:00.000", "TASK-0001", "a")), "app.log");
    expect(log.startMs).toBeNull();
    expect(log.entries[0].lines[0].ms).toBe(10 * 3600 * 1000);
  });

  it("lists program entries first (newest first), then tasks in number order", () => {
    const text = crlf(
      prog("10:00:00.000", "CsvUtil", "x"),
      task("10:00:01.000", "TASK-0003", "a"),
      task("10:00:02.000", "TASK-0001", "a"),
      prog("10:00:03.000", "Webhook", "x"),
      task("10:00:04.000", "TASK-0002", "a"),
      task("10:00:05.000", "TASK-0003", "b"),
    );
    expect(parseLog(text, NAME).entries.map((e) => e.id)).toEqual(["Webhook", "CsvUtil", "TASK-0001", "TASK-0002", "TASK-0003"]);
  });

  it("keeps a task and a program source with the same name apart", () => {
    const text = crlf(task("10:00:00.000", "X", "a"), prog("10:00:01.000", "X", "b"));
    const entries = parseLog(text, NAME).entries;
    expect(entries.map((e) => entryKey(e))).toEqual(["program:X", "task:X"]);
  });

  it("parses the real separator only: a line with no ' > ' is unparseable", () => {
    const text = crlf(task("10:00:00.000", "TASK-0001", "a"), "[10:00:00.100][INFO]|[s][TASK-0002]|no arrow");
    expect(byId(text, "TASK-0001").lines.map((l) => l.continuation)).toEqual([false, true]);
  });
});

describe("compareTaskIds", () => {
  it("orders by the number, whatever the padding", () => {
    const ids = ["TASK-0254", "TASK-10", "TASK-0002", "TASK-0100", "TASK-1", "TASK-0099"];
    expect([...ids].sort(compareTaskIds)).toEqual(["TASK-1", "TASK-0002", "TASK-10", "TASK-0099", "TASK-0100", "TASK-0254"]);
  });
  it("gives a fixed order for IDs with the same number", () => {
    expect(compareTaskIds("TASK-01", "TASK-1")).not.toBe(0);
    expect(Math.sign(compareTaskIds("TASK-01", "TASK-1"))).toBe(-Math.sign(compareTaskIds("TASK-1", "TASK-01")));
    expect(compareTaskIds("TASK-0001", "TASK-0001")).toBe(0);
  });
});

const line = (ms: number, message: string, level = "WARN"): LogLine => ({
  lineNo: ms,
  ms,
  level,
  entry: "TASK-0001",
  message,
  raw: message,
  continuation: false,
});

describe("collapseRepeats", () => {
  it("returns lines oldest first, one group per back-to-back run of the same level and message", () => {
    const lines = [line(1, "a"), line(2, "b"), line(3, "b"), line(4, "b"), line(5, "a"), line(6, "b", "INFO"), line(7, "b")];
    const groups = collapseRepeats(lines);
    expect(groups.map((g) => [g.message, g.level, g.lines.map((l) => l.ms), g.firstMs, g.lastMs])).toEqual([
      ["a", "WARN", [1], 1, 1],
      ["b", "WARN", [2, 3, 4], 2, 4],
      ["a", "WARN", [5], 5, 5],
      ["b", "INFO", [6], 6, 6],
      ["b", "WARN", [7], 7, 7],
    ]);
  });
  it("handles no lines", () => {
    expect(collapseRepeats([])).toEqual([]);
  });
  it("keeps every line once", () => {
    const lines = Array.from({ length: 50 }, (_, i) => line(i, i % 7 < 4 ? "x" : "y"));
    expect(collapseRepeats(lines).flatMap((g) => g.lines)).toEqual(lines);
  });
});

describe("search", () => {
  const text = crlf(
    prog("10:00:00.000", "CsvUtil", "error in funko.csv"),
    task("10:00:01.000", "TASK-0001", "solving checkout h-captcha [1]"),
    task("10:00:02.000", "TASK-0001", "Solving H-Captcha again"),
    task("10:00:03.000", "TASK-0002", "cart"),
  );
  const log = parseLog(text, NAME);

  it("finds plain text case-insensitively in any part of the line", () => {
    const r = searchLog(log, searchMatcher("h-captcha")!);
    expect(r.lineCount).toBe(2);
    expect([...r.matches]).toEqual([["task:TASK-0001", 2]]);
    expect(searchLog(log, searchMatcher("task-0002")!).matches.get("task:TASK-0002")).toBe(1);
    expect(searchLog(log, searchMatcher("[ERROR]")!).matches.get("program:CsvUtil")).toBe(1);
    expect(searchLog(log, searchMatcher("10:00:0")!).lineCount).toBe(4);
  });
  it("treats special characters literally", () => {
    expect(searchLog(log, searchMatcher("[1]")!).lineCount).toBe(1);
    expect(searchLog(log, searchMatcher("funko.csv")!).lineCount).toBe(1);
    expect(searchLog(log, searchMatcher("funko*")!).lineCount).toBe(0);
  });
  it("has no matcher for empty text", () => {
    expect(searchMatcher("")).toBeNull();
    expect(searchMatcher("   ")).toBeNull();
    expect(searchMatcher(" cart ")!.test("cart")).toBe(true);
  });
});

describe("formatting", () => {
  it("shows times with ms, and the date when asked (every time of a log that spans days)", () => {
    expect(formatLogTime(at(10, 5, 9, 7), false)).toBe("10:05:09.007");
    expect(formatLogTime(at(23, 44, 52, 0), true)).toBe("Dec 10 23:44:52.000");
    expect(formatLogTime(at(8, 32, 12, 726, 11), true)).toBe("Dec 11 08:32:12.726");
    expect(formatLogTime(at(8, 32, 12, 726, 11), true, false)).toBe("Dec 11 08:32:12");
    expect(formatLogTime(at(8, 32, 12, 726, 11), false)).toBe("08:32:12.726");
  });
  it("shows a log's start", () => {
    expect(formatLogStart(START)).toBe("2026-12-10 10:54:31");
  });
});
