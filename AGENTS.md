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

## Checks before a commit

`npm test`, `npm run lint`, `npm run format:check`, `npm run build`, `git diff --check`,
and a scan of the staged diff for personal details (paths, user names, vault names, work
references).
