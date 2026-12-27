# IRON language guide

## Programs and values

A file contains declarations, named checks, guards and emitted expressions. Whitespace separates tokens. A semicolon can end a declaration. Use # or // for line comments and double quotes with JSON escapes for text. Function and gate names can refer forward. Values appear before their uses.

~~~iron
input quota: Int[1..100] = 12
fn cost(x: Int) -> Int { x * 2 }
let totals = [cost(i) for i in range(1, quota + 1) if i % 2 == 0]
emit totals
~~~

- Int uses safe integers from −9,007,199,254,740,991 through 9,007,199,254,740,991. Division truncates toward zero. Remainder follows the dividend. Division by zero and overflow stop the program.
- Bool uses true and false. Text holds a string. A homogeneous list is written [Int], [Text] or [[Text]]. Give an empty list an explicit type when none can be inferred.
- Decision values originate in a gate. They cannot arrive as external inputs.
- fn bodies and if branches allow local let bindings and return the last expression. There is no implicit global capture. Recursive functions are allowed within the call limit.
- From low to high precedence the operators are or, and, equality and membership, ordered comparisons, addition and subtraction, multiplication and division and remainder, then unary not and negation. Use parentheses around membership with not. Equality compares scalars of the same type. Plus also joins two texts or two lists of the same type.
- Inputs are JSON object fields. Missing required values, extra keys and mismatched types fail before output. Input declarations can supply defaults.

## Decisions and checks

~~~iron
gate safe(count: Int, proof: Bool) {
  need proof else "Evidence missing"
  need count >= 3 else "Too few reviewers"
}

verify "No release without proof" for n in range(0, 5) {
  not allowed(safe(n, false))
}

guard safe(3, true)
emit "Ready"
~~~

This small example checks a count. The full revision example matches individual reviewers, revisions and outcomes. It still trusts the caller to authenticate them. The runtime does not prove that a named person or model submitted a vote.

A gate returns a decision with all failed reasons in source order. Its conditions and reasons are pure. A verify block expects Bool. Independent finite domains form a Cartesian product with the rightmost variable varying fastest. Empty domains fail. Evaluation stops at the first counterexample. Each named check establishes a result only for its listed cases.

Bindings and checks evaluate in source order. Guard and emit capture references to immutable values at their declaration sites. All guards wait until checks finish. Output evaluation waits until every guard allows. An error during output evaluation discards the buffered output. Already completed external requests cannot be undone.

## Ownership and editing

~~~iron
let old = [2, 4, 8]
let updated = edit old as tmp {
  set tmp[1] = at(old, 1) + 1
}
let result = move updated
emit result
~~~

An edit creates a private copy of a scalar list, checks each index and publishes the resulting value. The edit name is legal only as the destination of a set in this block. Right-hand expressions can read the original snapshot. A later write to the same index wins. A move consumes the source binding in the current lexical environment. A child block starts with its own bindings to immutable values. Consuming a child's local binding leaves the parent's value intact. There are no user lifetime annotations, mutable shared references or raw pointers.

## Effects

~~~iron
use Clock.now as tick
use Random.draw
fn jitter() -> Int { draw(20) }
pub fn sample() -> Int needs { Clock, Random } {
  tick() + jitter()
}
emit sample()
~~~

An import gives one service operation a local name. The checker computes a closed set of effects for each function, including transitive and recursive calls. Public functions require an explicit, exact contract, even the empty needs {}. Private functions can omit it. Effectful calls are legal inside functions and emit. Expressions executed in preflight must be pure.

| Operation | Signature | Result contract |
|---|---|---|
| Clock.now | () → Int | Host time as an integer |
| Random.draw | (Int) → Int | Result in [0, limit) |
| Fs.read | (Text) → Text | Supplied by embedding host |
| Net.get | (Text) → Text | Supplied by embedding host |
| Compute.Gpu.map | (kernel name, [Int]) → [Int] | Same length as input, within inferred output interval |

The CLI can explicitly enable selected native, Python and GPU handlers. The embedding host can supply other implementations. IRON programs cannot open files or contact a network by themselves. The default CLI supplies no service capabilities. Host handlers are synchronous and trusted. Their inputs are copied. Their output types and supported ranges are checked. The compute contract cannot determine whether a handler really ran on a GPU or calculated the right answer.

~~~js
const Iron = require('./src/iron')
const session = Iron.session()
const source = 'use Clock.now emit now()'
const first = session.execute(source, {
  trace: true, handlers: { 'Clock.now': () => Date.now() }
})
const again = session.execute(source, { replay: first.trace })
console.log(first.output, again.output)
~~~

