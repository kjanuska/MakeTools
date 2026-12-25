// Notes about the sites a task file uses (e.g. "can drop late"). A site can have several, each with the
// date it was created or last edited. They're global per site, kept in the app settings, and saved on
// their own: not part of the task file or its Save / Discard.
import { useRef } from "react";
import { confirmAction } from "../../lib/dialogs";
import { formatDate, formatDateTime } from "../../lib/format";
import type { SiteNotes as Notes } from "../../lib/siteNotes";

interface Props {
  sites: string[];
  /** null while loading or if they couldn't be loaded: shown but not editable. */
  notes: Notes | null;
  onAdd: (site: string, id: string) => void;
  onEdit: (site: string, id: string, text: string) => void;
  onDelete: (site: string, id: string) => void;
}

export function SiteNotes({ sites, notes, onAdd, onEdit, onDelete }: Props) {
  const focusId = useRef<string | null>(null);
  if (sites.length === 0) return null;

  async function remove(site: string, id: string, text: string) {
    if (text !== "" && !(await confirmAction("Delete this note?", "Delete note"))) return;
    onDelete(site, id);
  }

  return (
    <section className="site-notes" aria-label="Site notes">
      {sites.map((site) => (
        <div key={site} className="site-note-group">
          <div className="site-note-head">
            <strong>{site}</strong>
            <button
              disabled={!notes}
              onClick={() => {
                const id = crypto.randomUUID();
                focusId.current = id;
                onAdd(site, id);
              }}
            >
              Add note for {site}
            </button>
          </div>
          {(notes?.[site] ?? []).map((n, i) => (
            <div key={n.id} className="site-note">
              <div className="site-note-meta">
                <span title={n.updatedAt === null ? undefined : formatDateTime(n.updatedAt)}>
                  {n.updatedAt === null ? "No date" : formatDate(n.updatedAt)}
                </span>
                <button disabled={!notes} onClick={() => remove(site, n.id, n.text)}>
                  Delete note {i + 1} for {site}
                </button>
              </div>
              <textarea
                aria-label={`Note ${i + 1} for ${site}`}
                ref={(el) => {
                  if (el && focusId.current === n.id) {
                    focusId.current = null;
                    el.focus();
                  }
                }}
                rows={Math.min(8, Math.max(2, n.text.split("\n").length))}
                value={n.text}
                disabled={!notes}
                placeholder={`Notes about ${site}`}
                onChange={(e) => onEdit(site, n.id, e.target.value)}
                onBlur={() => n.text === "" && onDelete(site, n.id)}
              />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
