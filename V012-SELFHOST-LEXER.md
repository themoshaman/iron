# IRON lexical frontend, v0.12 candidate (second self-host lane)
The pure `std/lexer-pass.iron` computes raw token boundaries, token classes,
and UTF-16 line/column/offsets for complete bounded source. It covers the
incumbent lexical grammar: ECMAScript Unicode whitespace; # and // comments
ending at LF; decimal integer runs; ASCII identifier and reserved keywords;
quoted strings with regex-equivalent handling of escaped characters and
unclosed strings; all single- and double-character punctuation. UTF-16
surrogates are kept as source units, as in the JS parser. JSON string semantics
and safe integer conversion remain ordinary parser responsibilities.

The JS bridge supplies only raw UTF-16 units, slices guest-specified spans,
validates shape, and compares exact guest tokens (including end marker,
positions, classes, text) with the separate original regex lexer. For
lexical faults it compares the original host error location/message and
withholds all output; the standalone tests additionally compare the full
guest prefix before the fault. Actual normal Node compile consumes the
verified guest token array in Parser. The existing JS declaration/expression
parser, scope, semantic checking, and downstream backend still run. An
incorrect or malformed guest result, or guest runtime failure inside the
eligible envelope, withholds compilation as LEX_PASS, not silent fallback.
Source bytes are strict UTF-8 SHA-256 pinned; cache keyed by exact source
and guest hash, with parity checked again even on hits. Private bootstrap
compilation and browser explicitly retain the host lexer. Eligible bounded
syntax sessions commit the full guest array too (while keeping the independent
per-definition checker cache); larger sessions keep their original host
incremental reparse. Public parse() and editor-only frontend are still host.
The verifier/proof/physical-continuation TCB binds the new guest and bridge.

Eligibility: at most 192 UTF-16 units, irrespective of codepoint count.
The interpreter's cumulative value budget prevents unrestricted dense
lexical accumulation. Larger source uses the existing tested host path
and explicitly reports outside-guest-utf16-bound; no partial guest claim.
The source scanner uses bounded recursive batches of 16 lexemes and
16-unit scan chunks, without new host operations or a source token oracle
as input. The bounded standalone scanner validates raw code-unit inputs.
The receipt identifies the IRON pass, committed token count (including end),
source digest, UTF-16 units, guest steps and host validation.

## Reproduce
```sh
printf 'emit 1+2\n' | node iron.js run - --json
node --test test/selfhost-lexer.test.js
npm run test:source
```
Focused tests independently compare whole grammar and UTF-16 coordinates,
320 seeded arbitrary lexical streams, 120 actual valid compiler executions,
seven actual diverse program AST/results, invalid display and semantic
diagnostics, maximal bounded dense/long inputs, mutation of guest token or
fault before effects, and deterministic cold/warm receipts. This is a
bounded lexical frontend, not a full general compiler fixed point. The
primary remaining gates are the full declaration/expression parser,
symbol resolution, source typing/effects/contracts/ownership and complete
self-hosted lowering, with unbounded production-grammar resource support.
