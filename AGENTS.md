# Notes for AI coding agents: Misc (t7)

An Obsidian plugin (TypeScript, esbuild, no runtime dependencies) that collects small,
unrelated helpers. Plugin id `t7-misc`. Distributed through BRAT from GitHub releases.
Local, non-versioned details are in `AGENTS.local.md` (imported by `CLAUDE.md`); keep
anything personal there.

## Rules

- Write in English. No emoji. Braces on every control-flow body. ESLint and Prettier
  (`npm run lint:fix`, `npm run format`); the pre-commit hook runs lint-staged.
- Each helper lives in its own folder under `src/` with a class that has `load()` and
  `unload()`, is created in `src/main.ts`, and has its own heading and on/off settings in
  `src/settings.ts`. Pure logic goes in a separate file with unit tests in `tests/`.
- Helpers are read-only unless the user asks otherwise: they must not change vault files.
  Exceptions the user asked for: the case commands create notes, and "Cut image link"
  edits the open note's text (never the image file); the file batch moves and deletes the
  files on the user's list.
- Desktop and Android: no Node APIs. Anything desktop-only (status bar, hover,
  `app.showInFolder`) is skipped or guarded on mobile.
- Undocumented internals are allowed only behind a type guard with a fallback, and are
  listed below.
- The settings tab ends with a "Version" line read from the manifest.

## Layout

| Path                           | Role                                                         |
| ------------------------------ | ------------------------------------------------------------ |
| `src/main.ts`                  | Plugin lifecycle; creates each helper.                       |
| `src/settings.ts`              | Settings, their validation, settings tab.                    |
| `src/image-size/format.ts`     | Pure: image extensions, size formatting, embed parsing.      |
| `src/image-size/image-size.ts` | File explorer labels, status bar, hover tooltip, dimensions. |
| `src/image-links/`             | "Cut/Copy image link" in the image context menu.             |
| `src/cases/`                   | "Add new case" commands: name dialog, Templater call.        |
| `src/file-batch/`              | Moves and deletions from a JSON list, their logs and check.  |
| `tests/`                       | Node test runner through esbuild (`test.config.mjs`).        |
| `scripts/release-github.mjs`   | BRAT-compatible GitHub release (tag = version, three files). |
| `scripts/local-build-env.mjs`  | Reads the test-vault plugin path from `.env`.                |

## Image sizes: design

- Sizes come from `TFile.stat.size` (no file read). Dimensions load the image through
  `vault.getResourcePath` into an `Image`, cached per path and mtime; SVGs may report 0
  and then show no dimensions.
- File explorer: the core explorer's `view.fileItems[path].selfEl` (undocumented) gets a
  `span.t7-misc-size`; if `fileItems` is missing, rendered `.nav-file-title[data-path]`
  rows are used instead. A `MutationObserver` on the explorer re-runs the (idempotent)
  decoration when rows appear, ignoring mutations of the plugin's own labels. Vault events
  and `layout-change` also refresh it, debounced.
- Status bar: refreshed on selection changes through a CodeMirror `updateListener`
  (`@codemirror/view` is external, provided by Obsidian), `editor-change` and
  `active-leaf-change`. The embed is the one containing the cursor (its end included),
  otherwise the only embed on the line. Click calls `app.showInFolder` (undocumented,
  guarded).
- Hover: one `mouseover` listener on the document; an `img` inside `.internal-embed[src]`
  gets a `title` with size and, once loaded, dimensions.

## Image links: design

- `src/image-links/link-text.ts` (pure: which embed on a line a rendered image stands
  for, what range a cut deletes) and `src/image-links/image-links.ts` (menu, clipboard,
  edit).
- A capture `contextmenu` listener on `document` (desktop only) handles an `img` inside
  a `.cm-editor`: `EditorView.findFromDOM` on the `.cm-editor` element (it does not
  search ancestors), `posAtDOM` on the embed element (`.internal-embed` or
  `.image-embed`), then the line's embeds through `findEmbeds`; the embed whose target
  matches the element's `src` wins, else the nearest. All public CodeMirror API, no
  Obsidian internals.
- Items are added to `Menu.forEvent(event)`, the menu shared by every handler of that
  right-click, so they join Image Context Menus' items (it uses the same call). Reading
  view is not handled (no editor to map the image to its text).
