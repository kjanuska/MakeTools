import { mockIPC } from "@tauri-apps/api/mocks";
import { describe, expect, it } from "vitest";
import { TASK_COL as C, TASK_FIELDS } from "../../lib/formats/tasks";
import type { FileEntry } from "../../lib/fs";
import { inferPlan } from "../tasks/build";
import { TaskStore } from "../tasks/store";
import { task, taskFile, type T } from "../tasks/testing";
import { applyEdit, planEdit, releaseSites, valuesOf, type EditRequest, type ReleaseFileRef } from "./editAcrossSites";

const entry = (name: string): FileEntry => ({ name, path: `C:\\m\\task\\${name}`, size: 1, modifiedMs: 1 });
const row = (o: T) => {
  const r = TASK_FIELDS.map(() => "");
  task(o).split(",").forEach((v, i) => (r[i] = v));
  return r;
};

async function setup(files: Record<string, string>) {
  const disk = new Map(Object.entries(files).map(([n, t]) => [entry(n).path, t]));
  mockIPC((cmd, args) => {
    const a = args as { path: string; text: string };
    if (cmd === "read_text") return { text: disk.get(a.path), lineEnding: "lf", hasBom: false };
    if (cmd === "save_text") return void disk.set(a.path, a.text);
    if (cmd === "list_backups") return [];
    throw `unexpected ${cmd}`;
  });
  const store = new TaskStore();
  for (const n of Object.keys(files)) await store.load(entry(n));
  const refs: ReleaseFileRef[] = Object.keys(files).map((name) => ({ name, entry: entry(name) }));
  return { store, refs, disk };
}

const req = ({ sites, ...o }: Partial<Omit<EditRequest, "sites">> & { sites: string[] }): EditRequest => ({
  field: "input",
  from: null,
  to: "B",
  ...o,
  sites: new Set(sites),
});
const A = "kith.com";
const S = "ssense.com";
const valuesAt = (store: TaskStore, name: string, c: number) =>
  store.get(entry(name).path)!.doc.rows.flatMap((r) => (r.kind === "record" ? [r.values[c]] : []));
const yes = async () => true;

const FILES = () => ({
  "a.csv": taskFile([task({ name: "1", input: "A", site: A }), task({ name: "2", input: "A", site: S }), task({ name: "3", input: "C", site: S })]),
  "b.csv": taskFile([task({ name: "1", input: "A", site: A })]),
});

describe("planEdit / applyEdit on files without a draft", () => {
  it("all sites vs some vs one, one value vs all values, mixed-site files", async () => {
    const { store, refs } = await setup(FILES());
    expect(releaseSites(store, refs)).toEqual([A, S]);
    expect(valuesOf(store, refs, "input", new Set([S]))).toEqual(["A", "C"]);
    expect(planEdit(store, refs, req({ from: "A", sites: [A, S] }))).toMatchObject({ rows: 3, files: 2 });
    expect(planEdit(store, refs, req({ from: "A", sites: [S] }))).toMatchObject({ rows: 1, files: 1 });
    expect(planEdit(store, refs, req({ from: "A", sites: [A] }))).toMatchObject({ rows: 2, files: 2 });
    expect(planEdit(store, refs, req({ from: null, sites: [S] }))).toMatchObject({ rows: 2, files: 1 });
    const done = applyEdit(store, refs, req({ from: "A", sites: [S] }));
    expect(done.rows).toBe(1);
    // Only the S row of the mixed file changed.
    expect(valuesAt(store, "a.csv", C.input)).toEqual(["A", "B", "C"]);
    expect(valuesAt(store, "b.csv", C.input)).toEqual(["A"]);
    expect(store.get(entry("a.csv").path)!.dirty).toBe(true);
    expect(store.get(entry("b.csv").path)!.dirty).toBe(false);
  });

  it("rows already at the new value aren't counted; untouched rows stay the same objects", async () => {
    const { store, refs } = await setup(FILES());
    const before = store.get(entry("a.csv").path)!.doc.rows;
    expect(planEdit(store, refs, req({ to: "A", sites: [A, S] }))).toMatchObject({ rows: 1, files: 1 }); // only the C row
    applyEdit(store, refs, req({ from: "A", sites: [S] }));
    const after = store.get(entry("a.csv").path)!.doc.rows;
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[1]).not.toBe(before[1]);
  });

  it("matches and replaces sizes as whole strings, including non-numeric ones", async () => {
    const { store, refs } = await setup({
      "s.csv": taskFile([task({ name: "1", size: "9&9.5&10" }), task({ name: "2", size: "9" }), task({ name: "3", size: "random" })]),
    });
    expect(valuesOf(store, refs, "size", new Set([A]))).toEqual(["9&9.5&10", "9", "random"]);
    applyEdit(store, refs, { field: "size", from: "9&9.5&10", to: "11", sites: new Set([A]) });
    expect(valuesAt(store, "s.csv", C.size)).toEqual(["11", "9", "random"]);
    applyEdit(store, refs, { field: "size", from: "random", to: "10&11", sites: new Set([A]) });
    expect(valuesAt(store, "s.csv", C.size)).toEqual(["11", "9", "10&11"]);
  });

  it("rejects an invalid new value with valueError and changes nothing", async () => {
    const { store, refs } = await setup(FILES());
    const p = planEdit(store, refs, { field: "cartQuantity", from: null, to: "abc", sites: new Set([A, S]) });
    expect(p.error).toMatch(/Cart Quantity "abc"/);
    expect(p.rows).toBe(0);
    applyEdit(store, refs, { field: "cartQuantity", from: null, to: "abc", sites: new Set([A, S]) });
    expect(store.dirtyEntries()).toEqual([]);
  });

  it("leaves ALL rows as they are (one row, not expanded)", async () => {
    const { store, refs } = await setup({ "a.csv": taskFile([task({ name: "ALL", delay: "3000" })]) });
    applyEdit(store, refs, { field: "delay", from: "3000", to: "1000", sites: new Set([A]) });
    expect(valuesAt(store, "a.csv", C.profileName)).toEqual(["ALL"]);
    expect(valuesAt(store, "a.csv", C.delay)).toEqual(["1000"]);
  });

  it("skips read-only, missing, unreadable and not loaded files with a reason", async () => {
    const { store, refs } = await setup({ ...FILES(), "bad.csv": "wrong,header\n1,2\n" });
    const files: ReleaseFileRef[] = [...refs, { name: "gone.csv", entry: undefined }, { name: "new.csv", entry: entry("new.csv") }];
    const p = planEdit(store, files, req({ from: "A", sites: [A, S] }));
    expect(p.rows).toBe(3);
    expect(p.skipped.map((s) => s.file)).toEqual(["bad.csv", "gone.csv", "new.csv"]);
    expect(p.skipped[0].reason).toMatch(/read-only/);
    expect(p.skipped[1].reason).toMatch(/missing/);
    expect(p.skipped[2].reason).toMatch(/isn't loaded/);
  });
});

