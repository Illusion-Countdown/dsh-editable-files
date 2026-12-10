/**
 * Browser half: an editable document implementation for the right Sidebar.
 *
 * The shipped preview exposes two extension points this uses verbatim: the
 * `documentPreviews` registry (metadata plus a body keyed by the same id) and
 * the `text` tab that renders every registered implementation. Nothing here
 * reaches into another plugin's DOM or store; the file is read through the
 * standard read-only Remote and written through this plugin's own Host route.
 */

/** Implementation identity, also the key of its document body. */
const ID = '@local/editable-files/editor'

/** Copy namespace. */
const NS = 'localEditableFiles'

/** Host write route registered by this bundle's Host half. */
const WRITE_PATH = '/dsh-file-edit/write'

/** Suffixes offered to the editor. The dropdown still lists every other renderer. */
const EXTENSIONS = [
  'txt', 'text', 'log', 'md', 'markdown', 'mdx', 'rst', 'adoc',
  'json', 'jsonc', 'json5', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env',
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts',
  'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'lua', 'pl', 'r', 'swift', 'scala', 'dart',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'sql',
  'css', 'scss', 'sass', 'less', 'html', 'htm', 'xhtml', 'xml', 'xsl', 'xsd', 'svg', 'vue', 'svelte',
  'csv', 'tsv', 'diff', 'patch', 'gitignore', 'gitattributes', 'editorconfig', 'lock',
]

const EN = {
  title: 'Edit',
  save: 'Save',
  revert: 'Revert',
  saving: 'Saving…',
  saved: 'Saved',
  loading: 'Loading…',
  unsaved: 'Unsaved changes',
  conflict: 'This file changed on disk. Reload it, or overwrite it with your version.',
  reloadDisk: 'Reload from disk',
  overwrite: 'Overwrite anyway',
  retry: 'Retry',
  readFailed: 'Reading the file failed',
  notText: 'This file is not UTF-8 text, so it cannot be edited here.',
  tooLarge: 'This file is too large to edit here.',
  changedOnDisk: 'This file changed on disk. Your edits are kept.',
  reload: 'Reload',
  unavailable: 'Workspace file access is unavailable in this window.',
  hint: 'Ctrl+S saves',
}

const ZH = {
  title: '编辑',
  save: '保存',
  revert: '还原',
  saving: '保存中…',
  saved: '已保存',
  loading: '读取中…',
  unsaved: '未保存',
  conflict: '磁盘上的文件已被修改：可以重新读取磁盘版本，或用当前内容覆盖它。',
  reloadDisk: '重新读取磁盘',
  overwrite: '仍然覆盖',
  retry: '重试',
  readFailed: '读取文件失败',
  notText: '这不是 UTF-8 文本文件，无法在此编辑。',
  tooLarge: '文件太大，无法在此编辑。',
  changedOnDisk: '磁盘上的文件发生了变化，你的修改已保留。',
  reload: '重新读取',
  unavailable: '当前窗口无法访问工作区文件。',
  hint: 'Ctrl+S 保存',
}

/** Locale dictionaries; languages without a translation read the English copy. */
const DICTS = { en: EN, zh: ZH, ja: EN, es: EN, fr: EN, de: EN, ru: EN, pt: EN }

/** Client Remote captured at activation; the body is a plain component and holds no context. */
let REMOTE = null

/** React comes from the browser module table; the factory assigns it before any body renders. */
let React = null

/**
 * Split a `dsh-resource://file/…` address into the Session and the Host path.
 * @param address - tab content identity.
 * @returns the file parts, or undefined for an address this body cannot read.
 */
