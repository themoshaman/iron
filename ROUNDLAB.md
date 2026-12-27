# IRON TEMPER — ten-round QA

C and Neon independently proposed QA cases; C tested Gatebreak v0.10, not this build, and Neon supplied source-like test specifications. the implementation reviewer reproduced cases against private TEMPER and changed only demonstrated ordinary implementation deficiencies.

1. Malformed blocks and sibling functions: controlled diagnostics.
2. Lexical scope: duplicate-shadowing rejection and no local leakage.
3. List indexes: empty, negative, end and valid endpoints.
4. Imports: deterministic collision, distinct controls.
5. Incremental recovery: valid → erroneous → repaired; fresh-check parity.
6. Exact JSON input for ordinary run and script: reject rounded/underflow fractions and ambiguous duplicate keys; exact safe integral decimal or exponent spelling is accepted.
7. CLI options: require nonempty values; reject extra formatter/linter parameters.
8. Formatter: handle large line counts and preserve semantics. LSP validates saved verified package entries; intentionally defers full graph analysis for unsaved or invalid-lock buffers.
9. Package errors: retain source code, file, line and column; byte-locked file checkout policy retained. Automatic EOL conversion prohibited for .iron, iron.json and iron.lock; intentional changes require explicit reviewed lock update.
10. Deterministic synthetic trace recording and valid replay match.

No native platform or full-language bootstrap claim has changed. No public posting or release.
