# Verification harnesses

Offline checks that run against the shipped source files with no browser and no Host:

- `host-harness.cjs` — imports `../index.js` with a fake Cordis context and drives the route through
  its gates: admission, method, content type, JSON validity, unknown Session, workspace fencing,
  guarded save, stale-version refusal, forced save.
- `client-harness.cjs` — loads `../client.js` through a fake module loader and a fake plugin context
  and asserts the `documentPreviews` / slot / locale registrations.
- `logic.cjs` — evaluates the real `../client.js` text and exercises address parsing, BOM and CRLF
  round-tripping, binary rejection, and the oversized/unavailable failure keys.

Run them with any Node 18+ runtime:

    node verify/host-harness.cjs
    node verify/client-harness.cjs
    node verify/logic.cjs
