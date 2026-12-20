// Task builder (spec: docs/modules/tasks.md, "3b"): profile groups with task
// counts, inputs with a %, and for each input a % split of values for each
// other field (in a panel under the input that opens and collapses). Next to
// it are the task counts it gives, compared with the file as it is now.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dropdown, type DropdownOption } from "../../components/Dropdown";
import { Cell } from "../../components/table/cells";
import type { CellType, TableUI } from "../../components/table/types";
import { TASK_COL as C, TASK_FIELDS } from "../../lib/formats/tasks";
import { MODE_PARTS, splitMode } from "../../lib/rules/tasks";
import { BreakdownView } from "./BreakdownView";
import { SizePicker } from "./SizePicker";
import { DEFAULT_SIZE } from "./sizes";
import "./tasks.css";
import {
  breakdown,
  evenCounts,
  FIELD_LABELS,
  generateRows,
  newInput,
  planErrors,
  planTotal,
  inputTaskCounts,
  fieldMarginals,
  countToPercent,
  SPLIT_FIELDS,
  type Breakdown,
  type BuildPlan,
  type GroupPlan,
  type InputPlan,
  type Split,
  type SplitField,
} from "./build";
import type { TaskContext } from "./schema";

/** Builder editors for fields that are plain text in the grid: mode as parts, numbers as spin buttons. */
const BUILDER_CELLS: Partial<Record<SplitField, CellType<TaskContext>>> = {
  mode: { kind: "parts", parts: MODE_PARTS, split: splitMode },
  cartQuantity: { kind: "spin", min: 1, step: 1 },
  delay: { kind: "spin", min: 0, step: 100 },
};

/** The builder's state, for the file's Save button. */
export interface BuildDraft {
  plan: BuildPlan;
  /** The rows the plan gives; null while it has problems. */
  rows: string[][] | null;
  /** The rows give different counts than the file has now. */
  changed: boolean;
}

interface Props {
  initial: BuildPlan;
  /** Where to put the problems link and the note on what Save does (the file's sticky header); inline if none. */
  actionsSlot?: HTMLElement | null;
  ctx: TaskContext;
  ui: TableUI<TaskContext>;
  /** The file's counts now. */
  before: Breakdown;
  /** Called whenever the plan or what it gives changes. */
  onDraft?: (draft: BuildDraft) => void;
}

/** Short explanations shown under each split's name. */
const SPLIT_HINTS: Record<SplitField, string> = {
  proxyGroup: "Which proxy list the tasks use",
  mode: "Full mode, e.g. preloadwait",
  site: "Which site the tasks run on",
  size: "Random unless you pick sizes or type a custom one",
  color: "e.g. random",
  accountGroup: "Which account list the tasks use",
  cartQuantity: "Items per checkout",
  delay: "Milliseconds between retries",
};

const NO_ROW = TASK_FIELDS.map(() => "");
const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Number field that keeps what's being typed (e.g. "33.") until it's a number. */
function NumberInput({
  value,
  onChange,
  label,
  step,
  className,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  step?: number;
  className?: string;
  disabled?: boolean;
}) {
  const shown = Number.isFinite(value) ? String(round2(value)) : "";
  const [text, setText] = useState(shown);
  useEffect(() => {
    // Take outside changes, but not while the typed text already means this value.
    setText((t) => (Number(t) === value && t !== "" ? t : shown));
  }, [value, shown]);
  return (
    <input
      type="number"
      className={className ?? "num-input"}
      aria-label={label}
      min={0}
      step={step ?? "any"}
      value={text}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value === "" ? NaN : Number(e.target.value));
      }}
    />
  );
}

/** Equal shares of 100 (unrounded, so they add up to 100 and split counts exactly evenly). */
const evenPercents = (n: number): number[] => Array.from({ length: n }, () => 100 / n);

const isEven = (percents: readonly number[]) =>
  percents.length > 0 && percents.every((p) => Math.abs(p - 100 / percents.length) < 0.01);

/** How a list shows its shares: as tasks out of `base` (with the generated `counts` when the shares add up), or as %s. */
type Quantity = { base: number; counts: number[] | null };

const sumsTo100 = (percents: readonly number[]) => Math.abs(sum(percents) - 100) < 1e-6;

function SumNote({ percents, quantity }: { percents: number[]; quantity?: Quantity }) {
  const total = sum(percents);
  const ok = sumsTo100(percents);
  if (quantity) {
    const n = round2((total * quantity.base) / 100);
    return (
      <span className={ok ? "muted" : "error"}>
        {ok ? `Total ${quantity.base} tasks` : `Total ${n} of ${quantity.base} tasks (must be ${quantity.base})`}
      </span>
    );
  }
  return <span className={ok ? "muted" : "error"}>{ok ? "Total 100%" : `Total ${round2(total)}% (must be 100%)`}</span>;
}

