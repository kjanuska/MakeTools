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

## Editing across sites
The **Edit across sites** panel on the release page changes one setting in all the release's task files at once (code: `editAcrossSites.ts`, `EditAcrossSites.tsx`).

- **Setting:** Input, Size, Color, Mode, Proxy Group, Account Group, Cart Quantity or Delay (ms), named as in the builder. Sites, profile groups and profiles can't be changed here.
- **Current value:** one value found on the chosen sites' rows, or "All values".
- **New value:** the builder's own editors (dropdown for proxy/account groups, size picker, mode parts, number fields, text for input and color). An input is cleaned (trimmed) like the builder does.
- **Sites:** a checkbox per site in the release's files, all checked by default.

**Scope is per row:** a row changes when its site is checked and (All values, or its value is exactly the current value). A file with several sites only has the checked sites' rows changed. Sizes match as whole strings (`9&9.5&10` is one value, not three sizes); non-numeric sizes like `random` work the same. Rows already at the new value aren't counted or changed. `ALL` profile rows stay single rows.

**Preview:** before applying, the panel says how many tasks (rows) in how many files will change. The new value is checked with the builder's `valueError`; an error is shown and Apply is disabled. Files that can't be changed are listed with the reason: missing from the task folder, couldn't be read, not loaded yet, header doesn't match (read-only), or "it has unsaved builder changes with problems; fix them first".

**Applying** makes ordinary unsaved edits (they show under Unsaved changes; Save, Save all and Discard work as usual, with the usual validation and backups). The release summary shows the new values right away.
- A file **without a builder draft** gets its matching rows changed (`updateRows`); untouched rows stay the same objects.
- A file **with a valid builder draft**: Save writes the draft's rows over the file, so changing the file's rows would be lost. Instead the draft's rows are edited, the plan is rebuilt from them (`inferPlan`), and the draft is replaced (`TaskStore.replaceDraft`, which tells listeners and bumps the draft epoch so an open or re-opened builder starts from the new plan). Other draft edits stay. If the rebuilt plan doesn't give the same counts as the edited rows, or has problems, the file is skipped with a reason rather than risk losing edits.
- Changing a value to one the file already uses merges in the plan (the shares add up).
