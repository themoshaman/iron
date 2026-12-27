# Temper bootstrap hardening (v0.11.1)

The existing **checked scalar IRON Gatebreak profile**, not the complete IRON language/compiler, has been repaired following C and Neon High's review. Historical Ascension seed and Gatebreak stage evidence are unchanged.

## Reproduced defect

On fresh Node processes, the original import-free stage2 (`1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5`) refused ordinary valid function source because recursive per-byte body scanning exhausted the WASM call stack. A working minimal repro is a 6,638-byte function containing 53 let declarations, each with eight repeated arithmetic fragments. The old cold compiler emits `Maximum call stack size exceeded`; the new cold compiler compiles it, and executes the emitted function with the result matching the host interpreter. The original reviewer-style 34,571-byte function with 60 lets and 40 repetitions per declaration now also compiles and executes. Separately, an entirely valid 5,000-byte line comment hit the old cold stack limit.

## Repair

In `std/bootstrap-gatebreak.iron`, replace the linear recursive scans of whitespace, line comments and brace-delimited bodies with bounded divide-and-conquer scans over the input range. Cursor jumps across recursive partitions preserve comments, including braces within comments, and the brace-depth word is temporary and separate from parser state. The same bounded scan mechanism is used for identifiers, byte equality, copying export names, and leading-zero normalization before checked literal accumulation. Scanning stack depth is logarithmic in input length (rather than linear in byte count); no full-parser or universal recursion/resource bound is claimed. Other deliberately bounded grammar/code emission limits are unchanged: ASCII source 65,536 bytes, 256 functions, eight arguments, 64 local slots per function, fixed output buffer. Unsupported grammar and invalid or over-limit input are refused; host loader catches guest exceptions rather than running a fallback. Highly nested grammar and excessive expression recursion remain bounded by the guest/host execution stack, not a proven independent parser-depth budget.

## Verification

`node --test test/bootstrap-gatebreak.test.js`: 16/16 passing. Existing differential checks and pinned no-host-compiler CLI test remain intact. Added cold subprocess original-vs-fixed repro, exact 65,536-byte whitespace/comment/leading-zero source, nested real braces and braces within comments, 5,000-character identifiers, malformed unterminated brace/comment cases, and 65,537-byte rejection. Added C's all-six-comparison edge matrix, Int[0..5] guard for every one of eight arguments, overflow-before-comparison, precedence, branch-local scope and 64-local acceptance/65-local rejection. Added Neon High's intermediate-overflow, 2^32×2^32 overflow, high/low and i32-truncation comparisons, and short-circuit active/trap controls. Arithmetic and semantic cases were regression passes, not extra confirmed defects.

```
Source (36,480 bytes)
e2f68df69d1126551f62fce90bb4e495d21a86ee3b1670788ba635d51e2bd937

Stage1 = Stage2 = Stage3 (29,681 bytes each, zero imports)
974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774
```

Seed remains the pinned Ascension binary. Stage1 is compiled from actual revised source by the seed; stage1, then stage2 compile that same source; exact stage bytes are compared. The existing altered-source regression and pinned standalone CLI prove no host parser/codegen fallback. Full general compiler self-hosting is still unresolved.

Evidence: `evidence/temper/bootstrap-fixed-point/` contains the exact revised source, three stages, and receipt. `evidence/temper/bootstrap-gatebreak-tests.log` contains the 16 tests. `evidence/gatebreak/` retains historical Gatebreak evidence, not relabeled for this patch.

### Corrected independent C review

C additionally minimized a cold Node 22 whitespace-only repro to a function with 3,056 consecutive spaces (3,055 passed on that run). Stack thresholds depend on engine and warm state, so the retained stable regression uses 40,000 spaces in distinct cold subprocesses: historical stage2 must report stack overflow; Temper stage2 must compile and return 1. A separate cold 1,565-short-comment-lines case also returns 1. C's original 60-line long arithmetic source is not a valid full host-interpreter differential because it exceeds that interpreter's token limit; the larger guest-only check remains scoped as such. The shorter 6,638-byte test retains a host-oracle differential. C independently reported eight mutation kills (comparison boundary, intermediate subtraction, later argument guards, precedence, branch scope and artificial local cap); we make no claim that the independent suite is identical to the Temper mutation suite. Our implementation is divide-and-conquer rather than C's separate 256-byte chunk prototype. The compiled stage hashes are unchanged by these additional tests.
