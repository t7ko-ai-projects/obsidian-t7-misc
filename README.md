# Misc (t7)

A small Obsidian plugin that collects minor, uncategorized helpers. Each one can be
turned off in the plugin's settings.

## Features

### Image sizes at a glance

For deciding quickly whether a freshly added image needs compressing.

- **File explorer**: the file size is shown at the right end of every image's row
  (or every non-note file's, if chosen in the settings). Images larger than a
  threshold (500 KB by default) are shown in the warning color.
- **Status bar** (desktop): when the cursor is on an image embed (`![[photo.jpg]]` or
  `![](photo.jpg)`), or an image is open in the active tab, the status bar shows its
  name, size and pixel dimensions. Clicking it shows the file in the system file
  manager.
- **Hover** (desktop): hovering over an image embedded in a note shows the same
  information as a tooltip.

The plugin only reads file metadata and, for the dimensions, loads the image the same
way Obsidian displays it. It never changes any file.

### Cut and copy image links

Right-click an image embedded in a note while editing (Live Preview or source mode) and
choose **Cut image link** or **Copy image link**. That puts the link text, such as
`![[photo.jpg]]`, on the clipboard, and a cut also removes it from the note (with its
line, if the image was alone on it). Paste it anywhere with Ctrl+V to move or duplicate
the image in your notes. The image file itself is never moved, copied or renamed.

The items join whatever image menu is already there (Obsidian's or another plugin's,
such as Image Context Menus). Desktop only; turn them off in the settings. Not in
reading view.

### New case notes

Two commands, **Add new case** and **Add new simple case**, ask for a case name and
create a note with that name in a set folder from a template. The template runs through
[Templater](https://github.com/SilentVoid13/Templater), so its `<% %>` code runs and the
cursor lands at `<% tp.file.cursor() %>`, as with Templater's own "Create new note from
template". If the note already exists, it is opened instead.

Set them up in the plugin's settings: the folder (created if missing) and one template
per command, as a vault path (`Templates/case.md`, `/case`) or a note name. Needs the
Templater plugin enabled.

## Installation

Not in the community plugin list. Either:

- **BRAT**: add the repository `t7ko-ai-projects/obsidian-t7-misc` in BRAT; it installs
  the latest GitHub release.
- **By hand**: download `main.js`, `manifest.json` and `styles.css` from the latest
  release into `<vault>/.obsidian/plugins/t7-misc/` and enable the plugin.

Works on desktop and mobile (on mobile, only the file explorer sizes: there is no status
bar and no hover).

## Development

```sh
npm install
npm test            # unit tests (node --test through esbuild)
npm run lint
npm run build       # build/main.js, build/manifest.json, build/styles.css
npm run dev         # watch mode
```

To copy each build into a test vault, put its plugin folder into `.env` (see
`.env.example`).

Releases: `npm version <x.y.z>` (updates `manifest.json` and `versions.json`), add a
`## x.y.z` section to `CHANGELOG.md`, commit, then
`node scripts/release-github.mjs [--stable]` with `GITHUB_TOKEN_FILE` pointing to a token
with Contents read and write. It creates a BRAT-compatible release: tag = version, with
the three files attached.

## License

MIT