The JS API uses mode for run, check or verify, strictTypes for checked intervals, and policy for mandatory guard and verification declarations. A session reuses function type checks across edits. Every execution still recomputes runtime decisions.

## Ranges, fixes and limits

A leading mode strict checks simple integer intervals in addition to normal static type and effect checks. The default mode script checks refined arguments and results dynamically. Both enforce runtime constraints on external inputs. Direct constants, arguments with known ranges, simple top-level values, negation, plus, minus and multiplication are understood by the interval checker. Complex branches and local deductions can be conservatively rejected in strict mode. Kernel declarations always require statically bounded arithmetic.

Run check with --json for a diagnostic. The optional fix has a syntax node, kind, replacement and zero-based UTF-16 start and end offsets. End is exclusive. Line and column are one-based. The fixer rederives the edit from the current syntax and checks the result before writing a fresh copy. Supported cases include a missing or stale effect row, a quoted integer or boolean in a typed slot, and a positive integer literal outside a proven range. Clamping changes data and declaring an effect changes the contract. Review both before adopting the copy. A successful static check cannot establish the intended behavior.

| Built-in | Meaning |
|---|---|
| range(a, b) | Integers from a up to b, excluding b |
| at(xs, i), len(xs) | Zero-based checked access and list length |
| unique(xs) | Preserve first occurrence of each scalar |
| sum(xs), all(xs), any(xs) | Integer sum, universal and existential boolean checks |
| abs(x), min(x, y), max(x, y) | Integer arithmetic |
| str(x), join(xs, separator) | Scalar to text and joining a text list |
| allowed(d), reasons(d) | Boolean decision and list of failure messages |

Limits include 65,536 source characters, 16,000 tokens, 4,096 items per list, 16,384 characters per text, 10,000 verification cases, 100 nested calls, 500,000 evaluation steps and separate value, trace and output budgets. Use external resource isolation before running untrusted programs. The pre-alpha interpreter is not a security boundary.

## Additions in 0.3

Py is an opaque Python object reference. Python.module, Python.call, Python.apply, Python.attr, Python.values, Python.text and Python.integer require the Python capability. Native.call requires Native. See INTEGRATIONS.md for explicit grants and limitations. The standard compute import is use std.gpu.map as gpu. Compute.Gpu.map remains accepted. Both infer the same Compute.Gpu capability.

The text built-ins trimEnd, width and starts support the IRON-authored lint and format passes in std/. Width counts UTF-16 code units. The formatter normalizes trailing spaces and repeated blank lines. The linter receives declaration, reference and effect facts from the frontend. It reports simple unused names and policy warnings. It does not perform whole-program reachability analysis.

### Portable replay

~~~js
const Iron = require('./src/iron')
const source = 'use Clock.now emit now() / 0'
const { report, tape } = Iron.capture(source, { handlers: Iron.simulation() })
const reproduced = Iron.replay(JSON.parse(JSON.stringify(tape)))
console.log(report.status, reproduced.replayed, reproduced.frames.at(-1))
~~~

Capture records both successful and failed runs. Replay evaluates the IRON source using recorded effects without invoking any real service. A divergent result is an error. Traces are private debugging material. The file format contains source and input values.

## Additions in 0.4

Read **CONTRACTS.md** for the exact proof and allocation rules. Annotations go before the function or kernel declaration. Postconditions follow the return type and any needs clause.

~~~iron
@max_alloc(0) @no_blocking_io
fn rate(passed: Int[0..31], total: Int[0..31]) -> Int
ensure output >= 0 {
  if total == 0 { 0 } else { passed * 100 / total }
}
~~~

**number(text)** parses a trimmed signed decimal integer within the safe integer range. Leading plus signs, leading zeros in multi-digit values and fractional notation are rejected. **SQLite.count** is a host-defined operation in the queue application. **Native.record**, **Native.string** and **Native.callback** are typed ABI operations. Their permitted shapes are in INTEGRATIONS.md.

**std/ast.iron** consumes indexed syntax-tree columns from the frontend. It traverses each binding's lexical interval, classifies local uses and moves the resulting tag array into the final reporting pass. Large functions can receive LINT_LIMIT. The checker now identifies the destination and source line of a moved value in a NAME diagnostic. The frontend remains implemented in JavaScript.

**iron replay --json** returns failurePoint when a recorded expression fails. It includes the active stack and innermost locals. Fields in frames provide earlier bindings and effect results. A parse failure has no executing frame.

For an expression failure the callers array also gives each suspended caller's line, column and locals. The innermost frame is in failurePoint.locals. The caller snapshot uses a separate bounded display budget. If it cannot include all suspended callers, callersTruncated is true.
