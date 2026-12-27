# Temper: incremental correctness and fanout stress

This extends Forge's editor-only tier. It does not alter the historical
million-line benchmark or turn an editor check into execution permission.
The verification oracle is a new Workspace with persistence disabled,
full source scan and actual Tier 1 frontend for every declared module.
Comparisons normalize JSON data (rather than JavaScript object prototype
identity), and compare aggregate status, diagnostic code, position, message
and fix data, all module status/error/export/effect/deferred/strict-policy
records, and source line/byte totals. They are not full native or proof checks.

## Hardening
* A deleted manifest-declared source now reports SOURCE_MISSING and invalid
  UTF-8 reports SOURCE_ENCODING; dependency blockage and recovery work in a
  live session and a fresh workspace. Missing source reports zero bytes and
  a read attempt; it is not counted as successfully parsed source.
* Any unexpected exception during a full scan or delta clears the session's
  module records. A new full scan must succeed before more deltas are
  accepted. This prevents a rejected partial batch from subsequently being
  mistaken for a complete coherent state.
* The independent owner-private cache authority is generated in a temporary
  exclusive file and published by atomic hardlink; concurrent first-open
  processes cannot observe a partially written key. The existing HMAC trust
  boundary and Windows disabled-persistence policy are preserved.
* An explicit delta remains an observed complete batch, NOT a disk watcher.
  A missing/unreported edit outside its traversal can remain unobserved;
  a full scan must discover all declared file changes. The test explicitly
  checks this distinction.

## Evidence: generated heterogeneous workspaces
Run `node tools/temper-tier1-stress.js`. The small graph consists of 24
real modules (14 direct hub dependents, 7-chain depth, diamond, independent
module) with mixed strict refinement policies, capability ceilings, effect
rows, source directives, invalid expressions, ownership misuse, malformed
encoding, and source deletion. There are 1,000 seeded randomized edit
batches (1,966 selected actual source edits) plus 39 clean resets and 17
directed edits. Every batch is compared with a new no-cache full check;
1,059 comparisons including initial, unreported discovery and stale-cache
reopen all matched. 62 batches were globally checked, 994 globally error
(many intentional negative cases), not 1,056 certified runnable programs.

The large graph contains 529 real modules: 502 direct hub dependents (500
clients plus diamond branches), 24-chain depth, diamond convergence and
independent module. 21 edit batches and 24 complete fresh-reference checks
all matched. Effect and signature changes are deliberately workload-wide.
A stale persistent cache reopen retained 528 safe summary hits and one miss
for changed source; the result was the expected error. In the blocked
case only the root source is observed, then 527 dependents are blocked.

| Observed measured operation | Latency |
| --- | ---: |
| Small graph, 1,000 randomized delta batches median / p95 / max | 0.595 / 7.255 / 194.968 ms |
| Small graph fresh no-cache full median / p95 | 3.796 / 27.796 ms |
| Large graph body-only hub edit, one source read, one check | 0.976 ms |
| Large graph effect edit, 503 modules checked, 25 blocked | 822.318 ms |
| Large graph return-type edit, 503 modules checked, 25 blocked | 286.633 ms |
| Large graph missing root, 527 dependent blocks | 16.305 ms |
| Large graph direct chain break, 24 dependent blocks | 3.253 ms |
| Large graph delta median / p95 / max | 16.305 / 822.318 / 1,387.108 ms |
| Large graph fresh no-cache full median / p95 | 207.211 / 476.224 ms |

Timings are actual elapsed time on the development cloud with other
engineering tasks active. No attempt was made to isolate scheduler noise.
Latency excludes writing source (directed write times are retained in JSON)
and fresh oracle checks. The sparse graph's body edit is cheap, but a
broad fanout invalidation is not guaranteed below 150 ms, nor did every
small randomized edit meet that target. No performance claim beyond the
recorded sample is warranted. The historical million-line local-edit
median 31.718/p95 51.208 ms remains a separate benchmark.

## Independent regression sequence
The separate seven-module diamond regression executes the reviewer-proposed
sequence: stable hub f/g exports, same-size pure f-body change, tracked
effect invalidates both paths, then legal explicit effect rows propagate to
a pure top and fail; one branch disconnects, right remains effectful; pure
restoration clears stale errors, branch reattaches, Bool return invalidates
both paths, one branch then both switch to Bool (join arithmetic fails),
and exact restoration clears all errors. The independent g-only spoke
remains checked throughout. The actual language reserves the identifier
join; the fixture uses mergepair instead. Each state is compared against
the same new no-cache full-scan oracle. Both zero-wait and delayed 2.1s
restoration runs pin all source mtimes identically; cache identity binds
bytes, not timestamps.

Focused suite: 16/16 tests passed, including the original 11 tests, missing
inputs/encoding, rejected partial batch regression, 12 concurrent first-open
processes, small mixed graph smoke and the exact diamond sequence.
Evidence: `evidence/temper/tier1-tests.log`,
`evidence/temper/tier1-stress.json`.

## Final-source repeat after load-provenance hardening

After the Node load identity fields were added, repeated the exact seeded
stress suite against final source. All 1,059 + 24 = 1,083 comparisons matched
fresh no-cache observations again. On this distinct run the 529-module
workspace body-only hub edit was 0.833ms; effect fanout 329.007ms, signature
fanout 165.853ms, with large-workload p95 225.995ms and max 329.007ms.
Small-workload median 0.687ms, p95 13.819ms, max 279.273ms; concurrent
load still varied. No general fanout-under-150ms claim. See
`evidence/temper/tier1-stress-final.json`.
