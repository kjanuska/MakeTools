/// <reference types="node" />
// Parses the real make-engine logs when the git-ignored examples/.jp folder
// exists (or LOGS_JP_DIR points at a .jp folder). Read-only. Failures report
// counts, task IDs and line numbers only, never log text.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collapseRepeats, parseLog, searchLog, searchMatcher, splitLines } from "./logs";

const jp = process.env.LOGS_JP_DIR ?? path.resolve(__dirname, "../../../examples/.jp");
const logs = fs.existsSync(jp)
  ? fs
      .readdirSync(jp)
      .filter((run) => run.toLowerCase() !== "jre" && fs.existsSync(path.join(jp, run, "logs")))
      .flatMap((run) =>
        fs
          .readdirSync(path.join(jp, run, "logs"))
          .filter((n) => n.endsWith(".log"))
          .map((name) => ({ name, file: path.join(jp, run, "logs", name) })),
      )
  : [];

describe.skipIf(logs.length === 0)("real logs", () => {
  it.each(logs.map((l) => [l.name, l.file]))("%s: every line is parsed into exactly one entry", (name, file) => {
    const text = fs.readFileSync(file, "utf8");
    const nonEmpty = splitLines(text).filter((l) => l !== "").length;
    const t0 = performance.now();
    const log = parseLog(text, name);
    const ms = performance.now() - t0;
    expect(log.startMs).not.toBeNull();
    // Only the log that ran past midnight spans days.
    expect(log.multiDay).toBe(name === "app-2026-12-10_23-44-52.log");
    expect(log.lineCount).toBe(nonEmpty);
    expect(log.entries.reduce((n, e) => n + e.lines.length, 0)).toBe(nonEmpty);
    // Every line number appears once.
    const seen = new Uint8Array(nonEmpty + splitLines(text).length + 1);
    for (const e of log.entries) for (const l of e.lines) seen[l.lineNo]++;
    expect(seen.filter((c) => c > 1).length).toBe(0);
    // Nothing unparseable in the samples, and lines are in time order within each entry.
    for (const e of log.entries) {
      expect(e.lines.filter((l) => l.continuation).length, e.id).toBe(0);
      for (let i = 1; i < e.lines.length; i++) expect(e.lines[i].ms >= e.lines[i - 1].ms, `${e.id} line ${e.lines[i].lineNo}`).toBe(true);
      expect(e.firstMs).toBe(e.lines[0].ms);
      expect(e.lastMs).toBe(e.lines[e.lines.length - 1].ms);
      // Collapsing keeps every line.
      expect(collapseRepeats(e.lines).reduce((n, g) => n + g.lines.length, 0)).toBe(e.lines.length);
    }
    // Tasks in number order: TASK-0001, TASK-0002, …
    const tasks = log.entries.filter((e) => e.kind === "task");
    const nums = tasks.map((e) => Number(/\d+/.exec(e.id)![0]));
    for (let i = 1; i < nums.length; i++) expect(nums[i] > nums[i - 1], tasks[i].id).toBe(true);
    // Search over the whole log stays quick.
    const s0 = performance.now();
    searchLog(log, searchMatcher("cloudflare")!);
    const searchMs = performance.now() - s0;
    console.log(`${name}: ${nonEmpty} lines, ${tasks.length} tasks, parsed in ${Math.round(ms)} ms, searched in ${Math.round(searchMs)} ms`);
    expect(ms).toBeLessThan(15000);
  }, 60000);

  it("a log that runs past midnight ends on the next day", () => {
    const l = logs.find((x) => x.name === "app-2026-12-10_23-44-52.log");
    if (!l) return;
    const log = parseLog(fs.readFileSync(l.file, "utf8"), l.name);
    const last = Math.max(...log.entries.map((e) => e.lastMs));
    expect(new Date(last).getUTCDate()).toBe(11);
    expect(log.multiDay).toBe(true);
  }, 60000);
});