describe("files with a builder draft", () => {
  async function withDraft() {
    const s = await setup({
      "a.csv": taskFile([task({ name: "1", input: "A", site: A }), task({ name: "2", input: "A", site: S })]),
    });
    const P = entry("a.csv").path;
    // The builder's unsaved rows: a third row (not in the file), and the plan that gives them.
    const rows = [row({ name: "1", input: "A", site: A }), row({ name: "2", input: "A", site: S }), row({ name: "3", input: "A", site: S, delay: "500" })];
    s.store.setDraft(P, { plan: inferPlan(rows, s.store.getContext()), rows });
    return { ...s, P };
  }

  it("changes the draft's rows and plan, so the edit survives store.save along with the draft's other edits", async () => {
    const { store, refs, disk, P } = await withDraft();
    const doc = store.get(P)!.doc;
    const epoch = store.draftEpoch(P);
    const done = applyEdit(store, refs, req({ from: "A", sites: [S] }));
    expect(done).toMatchObject({ rows: 2, files: 1 });
    // The file's own rows weren't touched; the draft carries the edit.
    expect(store.get(P)!.doc).toBe(doc);
    const draft = store.getDraft(P)!;
    expect(draft.rows!.map((r) => r[C.input])).toEqual(["A", "B", "B"]);
    // The rebuilt plan shows the new input in an open or re-opened builder, and the builder restarts.
    expect(draft.plan.inputs.map((i) => i.input).sort()).toEqual(["A", "B"]);
    expect(store.draftEpoch(P)).toBe(epoch + 1);
    expect(store.dirtyEntries().map((e) => e.file.path)).toEqual([P]);
    // Save writes the draft: the edit and the unsaved third row (delay 500) both survive.
    expect(await store.save(P, yes)).toMatchObject({ ok: true });
    const lines = disk.get(P)!.trim().split("\n").slice(1).map((l) => l.split(","));
    expect(lines.map((l) => l[C.input])).toEqual(["A", "B", "B"]);
    expect(lines.map((l) => l[C.delay])).toEqual(["3000", "3000", "500"]);
  });

  it("merging into a value the file already uses collapses in the plan", async () => {
    const { store, refs, P } = await withDraft();
    applyEdit(store, refs, req({ from: "A", to: "A2", sites: [A, S] }));
    applyEdit(store, refs, req({ field: "delay", from: "500", to: "3000", sites: [S] }));
    const draft = store.getDraft(P)!;
    expect(draft.plan.inputs).toHaveLength(1);
    expect(draft.plan.inputs[0].splits.delay).toEqual([{ value: "3000", percent: 100 }]);
  });

  it("skips a draft with problems, and reports it in the preview", async () => {
    const { store, refs, P } = await withDraft();
    store.setDraft(P, { plan: store.getDraft(P)!.plan, rows: null });
    const p = planEdit(store, refs, req({ from: "A", sites: [A, S] }));
    expect(p.rows).toBe(0);
    expect(p.skipped).toEqual([{ file: "a.csv", reason: "it has unsaved builder changes with problems; fix them first" }]);
    applyEdit(store, refs, req({ from: "A", sites: [A, S] }));
    expect(store.getDraft(P)!.rows).toBeNull();
  });

  it("skips a draft whose edited rows the builder can't reproduce", async () => {
    const { store, refs, P } = await withDraft();
    // A row with no profile name isn't a task the plan can hold.
    const rows = [...store.getDraft(P)!.rows!, row({ name: "", input: "A", site: S })];
    store.setDraft(P, { plan: store.getDraft(P)!.plan, rows });
    const p = planEdit(store, refs, req({ from: "A", sites: [S] }));
    expect(p.files).toBe(0);
    expect(p.skipped[0].reason).toMatch(/can't represent/);
  });
});