/**
 * A list of rows that each get a %: a "+" row to add one, × to remove one,
 * and "Distribute evenly", which keeps the %s equal (also when rows are
 * added or removed) until it's unticked, which puts the earlier %s back.
 */
function PercentList<T extends { percent: number }>({
  items,
  label,
  onChange,
  newItem,
  renderItem,
  renderAfter,
  quantity,
}: {
  items: T[];
  /** Show and edit the shares as whole tasks instead of %s (only when there is a base to count from). */
  quantity?: Quantity;
  /** Names the list for screen readers and the buttons, e.g. "Proxy Group (all inputs)". */
  label: string;
  onChange: (items: T[]) => void;
  newItem: () => T;
  /** The item's own fields, before its %. */
  renderItem: (item: T, i: number, set: (part: Partial<T>) => void) => ReactNode;
  /** Shown under an item's row, e.g. its own splits. `added`: the row was added after the list was first drawn. */
  renderAfter?: (item: T, i: number, set: (part: Partial<T>) => void, added: boolean) => ReactNode;
}) {
  // A key per row that stays with it when rows above are removed, so state
  // under a row (e.g. whether its splits are open) stays with it too.
  const keys = useRef<{ next: number; ids: number[]; first: number }>(null!);
  if (!keys.current) keys.current = { next: items.length, ids: items.map((_, i) => i), first: items.length };
  const k = keys.current;
  while (k.ids.length < items.length) k.ids.push(k.next++);
  if (k.ids.length > items.length) k.ids.length = items.length;
  const [even, setEven] = useState(() => isEven(items.map((x) => x.percent)));
  /**
   * Each row's % from before "Distribute evenly" was ticked, put back when it's
   * unticked. Kept in step with the rows: removed rows drop out, and added rows
   * (null) keep their even share. Null for the whole list if it started even.
   */
  const [saved, setSaved] = useState<(number | null)[] | null>(null);
  const spread = (list: T[]) => (even ? list.map((x, i) => ({ ...x, percent: evenPercents(list.length)[i] })) : list);
  // The generated count when the shares add up (so it matches the rows), else the share of the base as typed.
  const exact = quantity?.counts && sumsTo100(items.map((x) => x.percent));
  const taskCount = (percent: number, i: number) =>
    exact ? quantity!.counts![i] : (percent * quantity!.base) / 100;
  const setAt = (i: number) => (part: Partial<T>) => onChange(items.map((x, j) => (j === i ? { ...x, ...part } : x)));

  return (
    <div className="percent-list" role="group" aria-label={label}>
      {items.map((item, i) => (
        <div className="percent-item" key={k.ids[i]}>
          <div className="split-row">
            {renderItem(item, i, setAt(i))}
            {quantity ? (
              <>
                <NumberInput
                  label={`${label} ${i + 1} tasks`}
                  value={taskCount(item.percent, i)}
                  step={1}
                  disabled={even}
                  onChange={(n) => setAt(i)({ percent: countToPercent(n, quantity.base) } as Partial<T>)}
                />
                <span className="muted">tasks</span>
              </>
            ) : (
              <>
                <NumberInput
                  label={`${label} ${i + 1} %`}
                  value={item.percent}
                  disabled={even}
                  onChange={(percent) => setAt(i)({ percent } as Partial<T>)}
                />
                <span className="muted">%</span>
              </>
            )}
            <button
              className="remove"
              aria-label={`Remove ${label} ${i + 1}`}
              title="Remove this row"
              disabled={items.length === 1}
              onClick={() => {
                setSaved((s) => s && s.filter((_, j) => j !== i));
                k.ids.splice(i, 1);
                onChange(spread(items.filter((_, j) => j !== i)));
              }}
            >
              ×
            </button>
          </div>
          {renderAfter?.(item, i, setAt(i), k.ids[i] >= k.first)}
        </div>
      ))}
      <button
        className="add-row"
        aria-label={`Add ${label}`}
        title="Add a row"
        onClick={() => {
          setSaved((s) => s && [...s, null]);
          onChange(spread([...items, newItem()]));
        }}
      >
        +
      </button>
      <div className="split-foot">
        <label>
          <input
            type="checkbox"
            aria-label={`Distribute ${label} evenly`}
            checked={even}
            onChange={(e) => {
              setEven(e.target.checked);
              if (e.target.checked) {
                setSaved(items.map((x) => x.percent));
                onChange(items.map((x, i) => ({ ...x, percent: evenPercents(items.length)[i] })));
              } else if (saved) {
                onChange(items.map((x, i) => ({ ...x, percent: saved[i] ?? x.percent })));
                setSaved(null);
              }
            }}
          />{" "}
          Distribute evenly
        </label>
        <SumNote percents={items.map((x) => x.percent)} quantity={quantity} />
      </div>
    </div>
  );
}

