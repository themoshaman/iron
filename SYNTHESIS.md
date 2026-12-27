# Contract-driven synthesis (IRON 0.6)

~~~iron
@max_alloc(0) @complexity(O(1))
synthesize fn score(x: Int[-4..4]) -> Int
ensure output == x*x + 3
~~~

Run **node iron.js synthesize examples/synthesis/score.iron -o NEW_DIR --native**. The optional native flag compiles and checks every case on Linux x86-64. The default synthesizes review material only. On success, the new directory contains request.iron, candidate.iron and proof.json. Native validation additionally includes the checked executable; it does not install or deploy it.

This front end is intentionally separate from ordinary IRON source syntax. A synthesis request has one pure function signature, one to four bounded integer parameters, an integer output, optional output bounds, and one to eight mathematical ensures. At least one ensure must constrain output. The compiler contracts and budgets supplied with the signature are retained; absent allocation and complexity budgets default to zero allocations and O(1). Integer/boolean arithmetic over addition, subtraction and multiplication, comparisons, logical and/or/not and conditionals are supported in the specification. Division, effects, recursion, foreign values, arbitrary function calls, English instructions, and unbounded input domains are not supported.

The bounded deterministic grammar uses variables, nonnegative literals from the request plus 0, 1 and 2, arithmetic +, -, *, and a single conditional comparing terminals with small arithmetic branches. Arithmetic trees contain up to seven expression nodes; conditional branches contain up to three each. Safe arithmetic subexpressions are required on every domain input; this is deliberately stricter than just reachable-branch safety. Equivalent vectors are coalesced, retaining a lowest-cost safe representative. Search caps are reported, and grammar exhaustion only means no expression in this finite grammar was found, not that arbitrary programs cannot implement the contract.

For a direct equality with output on one side and a pure mathematical expression on the other, its exact value is calculated independently for every bounded input. Otherwise the output must have explicit finite bounds. Two valid outputs at the same input prove underconstraint; no feasible output for an input in the complete bounded check proves unsatisfiability. Unbounded inequality-only output permits a small probe for two valid witnesses but never yields a proof of uniqueness or impossibility from sampling. The system will ask for a finite output bound or an exact equality if probes do not establish ambiguity. All underconstrained results withhold the candidate.

The accepted candidate is freshly compiled by IRON's existing checker, evaluated over the complete input Cartesian product and independently checked using the actual Z3 shared library for: nonempty input domain, universally satisfying the mathematical contracts, uniqueness, and safe reachable intermediate arithmetic. Every proof requires the expected SAT/UNSAT result, not an inference from search samples. Missing or inconclusive Z3, finite-domain mismatch, invalid compiler budgets and unsupported constructs withhold the source. Existing simple ensure clauses are retained as compiler checks; extended mathematical ensures are preserved as exact source comments plus proof-sidecar obligations. They are not silently claimed as live core-compiler ensure checks.

A proof is only as expressive as the stated contracts. It does not establish unstated user intent, general program synthesis, arbitrary algorithm optimality, whole-program safety, or physical latency. The candidate is reviewable source, not an automatically approved change.
