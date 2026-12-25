// One release: its name (rename, delete) and its task files, each removable.
// Step 3 replaces the per-file rows with a summary; keep the rows in FileRow.
import { useState } from "react";
import { confirmAction } from "../../lib/dialogs";
import type { FileEntry } from "../../lib/fs";
import { groupNameOf } from "../../lib/table/fileNames";
import { TaskFilePicker } from "./TaskFilePicker";
import type { Release } from "./releases";
import type { ReleasesApi } from "./useReleases";

interface Props {
  api: ReleasesApi;
  release: Release;
  /** The task folder's files; null while the listing is loading (then nothing is marked missing). */
  taskFiles: FileEntry[] | null;
  /** The release was deleted. */
  onDeleted: () => void;
}

function FileRow({ name, missing, disabled, onRemove }: { name: string; missing: boolean; disabled: boolean; onRemove: () => void }) {
  return (
    <li>
      <span>{groupNameOf(name)}</span>
      {missing && <span className="error"> missing</span>}{" "}
      <button disabled={disabled} aria-label={`Remove ${groupNameOf(name)}`} onClick={onRemove}>
        Remove
      </button>
    </li>
  );
}

export function ReleaseView({ api, release, taskFiles, onDeleted }: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = api.releases === null;
  const listed = taskFiles && new Set(taskFiles.map((f) => f.name.toLowerCase()));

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

      {release.files.length === 0 ? (
        <p className="muted">No task files yet.</p>
      ) : (
        <ul className="release-files" aria-label="Task files">
          {release.files.map((f) => (
            <FileRow
              key={f}
              name={f}
              missing={listed !== null && !listed.has(f.toLowerCase())}
              disabled={blocked}
              onRemove={() => api.removeFile(release.id, f)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