function SplitEditor({
  field,
  split,
  ctx,
  type,
  label,
  quantity,
  onChange,
}: {
  field: SplitField;
  split: Split;
  quantity?: Quantity;
  ctx: TaskContext;
  type: CellType<TaskContext>;
  label: string;
  onChange: (s: Split) => void;
}) {
  return (
    <PercentList
      items={split}
      label={label}
      quantity={quantity}
      onChange={onChange}
      newItem={() => ({ value: field === "size" ? DEFAULT_SIZE : "", percent: 0 })}
      renderItem={(p, i, set) =>
        field === "size" ? (
          <SizePicker value={p.value} label={`${label} ${i + 1}`} onChange={(value) => set({ value })} />
        ) : (
          <Cell
            type={type}
            field={field}
            value={p.value}
            values={NO_ROW}
            ctx={ctx}
            label={`${label} ${i + 1}`}
            onChange={(value) => set({ value })}
          />
        )
      }
    />
  );
}

/** One field's split in a card: its name and hint, then `extra` (e.g. a toggle), then the editor. */
function SplitCard({ field, extra, children }: { field: SplitField; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className="builder-card split-card">
      <h4>{FIELD_LABELS[field]}</h4>
      <p className="muted hint">{SPLIT_HINTS[field]}</p>
      {extra}
      {children}
    </div>
  );
}

/** A split in a few words, e.g. "isp 50%, dc 50%" (just the value when it has all of it). */
function briefSplit(split: Split, quantity?: Quantity): string {
  const name = (v: string) => (v === "" ? "(empty)" : v);
  if (split.length === 1) return name(split[0].value);
  const exact = quantity?.counts && sumsTo100(split.map((p) => p.percent));
  return split
    .map((p, i) => {
      if (!Number.isFinite(p.percent)) return `${name(p.value)} ?`;
      if (quantity) return `${name(p.value)} ${exact ? quantity.counts![i] : round2((p.percent * quantity.base) / 100)}`;
      return `${name(p.value)} ${round2(p.percent)}%`;
    })
    .join(", ");
}

/**
 * One input's splits, under its row: a line that opens and collapses them
 * (collapsed, it sums them up), and a card per field.
 */
