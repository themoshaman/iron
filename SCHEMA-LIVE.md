# Bounded live schema migration

`iron schema-live KERNEL.iron` starts one local native scalar-kernel host.
The host owns one C-compatible record allocated with ctypes.Structure. The
compiled arithmetic kernel retains its original bounded unary signed-32-bit
ABI. The record starts with `calls:Int = 0` and `total:Int = 0`, and each
successful tick increments calls and adds the kernel result to total. An
interactive command returns the process ID, monotonic revision, schema
generation, field layout, state, hashes of the exact native record bytes and
canonical state, and hashes of the kernel source and binary.

Example JSON lines, after opening `examples/score.iron`:

```json
{"tick":{"expect":0,"input":4}}
{"migrate":{"expect":1,"rename":{"total":"scoreSum"},"add":{"ready":{"type":"Bool","default":true}}}}
{"status":true}
{"rollback":{"expect":2}}
{"tick":{"expect":3,"input":2}}
```

The migration allocates a new record, copies the compatible prior values,
and initializes added fields. It also retains the original record and kernel
for an immediate rollback. With optional `"kernel":"replacement.iron"`, the
same command compiles a privately copied source version, loads a fresh native
binary, validates every bounded input against the interpreter, checks the
original symbol and bounds, and commits the record and code at one
cooperative safe point. Failures leave state, kernel, layout and revision
unchanged. A previous migration's rollback remains available after rejected
commands. Read-only status and rejected commands do not increment revision.

Every mutation must include the current revision in `expect`; stale requests
are rejected. `{"set":{"expect":N,"values":{"ready":false}}}` can change
non-host-managed fields. `calls` and `total` roles follow their fields through
renames and remain host-managed regardless of field name. The immediately
preceding committed migration can be rolled back only before another
successful mutation. An expired rollback is refused instead of discarding
later state. A rollback restores the prior native record allocation and
kernel, with a new monotonic revision/generation.

## Scope and limitations

- Compatible `Int` (64-bit record field, restricted to exact JSON integers)
  and `Bool` fields; 32 fields maximum. Rename to fresh names or add typed
  fields with defaults. No drops, implicit conversions, pointer fields,
  borrowed references, serialization migrations or arbitrary user heap edits.
- A single host-owned record and existing pure bounded numeric kernel;
  kernel symbol and input bounds must stay unchanged. This does not rewrite
  arbitrary application-native struct references or object graphs.
- Synchronous safe-point protocol, no concurrent native ticks or execution
  during staging. Compilation and verification can pause command processing.
  This is **not** a claim of general zero downtime or lock-free migration.
- Native build requires existing LLVM/linker/Python and bounded source-domain
  support; local x64 Linux validated. Windows x64/Apple arm64 schema host
  not independently validated.
- State remains in process memory; no crash persistence or distributed
  transaction. Up to 32 native staging attempts per process.

Validation:
```sh
node --test test/schema-migration.test.js
```

The tests use actual native code, exercise source and binary changes in one
persistent host process, preserve values across layout changes, restore both
native record bytes and original code on rollback, and reject malformed,
stale, incompatible and partial mutations without committing.
