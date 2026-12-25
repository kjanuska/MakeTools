// What a release page shows for each task file: its sites, inputs and size
// range. Pure: works on rows, so it's the same for a saved file and a builder
// draft. Values are read from the rows themselves (an ALL row doesn't change
// its site, input or size), so rows of an unknown profile group still count.
import { TASK_COL as C } from "../../lib/formats/tasks";
import { splitSizes } from "../tasks/sizes";

export interface RowSummary {
  /** Different sites, in first-seen order. */
  sites: string[];
  /** Different inputs, in first-seen order. */
  inputs: string[];
  /** Size range as text, e.g. "4 – 13, random"; "" if no row has a size. */
  sizes: string;
}

const unique = (values: Iterable<string>) => [...new Set([...values].filter((v) => v !== ""))];

/**
 * Smallest – largest of the numeric sizes (compared as numbers, so 9.5 < 10),
 * then every non-numeric size ("random", "S&M") as text in first-seen order.
 */
export function sizeRange(values: Iterable<string>): string {
  const numbers: number[] = [];
  const text: string[] = [];
  for (const v of unique(values)) {
    const parts = splitSizes(v);
    if (parts) numbers.push(...parts.map(Number));
    else if (!text.includes(v)) text.push(v);
  }
  const out: string[] = [];
  if (numbers.length) {
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    out.push(min === max ? String(min) : `${min} – ${max}`);
  }
  return [...out, ...text].join(", ");
}

export function summarizeRows(rows: readonly (readonly string[])[]): RowSummary {
  return {
    sites: unique(rows.map((r) => r[C.site] ?? "")),
    inputs: unique(rows.map((r) => r[C.input] ?? "")),
    sizes: sizeRange(rows.map((r) => r[C.size] ?? "")),
  };
}

export interface FileSummary extends RowSummary {
  /** The builder has changes that aren't saved yet (the summary includes them). */
  unsaved: boolean;
  /** The builder's changes have problems, so the summary is of the saved rows instead. */
  draftProblems: boolean;
}

/**
 * A file's summary: from the builder's draft rows when it has some, else from
 * the file's rows. A draft with `rows === null` (problems) falls back to the
 * file's rows and is flagged.
 */
export function summarizeFile(
  fileRows: readonly (readonly string[])[],
  draft: { rows: readonly (readonly string[])[] | null } | undefined,
): FileSummary {
  return {
    ...summarizeRows(draft?.rows ?? fileRows),
    unsaved: !!draft?.rows,
    draftProblems: !!draft && !draft.rows,
  };
}
