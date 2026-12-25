# Releases module spec

A **release** is a named group of existing task files for one drop (for example "9am"). Releases don't have a folder of their own: they only refer to task files by file name (e.g. `303.csv`). Nothing here ever writes, renames or deletes a task file.

## The list
- **Releases** in the sidebar opens the list of releases (in the file-list column). Clicking Releases again goes back to the list.
- **Create:** type a name and press Create (or Enter). The name is trimmed, can't be empty and must be unique ignoring case ("9AM" and "9am" clash); the error shows under the box.
- **Rename:** Rename on the release page, with the same rules (Enter saves, Esc cancels).
- **Delete:** asks first; the question says the task files are not deleted. Only the release is removed.
- While the releases load, a loading note shows. If they fail to load, the error shows and every edit is disabled, so nothing saved gets overwritten.

## Task files in a release
- A file belongs to at most one release.
- **Add task files** opens a searchable list of the task folder's files. Check several and add them together. A file in another release shows that release's name and can't be checked; files already in this release aren't listed.
- **Remove** takes a file out of the release only.
- A file that is in the release but not in the task folder shows as "missing" (once the folder listing has loaded); it can still be removed.
- Renaming or deleting a task file (right-click menu or the Tasks overview) updates the release: a renamed file keeps its place, a deleted file leaves the release. Profile, proxy and account files don't affect releases.

## Persistence
Releases are saved right away in the app settings, per Makebot folder, so each Makebot folder has its own releases.

## Release summary (placeholder)
Sites, inputs and size range per release, and opening a task file from a release. Not built yet.

## Editing across sites (placeholder)
Editing a release's files together. Not built yet.
