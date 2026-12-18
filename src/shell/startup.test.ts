import { describe, expect, it } from "vitest";
import { MODULES, type ModuleId } from "../lib/modules";
import { startupReady } from "./startup";
import type { FolderList, FolderLists } from "./useFolders";

const listed: FolderList = { files: [], error: null, done: true };
const failed: FolderList = { files: null, error: "missing", done: true };
const loading: FolderList = { files: null, error: null, done: false };
const lists = (over: Partial<Record<ModuleId, FolderList>> = {}) =>
  Object.fromEntries(MODULES.map((m) => [m.id, over[m.id] ?? listed])) as FolderLists;

describe("startupReady", () => {
  it("waits while the saved folder is loading", () => {
    expect(startupReady(undefined, lists(), true, true)).toBe(false);
  });
  it("is ready at once with no folder", () => {
    expect(startupReady(null, lists({ tasks: loading }), false, false)).toBe(true);
  });
  it("waits for the listings and both scans with a saved folder", () => {
    expect(startupReady("C:\\M", lists({ tasks: loading }), false, false)).toBe(false);
    expect(startupReady("C:\\M", lists(), false, true)).toBe(false);
    expect(startupReady("C:\\M", lists(), true, false)).toBe(false);
    expect(startupReady("C:\\M", lists(), true, true)).toBe(true);
  });
  it("counts a folder that failed to list as finished", () => {
    expect(startupReady("C:\\M", lists({ profiles: failed, tasks: failed }), false, false)).toBe(true);
  });
});
