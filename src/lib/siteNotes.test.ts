import { describe, expect, it } from "vitest";
import { addNote, deleteNote, editNote, parseSiteNotes, persistableNotes, renameNotes } from "./siteNotes";

const n = (id: string, text: string, updatedAt: number | null) => ({ id, text, updatedAt });

describe("site notes", () => {
  it("migrates strings, drops empty ones, accepts arrays, throws on other shapes", () => {
    expect(parseSiteNotes({ a: "hi", b: "", c: [n("1", "x", 5)] }, () => "new")).toEqual({
      a: [n("new", "hi", null)],
      c: [n("1", "x", 5)],
    });
    expect(parseSiteNotes(undefined)).toEqual({});
    expect(() => parseSiteNotes({ a: 3 })).toThrow();
    expect(() => parseSiteNotes({ a: [{ id: "1" }] })).toThrow();
    expect(() => parseSiteNotes([])).toThrow();
  });

  it("adds at the top, edits in place and only dates real changes", () => {
    let s = addNote({ a: [n("1", "old", null)] }, "a", "2", 100);
    expect(s.a.map((x) => x.id)).toEqual(["2", "1"]);
    expect(s.a[0].updatedAt).toBe(100);
    expect(editNote(s, "a", "1", "old", 200)).toBe(s);
    s = editNote(s, "a", "1", "new", 200);
    expect(s.a).toEqual([n("2", "", 100), n("1", "new", 200)]);
  });

  it("deletes one note and drops the empty site", () => {
    const s = { a: [n("1", "x", 1), n("2", "y", 2)] };
    expect(deleteNote(s, "a", "1")).toEqual({ a: [n("2", "y", 2)] });
    expect(deleteNote({ a: [n("1", "x", 1)] }, "a", "1")).toEqual({});
  });

  it("rename merges both sites' notes, newest first, undated last", () => {
    const s = { a: [n("1", "x", 5), n("2", "y", null)], b: [n("3", "z", 9)] };
    expect(renameNotes(s, "a", "b")).toEqual({ b: [n("3", "z", 9), n("1", "x", 5), n("2", "y", null)] });
    expect(renameNotes(s, "a", "c")).toEqual({ b: s.b, c: s.a });
  });

  it("leaves empty notes out of what is saved", () => {
    expect(persistableNotes({ a: [n("1", "", 1)], b: [n("2", "x", 1), n("3", "", 2)] })).toEqual({ b: [n("2", "x", 1)] });
  });
});