function InputSplits({
  input,
  index,
  ctx,
  typeOf,
  defaultOpen,
  quantities,
  onChange,
}: {
  input: InputPlan;
  /** Per field, how to show its shares as tasks; none for %s. */
  quantities?: Partial<Record<SplitField, Quantity>>;
  index: number;
  ctx: TaskContext;
  typeOf: (f: SplitField) => CellType<TaskContext>;
  defaultOpen: boolean;
  onChange: (splits: InputPlan["splits"]) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const name = input.input.trim() ? `"${input.input.trim()}"` : `input ${index + 1}`;
  const brief = SPLIT_FIELDS.map((f) => `${FIELD_LABELS[f]}: ${briefSplit(input.splits[f], quantities?.[f])}`).join(" · ");
  return (
    <div className="input-splits">
      <button
        className="input-splits-toggle"
        aria-expanded={open}
        aria-label={`Splits for input ${index + 1}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="caret" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span>Splits for {name}</span>
        {!open && (
          <span className="muted input-splits-brief" title={brief}>
            {brief}
          </span>
        )}
      </button>
      {open && (
        <div className="builder-splits">
          {SPLIT_FIELDS.map((f) => (
            <SplitCard key={f} field={f}>
              <SplitEditor
                field={f}
                split={input.splits[f]}
                ctx={ctx}
                type={typeOf(f)}
                quantity={quantities?.[f]}
                label={`${FIELD_LABELS[f]} for input ${index + 1}`}
                onChange={(sp) => onChange({ ...input.splits, [f]: sp })}
              />
            </SplitCard>
          ))}
        </div>
      )}
    </div>
  );
}

function GroupEditor({
  group,
  ctx,
  onChange,
  onRemove,
}: {
  group: GroupPlan;
  ctx: TaskContext;
  onChange: (g: GroupPlan) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const total = sum(group.counts.map((c) => c.count));
  const groups = [...ctx.profileGroups.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const counts = group.counts.map((c) => c.count);
  const spreadEvenly = counts.length > 0 && Math.max(...counts) - Math.min(...counts) <= 1;

  const groupLabelId = useId();
  const groupOptions: DropdownOption[] = groups.map((g) => ({
    value: g,
    label: `${g} (${plural(ctx.profileGroups.get(g)?.length ?? 0, "profile", "profiles")})`,
    searchText: g,
  }));
  if (!groups.includes(group.profileGroup)) {
    groupOptions.unshift({ value: group.profileGroup, label: group.profileGroup || "Pick…", searchText: group.profileGroup });
  }
  const pickGroup = (name: string) => {
    const names = ctx.profileGroups.get(name) ?? [];
    const counts = evenCounts(Number.isFinite(total) ? total : 0, names.length);
    onChange({ profileGroup: name, counts: names.map((profileName, i) => ({ profileName, count: counts[i] })) });
  };
  const setTotal = (n: number) => {
    const counts = Number.isInteger(n) && n >= 0 ? evenCounts(n, group.counts.length) : group.counts.map(() => NaN);
    onChange({ ...group, counts: group.counts.map((c, i) => ({ ...c, count: counts[i] })) });
  };

  return (
    <div className="builder-card group-card">
      <div className="builder-row">
        <div className="field">
          <span id={`${groupLabelId}`}>Profile Group</span>
          <Dropdown
            aria-labelledby={groupLabelId}
            searchable
            value={group.profileGroup}
            options={groupOptions}
            onChange={pickGroup}
          />
        </div>
        <label className="field total-field">
          <span>Total tasks</span>
          <NumberInput
            label={`Total tasks for ${group.profileGroup || "this group"}`}
            className="total-input"
            value={total}
            step={1}
            onChange={setTotal}
          />
        </label>
        <span className="spacer" />
        <button className="remove" aria-label={`Remove profile group ${group.profileGroup}`} title="Remove" onClick={onRemove}>
          ×
        </button>
      </div>
      <div className="builder-row">
        <span className="muted">
          {spreadEvenly
            ? `Spread evenly over ${plural(group.counts.length, "profile", "profiles")}`
            : `Set per profile (${plural(group.counts.length, "profile", "profiles")})`}
        </span>
        <button aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide profiles" : "Tasks per profile…"}
        </button>
      </div>
      {open && (
        <div className="builder-profiles">
          {group.counts.map((c, i) => (
            <label key={c.profileName}>
              <span>{c.profileName}</span>
              <NumberInput
                label={`${group.profileGroup} / ${c.profileName} tasks`}
                value={c.count}
                step={1}
                onChange={(count) =>
                  onChange({ ...group, counts: group.counts.map((x, j) => (j === i ? { ...x, count } : x)) })
                }
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function TaskBuilder({ initial, actionsSlot, ctx, ui, before, onDraft }: Props) {
  const [plan, setPlan] = useState<BuildPlan>(initial);
  const setSplits = (k: number, splits: InputPlan["splits"]) =>
    setPlan((p) => ({ ...p, inputs: p.inputs.map((x, j) => (j === k ? { ...x, splits } : x)) }));

  // Shares as %s or as tasks. Only a way to show and edit them: the plan keeps %s.
  const [byTasks, setByTasks] = useState(false);
  const errors = useMemo(() => planErrors(plan, ctx, byTasks), [plan, ctx, byTasks]);
  // The generated tasks per input and per field value, for showing the shares as tasks.
  const generated = useMemo(() => {
    if (!byTasks) return null;
    const ok = (ps: readonly number[]) => ps.every((p) => Number.isFinite(p) && p >= 0);
    if (!ok(plan.inputs.map((i) => i.percent))) return { inputs: null, fields: null };
    const inputs = inputTaskCounts(plan);
    const fields = SPLIT_FIELDS.map((f) =>
      plan.inputs.every((i) => ok(i.splits[f].map((p) => p.percent))) ? fieldMarginals(plan, inputs, f) : null,
    );
    return { inputs, fields };
  }, [plan, byTasks]);
  const rows = useMemo(() => (errors.length ? null : generateRows(plan)), [plan, errors]);
  const after = useMemo(() => (rows ? breakdown(rows, ctx) : null), [rows, ctx]);

  /** The cell editor for a field's values; "Add site…" is left to the grid and Settings. */
  const typeOf = (f: SplitField): CellType<TaskContext> => {
    const own = BUILDER_CELLS[f];
    if (own) return own;
    const t = ui.cell(C[f]);
    return t.kind === "select" ? { ...t, add: undefined } : t;
  };
  const total = planTotal(plan);
  // A list can only count tasks when it has some to count from; otherwise it stays in %s.
  const inputQuantity: Quantity | undefined =
    byTasks && Number.isFinite(total) && total > 0 ? { base: total, counts: generated?.inputs ?? null } : undefined;
  const splitQuantities = (k: number) => {
    const base = generated?.inputs?.[k];
    if (!byTasks || !base) return undefined;
    return Object.fromEntries(
      SPLIT_FIELDS.map((f, fi) => [f, { base, counts: generated?.fields?.[fi]?.[k] ?? null }]),
    ) as Partial<Record<SplitField, Quantity>>;
  };
  const changed = !!after && JSON.stringify(after) !== JSON.stringify(before);
  const problemsRef = useRef<HTMLUListElement>(null);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => {
    onDraftRef.current?.({ plan, rows, changed });
  }, [plan, rows, changed]);

  const actions = (
    <>
      {errors.length > 0 ? (
        <button
          className="link error"
          onClick={() => problemsRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" })}
        >
          {plural(errors.length, "problem", "problems")} to fix
        </button>
      ) : (
        rows &&
        changed && (
          <span className="muted builder-note">
            Save replaces every task row with {plural(rows.length, "generated row", "generated rows")}.
          </span>
        )
      )}
    </>
  );

  return (
    <div className="task-layout">
      <div className="task-builder">
        {/* At the top, just under the "N problems to fix" link in the header. */}
        {errors.length > 0 && (
          <ul className="error builder-errors" aria-label="Problems" ref={problemsRef}>
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        <section>
          <h3>
            <span className="step">1</span> Profiles
          </h3>
          {plan.groups.map((g, gi) => (
            <GroupEditor
              key={gi}
              group={g}
              ctx={ctx}
              onChange={(ng) => setPlan((p) => ({ ...p, groups: p.groups.map((x, j) => (j === gi ? ng : x)) }))}
              onRemove={() => setPlan((p) => ({ ...p, groups: p.groups.filter((_, j) => j !== gi) }))}
            />
          ))}
          <button
            className="add-row"
            aria-label="Add profile group"
            title="Add a profile group"
            onClick={() => setPlan((p) => ({ ...p, groups: [...p.groups, { profileGroup: "", counts: [] }] }))}
          >
            +
          </button>
          <p className="grand-total" aria-label="Total tasks">
            Total: <strong>{Number.isFinite(total) ? total : "?"}</strong> tasks
          </p>
        </section>

        <section>
          <h3>
            <span className="step">2</span> Inputs
          </h3>
          <p className="muted">
            {byTasks
              ? "How many of the total tasks each input gets, and how many of each input's tasks go to each value."
              : "What share of the total tasks each input gets, and how each input's tasks are split."}
          </p>
          <label className="builder-row">
            <span>Enter shares as</span>
            <select
              aria-label="Enter shares as"
              value={byTasks ? "tasks" : "percent"}
              onChange={(e) => setByTasks(e.target.value === "tasks")}
            >
              <option value="percent">Percentages</option>
              <option value="tasks">Number of tasks</option>
            </select>
          </label>
          <div className="builder-card input-card">
            <PercentList<InputPlan>
              items={plan.inputs}
              label="Input"
              quantity={inputQuantity}
              onChange={(inputs) => setPlan((p) => ({ ...p, inputs }))}
              newItem={() => newInput(plan.inputs[plan.inputs.length - 1])}
              renderItem={(input, k, set) => (
                <input
                  aria-label={`Input ${k + 1}`}
                  className="input-text"
                  placeholder="keywords, variant or SKU"
                  value={input.input}
                  spellCheck={false}
                  onChange={(e) => set({ input: e.target.value })}
                />
              )}
              renderAfter={(input, k, _set, added) => (
                <InputSplits
                  input={input}
                  index={k}
                  ctx={ctx}
                  typeOf={typeOf}
                  // A new input opens to be filled in; a lone input is open from the start.
                  defaultOpen={added || initial.inputs.length === 1}
                  quantities={splitQuantities(k)}
                  onChange={(splits) => setSplits(k, splits)}
                />
              )}
            />
          </div>
        </section>

        {actionsSlot ? createPortal(actions, actionsSlot) : <div className="toolbar builder-actions">{actions}</div>}
      </div>

      <section className="task-counts">
        <h3>Tasks</h3>
        {after ? (
          <BreakdownView b={after} before={before} />
        ) : (
          <>
            <p className="muted">Fix the problems to see what the build gives. The file now:</p>
            <BreakdownView b={before} />
          </>
        )}
      </section>
    </div>
  );
}
