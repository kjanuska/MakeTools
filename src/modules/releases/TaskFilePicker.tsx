// "Add task files": a searchable list of the task folder's files with a checkbox each.
// A file in another release shows that release's name and can't be checked; files already in this release are left out.
import { useState } from "react";
import type { FileEntry } from "../../lib/fs";
import { groupNameOf } from "../../lib/table/fileNames";
import { releaseOf, type Release } from "./releases";

interface Props {
  release: Release;
  releases: readonly Release[];
  /** The task folder's files. */
  taskFiles: FileEntry[];
  /** Returns an error message, or null when the files were added. */
  onAdd: (files: string[]) => string | null;
  onClose: () => void;
}

export function TaskFilePicker({ release, releases, taskFiles, onAdd, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim().toLowerCase();

  const here = new Set(release.files.map((f) => f.toLowerCase()));
  const candidates = taskFiles.filter((f) => !here.has(f.name.toLowerCase()));
  const shown = candidates.filter((f) => groupNameOf(f.name).toLowerCase().includes(q));

  function toggle(name: string) {
    setChecked((c) => (c.includes(name) ? c.filter((n) => n !== name) : [...c, name]));
  }

  function add() {
    const err = onAdd(checked);
    setError(err);
    if (!err) onClose();
  }

  return (
    <section className="action-panel release-picker" aria-label="Add task files">
      <input
        type="search"
        aria-label="Search task files"
        placeholder="Search task files"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {candidates.length === 0 && <p className="muted">No task files to add.</p>}
      {candidates.length > 0 && shown.length === 0 && <p className="muted">No task files match.</p>}
      <ul>
        {shown.map((f) => {
          const owner = releaseOf(releases, f.name);
          return (
            <li key={f.path}>
              <label>
                <input
                  type="checkbox"
                  disabled={owner !== undefined}
                  checked={checked.includes(f.name)}
                  onChange={() => toggle(f.name)}
                />{" "}
                {groupNameOf(f.name)}
                {owner && <span className="muted"> (in {owner.name})</span>}
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p className="error">{error}</p>}
      <div>
        <button disabled={checked.length === 0} onClick={add}>
          {checked.length > 0 ? `Add ${checked.length} ${checked.length === 1 ? "file" : "files"}` : "Add"}
        </button>{" "}
        <button onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
