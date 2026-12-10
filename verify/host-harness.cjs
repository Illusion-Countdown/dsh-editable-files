/* Exercise the real Host half against a fake Cordis context: admission, method
   and content-type gates, workspace fencing, intent construction, error mapping. */
const path = require('node:path')
const { Readable } = require('node:stream')

const ROOT = 'D:/workspace/Modification'
let currentVersion = 'v1'
const writes = []

const fakeFs = {
  async resolve(targetPath, opts) {
    const base = path.posix.normalize(String(targetPath).replace(/\\/g, '/'))
    if (/^[A-Za-z]:\//.test(base) || base.startsWith('//')) return { key: base }
    const cwd = String(opts?.cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
    return { key: path.posix.normalize(`${cwd}/${base}`) }
  },
  contains(parent, child) {
    return child.key === parent.key || child.key.startsWith(`${parent.key}/`)
  },
  async writeText(target, text, intent, signal, policy) {
    if (intent?.kind === 'replaceIfVersion' && intent.version !== currentVersion) {
      throw Object.assign(new Error('file changed since it was read'), { code: 'FS_STALE_VERSION' })
    }
    currentVersion = 'v2'
    writes.push({ target: target.key, text, intent, policy })
    return { operation: 'update', version: 'v2', before: null, after: text }
  },
}

let registered = null
const ctx = {
  effect(factory) { return factory() },
  get() { return undefined },
  webServer: {
    register(route) { registered = route; return () => { registered = null } },
  },
  connection: {
    admit(req) { return req.headers['x-test-auth'] === 'yes' ? { peer: { id: 'p' } } : { rejection: 401 } },
  },
  sessions: {
    get(id) { return id === 'known' ? { header: { cwd: ROOT } } : undefined },
  },
  sandboxPolicy: { workspaceRoot: ROOT },
  fs: fakeFs,
}

function makeRequest(method, headers, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  stream.method = method
  stream.headers = headers
  return stream
}

function makeResponse() {
  const answer = { status: undefined, headers: undefined, body: '' }
  return {
    answer,
    headersSent: false,
    writeHead(status, headers) { answer.status = status; answer.headers = headers; this.headersSent = true },
    end(chunk) { if (chunk !== undefined) answer.body += String(chunk) },
    end_() {},
  }
}

function call(method, headers, body) {
  return new Promise((resolve) => {
    const req = makeRequest(method, headers, body)
    const res = makeResponse()
    const originalEnd = res.end
    res.end = function end(chunk) {
      originalEnd.call(this, chunk)
      resolve({ status: res.answer.status, json: parse(res.answer.body), headers: res.answer.headers })
    }
    registered.handler(req, res)
  })
}

function parse(text) {
  try { return JSON.parse(text) } catch { return text }
}

const JSON_HEADERS = { 'content-type': 'application/json', 'x-test-auth': 'yes' }

let failures = 0
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) { failures += 1; console.log(`FAIL ${label}: got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`) }
  else console.log(`ok   ${label} -> ${JSON.stringify(actual)}`)
}

async function main() {
  const host = await import('file:///D:/workspace/Modification/editable-files/index.js')
  console.log('host inject:', JSON.stringify(host.inject))
  host.apply(ctx)
  if (registered === null) throw new Error('no route registered')
  check('route kind', registered.kind, 'prefix')
  check('route path', registered.path, '/dsh-file-edit')

  const unauth = await call('POST', { 'content-type': 'application/json' }, '{}')
  check('unauthenticated', [unauth.status, unauth.json.code], [401, 'unauthorized'])

  const getCall = await call('GET', JSON_HEADERS)
  check('wrong method', [getCall.status, getCall.json.code, getCall.headers.allow], [405, 'method-not-allowed', 'POST'])

  const wrongType = await call('POST', { 'content-type': 'text/plain', 'x-test-auth': 'yes' }, 'hello')
  check('wrong content type', [wrongType.status, wrongType.json.code], [415, 'unsupported-media-type'])

  const badJson = await call('POST', JSON_HEADERS, '{not json')
  check('invalid json', [badJson.status, badJson.json.code], [400, 'bad-request'])

  const missing = await call('POST', JSON_HEADERS, JSON.stringify({ sessionId: 'nope', path: 'a.txt', text: 'x' }))
  check('unknown session', [missing.status, missing.json.code], [404, 'workspace-unknown'])

  const escaped = await call('POST', JSON_HEADERS, JSON.stringify({ sessionId: 'known', path: '../../outside.txt', text: 'x' }))
  check('outside workspace', [escaped.status, escaped.json.code], [403, 'outside-workspace'])

  const ok = await call('POST', JSON_HEADERS, JSON.stringify({
    sessionId: 'known', path: 'editable-files/notes.md', text: 'hi', expectedVersion: 'v1',
  }))
  check('guarded save', [ok.status, ok.json.ok, ok.json.version], [200, true, 'v2'])
  check('write target', writes[0].target, `${ROOT}/editable-files/notes.md`)
  check('write intent', writes[0].intent, { kind: 'replaceIfVersion', version: 'v1' })
  check('write policy', writes[0].policy, { mode: 'workspace-write', workspaceRoot: ROOT })

  currentVersion = 'v9'
  const stale = await call('POST', JSON_HEADERS, JSON.stringify({
    sessionId: 'known', path: 'editable-files/notes.md', text: 'x', expectedVersion: 'v2',
  }))
  check('stale guard', [stale.status, stale.json.code], [409, 'FS_STALE_VERSION'])

  const forced = await call('POST', JSON_HEADERS, JSON.stringify({
    sessionId: 'known', path: 'editable-files/notes.md', text: 'y', expectedVersion: 'v2', force: true,
  }))
  check('forced save', [forced.status, forced.json.ok], [200, true])
  check('forced intent omitted', writes[1].intent, undefined)

  console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => { console.error('HARNESS ERROR', error); process.exit(2) })
