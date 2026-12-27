# Cooperative multi-process live migration and rollback

Run three to eight independent local native-kernel worker processes under one
coordinator. Every worker owns its own bounded C-compatible record and native
kernel. Worker channels are private pipes; there is **no network service**.
The coordinator publishes one aggregate JSON response per command, never
individual worker candidate outputs while a transaction is pending.

```sh
node iron.js cluster-live examples/score.iron --workers 3 < examples/cluster-live/commands.jsonl
```

Commands (JSON lines):

- `{"tick":{"expectEpoch":0,"inputs":[1,2,3]}}` stages one native tick per
  worker. All results become visible together only after commit.
- `{"migrate":{"expectEpoch":1,"kernel":"examples/schema-live/score-v2.iron","rename":{"total":"scoreSum"},"add":{"ready":{"type":"Bool","default":true}}}}`
  stages replacement code and a compatible host-owned record layout on all
  workers. Each worker retains its previous field values; the replacement
  must keep its original scalar kernel symbol and input bounds.
- `{"set":{"expectEpoch":2,"values":[{"ready":false},{"ready":false},{"ready":true}]}}`
  stages non-host-managed field edits per worker.
- `{"rollback":{"expectEpoch":2}}` rolls back the most recent migration if
  no successful state mutation followed. A published rollback is a new
  monotonic epoch; stale epochs are refused.
- `{"status":true}` checks all private snapshots against the previously
  published aggregate.
- `{"recover":{"expectEpoch":2}}` explicitly attempts recovery of a poisoned
  cluster at the last published epoch.

## Protocol and failure semantics

1. The coordinator copies and hashes kernel source bytes to a private
   directory. Every real worker compiles and exhaustively checks its
   bounded native replacement against the interpreter. Each prepares a
   shadow host record, leaving the current record untouched, and returns
   an acknowledgment with a fresh transaction token and expected epoch.
2. After every worker prepares matching code and a compatible layout, the
   coordinator privately commits each worker. Workers retain the original
   native allocation and kernel and admit no other mutation while pending.
3. Only after every private commit and finalize acknowledgment matches its
   prepared identity does the coordinator increment its published epoch
   and release aggregate state and optional tick values.
4. Any refusal before aggregate release compensates every worker, including
   a worker that already privately finalized. Only after exact old state,
   actual native record-byte, kernel and revision digests match does the
   coordinator report `rolled_back` at the unchanged epoch.
5. A worker exit, timeout or unverifiable compensation yields
   `withheld`, `poisoned=true` and **no** member snapshots or result values.
   Further mutations are refused. Explicit recovery starts a fresh set of
   workers from pinned source bytes, replays only previously published
   operations from the coordinator's bounded in-memory journal, and checks
   each committed checkpoint. No state is released if any digest differs.

Worker rejection and crash are testable without touching any other process:

```sh
node iron.js cluster-live examples/score.iron --workers 3 --allow-test-faults < examples/cluster-live/test-faults.jsonl
node --test test/cluster-live.test.js
```

The opt-in flag enables the deliberately restricted `fault` field
(`worker`: zero-based index, `phase`: prepare/commit/finalize, `kind`:
reject/crash). A crash is a controlled exit of that private test worker.
Without the opt-in flag such requests are rejected before dispatch.

## Bounded scope

- Local independent processes on one machine, not separate physical
  network nodes. Linux x64 host validated. Native toolchain requirements
  are inherited from `schema-live`.
- Cooperative, single-threaded, pure bounded scalar kernel operations;
  owned record supports at most 32 Int/Bool fields. Native heap references,
  effects outside the worker, concurrent in-flight ticks and arbitrary
  application schemas are not migrated.
- 3–8 workers, at most 128 committed operations replayable per coordinator
  process, 32 native staging attempts per worker. Source and journal remain
  private, temporary and local to a running coordinator. A coordinator
  crash destroys its in-memory journal; no automatic durable cross-process
  service recovery is claimed.
- Prepare/commit/finalize are private safe points; validation can pause
  operations. This is **not** a guarantee of arbitrary distributed atomicity
  under network partitions, durable consensus, or zero downtime.
