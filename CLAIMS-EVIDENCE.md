# Release claim → evidence matrix

The facts in this table are from exact earlier development tree
`01e043597a2028a6f5c619fb3b290fda4e7efeb9`, not final v0.12.0-rc.1
acceptance. Final RC results require the exact versioned source and matching
fresh receipts in [SOURCE-ACCEPTANCE.md](SOURCE-ACCEPTANCE.md). Evidence
archive names and SHA-256 values below identify historical separately
retained evidence, not files claimed to be inside this source ZIP.

| Scoped statement | Evidence and measured result | Excluded interpretation |
| --- | --- | --- |
| Source/provenance verification | Closure verification archive: 369/369 local Linux source tests, 39/39 optional proof/provenance/WASM-proof tests, zero failures/skips, 487 file hashes before and after. | Not final RC counts; not full native/hardware certification or hosted CI. |
| Fixed compiler components and semantic cohort | Closure archive: 6 portable and 6 raw/scalar component artifacts over 3 stages (36 artifacts); exact artifact hashes across selected Linux and Windows x64. Guest semantic cohort 12,961 token rows, 119 declarations, 6,139 typed nodes, 11,420 guest type tapes, 7,470 lowering instructions; exact independent post-stage typed AST/artifact parity. | Not a complete general compiler fixed point; host preparation, post-stage ordinary oracle, syntax/AST transport and VM remain. |
| Actual semantic refusal controls | Audit archive: 15/15 expected refusal checks (six mutants, forbidden ordinary entry, eight invalid/unsupported inputs); eight real invalid CLI controls exit 2/write no artifact, one valid control writes. Strong falsifier archive: incorrect incumbent `[[[Int]]] → [[[Bool]]]` accepted while fixed artifacts matched; semantic typed AST comparison withheld it. | Not exhaustive proof, not a claim byte equality independently validates types. |
| Stage process evidence | Audit archive: JS/Node-level stage guard; four instrumented API logs across two clean Linux extractions with zero Node child-process calls; kernel ptrace denied on prior baseline. | No syscall trace or OS-level isolation; does not rule out arbitrary already-loaded host code. |
| Resident incremental rechecks | Audit `resident/expected-vs-actual.json`, `derive-sets.py`, original 19-phase verifier. Same 177-module IRON-only fixture: unused export before 129/after 1 rechecks, used export before 129/after 65; exact clients/descendants verified. | Not Blood, not fresh/warm CLI latency, not general graph scaling guarantee. |
| Matched historical Blood checker comparison | Threeway archive: 357 observations, separate correctness-64 / timing-256 / timing-1092. 1092 fresh project-cache median IRON 749.519 ms vs Blood 1299.154 ms; warm unchanged 174.471 vs 6.797 ms. See [BENCHMARKS.md](BENCHMARKS.md). | Not final RC numbers; not OS-cold, resident latency, equal generalized assurance, whole-language superiority or runtime benchmark. |
| Bounded Stockroom application | Closure archive `stockroom-closure-stress.cjs/json/log`: 80 separate locked invocations x 128 movements, 32 SKUs, 10,240 synthetic events, all per-batch expected/actual outputs matched, two late invalid controls withheld without effects. | Not one large invocation, persistent state, cross-batch uniqueness, production warehouse deployment or throughput claim. |
| Scoped repair research | Closure receipt records separate prototype 1,024-case recheck, 12 safe-boundary cases and two overflow policy refusals. | Not integrated main-tree general autonomous repair or unrestricted native/runtime recovery. |
| Linux/Windows portable reproducibility | Closure archive, Windows evidence nested ZIP; Node 24.24.0, Windows x64 isolated npm 11.21.3, 3/3 portable tests; matched exact stage artifacts. Two clean Linux extractions matched. | Mac unvalidated, not all OS/architecture configurations or a native SDK/hardware claim. |
| Apache-only source scope | LICENSE, LICENSE_SCOPE, NOTICE, THIRD_PARTY_NOTICES, source distribution manifest. Apache-2.0 original project source, separately licensed optional dependencies. | No MIT dual license and no blanket re-licensing of dependencies or historical native binaries. |

## Historical artifact identifiers

| Evidence archive | SHA-256 |
| --- | --- |
| `IRON-v0.12.0-closure-candidate-source.zip` | `1b6414a7f8be7ed064699128d58035aba4868da714d93f756a3a4bc59e6b78a9` |
| `IRON-v012-closure-candidate-verification.zip` | `eea148c565cc11b125b9ed97d4a8d201f2b4bcc5628f0cdc9c76a22085c3e79c` |
| `IRON-v012-evidence-audit.zip` | `0f79243a622a8f93ea6950acf95cad81d4be72a1cf688ff35ceb7b784bbd31f3` |
| `IRON-v012-Incumbent-Type-Falsifier-Evidence.zip` | `028fb7be4556de20aab9052ff3a388af70c20a16d46c136effa26d3f1b669fe4` |
| `IRON-Threeway-Matched-v012-Updated-Final.zip` | `1296d0956ec1f977ff6a274f03b88d91e2c6566f5c70df0bda40b9a29578909f` |

See [REPRODUCIBILITY.md](REPRODUCIBILITY.md) for source commands. Do not
present a claim as independently reproduced from a source release merely
because the historical evidence identifier is listed here.
