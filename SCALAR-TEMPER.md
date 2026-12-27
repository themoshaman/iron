# Temper scalar differential and mutation validation

## Measured result

Independent deterministic generation exercises the actual import-free guest compiler, its compiled WASM functions and the ordinary host interpreter. The independent oracle evaluates a generated expression tree with exact JS BigInt operations, explicit signed-safe-range checks on every arithmetic operation, positive/negative integer division and remainder, strict Boolean values, short-circuiting and conditional evaluation. It does not call either compiler or reuse their evaluation helpers. Random source inputs and runtime arguments are generated before any guest execution. The resulting source is independently interpreted and compiled. The pinned public `iron bootstrap normal` entry point was also executed, with seed/host-parser/host-codegen flags false.

| Measured metric | Frozen Forge | Temper |
|---|---:|---:|
| Generated source samples | 6,000 | 6,000 |
| Distinct generated exact source strings | 4,507 | 4,507 |
| Directed semantic canaries | 17 | 17 |
| Accepted programs (including repetitions) | 6,017 | 6,017 |
| Actual WASM calls | 30,080 | 30,080 |
| Actual host interpreter invocations | 30,080 | 30,080 |
| Result matches (nontrapping) | 24,020 | 24,020 |
| Trap parity across all three oracles | 6,060 | 6,060 |
| Host error class matched independent expected class | 6,060 | 6,060 |
| Malformed source controls rejected by both | 316/316 | 316/316 |
| Out-of-profile controls rejected by guest | 2/2 | 2/2 |
| Unclassified outcomes in differential | 0 | 0 |
| New semantic canaries killed stable source mutants | 17/17 | 17/17 |

The 316 invalid cases are 16 directed malformed files plus 300 seeded source edits (invalid tokens, missing operands and delimiters, trailing malformed syntax). The two explicit profile exclusions are Text and a 65-local function; these are not claimed as malformed general IRON syntax. Counts exclude separate stack probes below and do not represent unique semantic functions, arbitrary valid IRON source, or a proof of compiler correctness. Guest WASM reports generic traps rather than host-specific error classes; those classes were checked separately against the interpreter (4,315 RANGE, 1,738 ZERO, 7 REFINEMENT per compiler). Guest trap presence, not exception text, is the parity assertion.

Seeds: 1646078625, 2199322707, 3735883969. Node v24.24.0.
- Forge compiler: `1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5`
- Temper compiler: `974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774`
- Full run valid-corpus SHA: `fbe66a691578561899197d933d1ed1a4b8ef17fbb09df665dff026e51de4f55e` (original trap canary labels generic RANGE; exact host classes independently rechecked with corrected labels)
- Malformed corpus SHA: `0a97d44c5a0cc84d5e8a798c92ce4253bee8c4f203b28843dbbe91832788c039`

### Cold stack regression
Source 6,638 bytes, 53 local expressions, previously failed at compiler stack exhaustion. Independently reproduced against Forge pinned stage2. Temper compiles the exact file and executes all three runtime inputs, matching independent oracle and the host interpreter: inputs -3, 0, 2 return 27, -12, -38. A separate 34,393-byte, 60-local stress source previously failed the guest compiler; Temper computes all three exact oracle values (155, -76, -230). Host interpreter refuses this larger source with explicit token LIMIT, so this is **not** claimed as a three-way differential pass. No increase to host quotas was performed.

### Mutation tests
Seventeen independently specified mutations change checked-scalar compiler source in memory: six comparison boundary/opcode changes, three intermediate arithmetic check removals, second and third parameter guard omissions, return guard omission, equality/comparison precedence, lexical branch scope restoration omission, local-slot boundary, and two short-circuit errors. Each builds with frozen Ascension seed; all three mutated stages must be byte-identical, the artifact must differ from the baseline, and a semantic witness must fail. A non-building/not-applied mutant is not a kill. All 17 were stable and killed on Forge and Temper. These are independent local definitions, not asserted identical to the external reviewer's 17 historical mutations.

### Reproduce
```sh
node tools/temper-scalar.js . evidence/temper/bootstrap-fixed-point/stage2.wasm 2000
node tools/temper-mutations.js .
node tools/temper-trap-classes.js .
node --test test/temper-scalar.test.js
# From a layout containing historical Forge alongside Temper:
node tools/temper-scalar.js ../IRON-v0.11.0-Forge ../IRON-v0.11.0-Forge/evidence/gatebreak/bootstrap-fixed-point/stage2.wasm 2000
node tools/temper-old-coverage.js ../IRON-v0.11.0-Forge
```

The regression suite contains three tests; all three pass with zero skips. The full evidence, SHA-identified programs, counters, negative controls, individual mutant witnesses and cold stack results are in `evidence/temper/scalar-*.json`, `evidence/temper/mutations-*.json`, and `evidence/temper/scalar-tests.log`. Intermediate runs are retained and not added to the full corpus totals. No external reviewer result is included in these counts.

### Historical suite mutation comparison

The unchanged historical Forge tests were re-executed with each identical stable Forge mutant supplied in an isolated process preload. Seven semantic tests and the independently pinned historical CLI test matched the selection; the source-mutation provenance and fixed-point structural tests were excluded to prevent incidental kills. Baseline: 8/8 pass. Historical suite killed **7/17**, 10/17 survived, zero unclassified after reporting calibration. The new targeted suite kills 17/17 on both Forge and Temper. The historical result is tied to these independently specified mutants; it is not a reproduction of the external reviewer's planted mutation definitions. The first reporter attempt was unclassified (retained), and the TAP pass revealed that the name pattern selected eight tests including the CLI test, not seven. The corrected classification reuses the exact observed pass/fail/exit counts, with no additional test outcome invented. See `mutations-old-coverage-tap.json` and its retained initial reporter version.
