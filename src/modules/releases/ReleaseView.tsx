// One release: its name (rename, delete) and its task files, each removable.
// Each file shows its sites, inputs and size range (unsaved builder edits included) and opens in the task file view.
import { useMemo, useState } from "react";
import { confirmAction } from "../../lib/dialogs";
import type { FileEntry } from "../../lib/fs";
import { groupNameOf } from "../../lib/table/fileNames";
import { isRecord } from "../../lib/table/ops";
import { useStoreVersion } from "../../lib/table/store";
import type { TaskStore } from "../tasks/store";
import { EditAcrossSites } from "./EditAcrossSitesPanel";
import { TaskFilePicker } from "./TaskFilePicker";
import type { Release } from "./releases";
import { summarizeFile } from "./summary";
import type { ReleasesApi } from "./useReleases";

interface Props {
  api: ReleasesApi;
  /** Every task file is loaded here at startup. */
  store: TaskStore;
  release: Release;
  /** The task folder's files; null while the listing is loading (then nothing is marked missing). */
  taskFiles: FileEntry[] | null;
  /** The release was deleted. */
  onDeleted: () => void;
  /** Open a task file (in the task file view; Back returns here). */
  onOpenFile: (file: FileEntry) => void;
}

const listText = (values: string[]) => (values.length ? values.join(", ") : "none");

interface RowProps {
  name: string;
  /** The file's entry in the task folder's listing; undefined if it isn't there (or the listing isn't loaded). */
  entry: FileEntry | undefined;
  missing: boolean;
  store: TaskStore;
  disabled: boolean;
  onOpen: (file: FileEntry) => void;
  onRemove: () => void;
}

function FileRow({ name, entry, missing, store, disabled, onOpen, onRemove }: RowProps) {
  const shown = groupNameOf(name);
  const path = entry?.path;
  const loaded = path ? store.get(path) : undefined;
  const loadError = path ? store.loadError(path) : undefined;
  const draft = path ? store.getDraft(path) : undefined;
  const doc = loaded?.doc;
  const summary = useMemo(() => {
    if (!doc || !doc.headerOk) return null;
    return summarizeFile(
      doc.rows.filter(isRecord).map((r) => r.values),
      draft,
    );
  }, [doc, draft]);

  let status: React.ReactNode = null;
  if (!missing && entry) {
    if (loadError) status = <span className="error">Couldn't read this file: {loadError}</span>;
    else if (!loaded) status = <span className="muted">Loading…</span>;
    else if (!loaded.doc.headerOk) {
      status = <span className="error">The header doesn't match the task format (read-only)</span>;
    } else if (summary) {
      status = (
        <>
          <span>Sites: {listText(summary.sites)}</span>
          {" · "}
          <span>Inputs: {listText(summary.inputs)}</span>
          {" · "}
          <span>Sizes: {summary.sizes || "none"}</span>
          {summary.unsaved && <span className="unsaved"> · Unsaved changes</span>}
          {summary.draftProblems && (
            <span className="error"> · Unsaved changes with problems (summary shows the saved rows)</span>
          )}
        </>
      );
    }
  }

  return (
    <li>
      {entry && !missing ? (
        <button className="link" aria-label={`Open ${shown}`} onClick={() => onOpen(entry)}>
          {shown}
        </button>
      ) : (
        <span>{shown}</span>
      )}
      {missing && <span className="error"> missing</span>}{" "}
      <button disabled={disabled} aria-label={`Remove ${shown}`} onClick={onRemove}>
        Remove
      </button>
      {status && (
        <div className="release-file-summary" aria-label={`Summary of ${shown}`}>
          {status}
        </div>
      )}
    </li>
  );
}

export function ReleaseView({ api, store, release, taskFiles, onDeleted, onOpenFile }: Props) {
  // Re-render when a file loads, changes or is saved.
  useStoreVersion(store);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = api.releases === null;
  const listed = taskFiles && new Map(taskFiles.map((f) => [f.name.toLowerCase(), f]));

  function submitRename() {
    if (renaming === null) return;
    const err = api.rename(release.id, renaming);
    setError(err);
    if (!err) setRenaming(null);
  }

  async function remove() {
    const ok = await confirmAction(
      `Delete the release ${release.name}?\n\nIts task files are not deleted.`,
      "Delete release",
    );
    if (!ok) return;
    const err = api.remove(release.id);
    if (err) setError(err);
    else onDeleted();
  }

  return (
    <div className="groups-overview release-view">
      {renaming === null ? (
        <h2>{release.name}</h2>
      ) : (
        <section className="action-panel" aria-label="Rename release">
          <input
            autoFocus
            aria-label="Release name"
            value={renaming}
            onChange={(e) => {
              setRenaming(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitRename();
              if (e.key === "Escape") {
                setRenaming(null);
                setError(null);
              }
            }}
          />
          <button onClick={submitRename}>Save</button>
          <button
            onClick={() => {
              setRenaming(null);
              setError(null);
            }}
          >
            Cancel
          </button>
        </section>
      )}
      {error && <p className="error">{error}</p>}
      {renaming === null && (
        <p>
          <button disabled={blocked} onClick={() => setRenaming(release.name)}>
            Rename
          </button>{" "}
          <button disabled={blocked} onClick={() => void remove()}>
            Delete
          </button>{" "}
          <button disabled={blocked || taskFiles === null} onClick={() => setPicking(true)}>
            Add task files
          </button>
        </p>
      )}

      {picking && taskFiles && api.releases && (
        <TaskFilePicker
          release={release}
          releases={api.releases}
          taskFiles={taskFiles}
          onAdd={(files) => api.addFiles(release.id, files)}
          onClose={() => setPicking(false)}
        />
      )}

      {release.files.length > 0 && listed && (
        <EditAcrossSites
          key={release.id}
          store={store}
          files={release.files.map((f) => ({ name: groupNameOf(f), entry: listed?.get(f.toLowerCase()) }))}
        />
      )}

      {release.files.length === 0 ? (
        <p className="muted">No task files yet.</p>
      ) : (
        <ul className="release-files" aria-label="Task files">
          {release.files.map((f) => (
            <FileRow
              key={f}
              name={f}
              entry={listed?.get(f.toLowerCase())}
              missing={!!listed && !listed.has(f.toLowerCase())}
              store={store}
              onOpen={onOpenFile}
              disabled={blocked}
              onRemove={() => api.removeFile(release.id, f)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
