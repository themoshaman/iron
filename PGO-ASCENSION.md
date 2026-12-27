# Ascension: autonomous native value-profile-guided hot swap

This is a **real, bounded live PGO** path for a pure scalar IRON function or
kernel on Linux x86-64 with GCC, Python and Node. It does not pretend to be a
general native optimizer or GPU-runtime promotion framework.

The existing IRON parser, type/effect checker and finite-domain evaluator
approve one bounded integer argument and integer result before any native
compilation. The supported expression language is integer arithmetic,
comparisons, short-circuit boolean operations and conditionals without local
bindings, calls, mutation or host effects. Every reachable IRON result must
be an exact integer. A reachable trap or unsafe intermediate is rejected.
The domain may contain at most 16,384 input values.

## Try it

    iron pgo-live examples/pgo-ascension/score.iron

or without installing:

    node iron.js pgo-live examples/pgo-ascension/score.iron

The foreground shell accepts newline JSON commands:

    {"tick":7}
    {"batch":[7,7,7,7,7,7,7]}
    {"status":true}
    {"wait":true}
    {"rollback":true}

A practical reproducible demonstration (508 observations of the input 7,
four distinct cold inputs, another tick, publication safe point, and rollback):

    python3 - <<'PY' | node iron.js pgo-live examples/pgo-ascension/score.iron
    import json
    for command in [
      {"batch":[7]*508+[8,9,10,11]},
      {"tick":23},
      {"wait":True},
      {"tick":7},
      {"tick":13},
      {"rollback":True},
      {"tick":13}
    ]:
        print(json.dumps(command))
    PY

Results describe the process ID, exact state (call count and signed 64-bit
aggregate as decimal Text), native artifact digests, active version, revision,
profile histogram and input sequence digests, full-domain equivalence gates,
and the measured throughput decision. The state hash excludes the code
revision, allowing direct checks that publication and rollback did not alter
application state. The optional wait command is useful in a noninteractive
test; ordinarily the host polls for a completed background compiler at the
safe point following each processed native batch or status request.

## Architecture and safety gate

1. **Native baseline**: compile a guarded scalar function to an ELF shared
   library using GCC -O2. Independently execute every input in the finite
   domain and four out-of-domain sentinel controls against the existing IRON
   evaluator. Unsupported source is refused before native code generation.
2. **Live native profiler**: a separate native C engine owns the active
   function pointer, histogram, most recent 2,048 inputs, call count and
   exact signed 64-bit sum. Profiling is based on actual accepted native
   executions, not a supplied training file or synthetic profile. The
   engine supports up to 16,384 input values, 16,384 calls per batch and
   1,000,000 committed calls per session. Aggregate overflow or invalid
   input refuses the entire batch without changing state or counters.
3. **Autonomous threshold**: after 512 calls, if one observed value accounts
   for at least half of all calls, specialize up to four leading values
   accounting for at least 10% each. Otherwise remain on baseline and check
   again after another 512 calls. Only one candidate is staged per session.
4. **Background native recompile**: generate guarded hot-value returns using
   the exact independent IRON result for those selected inputs, with the
   full original expression retained for every cold input. The compiler
   runs off the application thread; later native ticks continue on the
   baseline until a cooperative publication safe point. The worker cannot
   mutate application state or the active pointer.
5. **Fail-closed equivalence and speed**: verify the compiled object's hash,
   the profile hash and all finite-domain results plus outside-domain
   controls. Benchmark both real native implementations over the observed
   recent input sequence, alternating order over five approximately
   million-call measurements, with an independently checked checksum.
   Require at least 1.05x median improvement; otherwise retain the baseline.
   This benchmark excludes compilation, host I/O, and profiling overhead
   and describes profile-local kernel throughput, not end-to-end speed.
6. **Atomic publication/rollback**: a C11 atomic function-pointer exchange
   publishes the candidate at a call boundary. The baseline remains loaded
   and can be restored once, without restarting the process or reverting its
   accumulated state. No active stack frame is rewritten. Every accepted
   tick is executed exactly once; independent benchmark/verification are
   deliberately outside the application's live counters.

The Python controller uses the native engine and dynamic libraries in its
own process. It coordinates compilation and JSON I/O; the current native
pointer and observed live statistics reside in the C binary. Compilation
runs concurrently while accepted calls use the previously published native
function. Validation and publication are measured cooperative safe points,
not a zero-latency, never-pause guarantee. Arbitrary native plugins, multiple
active application threads, self-modifying executable pages, arbitrary stack
state migration, and LLVM/GCC general-purpose profile optimization are not
implemented. This is **guarded value-profiling specialization**, not an
unsupported claim of general automatic loop optimization. Trusted local
compiler and generated code remain part of the execution boundary; this
feature is not a native sandbox or remote hardware attestation.

Current PGO is a native CPU path. The earlier IRON auto-dispatch GPU policy
still exists independently, but this feature neither connects to a physical
GPU nor silently claims RTX offload.

## Tests and evidence

    node --test --test-concurrency=1 test/pgo-ascension.test.js

The tests cover actual native profiling, candidate compilation while a
subsequent tick uses baseline, same-PID hot swap and rollback, exact cold
fallback and full-domain equivalence, uniform input profile without
specialization, input and aggregate-overflow rejection, source restrictions,
deliberately wrong compiled candidate/guard rejection, and a clearly marked
benchmark-policy negative control that proves a candidate cannot be
published below the speed threshold. The actual throughput measurement in
the normal live test is not mocked.

See evidence/ascension/pgo-tests.log, pgo-live-input.jsonl,
pgo-live-output.jsonl and pgo-live-summary.json.

## Temper independent calibration (new)

C challenged the earlier 4.99x measured result because training was 508
identical values of 512. Temper independently ran the same real native
kernel with deterministic shuffled input distributions, real baseline
and optimized code, and exact interpreter parity after training.

| One hot value's training share | Observed median kernel speedup |
| --- | ---: |
| 0% (512 distinct cold values) | Not staged (baseline retained) |
| 50% | 1.91x |
| 59.96% | 2.52x |
| 90.04% | 5.22x |
| 99.22% | 5.88x |

This is hot-value caching/specialization, not generic loop PGO or end-to-end
application acceleration. Metrics are profile-local, workload-dependent
and noisy under concurrent tasks. No physical GPU was dispatched. Each
candidate was gated against all 1,000 finite input values, and all
post-training runtime results matched the interpreter. See
`tools/temper-pgo-distributions.js` and
`evidence/temper/pgo-distributions.json`.
