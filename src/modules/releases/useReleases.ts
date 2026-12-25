import { useCallback, useEffect, useRef, useState } from "react";
import { getReleases, setReleases } from "../../lib/settings";
import * as R from "./releases";
import type { Release } from "./releases";

export interface ReleasesApi {
  /** The current folder's releases; null while loading or if loading failed. */
  releases: Release[] | null;
  /** Why loading failed (edits are blocked then so nothing is overwritten), or null. */
  loadError: string | null;
  /** Why the last save failed, or null. */
  saveError: string | null;
  /** Each returns an error message, or null on success. */
  create(name: string): string | null;
  rename(id: string, name: string): string | null;
  remove(id: string): string | null;
  addFiles(id: string, files: readonly string[]): string | null;
  removeFile(id: string, file: string): string | null;
  /** A task file was renamed / deleted in the folder. No-ops while releases aren't loaded. */
  fileRenamed(from: string, to: string): void;
  fileDeleted(file: string): void;
}

const BLOCKED = "The releases couldn't be loaded, so they can't be changed.";
let counter = 0;
const newId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Loads the releases of `makebotPath` (null: none yet) and saves every change right away. */
export function useReleases(makebotPath: string | null): ReleasesApi {
  const [state, setState] = useState<{ path: string | null; releases: Release[] | null; error: string | null }>({
    path: null,
    releases: null,
    error: null,
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  // The latest list for the path in `pathRef`; null while loading or after a load error.
  const ref = useRef<Release[] | null>(null);
  const pathRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    pathRef.current = makebotPath;
    ref.current = null;
    setSaveError(null);
    setState({ path: makebotPath, releases: null, error: null });
    if (!makebotPath) return;
    getReleases(makebotPath)
      .then((list) => {
        if (cancelled) return;
        ref.current = list;
        setState({ path: makebotPath, releases: list, error: null });
      })
      .catch((e) => {
        if (!cancelled) setState({ path: makebotPath, releases: null, error: `Couldn't load the releases: ${e}` });
      });
    return () => {
      cancelled = true;
    };
  }, [makebotPath]);

  const commit = useCallback((next: Release[]) => {
    const path = pathRef.current;
    if (!path) return;
    ref.current = next;
    setState((s) => ({ ...s, releases: next }));
    setSaveError(null);
    setReleases(path, next).catch((e) => setSaveError(`Couldn't save the releases: ${e}`));
  }, []);

  const current = state.path === makebotPath ? state : { path: makebotPath, releases: null, error: null };

  function edit<T>(fn: (list: Release[]) => R.Result<T>): string | null {
    const list = ref.current;
    if (!list) return BLOCKED;
    const r = fn(list);
    if (!r.ok) return r.error;
    commit(r.releases);
    return null;
  }

  return {
    releases: current.releases,
    loadError: current.error,
    saveError,
    create: (name) => edit((l) => R.createRelease(l, name, newId())),
    rename: (id, name) => edit((l) => R.renameRelease(l, id, name)),
    remove: (id) => {
      const l = ref.current;
      if (!l) return BLOCKED;
      commit(R.deleteRelease(l, id));
      return null;
    },
    addFiles: (id, files) => edit((l) => R.addFiles(l, id, files)),
    removeFile: (id, file) => {
      const l = ref.current;
      if (!l) return BLOCKED;
      commit(R.removeFile(l, id, file));
      return null;
    },
    fileRenamed: (from, to) => {
      const l = ref.current;
      if (!l) return;
      const next = R.renameFileIn(l, from, to);
      if (next !== l) commit(next);
    },
    fileDeleted: (file) => {
      const l = ref.current;
      if (!l) return;
      const next = R.deleteFileIn(l, file);
      if (next !== l) commit(next);
    },
  };
}
