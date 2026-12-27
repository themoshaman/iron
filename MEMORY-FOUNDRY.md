# IRON dynamic graph heap (Foundry v0.8)

A first dynamic, runtime-checked ownership service, separate from the original
lexical move/edit model. All state is in a per-run arena. It supports mutable
rooted trees, shared directed graphs, cycles, caches, and versioned asynchronous
handoffs. It does not use unsafe raw pointers or rely on the guest keeping
reference counts accurate.

Run the real IRON cyclic-cache example:

```sh
node iron.js run examples/heap/cyclic-cache.iron --heap --json
```

Output:

```json
["child","parent","child","new child","false","0","2","0"]
```

The child remains reachable across collection once its direct root is removed.
The reverse edge creates a cycle. An old asynchronous snapshot cannot overwrite
a newer value; finally both nodes are collected despite the cycle. Without
`--heap`, execution fails closed on the missing Heap handler. A public IRON
function using heap operations must declare `needs { Heap }`.

## IRON API

Handles and edge labels are `Text`. The handles are opaque random capabilities,
with a monotonically increasing per-arena creation serial. Tokens refer to the
arena that created them, never to a numeric address or guest-invented identity.
A reclaimed node or consumed lease cannot be accidentally reused inside that
arena; closing the arena invalidates all its handles. In practice random tokens
also make guessing a live handle infeasible. Tokens are not a privacy boundary
between callers who already share them.

| Import | Parameters → result | Meaning |
|---|---|---|
| Heap.alloc | Text → Text | Create rooted node with text payload |
| Heap.read | Text → Text | Read live node payload |
| Heap.store | Text, Text → Bool | Store payload; false for exact no-op |
| Heap.root | Text → Bool | Add explicit root |
| Heap.unroot | Text → Bool | Remove root; false if already absent |
| Heap.link | Text, Text, Text → Bool | Source, label, target: create or replace strong edge |
| Heap.unlink | Text, Text → Bool | Delete labelled edge; false if absent |
| Heap.has | Text, Text → Bool | Test edge existence |
| Heap.edge | Text, Text → Text | Resolve edge target (error if absent) |
| Heap.count | Text → Int | Number of outgoing edges |
| Heap.adopt | Text, Text, Text → Bool | Link rooted child and atomically transfer its root to the edge |
| Heap.detach | Text, Text → Text | Remove edge and root the returned child atomically |
| Heap.collect | () → Int | Reclaim every unreachable node; return count |
| Heap.snapshot | Text → Text | Pin node and capture payload + revision as one-shot lease |
| Heap.snapshotRead | Text → Text | Read immutable lease payload |
| Heap.commit | Text, Text → Bool | Compare-and-store against captured revision; false on conflict; consumes lease |
| Heap.cancel | Text → Bool | Consume lease without change |
| Heap.stats | () → [Int] | Live nodes, edges, explicit roots, leases, logical text bytes |

Roots and active leases define ownership. Shared references are deliberately
allowed; reaching a child from either of multiple parents is sufficient to
keep it alive. A node handle is a weak reference with respect to collection:
retaining a copy of its token is not itself a root. Operations reject invalid
or collected tokens. One can explicitly root a still-live node again. A node
can have a self-edge without preventing its collection. Adopt and detach are
atomic at handler-operation granularity; they are not a general multi-node
transaction facility.

Garbage collection is iterative mark-and-sweep over the explicit roots and
lease pins; it does not depend on recursion or graph depth. No-op writes do
not raise the node's revision, but all actual payload and edge changes do.
Lease conflict detection also catches edge changes, conservatively, and even
changes that restore the old value (the revision is different). For asynchronous
host workflows, obtain a lease before an await, then commit or cancel on
completion. An actual async Node test completes concurrent snapshots out of
order and verifies rejection of the stale completion. The IRON language still
does not provide a native async/await scheduler; these are explicit handoff
primitives suitable for its existing synchronous effect bridge.

## Resource and proof boundaries

Defaults: 100,000 live nodes, 300,000 live edges, 10,000 outstanding leases,
32 MiB logical UTF-8 payload/edge-label/snapshot bytes, 20,000,000 cumulative
conservative collection work units per arena. The embedding host may set lower
ceilings. A payload has up to 16,384 UTF-16 code units, a nonempty edge label up
to 256. These are explicit resource protections, not claims about measured RSS
or unbounded address space. Ordinary IRON source, list, interpreter steps and
output limits remain unchanged. Node/edge allocations and writes reject budget
failures before changing semantic state. Collection precharges its entire
conservative scan estimate before beginning.

The graph heap is a JS host service, not a native memory ABI, borrow checker,
general recursive struct system, or thread-safe shared heap. Payloads are Text,
so typed arbitrary structs, static affine ownership, native pointer borrowing,
full async syntax, automatic tracing collection, memory reclamation across
processes and GC pauses under arbitrary load remain future work. No proof
certificate claims heap effects are pure, zero-allocation or nonblocking:
existing proof, @max_alloc(0), @no_blocking_io gates withhold. This service is
explicitly disabled by default and is not available in the browser lab without
a separately implemented host. Ordinary IRON trace replay consumes recorded
responses; it does not replay mutations against a live heap. Effect logs may
contain tokens and payloads; don't trace private payloads unless appropriate.
The CLI closes the arena on exit, including failed execution.

## Evidence

`node --test test/heap.test.js`: 14/14 tests passed including the real CLI,
interpreter effect contract/trace/replay, proof refusal, exact byte accounting,
root moves, stale and forged/cross-arena handles, explicit cleanup, lease
conflicts, out-of-order async completion, ceilings and atomic refusals.
A live 20,000-node cyclic graph exceeded the interpreter's 4,096-element list
ceiling without recursive collection; the root kept all 20,000 nodes live and
dropping it reclaimed exactly 20,000. The test also compares 80 seeded random
small graphs to an independent fixed-point reachability implementation.
The evidence is in `evidence/foundry/heap-tests.log` and `heap-cli.json`.
