# Bounded work annotations (God Sent)

~~~iron
@complexity(O(n log n))
@max_time(50000)
fn plus(xs: [Int]) -> [Int] {
  [x + 1 for x in xs]
}
~~~

Check the program with **node iron.js check FILE --json**. The guarantees[].work field records the conservative polynomial, its degree, maximum input size and maximum work units. In this example the proven upper bound is 3 + 6n, with 24,579 abstract work units for the maximum scalar list length 4,096.

- @complexity(O(1)), @complexity(O(n)), @complexity(O(n log n)), and polynomial @complexity(O(n^k)) for integer k from 1 through 16 are supported. Repeated multiplication (O(n*n)) is accepted. The analyzer proves upper bounds, not tight asymptotic classifications. For O(n log n), a linear proof is sufficient; genuine logarithmic terms are not yet derived.
- n is the sum of top-level scalar-list argument lengths. Each list length is bounded by n for the symbolic proof. In finite work checks, n is capped by the runtime list limit times the number of list arguments.
- @max_time(N) means N **abstract guest work units**, not milliseconds, native instruction count, hardware cycle budget or elapsed-time WCET. The checker evaluates the polynomial at the worst allowed input size. It may conservatively reject a program that is actually cheaper. A real WCET proof requires a specified target architecture, code generation, runtime, scheduler, memory model, and hardware validation, none of which this proof supplies.
- A work unit is charged for each abstract expression; additional units bound list scans, copies, outputs, map iterations, call arguments, local bindings and writes. Both conditional branches and short-circuit operands are counted. This cost model does not measure host implementation copies, allocator overhead, memory traffic, compile time, JSON serialization, debug tracing, argument validation or I/O.
- The proof fragment is pure, non-recursive Int/Bool functions or kernels and scalar [Int]/[Bool] lists. It supports integer arithmetic and comparisons, scalar-list comprehensions, direct list literals, edit copies, concatenation, membership, conditionals, local bindings, bounded literal ranges, len/at/abs/min/max/sum/all/any and transitive calls in the same fragment. Unproved shapes, recursion, host effects, text/foreign values, nested lists, dynamic ranges and unsupported builtins fail closed. The proof is conservative even for inputs that would trigger an ordinary runtime range, indexing, resource or zero-division error.
- Existing @max_alloc and @no_blocking_io contracts still apply independently. An abstract work proof is neither a native safety proof nor a guarantee that execution terminates successfully for every input.
