# dsh-editable-files

Edit workspace text files **inside DeepSeek Harness** — in the right Sidebar, next to the conversation.

![icon](icon.svg)

DeepSeek Harness's right Sidebar preview is read-only by design: the workspace file service exposes
`read`, `readBytes`, `stat`, `list`, `search`, and `changes`, with no mutation operation at all. This
plugin adds the missing verb. It registers an extra renderer called **Edit** in the file tab's
renderer dropdown, so a text file can be changed and saved without leaving the app or switching to an
external editor.

```
┌──────────┬──────────────────┬─────────────────────┐
│ Sessions │  Conversation    │  Files / file tab   │
│          │                  │  path   Markdown ▾  │
│          │                  │         └ Edit      │
│          │                  │  ┌───────────────┐  │
│          │                  │  │ editable text │  │
└──────────┴──────────────────┴─────────────────────┘
```

## Features

- **Same place as the preview.** The editor is a renderer implementation of the existing file tab, so
  it opens in the right column with the preview's own path header, reload, and open-in-app controls.
- **Opt-in.** The shipped Markdown / Code / plain-text viewers stay the default; pick **Edit** in the
  renderer dropdown when you want to change something, and switch back to read.
- **Faithful saving.** UTF-8 BOM and CRLF line endings are preserved, so saving a file you only read
  does not rewrite it.
- **Conflict guard.** Saving is refused if the file changed on disk since you loaded it; reload the
  disk version or overwrite deliberately. Writes are atomic and use the Harness's own version token.
- **Bounded authority.** Saving is confined to the current Session's workspace directory. The write
  route only answers an authenticated DSH browser session — the same admission `/api` uses — and a
  cross-site request cannot reach it.
- **No shipped code modified.** One bundle, two halves, removable at any time.

## Requirements

- DeepSeek Harness with the Web client (Desktop or `dsh web`), a version that ships the right Sidebar
  file preview (`@deepseek-ai/dsh-client-ui-sidebar-documentpreview`).
- `git` and `pnpm` on `PATH` for installation, as Plugin Manager requires.
- No build step: the package ships plain JavaScript.

## Install

Through the **Plugins** page (Recommended):

1. Open **Plugins → Add**.
2. Enter the spec `github:Illusion-Countdown/dsh-editable-files`.
3. Install, then enable the **Editable files** bundle.

Through an agent (the `plugin_manager` tool):

```text
plugin_manager install_bundle  target = github:Illusion-Countdown/dsh-editable-files
```

Pin a release for a reproducible install: `github:Illusion-Countdown/dsh-editable-files#v1.0.0`
(or any commit sha).

After installing, reload the page (or restart the app) if the **Edit** entry does not appear yet.

To uninstall, deselect the bundle in **Plugins** and remove it. Nothing else in the app changes.

## Usage

1. Open a file from the right Sidebar's **Files** page.
2. In the file tab's toolbar, open the renderer dropdown and pick **Edit**.
3. Change the text, then press **Save** or `Ctrl+S`. **Revert** restores the last loaded/saved content.

If the file changed on disk meanwhile, you get a warning line instead of a silent overwrite.

## How it works

| Half | Responsibility |
|---|---|
| Host (`index.js`) | Registers `POST /dsh-file-edit/write` on the application HTTP server. It admits the request through Connection's browser-session check, resolves the addressed Session's workspace root, refuses any path outside it, and writes through `ctx.fs.writeText` with an explicit `workspace-write` policy and a `replaceIfVersion` guard. |
| Browser (`client.js`) | Registers one `documentPreviews` implementation plus its body in the `sidebar.right.tab.document` slot. It reads the complete file through the standard read-only Remote, decodes UTF-8, and posts the buffer back on save. |

## Limits

Text only — images, PDF, Office documents, and spreadsheets keep their read-only previewers. The whole
file is edited at once (no partial-patch mode, no syntax highlighting), and new files cannot be created
here. Closing a tab or switching Sessions does not prompt about unsaved edits. Toggling the toolbar's
wrap control remounts the text area, so the caret returns to the start. Saving writes as the current OS
user, within the Session workspace only.

## Development

The plugin is a plain-JS bundle: `package.json` declares `dsh.bundle.patch` and `dsh.client`; the patch
inserts one row. No bundler runs.

Offline checks (no browser, no Host) live in [`verify/`](verify/README.md) and exercise the real source
files:

```sh
node verify/host-harness.cjs     # route gates, workspace fence, version guard
node verify/client-harness.cjs   # document renderer + slot registrations
node verify/logic.cjs            # address parsing, BOM/CRLF round-trip
```

## License

MIT — see [LICENSE](LICENSE).

---

## 中文说明

在 DeepSeek Harness **右侧边栏**里直接修改工作区文本文件，和对话并排显示。

- 右侧文件预览原本是只读的（宿主的文件服务根本没有写入方法），这个插件给文件标签页的渲染器下拉
  里增加一项 **「编辑」**；Markdown / 代码 / 纯文本仍是默认视图，需要改的时候才切过去。
- 保存保留 UTF-8 BOM 与 CRLF 换行；文件在磁盘上被别人改过时拒绝覆盖，可选择重新读取或强行覆盖。
- 只能保存到当前会话的工作目录内；写入接口要求 DSH 浏览器会话鉴权（和 `/api` 同一套）。
- 安装：**Plugins → Add**，填 `github:Illusion-Countdown/dsh-editable-files`，然后启用
  **Editable files**。装完若下拉里还没出现「编辑」，刷新页面或重启一次。
- 边界：仅文本文件；整文件编辑、无语法高亮；不能新建文件；关闭标签不会提示未保存。
