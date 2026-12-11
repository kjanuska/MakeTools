// Keeps the entries of opened logs, so going back to a log is instant. The
// log itself is read and indexed in Rust (it can be gigabytes); a log that
// grew or changed on disk (seen by its size and modified time in the latest
// listing) is indexed again when it's opened. Read-only: nothing here writes.
import { useEffect, useState } from "react";
import { sortEntries, startFromName, type LogSummary } from "../../lib/formats/logs";
import { listLogs, openLog, type FileEntry, type LogFileEntry } from "../../lib/fs";
import type { FileSource } from "../../components/LoadingPanel";

export interface LoadedLog {
  file: FileEntry;
  /** Entries sorted for showing: program sources (newest first), then tasks in number order. */
  log: LogSummary;
}

export class LogStore implements FileSource<LoadedLog> {
  private entries = new Map<string, LoadedLog>();
  private loadErrors = new Map<string, string>();
  private reading = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /** The log's entries, once it's read. */
  get(path: string): LoadedLog | undefined {
    return this.entries.get(path);
  }

  loadError(path: string): string | undefined {
    return this.loadErrors.get(path);
  }

  /** Indexes a log (in Rust) and keeps its entries, unless the same version of it is already in. */
  load(file: FileEntry): Promise<void> {
    const have = this.entries.get(file.path);
    if (have && have.file.size === file.size && have.file.modifiedMs === file.modifiedMs) return Promise.resolve();
    const busy = this.reading.get(file.path);
    if (busy) return busy;
    if (have) {
      // Changed on disk: show the loader while the new version is read.
      this.entries.delete(file.path);
      this.changed();
    }
    const p = (async () => {
      try {
        const log = await openLog(file.path);
        this.entries.set(file.path, { file, log: { ...log, entries: sortEntries(log.entries) } });
        this.loadErrors.delete(file.path);
      } catch (e) {
        this.loadErrors.set(file.path, String(e));
      } finally {
        this.reading.delete(file.path);
        this.changed();
      }
    })();
    this.reading.set(file.path, p);
    return p;
  }
}

/** Newest first, by the start time in the file name (the modified time if the name has none). */
export function sortLogs(files: readonly LogFileEntry[]): LogFileEntry[] {
  const start = (f: LogFileEntry) => startFromName(f.name) ?? f.modifiedMs;
  return [...files].sort((a, b) => start(b) - start(a) || a.path.localeCompare(b.path));
}

export interface LogList {
  /** Null while loading or if the folder couldn't be listed. */
  files: LogFileEntry[] | null;
  error: string | null;
}

/** The logs under the `.jp` folder, newest first; listed again whenever `version` changes. */
export function useLogFiles(dir: string | null | undefined, version: number): LogList {
  const [list, setList] = useState<LogList>({ files: null, error: null });
  // A new folder starts from scratch; a refresh keeps the list until the new one is in.
  useEffect(() => setList({ files: null, error: null }), [dir]);
  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    listLogs(dir)
      .then((files) => !cancelled && setList({ files: sortLogs(files), error: null }))
      .catch((e) => !cancelled && setList({ files: null, error: String(e) }));
    return () => {
      cancelled = true;
    };
  }, [dir, version]);
  return list;
}
