import { describe, expect, it } from "vitest";
import { task } from "../tasks/testing";
import { sizeRange, summarizeFile, summarizeRows } from "./summary";

const rows = (...o: Parameters<typeof task>[0][]) => o.map((x) => task(x).split(","));

describe("summarizeRows", () => {
  it("lists mixed sites and inputs once, in first-seen order", () => {
    const s = summarizeRows(
      rows({ site: "kith.com", input: "a" }, { site: "dtlr.com", input: "b" }, { site: "kith.com", input: "a" }),
    );
    expect(s.sites).toEqual(["kith.com", "dtlr.com"]);
    expect(s.inputs).toEqual(["a", "b"]);
  });

  it("counts ALL rows (their values don't depend on the profile group)", () => {
    expect(summarizeRows(rows({ name: "ALL", group: "nope", site: "x.com" })).sites).toEqual(["x.com"]);
  });

  it("is empty for no rows", () => {
    expect(summarizeRows([])).toEqual({ sites: [], inputs: [], sizes: "" });
  });
});

describe("sizeRange", () => {
  it("sorts as numbers, not strings", () => {
    expect(sizeRange(["10", "9.5", "13", "4"])).toBe("4 – 13");
  });
  it("keeps non-numeric sizes", () => {
    expect(sizeRange(["4", "random", "13", "S&M", "random"])).toBe("4 – 13, random, S&M");
  });
  it("reads compound sizes", () => {
    expect(sizeRange(["9&9.5&10"])).toBe("9 – 10");
  });
  it("shows a single size once", () => {
    expect(sizeRange(["9", "9"])).toBe("9");
    expect(sizeRange(["9"])).toBe("9");
  });
  it("shows only text when nothing is numeric, and nothing for empty", () => {
    expect(sizeRange(["random"])).toBe("random");
    expect(sizeRange([""])).toBe("");
  });
});

describe("summarizeFile", () => {
  const file = rows({ site: "kith.com", size: "4" });
  it("uses the file's rows without a draft", () => {
    const s = summarizeFile(file, undefined);
    expect(s).toMatchObject({ sites: ["kith.com"], sizes: "4", unsaved: false, draftProblems: false });
  });
  it("prefers the draft's rows", () => {
    const s = summarizeFile(file, { rows: rows({ site: "dtlr.com", size: "13" }) });
    expect(s).toMatchObject({ sites: ["dtlr.com"], sizes: "13", unsaved: true, draftProblems: false });
  });
  it("falls back to the file's rows and flags a draft with problems", () => {
    const s = summarizeFile(file, { rows: null });
    expect(s).toMatchObject({ sites: ["kith.com"], unsaved: false, draftProblems: true });
  });
});
