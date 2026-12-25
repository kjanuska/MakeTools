// Edit one setting across a release's task files: for some or all of its
// sites, from one value (or any value) to a new one. `planEdit` works out what
// would change (and which files can't be changed, with the reason); `applyEdit`
// makes the changes as ordinary unsaved edits.
//
// A file with a builder draft is changed through the draft: Save writes the
// draft's rows over the file's, so editing the file's own rows would be lost.
// Its rows are edited, the plan is rebuilt from them (`inferPlan`) and checked
// to give the same counts back; if it doesn't, the file is skipped.
import { cleanInput, TASK_COL as C, type TaskField } from "../../lib/formats/tasks";
import type { FileEntry } from "../../lib/fs";
import { isRecord, updateRows } from "../../lib/table/ops";
import { breakdown, FIELD_LABELS, generateRows, inferPlan, planErrors, valueError, type BuildPlan } from "../tasks/build";
import type { TaskContext } from "../tasks/schema";
import type { TaskStore } from "../tasks/store";

/** The settings that can be edited across sites (sites and profiles are out of scope). */
export const EDIT_FIELDS = [
  "input",
  "size",
  "color",
  "mode",
  "proxyGroup",
  "accountGroup",
  "cartQuantity",
  "delay",
] as const satisfies readonly TaskField[];
export type EditField = (typeof EDIT_FIELDS)[number];

/** A release's file: its name, and its entry in the task folder's listing (undefined if missing). */
export interface ReleaseFileRef {
  name: string;
  entry: FileEntry | undefined;
}

export interface EditRequest {
  field: EditField;
  /** The value to replace; null = every value. */
  from: string | null;
  to: string;
  /** Only rows on these sites change. */
  sites: ReadonlySet<string>;
}

interface Change {
  name: string;
  path: string;
  /** Rows that change. */
  rows: number;
  /** "file": edit the file's rows (by id). "draft": replace the builder's draft. */
  how: { kind: "file"; ids: number[] } | { kind: "draft"; plan: BuildPlan; rows: string[][] };
}

export interface EditPlan {
  /** Why the new value can't be used; null if it can. */
  error: string | null;
  changes: Change[];
  skipped: { file: string; reason: string }[];
  /** Tasks (rows) that will change, and in how many files. */
  rows: number;
  files: number;
}

const col = (f: EditField) => C[f];

/** The new value as it will be written (an input is cleaned like the builder does). */
export const normalizeTo = (field: EditField, to: string) => (field === "input" ? cleanInput(to) : to);

/** Why a file's rows can't be read or changed, or null. */
function unusable(store: TaskStore, f: ReleaseFileRef): string | null {
  if (!f.entry) return "it's missing from the task folder";
  const path = f.entry.path;
  const err = store.loadError(path);
  if (err) return `it couldn't be read (${err})`;
  const e = store.get(path);
  if (!e) return "it isn't loaded yet";
  if (!e.doc.headerOk) return "its header doesn't match the task format (read-only)";
  if (store.draftHasProblems(path)) return "it has unsaved builder changes with problems; fix them first";
  return null;
}

/** A file's rows as the release sees them: the builder's draft rows if it has valid ones, else the file's. */
function rowsOf(store: TaskStore, path: string): { values: string[]; id: number }[] {
  const draft = store.getDraft(path);
  if (draft?.rows) return draft.rows.map((values, id) => ({ values, id }));
  return store.get(path)!.doc.rows.filter(isRecord).map((r) => ({ values: r.values, id: r.id }));
}

/** Sites in the release's usable files, sorted. */
export function releaseSites(store: TaskStore, files: ReleaseFileRef[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (unusable(store, f)) continue;
    for (const r of rowsOf(store, f.entry!.path)) if (r.values[C.site] !== "") out.add(r.values[C.site]);
  }
  return [...out].sort();
}

/** Distinct values of a setting on the chosen sites' rows, in first-seen order. */
export function valuesOf(store: TaskStore, files: ReleaseFileRef[], field: EditField, sites: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (unusable(store, f)) continue;
    for (const r of rowsOf(store, f.entry!.path)) if (sites.has(r.values[C.site])) out.add(r.values[col(field)]);
  }
  return [...out];
}

/** The counts a set of rows gives, for checking that a rebuilt plan reproduces them. */
const counts = (rows: string[][], ctx: TaskContext) => {
  const b = breakdown(rows, ctx);
  // Order doesn't matter: generated rows come in another order than the file's.
  const list = (xs: { value: string; count: number }[]) => xs.map((x) => `${x.value}\u0000${x.count}`).sort();
  return JSON.stringify([
    b.total,
    b.unknownRows,
    Object.entries(b.by).map(([f, xs]) => [f, list(xs)]),
    [...b.profiles].map(([g, xs]) => [g, list(xs)]).sort(),
  ]);
};

export function planEdit(store: TaskStore, files: ReleaseFileRef[], req: EditRequest): EditPlan {
  const ctx = store.getContext();
  const to = normalizeTo(req.field, req.to);
  const plan: EditPlan = { error: null, changes: [], skipped: [], rows: 0, files: 0 };
  const msg = valueError(req.field, to, ctx);
  if (msg) {
    plan.error = `${FIELD_LABELS[req.field]} "${to}" ${msg}.`;
    return plan;
  }
  const c = col(req.field);
  const matches = (v: string[]) => req.sites.has(v[C.site]) && (req.from === null || v[c] === req.from) && v[c] !== to;
  for (const f of files) {
    const reason = unusable(store, f);
    if (reason) {
      plan.skipped.push({ file: f.name, reason });
      continue;
    }
    const path = f.entry!.path;
    const hit = rowsOf(store, path).filter((r) => matches(r.values));
    if (hit.length === 0) continue;
    const draft = store.getDraft(path);
    if (!draft?.rows) {
      plan.changes.push({ name: f.name, path, rows: hit.length, how: { kind: "file", ids: hit.map((r) => r.id) } });
      continue;
    }
    const at = new Set(hit.map((r) => r.id));
    const rows = draft.rows.map((v, i) => {
      if (!at.has(i)) return v;
      const next = [...v];
      next[c] = to;
      return next;
    });
    const rebuilt = inferPlan(rows, ctx);
    const problems = planErrors(rebuilt, ctx);
    if (problems.length || counts(generateRows(rebuilt), ctx) !== counts(rows, ctx)) {
      plan.skipped.push({ file: f.name, reason: "the builder can't represent the edited rows exactly; edit it in the builder" });
      continue;
    }
    plan.changes.push({ name: f.name, path, rows: hit.length, how: { kind: "draft", plan: rebuilt, rows } });
  }
  plan.rows = plan.changes.reduce((a, x) => a + x.rows, 0);
  plan.files = plan.changes.length;
  return plan;
}

/** Plans again from the current state, then makes the changes as unsaved edits. Returns what was planned. */
export function applyEdit(store: TaskStore, files: ReleaseFileRef[], req: EditRequest): EditPlan {
  const plan = planEdit(store, files, req);
  if (plan.error) return plan;
  const to = normalizeTo(req.field, req.to);
  const c = col(req.field);
  for (const ch of plan.changes) {
    if (ch.how.kind === "draft") {
      store.replaceDraft(ch.path, { plan: ch.how.plan, rows: ch.how.rows });
    } else {
      store.update(ch.path, (d) =>
        updateRows(d, (ch.how as { ids: number[] }).ids, (values) => {
          const next = [...values];
          next[c] = to;
          return next;
        }),
      );
    }
  }
  return plan;
}
