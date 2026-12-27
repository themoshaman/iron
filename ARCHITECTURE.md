# IRON 0.4 engineering report

## Objective

An agent should be able to check the exact inputs used by a program, identify required services, propose a localized fix, obtain a deterministic verdict and reproduce a failure on a machine without the live services. The release includes one simulated review workflow that does all five. There is no comparative evidence of superiority over other programming languages.

## Implementation

1. The frontend builds a positioned syntax tree, checks types, resolves calls and computes effect sets through recursive call graphs. A closed public contract is mandatory. Mode strict adds conservative integer interval proofs. Private effects are inferred. Functions cannot capture hidden global values.
2. The session cache reuses function type judgments only when declaration source and referenced signatures match. An eligible same-length edit within a single function can reuse the rest of the syntax tree. Cross-line changes, structural changes and unsuccessful incremental parses fall back to a full parse. The module's effects and ranges are reanalyzed. Runtime approvals never come from cache.
3. Checks and guard conditions are pure. The evaluator queues emissions, completes the checks, resolves the guards and only then evaluates emitted expressions. It buffers output until those expressions all succeed. A failed effect can suppress output but cannot undo a live external operation.
4. The replay format stores source, inputs, mode flags, effect arguments and responses or failures, and the program result. The replay engine substitutes responses without host calls and checks the verdict, guards, checks, output and error. It reconstructs steps for local bindings, function entries, workspace writes, guards, effects and failures. History is bounded at 2,048 frames or an approximate 1 MB display budget, and indicates truncation.
5. Guest-language snapshots do not contain raw process memory, device memory or the state of opaque Python objects. A hard OS termination can prevent a trace from being saved. The trace is not authenticated. Verify provenance separately. A run that exceeds the recording budget may not be replayable.
6. A standalone arithmetic kernel lowers through a postfix representation to Wasm, LLVM IR or shader source. Native objects and shader binaries rely on optional installed libraries. No system installation is performed.

## Release results

| Test | Observed result |
|---|---|
| Node tests | 113 passed |
| Generated programs | 5,000 valid immutable-list comparisons and 5,000 specified rejections |
| Incremental equivalence | 5,000 seeded edits compared against a fresh check |
| Formal model | 14 solver obligations discharged and four deliberately broken controls detected |
| LSP diagnostics | Three fresh server processes with 60 warm single-character edits each. 179 of 180 under 50 ms |
| Cross-backend arithmetic | All 2,049 values in the example kernel domain matched the reference on Linux scalar, SIMD, Wasm and the interpreter |
| Native header imports | A C and a C++ fixture were called, range checked and replayed after their libraries were removed |
| Python profiles | NumPy returned 55 and an actual FastAPI object returned its title. Both replayed without a Python worker |
| GPU | No physical device visible. Driver double and CPU reference only for dispatch |
| Cross-link | Linux executable and library ran. Windows PE and Android ARM64 ELF executables inspected. Apple objects generated, executable linking unavailable |

### Incident evidence

- **evidence/native** contains an actual controlled native trap. The compiled Linux program exits 70 with a source-bearing JSON record on standard error. Its supervisor rebuilds and tests a proposed candidate. The separate tools/acceptance.js run compared 2,048 Linux process executions with a Python arithmetic oracle. Both generated diffs also applied cleanly to disposable source copies.
- **evidence/queue** contains a four-span local service recording. Two workers ran concurrently with distinct inputs. After removing the fixture and stopping the server, replay reconstructed 41 causal frames. No event was reissued. The repaired control still returned 75 and the empty example returned zero. A separate nine-of-ten SQLite input returned 90.
- **evidence/acceptance.json** records a live process loading, refusing an incompatible update, loading a compatible kernel and rolling back. Its accumulated totals were 19, 38, 62 and 81. The legacy swap command demonstrates the shorter 19, 43, 62 sequence.
- **evidence/queue/report.json** and **evidence/native/report.json** include four additional solver obligations for the proposed repair. These are independent of the 14 model obligations. The deterministic rule generates a diff without invoking an AI service. An agent can consume the JSON report and provide further review.
- **evidence/interop.json** includes the previous integer profiles. The wider C and C++ tests are in **evidence/acceptance.json**. On the installed OpenSSL header only two of 580 declarations passed the narrow default filters. This translator still needs broader ABI and lifetime support.
- **evidence/hardware.json** records a failed hardware prerequisite check. The end-to-end GPU workload remains unverified.

### Editor measurements

| Trial | Cold document open | Warm median | Warm p95 | Warm maximum |
|---|---:|---:|---:|---:|
| 1 | 36.69 ms | 6.35 ms | 12.60 ms | 15.77 ms |
| 2 | 65.69 ms | 5.23 ms | 14.05 ms | 80.34 ms |
| 3 | 58.38 ms | 3.79 ms | 12.02 ms | 18.77 ms |

The workload edits a constant in a synthetic document with 301 functions. Timings start at the client pipe write and end when a matching diagnostics message returns. The harness also checks inferred effect hints, a versioned repair, the resulting clean diagnostics, and edit and move hints. These figures exclude editor rendering. They do not guarantee latency on arbitrary source files. A separate 650-function in-process test is in evidence/benchmark.json.

### Safety boundary

verification/ownership.py models fresh working storage, an exclusive write loan, checked indices and sealed publication. verification/bindings.py adds an immutable binding model for moves, preserved values and unavailable names. Each check asserts a satisfiable premise, then asks the solver for a counterexample. Negative controls help catch vacuous or ineffective checks. The modeled transition system assumes a fresh workspace. There is no mechanized proof that the complete compiler, host runtime, ABI adapters or emitted machine code refine the model.

The implementation uses immutable values and fresh scalar-list edits. Host calls use explicit allowlists. Package hashes depend on a trusted original lock. Neither the interpreter nor the helper process is an OS sandbox. A third-party library could use other capabilities through its own host code. This release should be used with trusted source and local test data.

### Reproducibility

The evidence directory contains raw test output, solver reports, the deterministic fuzzer seed, package audit, benchmark JSON, a checked kernel AST and shareable example traces. The browser editor is tested with embedded-script unit tests and control stand-ins. Rendered desktop and mobile appearance and IDE integration require separate validation.

## Work still open

- Prove that implementation-level move and edit rules preserve the formal invariants. Extend fuzzing to interacting nested scopes and foreign handles.
- Add broader ABI support with explicit pointer ownership and release contracts. Expand Python profiles and test PyTorch on an installed runtime.
- Validate the OpenCL code on real devices. Profile transfers, cache hits and host checks before any speed claim.
- Validate the platform-specific link steps and package redistributable toolchains where available. Full platform SDKs are outside the current distribution.
- Expand the IRON-authored local-use pass into a full typed AST API. The parser, compiler, package resolver and most runtime code are still implemented in JavaScript and Python.

- Support precise scheduling and shared-memory replay. The current HTTP links capture causality and preserve worker order. Unrelated roots are displayed in file order. A four-span run on one host cannot establish cross-machine clock agreement or race reproduction.
- Extend safe repair beyond one quotient shape, preserve provenance, and validate alternate business rules. A fatal signal, process kill or arbitrary native fault has no guaranteed recording.
- The 650-function in-process benchmark measured a 4.99 ms median and 8.57 ms p95 over 31 edits. Budget annotations currently disable module-wide reuse of type judgments to retain typed expressions for cost checking. The synthetic timing does not include large finite proofs, linking or GPU dispatch.
