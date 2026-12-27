# IRON 0.4 contracts

## What the checker promises

~~~iron
@max_alloc(0) @no_blocking_io
fn tick(balance: Int[0..500], cost: Int[0..20]) -> Int
ensure output >= 0 {
  if balance >= cost { balance - cost } else { 0 }
}

fn copy(input: [Int]) -> [Int]
ensure output.len == input.len {
  [x for x in input]
}
~~~

Use **node iron.js check examples/contracts/tick.iron --json** to see the proof methods, bounds and case count. The checker runs before any guest effect can execute.

- A budget goes directly before a function or kernel. A public declaration can use **@no_blocking_io pub fn**. A postcondition follows the return type and any explicit needs clause. Multiple ensure clauses are allowed.
- **@max_alloc(n)** counts IRON value constructions in a conservative walk of the body and called functions. List literals, edit copies, text or list concatenation and allocating built-ins each count as one. Calls count per call site. Both branches count. Comprehensions, recursive cycles, host effects and gates have unknown cost and fail finite budgets. A literal already in the program costs zero. This bound does not measure heap bytes, runtime implementation allocations, stack use, cache behavior or elapsed time.
- **@no_blocking_io** rejects every transitive host effect, even one that might be synchronous and fast. Pure recursion can still be expensive. A missing or contradictory public effect contract may be diagnosed first.
- **ensure** accepts comparisons between integer literals, argument names, output, and list lengths using ==, !=, <, >, <= and >=. These are parsed expressions with precise semantics. There is no free-form English interpreter.
- For a pure function with bounded integer inputs the checker enumerates the complete Cartesian product, up to 16,384 tuples per clause and the ordinary runtime step and data limits. The first counterexample or inability to discharge an obligation stops compilation. The tick example checks 501 × 21 = 10,521 pairs. Interval reasoning can prove certain kernel bounds without enumeration.
- A special structural rule proves **output.len == input.len** on normal return for direct returns, edits, unfiltered list comprehensions over that parameter and conditionals with two proven branches. This rule permits an indexing failure or resource exhaustion before return. A filter changes the proof obligation and is refused.
- Compile-time checking and execution share an evaluator. Correctness depends on that evaluator. Even a discharged contract can omit an important business rule. Passing these checks provides no whole-program proof of memory safety.

## Repair rule

The recorded program must reproduce a ZERO fault on a pure function with a nonnegative, finite integer domain. The body must be a single-line quotient with an argument as its denominator. IRON proposes a zero fallback and adds **ensure output >= 0**. It checks every previous success for identical output and every repaired fault for the same original fault location and a zero denominator. Any mismatch, new check failure, changed effect sequence, extra host request or unused event withholds the proposal. The old and proposed source stay separate.

The native supervisor, automatic --heal path and queue demonstration also require an independent solver pass. **node iron.js heal TRACE -o REVIEW --smt** requests it explicitly for an existing recording. The CLI reconstructs a restricted arithmetic formula from both typed syntax trees in verification/repair.py. Its Z3 obligations cover preservation, fallback, nonnegativity and domination of division by a positive-denominator guard. A satisfiable zero-input case is required. Unsupported terms or solver timeouts stop that path. The supported fragment uses integer addition, multiplication and a single quotient over nonnegative arguments. The browser runs the exhaustive evaluator and recorded regression without Z3.

The example assumes an empty queue should display 0%. A different product might display “no data” or reject the request. Treat the generated patch as a review candidate. None of the tools install an update, contact a language model, edit production source or approve a new permission.
