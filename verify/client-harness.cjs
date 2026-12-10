/* Offline harness: load the client half with a fake module loader and a fake
   plugin context, then assert the registrations it performs. */
const path = require('node:path')

const MODULE = path.resolve('D:/workspace/Modification/editable-files/client.js')
let spec = null
global.window = { __ModuleLoader__: { load(value) { spec = value } } }
require(MODULE)

if (spec === null) throw new Error('client.js did not call __ModuleLoader__.load')
console.log('module id:', spec.id)
console.log('module inject:', JSON.stringify(spec.factory.length))

const ReactStub = {
  createElement() { return { type: 'stub' } },
  useMemo() {}, useState() {}, useRef() {}, useEffect() {}, useCallback() {},
}
const mod = spec.factory((id) => {
  if (id !== 'react') throw new Error('unexpected require: ' + id)
  return ReactStub
})
console.log('plugin inject:', JSON.stringify(mod.inject))

const calls = { locale: [], previews: [], slotInject: [], slotRegister: [], effects: [] }
const ctx = {
  remote: { workspaceFiles: { readBytes() {} } },
  effect(factory, label) {
    calls.effects.push(label)
    const disposer = factory()
    if (typeof disposer !== 'function') throw new Error('effect factory returned no disposer: ' + label)
    return disposer
  },
  locale: {
    register(ns, dicts) { calls.locale.push({ ns, locales: Object.keys(dicts) }); return () => {} },
    bind(ns) { return (key) => `${ns}:${key}` },
  },
  documentPreviews: {
    register(definition) {
      const bad = definition.binaryExtensions ?? []
      if (bad.length > 0) throw new Error('stray binary extensions')
      calls.previews.push(definition)
      return () => {}
    },
  },
  slots: {
    inject(key, callback) { calls.slotInject.push(key); return callback() },
    register(registration, component) {
      calls.slotRegister.push({ name: registration.name, key: registration.key, locale: registration.locale })
      if (typeof component !== 'function') throw new Error('body is not a component')
      return () => {}
    },
  },
}

mod.apply(ctx)

const definition = calls.previews[0]
console.log('locale:', JSON.stringify(calls.locale))
console.log('preview:', JSON.stringify({
  id: definition.id,
  priority: definition.priority,
  loading: definition.loading,
  wrap: definition.wrap,
  extensions: definition.extensions.length,
  title: definition.title(),
  hasSourceLines: definition.sourceLines !== undefined,
}))
console.log('slotInject:', JSON.stringify(calls.slotInject))
console.log('slotRegister:', JSON.stringify(calls.slotRegister))
console.log('effects:', JSON.stringify(calls.effects))

if (calls.previews.length !== 1) throw new Error('expected one preview registration')
if (calls.slotRegister[0].key !== definition.id) throw new Error('body key must equal the implementation id')
if (calls.slotRegister[0].name !== 'sidebar.right.tab.document') throw new Error('wrong slot')
if (definition.loading !== 'renderer') throw new Error('expected renderer-owned loading')
if (definition.priority !== 'builtin') throw new Error('expected the dropdown-only band')
console.log('OK: registrations match the documentpreviews contract')
