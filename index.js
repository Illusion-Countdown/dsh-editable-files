/**
 * Host half: the write bridge the Sidebar preview has never had.
 *
 * The shipped workspace-files service is read-only by design, so this plugin
 * adds the one missing verb — save a text file — as a route on the same HTTP
 * server that serves the GUI. The route reuses Connection's browser-session
 * admission (exactly what /api uses), and every write goes through `ctx.fs`
 * under an explicit `workspace-write` policy rooted at the addressed Session's
 * workspace, so the fence and the freshness guard are the Harness's own.
 */

/** Route prefix claimed on the application HTTP server. */
const ROUTE_PREFIX = '/dsh-file-edit'

/** Largest accepted JSON body: one text buffer plus a little envelope. */
const MAX_BODY_BYTES = 48 * 1024 * 1024

/** Services this plugin cannot work without. */
export const inject = ['webServer', 'connection', 'sessions', 'fs']

/**
 * Write one text file for an authenticated browser caller.
 * @param ctx - plugin context carrying the web server, Connection, Sessions, and fs.
 * @param req - incoming HTTP request.
 * @param res - response owning the JSON answer.
 * @returns nothing; the response is settled here.
 */
export function apply(ctx) {
  const route = {
    kind: 'prefix',
    path: ROUTE_PREFIX,
    handler: (req, res) => {
      void handle(ctx, req, res).catch((error) => {
        reply(res, 500, { ok: false, code: 'internal', message: messageOf(error) })
      })
    },
  }
  ctx.effect(() => ctx.webServer.register(route), 'editable-files: write route')
}

/**
 * Admit, parse, fence, and write; every failure is a JSON answer, never a throw.
 * @param ctx - plugin context.
 * @param req - incoming HTTP request.
 * @param res - response owning the JSON answer.
 */
async function handle(ctx, req, res) {
  // Same admission the API transport uses: Host/Origin fence, then the signed
  // browser-session cookie. A caller without it writes nothing.
  const admission = ctx.connection.admit(req)
  if ('rejection' in admission) {
    reply(res, admission.rejection, { ok: false, code: 'unauthorized' })
    return
  }
  if (req.method !== 'POST') {
    reply(res, 405, { ok: false, code: 'method-not-allowed' }, { allow: 'POST' })
    return
  }
  // A JSON content type is not a simple request, so a cross-site form cannot
  // reach this route without a preflight this handler never approves.
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    reply(res, 415, { ok: false, code: 'unsupported-media-type' })
    return
  }

  let body
  try {
    body = JSON.parse((await readBody(req, MAX_BODY_BYTES)).toString('utf8'))
  } catch (error) {
    reply(res, 400, { ok: false, code: 'bad-request', message: messageOf(error) })
    return
  }
  if (body === null || typeof body !== 'object') {
    reply(res, 400, { ok: false, code: 'bad-request', message: 'expected a JSON object' })
    return
  }
  const sessionId = nonEmpty(body.sessionId)
  const path = nonEmpty(body.path)
  if (sessionId === undefined || path === undefined || typeof body.text !== 'string') {
    reply(res, 400, { ok: false, code: 'bad-request', message: 'sessionId, path, and text are required' })
    return
  }
  const expectedVersion = nonEmpty(body.expectedVersion)
  const force = body.force === true
  const policy = { mode: 'workspace-write', workspaceRoot: '' }

  try {
    const workspaceRoot = await workspaceRootOf(ctx, sessionId)
    if (workspaceRoot === undefined) {
      reply(res, 404, { ok: false, code: 'workspace-unknown', message: `no workspace for session ${sessionId}` })
      return
    }
    policy.workspaceRoot = workspaceRoot
    const rootTarget = await ctx.fs.resolve(workspaceRoot)
    const target = await ctx.fs.resolve(path, { cwd: workspaceRoot })
    if (!ctx.fs.contains(rootTarget, target)) {
      reply(res, 403, {
        ok: false,
        code: 'outside-workspace',
        message: `only files inside the session workspace (${workspaceRoot}) can be saved`,
      })
      return
    }
    const intent = force || expectedVersion === undefined
      ? undefined
      : { kind: 'replaceIfVersion', version: expectedVersion }
    const outcome = await ctx.fs.writeText(target, body.text, intent, undefined, policy)
    reply(res, 200, {
      ok: true,
      operation: outcome.operation,
      version: String(outcome.version),
      bytes: Buffer.byteLength(body.text, 'utf8'),
    })
  } catch (error) {
    const code = nonEmpty(error?.code) ?? 'write-failed'
    const stale = code === 'FS_STALE_VERSION'
    reply(res, stale ? 409 : 400, { ok: false, code, message: messageOf(error) })
  }
}

/**
 * Resolve one Session's workspace root without activating its Agent.
 * @param ctx - plugin context carrying Sessions and optional persistence.
 * @param sessionId - the Session identity carried by the request.
 * @returns the workspace root, or undefined when the Session is unknown.
 */
async function workspaceRootOf(ctx, sessionId) {
  const live = ctx.sessions.get(sessionId)
  const header = live?.header ?? await ctx.get('sessionPersistence')?.stat?.(sessionId)
  const cwd = header?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/**
 * Read a bounded request body.
 * @param req - incoming request.
 * @param maxBytes - inclusive byte cap.
 * @returns the complete body.
 */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error(`the edit exceeds ${String(maxBytes)} bytes`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { resolve(Buffer.concat(chunks)) })
    req.on('error', reject)
  })
}

/**
 * Answer one request as JSON.
 * @param res - response to settle.
 * @param status - HTTP status.
 * @param payload - JSON payload.
 * @param extraHeaders - route-specific headers.
 */
function reply(res, status, payload, extraHeaders) {
  if (res.headersSent) {
    res.end()
    return
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  })
  res.end(JSON.stringify(payload))
}

/** @param value - candidate wire value. @returns the trimmed string, or undefined. */
function nonEmpty(value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** @param error - thrown value. @returns its message. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
