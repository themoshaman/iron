# Repair clinic

Run from the root folder. Each command writes a new directory. Do not reuse an existing destination.

~~~sh
node iron.js run examples/clinic/empty.iron --heal interpreted-run --json
node iron.js supervise examples/contracts/rate.iron 0 0 -o native-run
node iron.js replay --json native-run/failure.irontrace
node iron.js heal native-run/failure.irontrace -o second-review --smt
~~~

The failing run and the single-failure replay intentionally exit 2. Inspect failurePoint.locals, failurePoint.stack and the error code in the JSON response. The supervisor exits 0 when it has reproduced a controlled trap and verified a candidate. It compiles its own Linux executable in a private temporary directory. It runs no binary supplied by a trace.

The .patch targets program.iron in the report folder. The candidate is already stored separately. Review the fallback rule before accepting it. An unsupported automatic repair leaves the recording and a withheld status in the CLI response. For a recorded manual-review proposal, omit --smt to use the finite checker alone.
