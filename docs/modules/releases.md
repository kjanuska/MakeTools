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

## The release page
Each task file in a release shows:
- its name (click it to open the file), a **Remove** button and the "missing" marker (as above);
- **Sites** and **Inputs**: the different values in its rows, in the order they first appear;
- **Sizes**: the numeric range, compared as numbers (4, 9.5, 10, 13 gives "4 – 13"; compound sizes like `9&9.5&10` count each size), followed by any non-numeric sizes as text, never dropped ("4 – 13, random"). A single size shows once ("9").

The summary includes unsaved builder edits ("Unsaved changes" is shown next to it). If the builder's changes have problems, the summary is of the saved rows and says so. No extra file reads happen: every task file is already loaded at startup.

Instead of a summary a file can show: *Loading…* (not scanned yet), *Couldn't read this file: …*, or *The header doesn't match the task format (read-only)*. A missing file shows only "missing".

## Opening a task file from a release
Clicking a file opens the normal task file view (builder, Raw rows, validation, Save, site notes, account counts). Its back button reads "← Back to <release name>" and returns to the release page. Opening the same file from the Tasks module still says "← All task files".

Releases stays highlighted in the sidebar while the file is open (the release page is "under" it). Clicking Tasks or another module leaves the file; clicking Releases goes back to the list; Settings and back brings the open file back. Opening a file from the Unsaved changes panel switches to its module as usual.

## Editing across sites (placeholder)
Editing a release's files together. Not built yet.
