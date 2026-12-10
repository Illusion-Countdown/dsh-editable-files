# Editable files

Edits workspace text files from the right Sidebar, in the same column as the conversation.

## Why this plugin exists

DeepSeek Harness's right Sidebar preview is read-only by design: the workspace file service exposes
`read`, `readBytes`, `stat`, `list`, `search`, and `changes`, and no mutation operation at all. The
preview plugin states the same limit ("Preview, not editing"). This bundle supplies the one missing
piece — a way for the page to save a text file — without changing any shipped code.

## How it works

- **Host half** (`index.js`) registers `POST /dsh-file-edit/write` on the same HTTP server that
  serves the GUI. The route runs Connection's browser-session admission (the check `/api` itself
  uses), so a caller without an authenticated DSH browser session writes nothing. Writes go through
  `ctx.fs.writeText` with an explicit `workspace-write` policy rooted at the addressed Session's
  workspace, so a path outside that workspace is refused, and the freshness guard is the Harness's
  own `replaceIfVersion` version space — the same token the preview reads.
- **Browser half** (`client.js`) registers one `documentPreviews` implementation named **Edit** for
  text and source suffixes. It appears in the document toolbar's renderer dropdown next to
  Markdown, Code, plain text, and the rest; the preview stays the default. The body reads the
  complete file through the standard read-only Remote, decodes UTF-8 (a BOM and CRLF/lone-CR spelling
  are preserved on save), and offers Save, Revert, and `Ctrl+S`.

## Usage

1. Open a file from the right Sidebar's **Files** page.
2. Pick **Edit** in the renderer dropdown at the top of the file tab.
3. Change the text, then press **Save** or `Ctrl+S`.

If the file changed on disk after you opened it, the save is refused instead of overwriting: reload
the disk version, or choose to overwrite anyway.

## Limits

- Text only. Images, PDF, Office documents, and spreadsheets keep their read-only previewers.
- Saving is confined to the current Session's workspace directory.
- The whole file is edited at once; there is no partial-patch mode and no syntax highlighting.
- New files are not created from this editor.
- Closing the tab or switching Sessions does not prompt about unsaved edits. Save first.
- Toggling the toolbar's wrap control remounts the text area, so the caret returns to the start.
- The write route exists while the plugin is enabled; disabling it removes the route and restores
  the read-only Sidebar.