function parseAddress(address) {
  const prefix = 'dsh-resource://file/'
  if (typeof address !== 'string' || !address.startsWith(prefix)) return undefined
  try {
    const cut = address.search(/[?#]/)
    const [scope, ...rest] = address.slice(prefix.length, cut === -1 ? undefined : cut).split('/')
    if (scope !== 'session') return undefined
    const [id, ...segments] = rest
    if (id === undefined || id === '' || segments.length === 0) return undefined
    return { sessionId: decodeURIComponent(id), path: segments.map(decodeURIComponent).join('/') }
  } catch {
    return undefined
  }
}

/**
 * Where the browser reaches this Host's write route.
 * @returns the absolute URL, or the bare path when the page has no usable origin.
 */
function writeUrl() {
  const origin = typeof location === 'object' && typeof location.origin === 'string' && location.origin !== 'null'
    ? location.origin
    : ''
  return `${origin}${WRITE_PATH}`
}

/**
 * Read a complete file and decode it for editing.
 * @param file - Session and Host path.
 * @param signal - cancels the read.
 * @returns the decoded buffer, its version, and its stored spelling.
 */
async function readForEditing(file, signal) {
  const remote = REMOTE
  if (remote === undefined || remote === null || typeof remote.workspaceFiles?.readBytes !== 'function') {
    throw new TaggedError('unavailable', EN.unavailable)
  }
  const result = await remote.workspaceFiles.readBytes(file.sessionId, file.path, {}, signal)
  if (result?.ok !== true) {
    const code = String(result?.error?.code ?? '')
    const message = String(result?.error?.message ?? '')
    if (code === 'workspace-file/too-large') throw new TaggedError('tooLarge', message || EN.tooLarge)
    if (code === 'workspace-file/not-text') throw new TaggedError('notText', message || EN.notText)
    throw new TaggedError('readFailed', message || EN.readFailed)
  }
  const value = result.value
  const bytes = value.data
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const body = bom ? bytes.subarray(3) : bytes
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === 0) throw new TaggedError('notText', EN.notText)
  }
  let decoded
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    throw new TaggedError('notText', EN.notText)
  }
  const crlf = decoded.includes('\r\n')
  return {
    text: crlf ? decoded.replace(/\r\n/g, '\n') : decoded.replace(/\r/g, '\n'),
    eol: crlf ? '\r\n' : '\n',
    bom,
    version: typeof value.version === 'string' ? value.version : undefined,
  }
}

/**
 * Re-spell an editing buffer the way the file stored it.
 * @param text - LF-normalized buffer.
 * @param eol - stored line ending.
 * @param bom - whether the file opened with a UTF-8 BOM.
 * @returns the text to write.
 */
function encodeForWrite(text, eol, bom) {
  const body = eol === '\n' ? text : text.replace(/\n/g, eol)
  return bom ? `\uFEFF${body}` : body
}

/**
 * Ask the Host to write one file.
 * @param request - Session, path, text, and the version the buffer was read at.
 * @returns the status and the parsed answer.
 */
