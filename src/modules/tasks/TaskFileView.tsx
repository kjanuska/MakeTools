// A task file: its task counts (per group, input, proxy group, mode…) next to
// the builder that regenerates it, or the raw rows in the shared table editor.
import { displayName } from "../../lib/table/fileNames";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoadingNote, LoadingPanel, useFileLoad } from "../../components/LoadingPanel";
import { BackupsMenu } from "../../components/table/BackupsMenu";
import { TableEditor } from "../../components/table/TableEditor";
import type { TableUI } from "../../components/table/types";
import { useFileActions } from "../../components/table/useFileActions";
import { headerOf } from "../../lib/formats/csvTable";
import type { BackupEntry, FileEntry } from "../../lib/fs";
import { useShortcutsRef, type ActionId } from "../../lib/shortcuts";
import { isRecord } from "../../lib/table/ops";
import type { ConfirmOverwrite } from "../../lib/table/store";
import { BreakdownView, type AccountCounts } from "./BreakdownView";
import { breakdown, inferPlan } from "./build";
import type { TaskContext } from "./schema";
import type { TaskStore } from "./store";
import type { SiteNotes } from "../../lib/siteNotes";
import { SiteNotes as SiteNotesPanel } from "./SiteNotes";
import { TaskBuilder } from "./TaskBuilder";
import { confirmAction } from "../../lib/dialogs";

interface Props {
  file: FileEntry;
  store: TaskStore;
  ui: TableUI<TaskContext>;
  confirmOverwrite: ConfirmOverwrite;
  onSaved: () => void;
  files: FileEntry[];
  onBack: () => void;
  /** Open the raw rows at this row (from the overview search). */
  highlightId?: number;
  /** Notes per site; null while loading or if they couldn't be loaded (then they can't be edited). */
  siteNotes?: SiteNotes | null;
  onAddSiteNote?: (site: string, id: string) => void;
  onEditSiteNote?: (site: string, id: string, text: string) => void;
  onDeleteSiteNote?: (site: string, id: string) => void;
  /** Accounts per account group name (missing: not known yet). */
  accountCounts?: AccountCounts;
}

type View = "tasks" | "raw";

/** A number per doc object, so the builder can start again when the file's rows change. */
const docIds = new WeakMap<object, number>();
let nextDocId = 1;
function docVersion(doc: object): number {
  let id = docIds.get(doc);
  if (id === undefined) docIds.set(doc, (id = nextDocId++));
  return id;
}

/** An element's height, kept up to date as it changes (0 where ResizeObserver isn't available). */
function useElementHeight(el: HTMLElement | null): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return height;
}

/** The view each file was last shown in, so coming back to a file (e.g. from Settings) keeps it. */
const lastView = new Map<string, View>();

const VIEWS: [View, string][] = [
  ["tasks", "Tasks"],
  ["raw", "Raw rows"],
];

