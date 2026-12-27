# Foundry · reactive UI milestone

IRON 0.8 ships a working reusable browser UI adapter, a pure typed state/reducer
contract that also runs in Node and the loopback JSON service, and a standalone
HTML builder. The UI example is a build queue with add/complete/rename/reset
actions, reactive completion and task list, and a score calculated by a real
IRON-generated WebAssembly kernel. No project dependencies or server are
required to open the generated HTML. The framework controls DOM rendering;
developers write the state and transitions in IRON.

## Get started

Open `apps/web/IRON-Queue.html` locally in any modern browser with WASM support.
Click **Complete next**, add a task, then rename the project. Expand
**Edit IRON logic · transactional hot swap**, change the reducer's
`completed + 1` to `completed + 2`, apply it, and complete again. The current
state is retained and new actions use the new source. A syntax error, state
schema change, effect import, invalid output or inconsistent WASM result
withholds the attempted update. **Rollback code** restores the previous source
without discarding the current state.

Build your own offline page (new output path; refuses overwrites):

~~~sh
iron ui build apps/web/queue.iron apps/web/queue.ui.json -o my-queue.html
# direct equivalent without installing:
node src/ui-build.js apps/web/queue.iron apps/web/queue.ui.json -o my-queue.html
~~~

## Typed UI contract

Declare each state field as an IRON input. Reserve `action: Text` and
`payload: Text` for events. For now the accepted field and view types are
`Int`, `Text`, `Bool`, `[Int]`, `[Text]`, `[Bool]`; integer
state fields may have existing IRON refinements. State declaration order is
the reducer ABI.

A program emits the next state once in field order, then emits view values in
the manifest order. The JSON manifest describes labelled view slots and
labelled event actions (no payload or a text payload). The framework draws
the controls and views; the `render` event must leave existing state unchanged.
The initialization run evaluates IRON defaults and validates its returned state.
Each dispatch validates the payload, IRON status, number of emits, output state
types, bounds, and view types before publishing the next immutable snapshot.
Subscribers receive one committed snapshot after validation. The DOM adapter
replaces the view fragment and writes all dynamic values as text rather than
markup or script. Observer failures do not undo an already committed model
transaction. This is synchronous local state management, not a distributed
transaction protocol.

Hot swaps compile then dry-run the candidate on a `render` event with the
current state, without committing a candidate that mutates that state.
The candidate must have the same ordered typed state schema (including
refinements) and optional projection kernel source. A valid swap atomically
publishes the new source and render output. Future event-specific behavior
is still subject to runtime validation; a rejected event does not change
the active model snapshot. Rollback restores the immediately preceding code
while preserving the current state and also requires a successful render.
This is not a proof that arbitrary future actions or schema migrations work.

## WASM and service reuse

The queue declares a bounded IRON `kernel score` and an independent checked
integer `scoreReference` for the same math. The manifest selects the
`completed` state field and `score` view. The builder extracts the exact kernel
source and calls the existing IRON WASM backend. The current bundle includes
a 72-byte real module. The Node runtime regenerates and compares the exact
bytes; the generated browser bundle instantiates those bytes with no imports,
checks its single function export, and compares its result with the IRON
view at every transaction. A kernel change requires a fresh build. The
UI reducer is still interpreted, not compiled entirely to WASM. Browser bundle
bytes are trusted build material, not an arbitrary-code execution sandbox.

The same strict-mode `apps/web/queue.iron` source is tested unchanged against
the Foundry JSON loopback service and IRON UI adapter. The test POSTs typed
state + event to the real loopback listener, verifies output exactly matches
the Node/browser-compatible UI adapter, and checks a bad state is rejected.
This endpoint demonstrates shared business logic. It does not make client
state authoritative, remotely hot-swap the service, authenticate users,
or synchronize backend and local state. An application must add those policies.

~~~js
const fs = require('node:fs');
const UI = require('./src/ui-runtime');
const source = fs.readFileSync('apps/web/queue.iron','utf8');
const manifest = require('./apps/web/queue.ui.json');
const projection = UI.createProjection(source,manifest);
const app = UI.createApp({source,manifest,projection});
console.log(app.dispatch('complete').view);
~~~

The optional WASM projection can be omitted entirely for apps that do not
need a bounded arithmetic kernel.

## Verification and scope

- `node --test test/ui-foundry.test.js`: 8 tests, including true WASM,
  malformed state and output rejection, strict shared-source loopback service
  parity, hot swap / rollback / event failure behavior, XSS strings rendered
  inert in an isolated generated-browser-script DOM contract harness,
  and no-overwrite output build.
- Real independent Chrome for Testing 151.0.7922.34 headless test
  (`apps/web/browser-smoke.js`) opened the generated `file://` page and exercised
  controls, real WASM, code updates/rejection/rollback, hostile payloads,
  and 1280/390px layout widths; zero external requests and page errors.
  Raw result in `evidence/foundry/ui-browser-smoke.json`.
  Browser/test driver are optional development dependencies; they are not
  required to run the generated local page. The installed environment's
  Chromium wrapper was broken, so the official matching headless-shell
  archive was downloaded into a temporary directory for this test (SHA256
  3cfc2bd00d1bafcf8a68dc74c9c92bb7150ddc8d26ade948a776316e1cec4f14).
- The generated page uses a hashed Content Security Policy for inline code
  and CSS, `connect-src 'none'`, no remote assets, and the minimal
  `wasm-unsafe-eval` directive for WASM. Dynamic text is assigned to
  `textContent`; it is never used as HTML, event attributes or URLs.
- The 390px test verifies responsive browser layout, **not** a native
  iOS/Android build or actual device test. There is no native SwiftUI/Android
  view adapter, app lifecycle, native accessibility audit, OS integration,
  cross-device state sync, production authentication, general CSS/layout
  DSL, or arbitrary untrusted UI code isolation. Existing target executable
  support is separate from native UI support. Native adapters can consume
  the same typed-state/view/event ABI, but must implement platform-native
  state lifecycles and accessibility and be tested on actual supported devices.
- A generated browser page retains the browser compiler's host fallback
  for unsupported self-hosted passes. IRON language, source, execution,
  list and text budgets remain enforced. No unlimited source or memory claim.
