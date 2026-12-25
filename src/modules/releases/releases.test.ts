import { describe, expect, it } from "vitest";
import {
  addFiles,
  createRelease,
  deleteFileIn,
  deleteRelease,
  releaseOf,
  removeFile,
  renameFileIn,
  renameRelease,
  type Release,
} from "./releases";

const rel = (id: string, name: string, files: string[] = []): Release => ({ id, name, files });

describe("create / rename / delete", () => {
  it("trims, requires a name, and is case-insensitively unique", () => {
    const r = createRelease([], "  9am ", "a");
    expect(r.ok && r.releases).toEqual([rel("a", "9am")]);
    expect(createRelease([rel("a", "9am")], "9AM", "b")).toMatchObject({ ok: false });
    expect(createRelease([], "   ", "b")).toMatchObject({ ok: false });
  });
  it("rename follows the same rules and may change only case", () => {
    const list = [rel("a", "9am"), rel("b", "10am")];
    expect(renameRelease(list, "a", "10AM")).toMatchObject({ ok: false });
    expect(renameRelease(list, "a", " ")).toMatchObject({ ok: false });
    const ok = renameRelease(list, "a", " 9AM ");
    expect(ok.ok && ok.releases[0].name).toBe("9AM");
    expect(renameRelease(list, "zz", "x")).toMatchObject({ ok: false });
  });
  it("delete removes the release", () => {
    expect(deleteRelease([rel("a", "x"), rel("b", "y")], "a")).toEqual([rel("b", "y")]);
  });
});

describe("files", () => {
  const list = [rel("a", "9am", ["1.csv"]), rel("b", "10am")];
  it("adds several at once and skips ones already there", () => {
    const r = addFiles(list, "a", ["1.csv", "2.csv", "3.csv"]);
    expect(r.ok && r.releases[0].files).toEqual(["1.csv", "2.csv", "3.csv"]);
  });
  it("a file belongs to at most one release (all-or-nothing)", () => {
    const r = addFiles(list, "b", ["2.csv", "1.CSV"]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("9am");
    expect(list[1].files).toEqual([]);
  });
  it("looks up, removes, renames and deletes", () => {
    expect(releaseOf(list, "1.csv")?.id).toBe("a");
    expect(releaseOf(list, "9.csv")).toBeUndefined();
    expect(removeFile(list, "a", "1.csv")[0].files).toEqual([]);
    expect(renameFileIn(list, "1.csv", "7.csv")[0].files).toEqual(["7.csv"]);
    expect(renameFileIn(list, "9.csv", "7.csv")).toBe(list);
    expect(deleteFileIn(list, "1.csv")[0].files).toEqual([]);
    expect(deleteFileIn(list, "9.csv")).toBe(list);
  });
});