export function TaskFileView(props: Props) {
  const { file, store, ui, confirmOverwrite, onSaved, onBack, highlightId } = props;
  // The counts and builder are worked out and drawn once `ready`, so the header and toolbar show at once.
  const { entry, error: loadError, ready } = useFileLoad(store, file);
  const [view, setViewState] = useState<View>(highlightId === undefined ? (lastView.get(file.path) ?? "tasks") : "raw");
  const setView = (v: View) => {
    lastView.set(file.path, v);
    setViewState(v);
  };
  const [backupsOpen, setBackupsOpen] = useState(false);
  /** Where the builder puts its problems link and note: the sticky header's toolbar. */
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const [head, setHead] = useState<HTMLDivElement | null>(null);
  // The counts panel sticks just below the header.
  const headHeight = useElementHeight(head);
  const { error, status, saving, save, restore } = useFileActions(
    store,
    file,
    confirmOverwrite,
    onSaved,
  );
  const handlersRef = useRef<Partial<Record<ActionId, () => void>>>({});
  useShortcutsRef(handlersRef);
  const ctx = store.getContext();
  const doc = ready ? entry?.doc : undefined;
  const records = useMemo(() => doc?.rows.filter(isRecord).map((r) => r.values) ?? [], [doc]);
  const summary = useMemo(() => breakdown(records, ctx), [records, ctx]);
  /** The plan the file gives as it is (the one last saved, while the rows are still the ones it gave). */
  const plan = useMemo(
    () => store.savedPlan(file.path, records) ?? inferPlan(records, ctx),
    [records, ctx, file.path, store],
  );
  // Builder edits not saved yet: kept in the store until saved or discarded.
  const draft = store.getDraft(file.path);

  const tabs = (
    <div className="view-tabs" role="tablist" aria-label="View">
      {VIEWS.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}>
          {label}
        </button>
      ))}
    </div>
  );

  if (view === "raw") {
    // The table editor registers its own shortcuts (the latest registered wins).
    handlersRef.current = {};
    return (
      <>
        {tabs}
        <TableEditor {...props} />
      </>
    );
  }

  if (!entry) {
    handlersRef.current = { back: onBack };
    return (
      <LoadingPanel
        name={displayName(file.name)}
        error={loadError}
        back={{ label: "← All task files", onClick: onBack }}
      />
    );
  }

  const { dirty, errorCount } = entry;
  const readOnly = !entry.doc.headerOk;
  // `dirty` includes builder edits (the store's draft). Save writes the draft's
  // rows; a plan with problems can't be saved until they're fixed (or discarded).
  const builderRows = draft?.rows ?? null;
  const draftBlocked = !!draft && !draft.rows;
  const canSave = dirty && !draftBlocked && (errorCount === 0 || !!builderRows) && !saving && !readOnly;
  const canDiscard = dirty && !saving;

  /** Writes the file (the builder's rows, if it has changes), with a backup. */
  async function saveFile() {
    if (canSave) await save();
  }

  /** Puts back the saved file, and the builder with it. */
  async function discardAll() {
    if (!canDiscard) return;
    const ok = await confirmAction(`Discard all unsaved changes to ${displayName(file.name)}?`, "Discard changes");
    if (ok) store.discard(file.path);
  }

  handlersRef.current = {
    back: onBack,
    backups: () => setBackupsOpen((o) => !o),
    ...(readOnly ? {} : { save: () => void saveFile(), discard: () => void discardAll() }),
  };

  async function restoreBackup(b: BackupEntry) {
    if (await restore(b)) setBackupsOpen(false);
  }

  const fileSites = readOnly
    ? summary.by.site.map((s) => s.value)
    : (draft?.plan ?? plan).inputs.flatMap((i) => i.splits.site.map((p) => p.value));
  const sitesNotes = (
    <SiteNotesPanel
      sites={[...new Set(fileSites.filter((s) => s !== ""))]}
      notes={props.siteNotes ?? null}
      onAdd={props.onAddSiteNote ?? (() => {})}
      onEdit={props.onEditSiteNote ?? (() => {})}
      onDelete={props.onDeleteSiteNote ?? (() => {})}
    />
  );

  return (
    <div className="task-file" style={{ ["--task-head-h" as string]: `${headHeight}px` }}>
      {/* Stays at the top while the builder scrolls: file, tabs, and the Save buttons. */}
      <div className="task-head" ref={setHead}>
        <div className="editor-head">
          <button onClick={onBack}>← All task files</button>
          <h2>{displayName(file.name)}</h2>
          <span className="spacer" />
          <BackupsMenu
            file={file}
            open={backupsOpen}
            onToggle={() => setBackupsOpen((o) => !o)}
            onRestore={restoreBackup}
          />
        </div>
        {tabs}
        {error && <p className="error">{error}</p>}
        {readOnly ? (
          <p className="error">
            This file's header doesn't match the task format, so it's open read-only and can't be rebuilt. Expected:{" "}
            <code>{headerOf(ui.schema.format)}</code>
          </p>
        ) : (
          <>
            <div className="toolbar" role="toolbar" aria-label="Task file actions">
              <button className="primary" disabled={!canSave} onClick={() => void saveFile()}>
                {saving ? "Saving…" : "Save"}
              </button>
              <button disabled={!canDiscard} onClick={() => void discardAll()}>
                Discard changes
              </button>
              {/* The builder puts its problems link and what Save will do here. */}
              <span className="builder-actions-slot" ref={setActionsSlot} />
            </div>
            <p className="editor-status" role="status">
              {errorCount > 0 && !builderRows ? (
                <span className="error">
                  {errorCount} {errorCount === 1 ? "error" : "errors"}: fix {errorCount === 1 ? "it" : "them"} in Raw
                  rows (or rebuild) to save
                </span>
              ) : (
                <span className="muted">No errors</span>
              )}
              {dirty && <span className="unsaved"> · Unsaved changes</span>}
              {status && <span className="status"> · {status}</span>}
            </p>
          </>
        )}
      </div>

      {!ready ? (
        <LoadingNote label={displayName(file.name)} />
      ) : readOnly ? (
        <>
          {sitesNotes}
          <BreakdownView b={summary} accountCounts={props.accountCounts} />
        </>
      ) : (
        <>
          {sitesNotes}
          <TaskBuilder
          // Starts again whenever the file's rows change (save, discard, restore, raw-row edits) or its
          // draft is dropped; from the draft while there is one, else from the file.
          key={`${ctx.ready}:${docVersion(entry.doc)}:${store.draftEpoch(file.path)}`}
          initial={draft?.plan ?? plan}
          actionsSlot={actionsSlot}
          ctx={ctx}
          ui={ui}
          before={summary}
          accountCounts={props.accountCounts}
          onDraft={(d) =>
            // A draft while the plan differs from the file's and has something to save (or problems to fix).
            store.setDraft(
              file.path,
              d.plan !== plan && (!d.rows || d.changed) ? { plan: d.plan, rows: d.rows } : null,
            )
          }
        />
        </>
      )}
    </div>
  );
}