async function requestWrite(request) {
  const response = await fetch(writeUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  let answer = null
  try {
    answer = await response.json()
  } catch {
    answer = null
  }
  return { status: response.status, answer }
}

/** One failure carrying a copy key. */
class TaggedError extends Error {
  /**
   * @param key - copy key naming the failure.
   * @param message - optional Host message.
   */
  constructor(key, message) {
    super(message)
    this.key = key
  }
}

/** @param error - thrown value. @returns its message. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The editable body, registered under this implementation's id.
 * @param props - document body props supplied by the preview owner.
 * @returns the editor, or a status line.
 */
function EditorBody(props) {
  const { resourceAddress, content, wrap, useResource } = props
  const t = typeof props.t === 'function' ? props.t : (key) => EN[key] ?? key
  const file = React.useMemo(() => parseAddress(resourceAddress), [resourceAddress])
  const meta = typeof useResource === 'function' ? useResource('file')(resourceAddress) : undefined
  const revision = content !== undefined && content.kind === 'renderer' ? content.revision : 0

  const [buffer, setBuffer] = React.useState(null)
  const [saved, setSaved] = React.useState('')
  const [version, setVersion] = React.useState(undefined)
  const [eol, setEol] = React.useState('\n')
  const [bom, setBom] = React.useState(false)
  const [busy, setBusy] = React.useState('loading')
  const [failure, setFailure] = React.useState(null)
  const [notice, setNotice] = React.useState(null)
  const [conflict, setConflict] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const dirty = buffer !== null && buffer !== saved
  const dirtyRef = React.useRef(false)
  const forceRef = React.useRef(false)
  const loadedRef = React.useRef(false)
  dirtyRef.current = dirty

  const addressKey = file === undefined ? '' : `${file.sessionId}\u0000${file.path}`
  // A renderer-owned load starts once the owner publishes its first revision,
  // which can be the same number as the pre-content default; this flag makes
  // that transition a dependency of its own.
  const contentReady = content !== undefined && content.kind === 'renderer' ? 1 : 0

  React.useEffect(() => {
    if (file === undefined || content === undefined || content.kind !== 'renderer') return undefined
    if (loadedRef.current && dirtyRef.current && forceRef.current !== true) {
      setPending(true)
      return undefined
    }
    forceRef.current = false
    const controller = new AbortController()
    let cancelled = false
    setBusy('loading')
    setFailure(null)
    setPending(false)
    setNotice(null)
    setConflict(false)
    readForEditing(file, controller.signal).then((loaded) => {
      if (cancelled) return
      loadedRef.current = true
      setBuffer(loaded.text)
      setSaved(loaded.text)
      setEol(loaded.eol)
      setBom(loaded.bom)
      setVersion(loaded.version)
      setBusy('idle')
      if (typeof loaded.version === 'string') content.loaded(loaded.version)
    }, (error) => {
      if (cancelled) return
      const key = error instanceof TaggedError ? error.key : 'readFailed'
      setFailure({ key, message: messageOf(error) })
      setBusy('idle')
      content.failed()
    })
    return () => {
      cancelled = true
      controller.abort()
    }
    // The revision is the owner's identity for one read generation.
  }, [addressKey, contentReady, revision]) // eslint-disable-line react-hooks/exhaustive-deps

  const reload = React.useCallback(() => {
    forceRef.current = true
    setNotice(null)
    setPending(false)
    if (content !== undefined && content.kind === 'renderer') content.reload()
  }, [content])

  const save = React.useCallback(async (force) => {
    if (buffer === null || file === undefined) return
    setBusy('saving')
    setConflict(false)
    setNotice(null)
    try {
      const payload = {
        sessionId: file.sessionId,
        path: file.path,
        text: encodeForWrite(buffer, eol, bom),
      }
      if (force !== true && typeof version === 'string') payload.expectedVersion = version
      if (force === true) payload.force = true
      const { status, answer } = await requestWrite(payload)
      if (status === 409) {
        setBusy('idle')
        setConflict(true)
        return
      }
      if (answer === null || answer.ok !== true) {
        setBusy('idle')
        setNotice({ kind: 'error', text: String(answer?.message ?? `${t('readFailed')} (${String(status)})`) })
        return
      }
      setSaved(buffer)
      setVersion(String(answer.version))
      setBusy('idle')
      setNotice({ kind: 'ok', text: t('saved') })
      if (content !== undefined && content.kind === 'renderer') content.loaded(String(answer.version))
    } catch (error) {
      setBusy('idle')
      setNotice({ kind: 'error', text: messageOf(error) })
    }
  }, [buffer, bom, content, eol, file, t, version])

  const onKeyDown = React.useCallback((event) => {
    if ((event.ctrlKey || event.metaKey) && (event.key === 's' || event.key === 'S')) {
      event.preventDefault()
      void save(false)
    }
  }, [save])

  const barStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    borderBottom: '1px solid var(--dsw-alias-border-l1)',
    flex: '0 0 auto',
    fontSize: 12,
  }
  const statusStyle = {
    color: dirty ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)',
    whiteSpace: 'nowrap',
  }
  const buttonStyle = (primary, disabled) => ({
    appearance: 'none',
    border: '1px solid var(--dsw-alias-border-l2)',
    background: primary ? 'var(--dsw-alias-brand-primary)' : 'transparent',
    color: primary ? '#fff' : 'var(--dsw-alias-label-primary)',
    borderRadius: 6,
    padding: '3px 10px',
    fontSize: 12,
    lineHeight: '18px',
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.5 : 1,
  })

  const status = busy === 'saving'
    ? t('saving')
    : busy === 'loading'
      ? t('loading')
      : dirty ? t('unsaved') : t('saved')

  const root = {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    width: '100%',
    overflow: 'hidden',
    background: 'var(--dsw-alias-bg-base)',
    color: 'var(--dsw-alias-label-primary)',
  }

  if (file === undefined) {
    return React.createElement('div', { style: { ...root, padding: 16, fontSize: 12 } }, t('readFailed'))
  }

  const actions = [
    React.createElement('span', { key: 'status', style: statusStyle }, status),
    React.createElement('span', { key: 'grow', style: { flex: 1 } }),
    conflict && React.createElement('button', {
      key: 'reload',
      type: 'button',
      style: buttonStyle(false, false),
      onClick: reload,
    }, t('reloadDisk')),
    conflict && React.createElement('button', {
      key: 'overwrite',
      type: 'button',
      style: buttonStyle(false, false),
      onClick: () => { void save(true) },
    }, t('overwrite')),
    React.createElement('button', {
      key: 'save',
      type: 'button',
      style: buttonStyle(true, buffer === null || !dirty || busy === 'saving'),
      disabled: buffer === null || !dirty || busy === 'saving',
      onClick: () => { void save(false) },
    }, t('save')),
    React.createElement('button', {
      key: 'revert',
      type: 'button',
      style: buttonStyle(false, !dirty),
      disabled: !dirty,
      onClick: () => { setBuffer(saved); setConflict(false); setNotice(null) },
    }, t('revert')),
  ]

  const noticeLine = notice !== null && React.createElement('div', {
    style: {
      padding: '4px 10px',
      fontSize: 11.5,
      flex: '0 0 auto',
      color: notice.kind === 'error'
        ? 'var(--dsw-alias-state-error-primary)'
        : 'var(--dsw-alias-state-success-primary)',
    },
  }, notice.text)

  const pendingLine = pending && React.createElement('div', {
    style: {
      padding: '4px 10px',
      fontSize: 11.5,
      flex: '0 0 auto',
      color: 'var(--dsw-alias-state-warn-primary)',
      borderBottom: '1px solid var(--dsw-alias-border-l1)',
    },
  }, `${t('changedOnDisk')} `, React.createElement('button', {
    type: 'button',
    style: buttonStyle(false, false),
    onClick: reload,
  }, t('reload')))

  const editor = failure !== null
    ? React.createElement('div', {
      style: {
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        padding: 16,
        fontSize: 12,
        color: 'var(--dsw-alias-label-secondary)',
      },
    },
    React.createElement('p', { style: { margin: '0 0 10px' } }, failure.message),
    React.createElement('button', {
      type: 'button',
      style: buttonStyle(false, false),
      onClick: reload,
    }, t('retry')))
    : busy === 'loading' || buffer === null
      ? React.createElement('div', {
        style: {
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          color: 'var(--dsw-alias-label-secondary)',
        },
      }, t('loading'))
      : React.createElement('textarea', {
        key: wrap ? 'wrap' : 'nowrap',
        value: buffer,
        wrap: wrap ? 'soft' : 'off',
        spellCheck: false,
        autoCapitalize: 'off',
        autoCorrect: 'off',
        onChange: (event) => { setBuffer(event.target.value) },
        onKeyDown,
        style: {
          flex: '1 1 auto',
          minHeight: 180,
          width: '100%',
          boxSizing: 'border-box',
          resize: 'none',
          border: 'none',
          outline: 'none',
          padding: '10px 12px',
          background: 'transparent',
          color: 'var(--dsw-alias-label-primary)',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New", monospace',
          fontSize: 12.5,
          lineHeight: 1.6,
          tabSize: 2,
        },
      })

  const hint = React.createElement('div', {
    style: {
      flex: '0 0 auto',
      padding: '3px 10px 5px',
      fontSize: 11,
      color: 'var(--dsw-alias-label-secondary)',
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      display: 'flex',
      gap: 8,
    },
  },
  React.createElement('span', { key: 'hint' }, t('hint')),
  meta?.value?.absolutePath !== undefined && React.createElement('span', {
    key: 'path',
    style: { marginLeft: 'auto', opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    title: meta.value.absolutePath,
  }, meta.value.absolutePath))

  return React.createElement('div', { style: root, onKeyDown },
    React.createElement('div', { style: barStyle }, actions),
    noticeLine,
    pendingLine,
    editor,
    busy === 'loading' ? null : hint,
  )
}

window.__ModuleLoader__.load({
  id: 'dsh-editable-files',
  factory(require) {
    React = require('react')
    return {
      inject: ['slots', 'locale', 'documentPreviews', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        REMOTE = ctx.remote
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'editable-files: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.documentPreviews.register({
          id: ID,
          extensions: EXTENSIONS,
          priority: 'builtin',
          title: () => t('title'),
          loading: 'renderer',
          wrap: true,
        }), 'editable-files: implementation')
        ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register(
          { name: 'sidebar.right.tab.document', key: ID, locale: NS },
          EditorBody,
        )), 'editable-files: body')
      },
    }
  },
})
