// Notes about the sites a task file uses (e.g. "can drop late"). They're global per site, kept in the
// app settings, and saved on their own: not part of the task file or its Save / Discard.
import { useState } from "react";

interface Props {
  sites: string[];
  /** null while loading or if they couldn't be loaded: shown but not editable. */
  notes: Record<string, string> | null;
  onChange: (site: string, note: string) => void;
}

export function SiteNotes({ sites, notes, onChange }: Props) {
  // Sites without a note show a compact button; clicking it opens an empty field.
  const [opened, setOpened] = useState<Set<string>>(new Set());
  if (sites.length === 0) return null;
  return (
    <section className="site-notes" aria-label="Site notes">
      {sites.map((site) => {
        const note = notes?.[site] ?? "";
        if (note === "" && !opened.has(site)) {
          return (
            <div key={site} className="site-note site-note-empty">
              <button disabled={!notes} onClick={() => setOpened((o) => new Set(o).add(site))}>
                Add note for {site}
              </button>
            </div>
          );
        }
        const id = `site-note-${site}`;
        return (
          <div key={site} className="site-note">
            <label htmlFor={id}>{site}</label>
            <textarea
              id={id}
              rows={Math.min(8, Math.max(2, note.split("\n").length))}
              value={note}
              disabled={!notes}
              placeholder={`Notes about ${site}`}
              onChange={(e) => onChange(site, e.target.value)}
            />
          </div>
        );
      })}
    </section>
  );
}
