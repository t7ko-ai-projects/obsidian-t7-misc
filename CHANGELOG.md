# Changelog

## 0.4.0

- New command "Move and delete files from a list": paste a JSON list, review a dry run,
  then let Obsidian move, rename and delete the files one at a time, with progress,
  cancellation and a report.
- Each batch is logged. After a restart (and a sync, with Self-hosted LiveSync) the plugin
  checks that no old file came back, then removes the log. New command "Show file
  operation logs".

## 0.3.0

- "Cut image link" and "Copy image link" in the context menu of an image embedded in a
  note being edited: puts the link text (`![[photo.jpg]]`) on the clipboard, and a cut
  removes it from the note. The image file is not touched. Desktop only; can be turned
  off in the settings.

## 0.2.1

- The case commands put the cursor at `tp.file.cursor()` in the new note. Before, the
  note's title was left in rename mode (Templater's prompt for a name, which the dialog
  has already asked for) unless Templater's "skip the rename prompt" setting was on.
- The name dialog closes before the note is created.

## 0.2.0

- New commands "Add new case" and "Add new simple case": ask for a name and create the
  note in a set folder from a template, through Templater (its code runs and the cursor
  jumps to `tp.file.cursor()`). The folder and both templates are set in the settings.

## 0.1.0

- First version: image sizes in the file explorer (highlighted above a threshold), in
  the status bar for the image embed at the cursor or the open image (with pixel
  dimensions; click to show the file in the system file manager), and as a tooltip on
  embedded images.
- The plugin version is shown at the bottom of its settings.
