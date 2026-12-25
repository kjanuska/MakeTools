// Task files in memory: the shared table store with the task schema, plus the
// task builder's unsaved plan for each file (a draft). A draft is an unsaved
// change like any other: it stays when the file is closed, makes the file
// dirty, and is written by Save (or Save all) or dropped by Discard.
import type { ConfirmOverwrite, SaveResult } from "../../lib/table/store";
import { TableStore } from "../../lib/table/store";
import { replaceRecords } from "../../lib/table/ops";
import type { FileEntry } from "../../lib/fs";
import type { BuildPlan } from "./build";
import { EMPTY_TASK_CONTEXT, TASK_SCHEMA, type TaskContext } from "./schema";

/** The builder's unsaved plan for a file, and the rows it gives (null while it has problems). */
export interface TaskDraft {
  plan: BuildPlan;
  rows: string[][] | null;
}

export class TaskStore extends TableStore<TaskContext> {
  private drafts = new Map<string, TaskDraft>();
  /** Bumped when a draft is dropped from outside the builder (save, discard, restore, reload), so it starts again. */
  private epochs = new Map<string, number>();
  /**
   * The last plan saved to each file, with the rows it gave. While the file
   * still has exactly those rows, the builder shows that plan as it was left.
   */
  private savedPlans = new Map<string, { plan: BuildPlan; rows: string }>();

  constructor() {
    super(TASK_SCHEMA, EMPTY_TASK_CONTEXT);
  }

  protected override hasPending(path: string): boolean {
    return this.drafts?.has(path) ?? false;
  }

  getDraft(path: string): TaskDraft | undefined {
    return this.drafts.get(path);
  }

  /** The draft has problems, so the file can't be saved until they're fixed. */
  draftHasProblems(path: string): boolean {
    const d = this.drafts.get(path);
    return !!d && !d.rows;
  }

  draftEpoch(path: string): number {
    return this.epochs.get(path) ?? 0;
  }

  /** Sets (or with null, drops) the builder's draft. Listeners hear only when the file's state changes. */
  setDraft(path: string, draft: TaskDraft | null): void {
    const current = this.drafts.get(path);
    if (!draft) {
      if (!current) return;
      this.drafts.delete(path);
      this.pendingChanged(path);
      return;
    }
    if (!this.get(path)?.doc.headerOk) return;
    this.drafts.set(path, draft);
    if (!current || !current.rows !== !draft.rows) this.pendingChanged(path);
  }

  /**
   * Replaces the draft from outside the builder (e.g. a release's "edit across sites"). Unlike `setDraft`,
   * listeners always hear it, and the epoch moves on so an open builder starts again from the new plan.
   * False if the file isn't a task file with a valid header.
   */
  replaceDraft(path: string, draft: TaskDraft): boolean {
    if (!this.get(path)?.doc.headerOk) return false;
    this.drafts.set(path, draft);
    this.epochs.set(path, this.draftEpoch(path) + 1);
    this.pendingChanged(path);
    return true;
  }

  /** The plan last saved to this file, if the file still has exactly the rows it gave. */
  savedPlan(path: string, records: readonly (readonly string[])[]): BuildPlan | undefined {
    const saved = this.savedPlans.get(path);
    return saved && saved.rows === JSON.stringify(records) ? saved.plan : undefined;
  }

  /** Drops a draft from outside the builder. True if there was one. */
  private dropDraft(path: string): boolean {
    if (!this.drafts.delete(path)) return false;
    this.epochs.set(path, this.draftEpoch(path) + 1);
    return true;
  }

  /** Puts the draft's rows in the file (as unsaved rows), then saves it. A draft with problems isn't saved. */
  override async save(path: string, confirmOverwrite: ConfirmOverwrite): Promise<SaveResult> {
    const draft = this.drafts.get(path);
    if (draft) {
      const rows = draft.rows;
      if (!rows) return { ok: false, reason: "invalid" };
      this.dropDraft(path);
      this.savedPlans.set(path, { plan: draft.plan, rows: JSON.stringify(rows) });
      this.update(path, (d) => replaceRecords(d, rows));
      this.pendingChanged(path);
    }
    return super.save(path, confirmOverwrite);
  }

  override discard(path: string): void {
    const had = this.dropDraft(path);
    super.discard(path);
    if (had) this.pendingChanged(path);
  }

  override stage(path: string, text: string): { ok: true } | { ok: false; error: string } {
    const r = super.stage(path, text);
    if (r.ok && this.dropDraft(path)) this.pendingChanged(path);
    return r;
  }

  override async load(file: FileEntry, force = false): Promise<void> {
    if (force) this.dropDraft(file.path);
    await super.load(file, force);
  }

  override forget(path: string): void {
    this.dropDraft(path);
    this.savedPlans.delete(path);
    super.forget(path);
  }
}