- The edit is a CodeMirror transaction with `userEvent: "delete.cut"` (one undo step).
  The text is checked again before the edit, in case the note changed meanwhile.

## Cases: design

- `src/cases/names.ts` (pure: name checks, folder and template paths) and
  `src/cases/cases.ts` (commands, Templater call, name dialog).
- The note is made by Templater's `create_new_note_from_template(template, folder, name,
false)` on `app.plugins.plugins["templater-obsidian"].templater`, which runs the
  template's code but does not open the note. The plugin then opens it in source mode,
  focuses the editor and calls `editor_handler.jump_to_next_cursor_location(file, false)`
  on the same Templater plugin object (`false`: jump regardless of Templater's auto-jump
  setting). Both are undocumented, probed before use, checked against Templater 2.27.0
  (`src/core/Templater.ts`, `src/editor/Editor.ts`). Do not pass `true` (open) to
  Templater: after its own jump it sets the leaf's ephemeral state `rename: "all"` unless
  its `jump_to_cursor_after_file_name` setting is on, which leaves the cursor in the title
  (bug in 0.2.0, fixed in 0.2.1). The folder is passed as a `TFolder` for the root, since
  Templater treats an empty folder string as "use the default location".
- The name dialog validates the name, closes, and only then the note is created, so the
  modal's closing cannot take the focus from the new note.
- An existing note of that name is opened, never overwritten or numbered. The folder is
  created first if missing.
- Defaults are neutral (folder `Cases`, templates empty): the user's own folder and
  template names belong in their vault's `data.json`, never in the code.

## File batch: design

- Why: files moved or deleted by outside programs came back, because LiveSync missed some
  deletions and its start-up scan restored the files. So every change goes through
  `fileManager.renameFile`, `fileManager.trashFile` and `vault.createFolder`, never the
  adapter. `trashFile` on purpose: the user wants the "Deleted files" setting respected,
  even when it means permanent deletion (the preview then says so).
- `plan.ts` (pure: JSON parsing, dry run against a read-only `VaultView`), `runner.ts`
  (sequential execution over `FileOps`), `ops.ts` (Obsidian behind both), `log.ts` (pure:
  log model, report, remaining JSON), `livesync.ts` (LiveSync probe), `verify.ts` (pure:
  when to check and drop logs), `file-batch.ts` (commands, saving, timer), `ui.ts`.
- Unknown JSON fields are errors, since a misspelled `deletes` would do nothing silently.
  Paths are compared by `pathKey` (NFC, lower case). Dependent moves are rejected. A
  case-only rename is skipped without blocking the plan (user's decision).
- The log is saved to `file-batches.json` in the plugin folder before and after each
  operation, so a batch cut off by a crash is settled at the next load
  (`settleInterrupted`). A log file that cannot be parsed is never overwritten.
- Check for files that came back: a batch belongs to a session (one run of LiveSync, or of
  Obsidian without it; held on `window` so that reloading this plugin does not start a new
  one). In a later session, a 5 s timer checks early once LiveSync's start-up scan is over
  and finally once it has also synced. A clean final check drops the log; otherwise it is
  checked again next session. Logs with unfinished operations stay until the user deletes
  them. A `rename` event onto an old path stops watching it; LiveSync restores by creating.
- LiveSync internals read (undocumented, checked against 1.0.57, never changed):
  `core.services.appLifecycle.isReady()` (set after the start-up scan),
  `core.services.replicator.replicationStatics.value.syncStatus` (NOT_CONNECTED at each
  start, COMPLETED or PAUSED after a sync) and queue counters. If they are missing, only
  early checks run and logs are not dropped.
- Also undocumented, guarded: `vault.getConfig` for `trashOption` and `alwaysUpdateLinks`.
- The windows follow the digest window of the sibling integrity plugin. Closing the window
  during a run cancels it.
- Tests use the in-memory `tests/helpers/fake-app.ts`; never test against a real vault.

## Checks before a commit

`npm test`, `npm run lint`, `npm run format:check`, `npm run build`, `git diff --check`,
and a scan of the staged diff for personal details (paths, user names, vault names, work
references).
