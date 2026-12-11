// The log parser itself is in Rust (src-tauri/src/logs.rs and its tests);
// these are the helpers the views use.
import { describe, expect, it } from "vitest";
import { compareTaskIds, entryKey, formatLogStart, formatLogTime, searchMatcher, sortEntries, startFromName, type LogEntry } from "./logs";

const at = (h: number, m: number, s: number, ms = 0, day = 10) => Date.UTC(2026, 11, day, h, m, s, ms);

describe("startFromName", () => {
  it("reads the start date and time from the file name", () => {
    expect(startFromName("app-2026-12-10_23-44-52.log")).toBe(at(23, 44, 52));
  });
  it("is null for a name without a valid date", () => {
    expect(startFromName("app.log")).toBeNull();
    expect(startFromName("app-2026-13-10_23-44-52.log")).toBeNull();
    expect(startFromName("app-2026-12-10_24-00-00.log")).toBeNull();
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

describe("sortEntries", () => {
  const e = (id: string, kind: LogEntry["kind"], lastMs: number): LogEntry => ({ id, kind, sites: [], firstMs: 0, lastMs, lineCount: 1 });
  it("lists program entries first (newest first), then tasks in number order", () => {
    const sorted = sortEntries([e("TASK-0010", "task", 9), e("CsvUtil", "program", 1), e("TASK-0002", "task", 5), e("Webhook", "program", 3), e("TASK-1", "task", 1)]);
    expect(sorted.map((x) => x.id)).toEqual(["Webhook", "CsvUtil", "TASK-1", "TASK-0002", "TASK-0010"]);
  });
  it("keeps a task and a program source with the same name apart", () => {
    expect(sortEntries([e("X", "task", 1), e("X", "program", 1)]).map(entryKey)).toEqual(["program:X", "task:X"]);
  });
});

describe("searchMatcher (marking matches)", () => {
  it("matches plain text case-insensitively, special characters literally", () => {
    expect(searchMatcher("H-CAPTCHA")!.test("solving h-captcha")).toBe(true);
    expect(searchMatcher("[1]")!.test("captcha [1]")).toBe(true);
    expect(searchMatcher("funko*")!.test("funko.csv")).toBe(false);
    expect(searchMatcher("a.c")!.test("abc")).toBe(false);
  });
  it("is null for empty text and ignores surrounding spaces", () => {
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
    expect(formatLogStart(at(10, 54, 31))).toBe("2026-12-10 10:54:31");
  });
});
