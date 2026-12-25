// Notes per site: several per site, each with the time it was last changed (its creation time until edited).
// Pure helpers; the current time is always passed in.

export interface SiteNote {
  id: string;
  text: string;
  /** ms since epoch of creation or last text change; null for a migrated note with no known date. */
  updatedAt: number | null;
}

export type SiteNotes = Record<string, SiteNote[]>;

/** Reads the stored value. Old values were one string per site. Throws on any other shape, so nothing is overwritten. */
export function parseSiteNotes(raw: unknown, newId: () => string = () => crypto.randomUUID()): SiteNotes {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("unexpected format");
  const out: SiteNotes = {};
  for (const [site, value] of Object.entries(raw)) {
    if (typeof value === "string") {
      if (value !== "") out[site] = [{ id: newId(), text: value, updatedAt: null }];
    } else if (Array.isArray(value)) {
      const list: SiteNote[] = value.map((n) => {
        if (
          !n ||
          typeof n !== "object" ||
          typeof n.id !== "string" ||
          typeof n.text !== "string" ||
          !(n.updatedAt === null || typeof n.updatedAt === "number")
        ) {
          throw new Error(`unexpected note for ${site}`);
        }
        return { id: n.id, text: n.text, updatedAt: n.updatedAt };
      });
      if (list.length) out[site] = list;
    } else {
      throw new Error(`unexpected value for ${site}`);
    }
  }
  return out;
}

/** Adds an empty note at the top of a site's notes. */
export function addNote(notes: SiteNotes, site: string, id: string, now: number): SiteNotes {
  return { ...notes, [site]: [{ id, text: "", updatedAt: now }, ...(notes[site] ?? [])] };
}

/** Changes a note's text and date, in place. Nothing changes if the text is the same. */
export function editNote(notes: SiteNotes, site: string, id: string, text: string, now: number): SiteNotes {
  const list = notes[site];
  const cur = list?.find((n) => n.id === id);
  if (!list || !cur || cur.text === text) return notes;
  return { ...notes, [site]: list.map((n) => (n.id === id ? { ...n, text, updatedAt: now } : n)) };
}

export function deleteNote(notes: SiteNotes, site: string, id: string): SiteNotes {
  const list = notes[site];
  if (!list?.some((n) => n.id === id)) return notes;
  const rest = list.filter((n) => n.id !== id);
  const { [site]: _removed, ...others } = notes;
  return rest.length ? { ...others, [site]: rest } : others;
}

/** Moves a site's notes to a new name, keeping those already there; newest first, undated last. */
export function renameNotes(notes: SiteNotes, from: string, to: string): SiteNotes {
  if (from === to || !notes[from]) return notes;
  const { [from]: moved, ...rest } = notes;
  const merged = [...moved, ...(rest[to] ?? [])].sort((a, b) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity));
  return { ...rest, [to]: merged };
}

/** What gets saved: no empty notes, and no site without notes. */
export function persistableNotes(notes: SiteNotes): SiteNotes {
  const out: SiteNotes = {};
  for (const [site, list] of Object.entries(notes)) {
    const kept = list.filter((n) => n.text !== "");
    if (kept.length) out[site] = kept;
  }
  return out;
}
