# IRON Forge: progressively disclose assurance

## First use: no certificate, attestation or policy ceremony

An ordinary IRON program remains a normal program. It gets language type,
lexical ownership and effect checking. It does not automatically get a
signed proof, native sandbox or remote attestation.

```sh
iron new hello
cd hello
iron run
iron -e '2 + 3'
iron explain
```

The included sample needs no effect grants or annotations:

```iron
fn square(n: Int) -> Int { n * n }
emit [square(n) for n in range(1, 6)]
```

An ordinary native example needs a supported compiler toolchain and bounded
scalar types because the current backend does not support arbitrary full IRON
programs:

```iron
fn score(n: Int[0..100]) -> Int { n * n + 3 }
```

```sh
iron build examples/forge/progressive/native.iron --target linux --exe -o score
./score 5
```

Output 28. This legacy bounded-fn path includes its existing native diagnostic
runtime and finite domain/range checks but requires neither a proof-carrying
certificate nor an attestation ticket. For a trace-free lean scalar kernel,
use the explicit lean profile described in the runtime-profile guide.

## Ordinary effects and ownership without proof

A private function may infer effects. An import never grants OS permission.

```iron
use Fs.read as readText
fn readMessage(name: Text) -> Text { readText(name) }
emit readMessage("message.txt")
```

```sh
iron explain examples/forge/progressive/effects.iron
iron script examples/forge/progressive/effects.iron --read-root examples/forge/progressive
```

The normal `iron run` without the explicit file grant refuses this read.
The example script opens only the named directory grant; the existing bounded
read adapter still refuses escaping paths and symlinks.

Lexical edits and moves do not require proof annotations:

```iron
let original = [5, 10, 15]
let changed = edit original as scratch {
  set scratch[1] = 25
}
let result = move changed
emit original
emit result
```

The first value remains immutable; the moved-from binding `changed` cannot
be used again. This does not imply a universal memory-safety proof for
foreign libraries, native backends or arbitrary concurrent objects.

## Opt in to checked obligations

Use a bounded argument as today's expressible precondition (the conceptual
**requires** clause), and a supported postcondition as an `ensure`.
The spelling `requires(...)` is **not an implemented grammar** in Forge;
it is rejected rather than pretending to enforce preconditions.
A more general application precondition can use the existing explicit gate
and guard, where representable. This is not a universal theorem prover.
For example, the gate below withholds normal output on invalid input; it
does not silently change all calls to a helper function:

```iron
input n: Int = 5
gate admissible(x: Int) {
  need x >= 0 and x <= 100 else "Expected 0 through 100"
}
guard admissible(n)
emit n * n + 3
```

Pass a JSON input object with `n: -1` (properly quoted key in JSON) and
the gate withholds the output. This demonstrates an explicit run policy,
not hypothetical `requires(...)` syntax.

```iron
@max_alloc(0) @no_blocking_io @complexity(O(1))
fn score(n: Int[0..100]) -> Int
ensure output >= 3 { n * n + 3 }

emit score(5)
```

```sh
iron check examples/forge/progressive/checked.iron --full --json
iron explain examples/forge/progressive/checked.iron
iron run examples/forge/progressive/checked.iron
```

This exact finite-domain clause tests all 101 permitted inputs. Allocation and
work bounds refer to the documented conservative IRON model, not physical RAM
or clock time. Ordinary Tier 1 `iron check` can defer proof obligations;
explicit `--full`/run/explain checks the existing declared obligations.
An insufficient budget, unsupported obligation, unknown annotation or false
contract fails closed. Static guarantees do not issue native signed proof
certificates.

## Local opt-in runtime annotations

For now, place one standalone `@sandbox` or `@replayable` header line before
program declarations. Blank lines and comments may precede it. These select
an explicit runtime route for the **whole small file**, not arbitrary mixed
function profiles. Duplicate, inline, mid-file or combined annotations are
rejected. The adapter removes only the exact header into equal-width blanks
to preserve source coordinates; it never rewrites a function body. Ordinary
files are passed unchanged. Unknown annotations still fail in the compiler.

### @sandbox

```iron
@sandbox
kernel score(n: Int[0..100]) -> Int { n * n + 3 }
```

```sh
iron build examples/forge/progressive/sandbox.iron --target linux --exe --profile-manifest guarded.json -o guarded
./guarded 5
./guarded --self-test
iron verify-profile guarded guarded.json --source examples/forge/progressive/sandbox.iron
```

On Linux x86-64, the header selects the actual compact guarded runtime,
requiring its external manifest. It installs a real seccomp filter before
calculation and refuses if installation fails. It does **not** require an
SMT proof or claim proof-carrying native code. The profile reports build
verification separately from actual startup observations; the runtime
self-test exercises real syscall-denial probes.

A weaker contradictory profile, unsupported target or interpreter `run`
refuses; it never silently performs an unguarded build/run. The source-header annotation is currently **compact Linux-only**. Other portable native sandbox profiles use the separately documented explicit CLI features; mixed annotation profiles are refused. See
the runtime-profile guide for exact platform requirements. The compiler
profile report and compact manifest bind original decoded source and normalized
source separately. The verifier accepts the original annotated source and
regenerates the exact artifact; changed source is refused.

### @replayable

```iron
@replayable
use Json.getInt
fn score(raw: Text) -> Int { getInt(raw, "/score") }
emit score("{\"score\":28}")
```

```sh
iron run examples/forge/progressive/replay.iron --trace sample.irontrace
iron run examples/forge/progressive/replay.iron --replay sample.irontrace
```

The first command uses the actual built-in JSON host adapter and existing
IRON effect recorder. It opens the designated new trace file exclusively
before guest execution, writes a real effect/result trace and outputs 28.
The second requires the exact original and normalized source binding and
replays the saved operation without live handlers. The trace is not signed
or hardware authenticated. It includes original source, inputs, effect
responses and output; retain it privately.

There is no automatic overwrite or surprise recording destination;
`@replayable` without a new `--trace` or an existing `--replay` refuses.
Explicit `--simulate` can capture the fixed simulation handlers. Optional
live foreign handlers, heap, package graphs, debug/heal combinations and
native build of a replayable source are not yet supported. A plain script
or alternative command cannot override the reserved directive. Record/replay
does not demonstrate external side-effect rollback or native remote attestation.

## Migration starter

```sh
iron init my-port --from-blood
cd my-port
iron run
iron explain
```

This creates a new, runnable directory with the samples above and a migration
guide. It never attempts to parse or translate BLOOD source. There is no
claim of BLOOD syntax or binary compatibility. Bring your existing
implementation and its tests separately, and port each supported idiom,
comparing concrete behavior.

`iron explain [FILE]` reports imports, function signatures and inferred
effects, lexical edit/move counts, optional annotation/guard information,
and actual supported static guarantee records. It invokes no program host
effects, starts no kernel sandbox, produces no proof artifact and issues no
receipt. Unsupported source returns nonzero with the compiler diagnostic.
The command can inspect an existing verified locked graph; annotations in
locked graphs remain unsupported.

## Validation

See `test/progressive-forge.test.js` for actual CLI, filesystem, native
Linux execution, recorded JSON operation, replay binding/tamper refusals,
migration no-overwrite, and contradictory/unsupported annotation controls.
The portable profiles and full proof/verification paths have separate
evidence; this guide does not expand their claims.
