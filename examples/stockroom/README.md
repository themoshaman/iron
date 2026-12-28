# Stockroom · inventory reconciliation in IRON

A bounded offline reconciliation tool for a stocktaking desk or small warehouse. It ingests an opening stocktake and chronological stock movements, checks that the batch is internally consistent, reconciles per-SKU movement categories, identifies stock requiring replenishment, and produces a machine-readable report. It is a working program, not a UI mockup or a JS wrapper over calculations. All decisions, arithmetic, report construction and the clock request are authored in IRON across four locked local packages. The supplied host CLI reads JSON and provides the explicitly chosen simulated clock; the independent test oracle is JavaScript and is not part of the application.

## Start here

From the IRON repository root, using Node 24:

```sh
node iron.js pkg verify examples/stockroom
node iron.js pkg audit examples/stockroom
node iron.js run examples/stockroom/main.iron --locked --policy --simulate --input examples/stockroom/fixtures/valid.json --json
```

The fixture contains four catalog items and eight received, shipped or correction events. The report's total row is `[42,25,36,1,32,58]`: opening 42, received 25, shipped 36, net correction +1, ending 32, suggested reorder 58. `WIDGET-B` and `GASKET-7` need replenishment. The timestamp is **simulated**, not the wall clock. The manifest grants only the Clock capability. Running without an available Clock handler refuses output rather than silently fabricating a timestamp.

## Input schema

Supply exactly five JSON fields:

- `batch`: nonempty text identifier, up to 64 UTF-16 code units, no trailing whitespace.
- `skus`: 1–32 unique labels; exact, case-sensitive comparison, nonempty, up to 64 UTF-16 code units and no trailing whitespace.
- `catalog`: one `[opening, reorder_level, capacity]` integer row per SKU. Capacity must be 1–100,000; opening and reorder level must be 0 through capacity.
- `event_ids`: up to 128 unique nonempty text identifiers, one per event, same label bounds. These prevent duplicate events **within the supplied batch** only.
- `events`: chronological `[sku_index, signed_quantity, reason]` rows. Index is zero-based into `skus`. Quantity is a nonzero signed integer, magnitude no more than 100,000. Reason `1` is a positive receipt, `2` a negative shipment, and `3` a signed physical-count correction. Row order is authoritative (not sorted by ID).

Catalog and event vectors are checked before indexing; missing or wrong-typed fields and invalid JSON are errors. Every event prefix is checked against nonnegative stock and the SKU's storage capacity. A later offsetting movement cannot excuse a transient violation. Suggested reorder is `capacity − ending` if ending is at or below the reorder level, else zero. It is advice, not a purchase order.

## Output schema

When a batch passes, the JSON result has `status:"ok"`, an allowed guard decision, four finite sanity checks, and a ten-element `output` array:

1. Schema identifier `stockroom-reconciliation/v1`
2. Batch identifier
3. Simulated or supplied Clock timestamp (the supplied demo uses only simulation)
4. Event count
5. Per-SKU column names: `opening,received,shipped,correction,ending,reorder_level,capacity,suggested_reorder`
6. SKU labels, in input order
7. Numeric rows aligned with SKU labels (shipped is positive magnitude, correction signed)
8. Total column names: `opening,received,shipped,correction,ending,suggested_reorder`
9. Numeric totals
10. Replenishment-alert SKU labels (in input order)

A gate refusal has exit 3, `status:"withheld"`, human-readable guard reasons and no output; the earliest inventory-capacity or underflow failure is identified by its zero-based event index. A language/input/host error has exit 2 and empty output. No effect executes on a rejected batch. No file or network operation or warehouse update is performed by this application.

```sh
node iron.js run examples/stockroom/main.iron --locked --policy --simulate --input examples/stockroom/fixtures/invalid-transient.json --json
# exit 3: the first shipment would make stock negative, despite final stock restoring.
node iron.js run examples/stockroom/main.iron --locked --policy --simulate --input examples/stockroom/fixtures/invalid-duplicate.json --json
# exit 3: duplicate event IDs.
```

## Deterministic replay

Use a fresh filename (the CLI will not overwrite existing traces):

```sh
node iron.js run examples/stockroom/main.iron --locked --policy --simulate --input examples/stockroom/fixtures/valid.json --trace stockroom.irontrace --json
node iron.js run examples/stockroom/main.iron --locked --policy --replay stockroom.irontrace --json
```

The reference tape records one Clock response; replay matches the report and does not call a live handler. Do not share a real trace without reviewing its source/input data. Replaying a trace establishes recorded consistency, not authenticated warehouse records. A refused synthetic batch records zero effects and replays as refused.

## Architecture and acceptance

- `catalog`: pure catalog bounds and unique label checks.
- `movements`: pure event checks and a balanced, chronological left-to-right state fold using immutable stock arrays and checked `edit`. It stops at the first failing prefix and avoids linear call-stack growth. The previous quadratic prefix scan exceeded the interpreter value budget at the declared 128-event boundary; the balanced fold passes those cases. Fold uses O(E * S) stock-array copying (S SKUs, E events); reporting filters per SKU, also O(E * S). There is no blanket throughput claim.
- `report`: pure reconciliation, rollup and replenishment logic plus a separate function whose explicit effect row requires Clock.
- `main.iron`: typed inputs, fail-closed preflight guards, four finite sanity checks and buffered outputs. No business logic external to IRON.

Run the independent host oracle and CLI gate:

```sh
node --test test/stockroom.test.js
```

Coverage includes the exact sample, 64 deterministic seeded valid inputs and 32 valid-shape injected first-violation cases, both maximum cardinality fixtures and long labels, zero events, ±100,000 quantities, 24 catalog/event refusal cases, transient stock failure, bad JSON, absence of a Clock handler, lock tampering and successful/refused trace replay. This is not a complete formal proof. It is a bounded research use case with synthetic inputs. The earlier exact pre-RC source was also exercised by an external test harness chaining 80 separate complete 128-event batches (10,240 synthetic movements across 32 SKUs); each batch independently matched an oracle and the harness carried closing stock into the next opening input. These are not one invocation, durable state, cross-batch duplicate enforcement, or RC timing/acceptance results. See [source acceptance](../../SOURCE-ACCEPTANCE.md) and [claims-to-evidence](../../CLAIMS-EVIDENCE.md) for exact scope. The interpreter is not an OS sandbox. Cross-batch event persistence, supplier procurement, SKU authentication, transactional data storage, network services, concurrent writers, and production capacity planning are intentionally not implemented. The lock is consistency evidence, not publisher authentication.
