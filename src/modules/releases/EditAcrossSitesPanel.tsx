// "Edit across sites" panel on a release page: pick a setting, the value to
// replace (or all values), the new value and the sites; the preview says what
// will change and which files can't be changed. Apply makes unsaved edits.
import { useState } from "react";
import { Dropdown, type DropdownOption } from "../../components/Dropdown";
import { Cell } from "../../components/table/cells";
import type { CellType } from "../../components/table/types";
import { MODE_PARTS, splitMode } from "../../lib/rules/tasks";
import { FIELD_LABELS } from "../tasks/build";
import type { TaskContext } from "../tasks/schema";
import { SizePicker } from "../tasks/SizePicker";
import { DEFAULT_SIZE } from "../tasks/sizes";
import type { TaskStore } from "../tasks/store";
import {
  applyEdit,
  EDIT_FIELDS,
  planEdit,
  releaseSites,
  valuesOf,
  type EditField,
  type ReleaseFileRef,
} from "./editAcrossSites";

const ALL = "\u0000all";
const NO_ROW: string[] = [];
const sorted = (xs: Iterable<string>) => [...xs].sort();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const CELLS: Partial<Record<EditField, CellType<TaskContext>>> = {
  mode: { kind: "parts", parts: MODE_PARTS, split: splitMode },
  cartQuantity: { kind: "spin", min: 1, step: 1 },
  delay: { kind: "spin", min: 0, step: 100 },
};

function NewValue({ field, value, ctx, onChange }: { field: EditField; value: string; ctx: TaskContext; onChange: (v: string) => void }) {
  const label = "New value";
  if (field === "size") return <SizePicker value={value} label={label} onChange={onChange} />;
  if (field === "proxyGroup" || field === "accountGroup") {
    const names = sorted(field === "proxyGroup" ? ctx.proxyGroups : ctx.accountGroups);
    const options: DropdownOption[] = names.map((n) => ({ value: n, label: n }));
    return <Dropdown aria-label={label} value={value} options={options} placeholder="Choose…" onChange={onChange} />;
  }
  return (
    <Cell
      type={CELLS[field] ?? { kind: "text" }}
      field={field}
      value={value}
      values={NO_ROW}
      ctx={ctx}
      label={label}
      onChange={onChange}
    />
  );
}

export function EditAcrossSites({ store, files }: { store: TaskStore; files: ReleaseFileRef[] }) {
  const ctx = store.getContext();
  const [field, setField] = useState<EditField>("input");
  const [from, setFrom] = useState<string>(ALL);
  const [to, setTo] = useState("");
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);

  // Re-read on every render: the parent re-renders when the store changes.
  const allSites = releaseSites(store, files);
  const sites = new Set(allSites.filter((s) => !off.has(s)));
  const values = valuesOf(store, files, field, sites);
  const req = { field, from: from === ALL ? null : from, to, sites };
  const preview = planEdit(store, files, req);

  const reset = (f: EditField) => {
    setField(f);
    setFrom(ALL);
    setTo(f === "size" ? DEFAULT_SIZE : "");
    setDone(null);
  };
  const fromOptions: DropdownOption[] = [
    { value: ALL, label: "All values" },
    ...values.map((v) => ({ value: v, label: v === "" ? "(empty)" : v })),
  ];
  if (from !== ALL && !values.includes(from)) fromOptions.push({ value: from, label: `${from} (not on these sites)` });
  const canApply = !preview.error && preview.rows > 0 && sites.size > 0;

  return (
    <section className="action-panel edit-across" aria-label="Edit across sites">
      <h3>Edit across sites</h3>
      <div>
        <label>
          Setting{" "}
          <Dropdown
            aria-label="Setting"
            value={field}
            options={EDIT_FIELDS.map((f) => ({ value: f, label: FIELD_LABELS[f] }))}
            onChange={(v) => reset(v as EditField)}
          />
        </label>{" "}
        <label>
          Current value{" "}
          <Dropdown
            aria-label="Current value"
            value={from}
            options={fromOptions}
            onChange={(v) => {
              setFrom(v);
              setDone(null);
            }}
          />
        </label>{" "}
        <span>New value </span>
        <NewValue
          field={field}
          value={to}
          ctx={ctx}
          onChange={(v) => {
            setTo(v);
            setDone(null);
          }}
        />
      </div>
      <fieldset>
        <legend>Sites</legend>
        {allSites.length === 0 && <span className="muted">No sites in this release's files.</span>}
        {allSites.map((s) => (
          <label key={s} className="inline-check">
            <input
              type="checkbox"
              checked={!off.has(s)}
              onChange={(e) => {
                const next = new Set(off);
                if (e.target.checked) next.delete(s);
                else next.add(s);
                setOff(next);
                setDone(null);
              }}
            />{" "}
            {s}{" "}
          </label>
        ))}
      </fieldset>
      <div aria-label="Preview" role="status">
        {preview.error ? (
          <p className="error">{preview.error}</p>
        ) : (
          <p>
            {preview.rows === 0
              ? "Nothing to change."
              : `Will change ${plural(preview.rows, "task", "tasks")} in ${plural(preview.files, "file", "files")}.`}
          </p>
        )}
        {preview.skipped.length > 0 && (
          <>
            <p>Can't be changed:</p>
            <ul aria-label="Files that can't be changed">
              {preview.skipped.map((s) => (
                <li key={s.file}>
                  {s.file}: {s.reason}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <button
        className="primary"
        disabled={!canApply}
        onClick={() => {
          const r = applyEdit(store, files, req);
          setDone(`Changed ${plural(r.rows, "task", "tasks")} in ${plural(r.files, "file", "files")}. They're unsaved changes.`);
        }}
      >
        Apply
      </button>
      {done && (
        <p className="muted" role="status">
          {done}
        </p>
      )}
    </section>
  );
}
