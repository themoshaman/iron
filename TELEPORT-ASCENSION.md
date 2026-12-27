# Ascension: signed task continuation over HTTP/3

IRON 0.9 adds a **real resumable scalar bytecode VM**, independent from the
existing replay debugger. It lowers an ordinary effect-free IRON function
file through the trusted typed compiler, then executes an explicit program
counter, local slots, and operand/call stacks. At a requested instruction
boundary, the source process stops and signs the actual continuation. The
destination checks the signature, exact expected job, source and compiled
code identities, schema/version, and stack shapes, consumes the nonce, then
executes the **next instruction**, not the prefix. The source process exits
after issuing the checkpoint; no live native register or heap snapshot is
implied.

## Run a two-process transfer

This testable profile uses a dedicated one-response loopback HTTP/3 server
(OpenSSL 3.5 QUIC) and curl's HTTP/3-only mode. It never follows redirects,
uses a pinned TLS trust file and IPv4 loopback peer address, and never falls
back to TCP. The tiny fixture server is **not** a general-purpose public
HTTP/3 server. Both processes run on the same verified Linux machine; an
actual second physical machine is not claimed.

From the release folder, in an isolated scratch directory with no existing
outputs:

```sh
mkdir /tmp/iron-teleport-demo
cd /tmp/iron-teleport-demo
# Substitute the actual installed iron launcher/absolute source file.
printf '[8,true]' > args.json
iron teleport keygen sender-private.pem sender-public.pem
iron teleport request /path/to/examples/ascension/teleport.iron report args.json receiver > request.json
iron teleport pause /path/to/examples/ascension/teleport.iron request.json 50 sender-private.pem frame.json
mkdir ledger
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext subjectAltName=DNS:localhost,IP:127.0.0.1 \
  -keyout tls-private.pem -out tls-cert.pem
iron teleport serve frame.json tls-cert.pem tls-private.pem
# The dedicated server prints PORT. In a second terminal, before it times out:
iron teleport receive /path/to/examples/ascension/teleport.iron request.json sender-public.pem \
  https://localhost:PORT/ tls-cert.pem ledger
```

Alternatively, the destination can use `iron teleport resume SOURCE
REQUEST PUBLIC_KEY FRAME.json LEDGER_DIR` to receive the exact frame from a
separate trusted file transfer. A repeated receive/resume with the same
local ledger is rejected even when the frame's signature is still valid.

The request binds a receiver-generated random 32-byte challenge/nonce,
audience, entry function, original inputs, exact UTF-8 source SHA-256,
deterministic bytecode SHA-256, language version and continuation profile.
The frame binds the request, Ed25519 sender public-key fingerprint,
actual producer PID (diagnostic assertion), exact PC of each frame,
local slots, operand state, and executed prefix instruction count and
instruction identity hash. A signature covers canonical UTF-8 JSON with a
domain separator. Noncanonical JSON, duplicate-key ambiguity, wrong signer,
wrong challenge/audience/source/arguments/version, malformed stack types,
invalid PCs and broken caller continuations are rejected before the nonce
ledger is touched. Independent abstract bytecode analysis derives the exact
expected initialized-slot and operand-type shapes for each PC.

The destination creates a unique local nonce-claim file using exclusive
creation, fsyncs the claim (and Linux directory), and then executes. A trap
after a claim does not erase the claim. Concurrent consumers sharing that
same ledger can have only one winner. The resulting receipt gives the
actual first and last executed suffix instruction, prefix count, actual
suffix count and their total. Prefix effects are not repeated because
**this profile rejects all host effects**; it does not implement arbitrary
effect migration or distributed exactly-once side effects. A different
ledger, copied keys, malicious authorized source, or an independently
restarted producer are outside this local trust model. Frame signatures
are trusted-producer assertions, not hardware attestation or proofs that
every signed value was honestly computed. Use a separately provisioned
trusted public key and authorize a single receiver job and ledger.

## Chrome/WebAssembly continuation

A second, deliberately narrower profile emits a real Wasm function for a
**single-frame, straight-line, Int-only suffix** after verification. It
contains the actual saved live operands and locals. It does not contain the
prefix instructions. Each remaining VM instruction increments an exported
Wasm counter, and arithmetic is checked inside Wasm within non-sentinel
signed-i32 limits even though the general scalar VM supports exact JS-safe
integers. Branches and calls in the remaining suffix, effectful operations,
out-of-range locals/constants and arithmetic overflows are rejected or trap.
The module is not a full native stack migration or a full IRON compiler.

```sh
iron teleport wasm SOURCE REQUEST PUBLIC_KEY FRAME.json LEDGER_DIR NEW.wasm
```

The destination verifies and claims the frame before exporting a module.
The module exports `resume()` (i64 result) and `steps()` (i32 executed
suffix instructions). A repeat `resume()` on the same Wasm instance traps.
A fresh copy/instance can be run again: local host nonce consumption does
not make arbitrary browser execution globally one-shot.

The actual Chrome test uses the local Node embedding host to retrieve the
frame through strict TLS-pinned HTTP/3, verify the request, claim its nonce and
prepare the continuation. Chrome receives the **same bytes**, independently
uses WebCrypto Ed25519 to verify the sender and exact expected request,
checks source and bytecode SHA-256 against receiver pins, independently
emits byte-identical Wasm suffix bytes, and executes those bytes. The host
still supplies the typed source-to-bytecode compiler artifact; browser does
not independently compile the entire language. Chrome does not itself open
the QUIC connection; the embedding host does. No physical second machine,
distributed replay protection, direct browser QUIC, arbitrary native stack
serialization or migration of side-effectful functions is claimed.

## Evidence / limits

- Ordinary standalone functions only (no imports, global code, host effects,
  independent proof annotations, list/object/heap/FFI or async state).
- Bounded Int parameters and Bool, scalar result, lexical let/if, short-circuit
  logic, arithmetic/comparison, nested ordinary function calls and bounded
  recursion. Runtime Int range and zero-division rules are checked.
- VM caps: 100,000 total VM instructions, 64 call frames, 4,096 instructions
  in compiled code, 128 local slots/operand values per frame, 16 KiB signed
  checkpoint. The signed checkpoint is a **new** JSON application format;
  the original 206-byte native trace is unmodified and not advertised as
  this continuation's size.
- The original IRON interpreter's independent output is checked across 42
  real example inputs and all 168 selected instruction cuts; prefix and
  suffix instruction counts exactly match independent uninterrupted VM
  counts, and all resumes start at the saved PC. Tests include nested
  callers/local slots, trap after nonce claim, replay race, wrong signer,
  tampering including malformed signed state, denied unsupported effects
  and genuine pinned HTTP/3 cross-process handoff.
- A Wasm differential suite executes 41 input values with live stack/local
  state and checks against the original IRON interpreter; range and zero
  traps verified. Actual Chrome/WebCrypto verification and execution tested
  separately, including tampered frame/source and repeated instance refusal.

Reproduction (optional Chrome path points to a real installed Chromium or
Chrome executable; no browser download occurs in tests):

```sh
node --test --test-concurrency=1 test/teleport-ascension.test.js
IRON_TELEPORT_CHROME=/path/to/chrome-headless-shell \
  node --test --test-concurrency=1 test/teleport-wasm.test.js
```

Evidence in `evidence/ascension/teleport-http3.json`, `teleport-browser.json`
and test logs. Both local transports run against short-lived loopback test
fixtures. Private signer/TLS keys are generated only in test scratch
directories and are not released.
