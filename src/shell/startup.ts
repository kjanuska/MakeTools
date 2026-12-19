import type { FolderLists } from "./useFolders";

/**
 * True once the window can be shown: no folder chosen (welcome screen), or
 * every folder listed and the profile and task files read. A folder that
 * failed to list counts as finished. Never waits on the network.
 */
export function startupReady(
  root: string | null | undefined,
  folders: FolderLists,
  profilesScanned: boolean,
  tasksScanned: boolean,
): boolean {
  if (root === undefined) return false;
  if (root === null) return true;
  if (!Object.values(folders).every((f) => f.done)) return false;
  return (folders.profiles.files === null || profilesScanned) && (folders.tasks.files === null || tasksScanned);
}
