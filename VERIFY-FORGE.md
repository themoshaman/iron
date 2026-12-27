# Forge Tier 2 verification and content-addressed tests

Forge adds local solver-backed contract discharge beside the existing interpreter's bounded checks. Legacy finite verification and actual SMT coverage are reported separately. The new verifier never labels a solver timeout, missing engine, unsupported expression, or unchecked contract as a proof.

## Supported proof profile and semantics

The existing compiler first checks syntax, types, declared effects, budgets, and bounded contracts. For every function with an `ensure` contract, Forge tries independently generated SMT-LIB obligations: pure, acyclic, bounded integer functions/kernels; transitive pure scalar calls; integer addition, subtraction, multiplication, safe-integer intermediate ranges; Boolean comparisons, lazy branches and short-circuit Boolean operators; local immutable bindings, bounded argument and output refinements. Every clause of each eligible function is fused with its arithmetic/refinement obligations. The negation is sent to the actual installed Z3, and only an exact UNSAT response counts as proved. SAT is disproved; unknown, unavailable, timed out or unsupported is explicitly unchecked. The proof expansion and SMT timeout are bounded.

This covers the restricted scalar profile, not arbitrary IRON or arbitrary machine code. Division/remainder, recursion, aliases/ownership/lists, effectful contracts, unsupported built-ins, and larger unsupported declarations are not silently approximated. Existing bounded compiler validation is still mandatory; passing an interpreter check does not discharge Tier 2, and Tier 2 does not expand the existing language/checker's allowed domain. A contract-only file in non-strict verification can return complete solver coverage with `tests.report.status: not-requested`. No finite test is invented. Strict policy still requires both verify and guard before any Tier 2 or cache acceptance.

## API and CLI integration

```js
const {verify}=require('./src/verify-forge');
const result=verify(source,{
  cacheDir: '/absolute/private/local/cache',
  inputs: {n:1},
  mocks: {'Clock.now':42},
  strictTypes:true,
  strict:false,
  timeoutMs:3000,
  testMode:'verify' // or 'run' (actual emissions and fixed mock effects exercised)
});
```

Omit cacheDir for no persistent writes. Check full Tier 2 status and each proof status in CI; unchecked is not a successful proof gate. `tests.report` retains the interpreter's own status/checks/gates/output. In run mode there must be an actual test assertion, not merely an emit or a contract; contract-only verification is separate. Real callable handlers, `nondeterministic:true`, and incomplete fixed-mock coverage disable test memoization. Real handlers also disable proof memoization; no handler closure is incorrectly represented by a function's string. Fixed mocks are immutable JSON-return fixtures, not arbitrary host code.

## Local cache correctness and boundaries

- Proof identity covers the generated query digest, raw source of exact transitive function declarations (including signature, bounds, body, contracts, and declared effects), strictness/timeout, inputs/mock fixtures, environment digest, the current verifier/checker/complexity/effect-pass source and checked-in effect program, ownership bridge, Node binary/version/platform, actual solver version and shared-library/executable identity. On Linux the verifier hashes mapped Z3 and process runtime binaries, not only a version label. It probes the installed engine even on a warm proof lookup. If an identifiable engine is unavailable, Forge does not reuse an old proof.
- Test identity covers the complete source digest, typed verification/run mode, input JSON, deterministic mock responses, environment digest, compiler/interpreter TCB, and strictness options. Current implementation caches whole actual runs, not individual assertions. This is deliberate: assertions share top-level bindings, guards, cumulative budgets and execution order. Unrelated edits can invalidate the test cache; unrelated function edits need not invalidate a proof whose exact dependency closure is unchanged.
- Only successful solver proofs, actual successful deterministic finite runs, and deterministic assertion-counterexample failures are written. A failed assertion must carry the concrete interpreter witness, completed prior checks and a valid case count, and remains failed on every reuse. Runtime faults, timeouts, unavailable effects, unsupported, missing, partial, nondeterministic or unexecuted tests are not promoted by cache. The report explicitly names cache hits and misses. Both source and compiler checks still run on cache hits; only solver discharge or finite runtime execution are skipped.
- Explicit private UID-owned POSIX cache directory; local random 32-byte HMAC key kept independently in a fixed UID-owned private operating-system temporary directory, never in the supplied cache. Cache records authenticate both directory identity and content. Imported or attacker-supplied keys are ignored; foreign/moved cache records cannot authenticate. Atomic key publication and record replacement. Rejects symlink/insecure directories, inaccessible/malformed/corrupted or modified entries, and oversized cache records. A process restart preserves cache reuse while the independent temp authority exists; after temp cleanup caches safely miss. No cache import or network trust, and no data crosses machines by default. Windows execution without a persistent cache is allowed; persistent caching on Windows is intentionally refused until equivalent ACL validation is implemented. A local attacker with the trusted account/key/engine can forge results; this is not a signed transferable proof certificate. Environment variables are included solely in a SHA256 identity digest; secret contents are not written or printed. Cache reports may contain **explicitly supplied input/output values**; keep this directory private and use only intended data.
- Current installed Python and Z3 are trusted: use `IRON_PYTHON` and, if necessary, explicit `IRON_Z3` absolute library path. The source verifier remains part of the TCB. The solver check does not prove native execution, timing, or exact compiler correctness.

## Evidence

Run `node --test --test-concurrency=1 test/verify-forge.test.js`. The retained transcript in `evidence/forge/verify/tests.log` records actual positive and negative controls: real Z3 UNSAT, cold/warm cache, transitive dependency invalidation, unrelated proof reuse, options changes, contract-only proofs, explicit unchecked division/list, compile counterexample, deterministic mock/input/environment changes, nondeterministic real handlers, tampered cache refusal, cached assertion failures (never promoted), runtime errors and absent handlers, unsafe cache directory, unavailable engine, empty-test refusal and strict policy guard validation. A warm lookup still incurs source checking and a solver identity probe; no undocumented speed claim.
