# Start migrating to IRON

This starter does **not** parse, compile, copy or translate BLOOD source. No
BLOOD grammar, runtime ABI or installed dependency is assumed. Port one
function at a time and compare independently known input/output examples.

```sh
iron run
iron explain
iron run ownership.iron
iron script effects.iron --read-root .
iron check checked.iron --full --json
iron run replay.iron --trace sample.irontrace
iron run replay.iron --replay sample.irontrace
```

Normal files use `let`, `fn`, typed inputs, list expressions and `emit`.
Private functions infer effects; imported host capabilities are still granted
explicitly. A local lexical `edit` copies the original and `move` consumes the
old binding. Bounded integer argument types express checked preconditions;
`ensure` declares supported postconditions. Unknown or unsupported contracts
are refused. Signed/native proof and sandbox profiles are separate decisions.

For Linux native compilation of the bounded scalar example:

```sh
iron build native.iron --target linux --exe -o score
./score 5
```

See PROGRESSIVE-FORGE.md for enforcing annotated build syntax and limits.
Choose a new output path when recording, building or generating files.
Trace files include program text, inputs and effect responses; keep private.
