/* Exercise the real client source's pure logic by evaluating the module text
   with an appended return, so nothing is re-implemented for the test. */
const fs = require('node:fs')
const source = fs.readFileSync('D:/workspace/Modification/editable-files/client.js', 'utf8')
const fakeWindow = { __ModuleLoader__: { load() {} } }
const exportTail = `
;return {
  parseAddress,
  encodeForWrite,
  readForEditing,
  setRemote(value) { REMOTE = value },
  TaggedError,
};`
const internals = new Function('window', source + exportTail)(fakeWindow)

let failures = 0
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`)
  } else {
    console.log(`ok   ${label} -> ${JSON.stringify(actual)}`)
  }
}

check('parse relative', internals.parseAddress('dsh-resource://file/session/abc/tmp/a.txt'),
  { sessionId: 'abc', path: 'tmp/a.txt' })
check('parse absolute-inside', internals.parseAddress('dsh-resource://file/session/s//etc/hosts'),
  { sessionId: 's', path: '/etc/hosts' })
check('parse windows drive', internals.parseAddress('dsh-resource://file/session/s/C:/x/y.txt'),
  { sessionId: 's', path: 'C:/x/y.txt' })
check('parse encoded', internals.parseAddress('dsh-resource://file/session/abc/a%20b/c%23d.md'),
  { sessionId: 'abc', path: 'a b/c#d.md' })
check('parse absolute-scope rejected', internals.parseAddress('dsh-resource://file/absolute/x/y'), undefined)
check('parse non-address rejected', internals.parseAddress('https://x/y'), undefined)
check('parse root-only rejected', internals.parseAddress('dsh-resource://file/session/abc'), undefined)

check('encode lf', internals.encodeForWrite('a\nb\n', '\n', false), 'a\nb\n')
check('encode crlf', internals.encodeForWrite('a\nb\n', '\r\n', false), 'a\r\nb\r\n')
check('encode bom', internals.encodeForWrite('a', '\n', true), '\uFEFFa')

async function decodeCase() {
  const withBomCrlf = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from('line1\r\nline2\r\n', 'utf8'),
  ])
  internals.setRemote({
    workspaceFiles: {
      async readBytes() {
        return { ok: true, value: { data: new Uint8Array(withBomCrlf), version: 'v1' } }
      },
    },
  })
  const loaded = await internals.readForEditing({ sessionId: 's', path: 'a.txt' }, new AbortController().signal)
  check('decode text', loaded.text, 'line1\nline2\n')
  check('decode eol', loaded.eol, '\r\n')
  check('decode bom', loaded.bom, true)
  check('decode version', loaded.version, 'v1')
  check('round trip', internals.encodeForWrite(loaded.text, loaded.eol, loaded.bom), '\uFEFFline1\r\nline2\r\n')

  internals.setRemote({
    workspaceFiles: {
      async readBytes() {
        return { ok: true, value: { data: new Uint8Array([0x61, 0x00, 0x62]), version: 'v2' } }
      },
    },
  })
  try {
    await internals.readForEditing({ sessionId: 's', path: 'b.bin' }, new AbortController().signal)
    check('binary rejected', 'no-throw', 'throw')
  } catch (error) {
    check('binary rejected', error.key, 'notText')
  }

  internals.setRemote({
    workspaceFiles: {
      async readBytes() {
        return { ok: false, error: { code: 'workspace-file/too-large', message: 'too big' } }
      },
    },
  })
  try {
    await internals.readForEditing({ sessionId: 's', path: 'c.txt' }, new AbortController().signal)
    check('oversized rejected', 'no-throw', 'throw')
  } catch (error) {
    check('oversized rejected', error.key, 'tooLarge')
  }

  internals.setRemote({})
  try {
    await internals.readForEditing({ sessionId: 's', path: 'd.txt' }, new AbortController().signal)
    check('missing remote rejected', 'no-throw', 'throw')
  } catch (error) {
    check('missing remote rejected', error.key, 'unavailable')
  }
}

decodeCase().then(() => {
  console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`)
  process.exit(failures === 0 ? 0 : 1)
}).catch((error) => {
  console.error('HARNESS ERROR', error)
  process.exit(2)
})
