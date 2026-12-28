# Streamed IRON declaration parser — expanded source envelope

The original small whole-program Pratt parser remains the path for at most 48
tokens (including end) from the admitted guest lexer. For larger token streams
the same IRON grammar now has a separate `streamStatement` path. It consumes a
single declaration from a fixed 96-real-token window plus end marker and
returns its own next cursor, postfix AST rows, and declaration span. Synthetic
end markers cannot serve as the final lookahead for an incomplete expression.
The host never chooses cuts from the incumbent AST; it advances by the actual
guest cursor. Each decoded guest declaration must equal its independent host
counterpart, including original positions, spans and token count, and the
complete guest AST is independently compared once more before any nodes are
committed. Windows are cached only after exact comparison.

This pass covers streams up to the existing 16,000 real tokens / 65,536 UTF-16
source-unit limits for supported declaration shapes. It can consume either
guest lexer engine (IRON or IRON-WASM), or the incumbent lexer's verified
token stream before the larger lexical guest is available; the receipt
identifies the actual lexical engine. One declaration per invocation keeps
private runtime recursion depth independent of total program declarations.
A previous batch prototype exhausted recursion on a deep unary declaration
after many ordinary declarations; that design was not retained.

Each declaration may contain up to 95 real tokens on the ordinary
96-real-token stream window (97 rows including sentinel). A separately
bounded compiler-only profile handles declarations from 96 through 1,023
tokens with a 1,024-real-token window (1,025 rows including sentinel).
The incumbent declaration token count is used only to choose capacity,
never to determine a guest boundary. The wide parser uses the same IRON
grammar with its single declared window guard derived in memory from
97 to 1,025, separately source-hashed and cached. The original guest
source on disk is unchanged. It bootstraps through the existing private
compiler-pass flag, with no dependency on the portable IR compiler.

The only larger resource ceiling is compiler-only value accounting
3,000,000 per wide guest invocation, accessible exclusively through an
internal private Runtime symbol. Normal compiler interpreter step/depth
limits remain 500,000/100, and the ordinary public interpreter's value
budget stays 1,000,000. Normal small windows retain their original budget.
This is a capacity optimization for arbitrary ordinary source, not a
filename, compiler-source, or sample exception. Both original and derived
grammar digests are reported; largeWindows, windowTokens,
compilerDataBudget, peak large-window value/step accounting and profile
identify the actual path. The host AST remains intact on resource failure
for an expanded declaration (guest-declaration-resource-limit), or
declaration above the 1,023-token envelope (outside-guest-token-bound).
Budget annotations now parse in the same guest grammar, including ordered
metadata for max_alloc, max_time, no_blocking_io and all complexity forms.
Static budget proof remains the incumbent semantic checker. Any malformed or disagreeing
guest AST is PARSE_PASS and cannot reach runtime effects. Browser and
private bootstrap paths remain host. No normal public interpreter limit
was changed.

The normal compiler reports `parserPass.streamed`, window count, window
capacity, lexical engine, source SHA, total tokens/rows/declarations/steps and
`committed:true` only after complete validation. Existing small-parser receipt
shape is preserved. The stream code lives in the existing bound parser guest
and bridge and requires no new TCB resource list entry.

Verified: an actual 65,536-unit / 16,000-real-token program (16,001 including
sentinel), 2,669 declarations, every final AST node compared independently
against browser host, output [2665,0,0]. One extra real token or UTF-16 unit is
rejected. Flat 47-term arithmetic, 46-item list, 45 parenthesis pairs,
15-let function, deep unary after 24 ordinary declarations, exact spans across
CRLF/Unicode comments, 64 mixed syntax source differentials, two grammar
mutations including plausible boundary corruption, and actual Clock effect
withholding. Wider deep unary gets explicit resource fallback. Exact
94/95/96 and 927/928/929-token ordinary declarations, a 1,023-token
balanced declaration, renamed and reordered 928-token functions, and
actual full lexer/parser/type/portable lowerer source declarations all
commit the independently compared guest AST. A 1,024-token declaration
explicitly falls back. Direct ordinary execution of the same derived
wide grammar still refuses expanded parser value use at its unchanged
1,000,000 limit. A wide-grammar mutation withholds Clock effect. Deep
or resource-intensive declarations within the token cap can still
truthfully fall back. This is not a whole-compiler fixed-point claim.

Run `node --test test/selfhost-parser-stream.test.js` and the existing
`test/selfhost-parser-full.test.js`; root integration must include both,
rebuild current Lab/queue HTML and refresh SHA256SUMS.

Annotation coverage includes exact normalized complexity forms O(1), O(n),
O(n log n), O(n^degree) with leading zeros, repeated n products through degree
16, annotated public functions/kernels, multiple ordered annotations, and
an actual 928-token annotated declaration. Duplicate/unknown annotations,
bad syntax, illegal degree, unsafe values and static proof failures preserve
the incumbent diagnostics. A plausible altered guest budget degree is
withheld before any Clock handler. The same 1,023-token declaration cap and
private compiler-only resource ceiling remain unchanged.
