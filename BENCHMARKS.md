# Matched checker benchmarks — history and methods

**Not final RC timings.** All measurements below refer to the exact earlier
private 0.12.0 development source tree
`01e043597a2028a6f5c619fb3b290fda4e7efeb9`, source archive SHA-256
`1b6414a7f8be7ed064699128d58035aba4868da714d93f756a3a4bc59e6b78a9`.
Final v0.12.0-rc.1 matched reruns must be reported separately against that
exact final source. Any source change invalidates a claim about the tested
tree. Do not describe these as final RC performance.

## Matched 1,092-module synthetic checker result

Medians in milliseconds on the earlier exact three-way comparison; 8,736
functions and 818 direct hub clients. Each lane uses a matched logical graph.
The frozen IRON reference is v0.11.2, commit
`6874629b78b719570b90131b337eb438844222a6`. Blood is the separately
obtained official v0.0.25, commit
`427981f4d5a53da52eaa1f70b75170bd23c2de46`; no Blood binaries are redistributed.

| Regime | Frozen IRON v0.11.2 | Earlier IRON 0.12.0 | Blood v0.0.25 | Samples/lane |
| --- | ---: | ---: | ---: | ---: |
| Fresh project cache | 1150.131 | 749.519 | 1299.154 | 5 |
| Warm unchanged | 176.514 | 174.471 | 6.797 | 6 |
| Warm leaf body edit | 187.161 | 191.203 | 21.553 | 6 |
| Warm hub body edit | 178.492 | 184.755 | 20.500 | 6 |
| Fanout invalid signature edit | 156.539 | 172.090 | 510.615 | 5 |
| Fresh invalid control | 703.144 | 534.481 | 1181.342 | 5 |
| Fanout repair | 187.285 | 181.250 | 21.017 | 5 |

In this historical fresh-project-cache regime, IRON's median was about
1.73× faster than Blood's; in the warm unchanged CLI regime Blood's median
was about 25.67× faster than IRON's. These are opposite outcomes on the same
matched workload, not a universal winner. Fresh cache does not mean
OS-cold: Blood used its prepackaged standard store. Each measured command is
a fresh CLI process including startup, including warm-cache cases.

The exact three-way evidence contains 357 total command observations:
45 correctness-only observations at 64 modules, 183 primary observations
at 256, and 129 secondary observations at 1,092. Correctness smoke timings
are excluded from the performance comparison. Lanes ran serially with
recorded randomized order on a shared AMD EPYC 9V74 host (9 visible CPUs;
secondary one-minute load 1.037–1.473). CPU quota data was unavailable.
Each run gated verdict, cache state and direct diagnostic completeness;
input bytes were restored. The tests compare the IRON Tier 1 frontend with
Blood's type/ownership checker, **not equal general proof or linker
assurance**. Neither includes general native execution or runtime throughput.
Report fresh/warm/edit/refusal/repair separately; do not average them into
one ranking.

Evidence archive (historical):
`IRON-Threeway-Matched-v012-Updated-Final.zip`, SHA-256
`1296d0956ec1f977ff6a274f03b88d91e2c6566f5c70df0bda40b9a29578909f`.
The external evidence contains raw receipts, recorded inputs, summaries,
original JSON hashes and instructions: `python3 verify_updated.py .` and
`python3 matched-final.py --help`. The official pinned Blood release
archive digest is
`0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84`,
binary digest
`1b4f8035447afe307ce1c48239579948ddab8b0014e09f44661e7eafd63192de`.
These are evidence identifiers, not bundled tools or download links.

## Resident incremental rechecks: different experiment, not Blood

On the same 177-module **IRON-only** resident fixture, the independent
19-phase before/after verifier and fixture-specific graph oracle agreed:

- Unused export return/effect edits: before rechecked hub + all 128 spokes
  (129); after rechecked hub only (1) and reused 128.
- Used export return/signature/arity/effect/refinement edits: before 129;
  after 65 (hub + exactly 64 callers), reusing 64 unaffected spokes and
  blocking exactly the 48 reverse-dependency descendants as appropriate.

These are actual recheck **counts**, not timings or an IRON-vs-Blood result.
The persistent key remained complete. The audit retained expected and
actual module sets, exact semantic records, uncached CLI parity, and
persistent reopen hit controls. See the historical independent evidence
and [claims-to-evidence](CLAIMS-EVIDENCE.md). No production-wide scaling
or cache-timing claim follows.

## Final RC comparison

Pending the final exact-source matched rerun. Record source/tree/archive
identity, tool pins, per-lane medians and sample sizes before making any
new RC performance statement.
