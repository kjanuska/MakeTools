import { mockIPC } from "@tauri-apps/api/mocks";
import { describe, expect, it, vi } from "vitest";
import type { FileEntry } from "../../lib/fs";
import { TASK_COL as C, TASK_FIELDS } from "../../lib/formats/tasks";
import { emptyPlan, type BuildPlan } from "./build";
import { TaskStore } from "./store";
import { task, taskFile } from "./testing";

const entry = (name: string): FileEntry => ({ name, path: `C:\\m\\task\\${name}`, size: 1, modifiedMs: 1 });
const P = entry("t.csv").path;
const FILE = taskFile([task({ name: "1" })]);

function backend(files: Record<string, string>) {
  const disk = new Map(Object.entries(files).map(([n, t]) => [entry(n).path, t]));
  const saves: { path: string; text: string }[] = [];
  mockIPC((cmd, args) => {
    const a = args as { path: string; text: string };
    if (cmd === "read_text") return { text: disk.get(a.path), lineEnding: "lf", hasBom: false };
    if (cmd === "save_text") {
      saves.push({ path: a.path, text: a.text });
      disk.set(a.path, a.text);
      return null;
    }
    throw `unexpected ${cmd}`;
  });
  return { disk, saves };
}

/** A generated row: the file's row with another profile name. */
const row = (name: string) => {
  const r = TASK_FIELDS.map(() => "");
  task({ name }).split(",").forEach((v, i) => (r[i] = v));
  return r;
};

async function loaded() {
  const files = backend({ "t.csv": FILE });
  const store = new TaskStore();
  await store.load(entry("t.csv"));
  return { store, ...files };
}

const plan = (): BuildPlan => emptyPlan();
const yes = async () => true;

describe("TaskStore drafts", () => {
  it("a draft makes the file dirty and lists it, without touching its rows", async () => {
    const { store } = await loaded();
    const doc = store.get(P)!.doc;
    const listener = vi.fn();
    store.subscribe(listener);
    store.setDraft(P, { plan: plan(), rows: [row("1"), row("2")] });
    expect(store.get(P)!.dirty).toBe(true);
    expect(store.get(P)!.doc).toBe(doc);
    expect(store.dirtyEntries().map((e) => e.file.path)).toEqual([P]);
    expect(listener).toHaveBeenCalledTimes(1);
    // A newer plan with rows again: kept, but nothing about the file changed, so no news.
    const next = plan();
    store.setDraft(P, { plan: next, rows: [row("3")] });
    expect(store.getDraft(P)!.plan).toBe(next);
    expect(listener).toHaveBeenCalledTimes(1);
    // Problems (no rows) do change what the file can do.
    store.setDraft(P, { plan: next, rows: null });
    expect(store.draftHasProblems(P)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("dropping the draft from the builder makes the file clean again, without a new start", async () => {
    const { store } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    store.setDraft(P, null);
    expect(store.get(P)!.dirty).toBe(false);
    expect(store.dirtyEntries()).toEqual([]);
    expect(store.draftEpoch(P)).toBe(0);
  });

  it("save writes the draft's rows, keeps its plan for the builder, and clears it", async () => {
    const { store, saves } = await loaded();
    const p = plan();
    store.setDraft(P, { plan: p, rows: [row("1"), row("2")] });
    const r = await store.save(P, yes);
    expect(r).toEqual({ ok: true, verified: true });
    expect(saves).toHaveLength(1);
    expect(saves[0].text).toBe(taskFile([task({ name: "1" }), task({ name: "2" })]));
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.get(P)!.dirty).toBe(false);
    expect(store.draftEpoch(P)).toBe(1);
    const records = [row("1"), row("2")];
    expect(store.savedPlan(P, records)).toBe(p);
    expect(store.savedPlan(P, [row("1")])).toBeUndefined();
  });

  it("a draft with problems isn't saved", async () => {
    const { store, saves } = await loaded();
    store.setDraft(P, { plan: plan(), rows: null });
    expect(await store.save(P, yes)).toEqual({ ok: false, reason: "invalid" });
    expect(saves).toHaveLength(0);
    expect(store.get(P)!.dirty).toBe(true);
    const all = await store.saveAll(yes);
    expect(all.invalid.map((e) => e.file.path)).toEqual([P]);
  });

  it("save all saves drafts like other edits", async () => {
    const { store, saves } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("3")] });
    const all = await store.saveAll(yes);
    expect(all.saved).toHaveLength(1);
    expect(saves[0].text.split("\n")[1].split(",")[C.profileName]).toBe("3");
  });

  it("not overwriting a file changed on disk leaves the build as unsaved rows", async () => {
    const { store, disk, saves } = await loaded();
    disk.set(P, taskFile([task({ name: "9" })]));
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    expect(await store.save(P, async () => false)).toEqual({ ok: false, reason: "cancelled" });
    expect(saves).toHaveLength(0);
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.get(P)!.dirty).toBe(true);
    expect(store.get(P)!.serialized).toBe(taskFile([task({ name: "2" })]));
  });

  it("discard drops the draft (and other edits) and starts the builder again", async () => {
    const { store } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    store.discard(P);
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.get(P)!.dirty).toBe(false);
    expect(store.draftEpoch(P)).toBe(1);
  });

  it("a scan doesn't re-read a file with a draft; a forced reload drops it", async () => {
    const { store, disk } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    disk.set(P, taskFile([task({ name: "9" })]));
    await store.scan([entry("t.csv")]);
    expect(store.getDraft(P)).toBeTruthy();
    expect(store.get(P)!.serialized).toBe(FILE);
    await store.load(entry("t.csv"), true);
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.get(P)!.serialized).toBe(taskFile([task({ name: "9" })]));
    expect(store.get(P)!.dirty).toBe(false);
  });

  it("restoring a backup replaces the draft", async () => {
    const { store } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    expect(store.stage(P, taskFile([task({ name: "5" })]))).toEqual({ ok: true });
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.get(P)!.dirty).toBe(true);
    expect(store.get(P)!.serialized).toBe(taskFile([task({ name: "5" })]));
  });

  it("forget drops the draft", async () => {
    const { store } = await loaded();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    store.forget(P);
    expect(store.getDraft(P)).toBeUndefined();
    expect(store.dirtyEntries()).toEqual([]);
  });

  it("no draft for a file that isn't loaded or has the wrong header", async () => {
    backend({ "t.csv": FILE, "bad.csv": "a,b\n1,2\n" });
    const store = new TaskStore();
    store.setDraft(P, { plan: plan(), rows: [row("2")] });
    expect(store.getDraft(P)).toBeUndefined();
    await store.load(entry("bad.csv"));
    store.setDraft(entry("bad.csv").path, { plan: plan(), rows: [row("2")] });
    expect(store.getDraft(entry("bad.csv").path)).toBeUndefined();
  });
});
