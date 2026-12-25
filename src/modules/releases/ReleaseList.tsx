// The Releases tab's list (in the file-list column): every release, plus a box to create one.
import { useState } from "react";
import type { ReleasesApi } from "./useReleases";

interface Props {
  api: ReleasesApi;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ReleaseList({ api, selectedId, onSelect }: Props) {
  const { releases, loadError } = api;
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const blocked = releases === null;

  function create() {
    const err = api.create(name);
    setError(err);
    if (err) return;
    setName("");
  }

  return (
    <section className="file-list" aria-label="Releases">
      <form
        className="release-new"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <input
          aria-label="New release name"
          placeholder="New release (e.g. 9am)"
          value={name}
          disabled={blocked}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" disabled={blocked}>
          Create
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {loadError && <p className="error">{loadError}</p>}
      {!loadError && releases === null && <p className="muted">Loading releases…</p>}
      {releases && releases.length === 0 && <p className="muted">No releases yet.</p>}
      {releases && releases.length > 0 && (
        <ul>
          {releases.map((r) => (
            <li key={r.id}>
              <button
                className="file-item"
                aria-current={r.id === selectedId ? "true" : undefined}
                onClick={() => onSelect(r.id)}
              >
                <span>{r.name}</span>
                <span className="muted file-count" title={`${r.files.length} task files`}>
                  {r.files.length}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
