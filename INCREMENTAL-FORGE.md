# Forge Tier 1: incremental editor checks, not release proofs

Forge provides an explicitly advisory frontend check and persistent
content-addressed workspaces. Tier 1 does syntax, actual IRON type checking,
lexical ownership checks (moves, edit loans), strict refinements where
requested, and static transitive effect checking. It never enters the guest
runtime, normal contract/budget prover, linker, optimizer, IR emitter,
codegen, signing, or native sandbox generation. A result always carries
`executionAuthorized:false`, `proofs:"deferred"`, and
`generatedArtifacts:0`. It is not a runnable or proof-carrying artifact.

## Check a file

```sh
iron check main.iron
iron check --tier1 main.iron --json
iron check --tier1 main.iron --no-cache
iron check --tier1 main.iron --strict
iron check --full main.iron
```

The ordinary file editor check defaults to Tier 1 in Forge. `--full` restores
the existing bounded compile-time contract and budget verification for a
normal file; locked package entry points and explicitly requested policy
checks retain their existing validation path. Use the separate release
verification/build/run commands where appropriate. Do not interpret a Tier 1
success as permission to run an unverified native artifact.

Source header directives such as `@sandbox` or `@replayable` are validated
by the actual Forge progressive directive adapter, not ignored. Header
normalization preserves source positions; the cache binds the original file's
byte SHA-256 and reports the normalized source digest. Runtime enforcement of
these directives remains deferred; invalid placement, duplication or mutually
unsupported pairing fails closed.

The core public `Iron.frontend(source, options)` is an editor-only API. It
reuses the parser, actual static type checker (including lexical ownership
judgments), and static effect/refinement analyzer, but deliberately does not
call the full compiler's contract checker or execute the program. The
transitive effects fixed point is a static host pass here; it does not run the
self-hosted effect guest pass in this fast tier. The production
`Iron.compile`, `Iron.execute`, proof issuers and runtime paths still run their
original checks. A bad `ensure` can be a Tier 1 syntactically valid deferred
obligation and then be disproved by a full check. This is intentional: a
frontend pass does not certify that obligation.

## Workspace graph

The workspace format supports a large aggregate codebase without lifting the
existing per-source-file parser budgets or claiming a giant linked runtime.
Create a folder with an `iron-forge.json` manifest:

```json
{
  "format": "iron-forge-workspace/1",
  "modules": {
    "math": {"file": "math.iron", "dependencies": [], "allow": []},
    "app": {"file": "app.iron", "dependencies": ["math"], "allow": [], "strictTypes": true}
  }
}
```

`math.iron`:

```iron
pub fn doubled(x: Int[0..100]) -> Int needs {} { x * 2 }
```

`app.iron`:

```iron
pub fn work(x: Int[0..100]) -> Int needs {} { doubled(x) + 1 }
```

Run `iron check --tier1 . --json` in that workspace. Module names are unique,
file paths are local regular .iron files, and the declared dependency graph
must be acyclic. Ordinary local recursive functions remain valid. Callers can
use only **direct dependency public function interfaces**: exact types,
bounds and transitive effect rows. Private, undeclared transitive, conflicting
names and invalid dependency interfaces are refused. Optional per-module
`allow` capability ceilings include direct imports and used effect rows.
This new manifest is a project-wide editor/check graph, **not** a new
package resolver, executable module-linker or remote package format. The
existing `iron.json`/lock package workflow remains separate. Actual
multi-module production linking, runtime loading and contracts remain
separate work.

The workspace bound is 10,000 modules. Each file keeps the existing IRON
source/token/depth limits; a large workspace consists of many real modules.

## Persistent cache and incremental API

`src/incremental-forge.js` exposes `Workspace`, `checkFile`, `checkPath`,
`cli`, and the content-cache identity. A full check reads and hashes every
manifest-declared input. A cached parse record is keyed by exact source
SHA-256 plus the compiler/cache format identity. A checked module summary is
keyed by the same exact source digest, direct dependency interface digests,
strict-refinement mode and capability policy. The real checker mutates its AST;
the persisted AST is the **pristine parse tree**, cloned before checking.

In a live editor session:

```js
const { Workspace } = require('./src/incremental-forge');
const workspace = new Workspace('/path/to/project');
workspace.full();                    // discover and hash every declared file
// ... actual editor writes a.iron ...
workspace.delta(['app']);             // complete change batch known to editor
workspace.full();                    // discover any unreported external edits
```

Explicit deltas check changed modules and propagate through reverse
dependencies only when an exported interface or validity changes. A body-only
edit that preserves signature, refinement and effects does not recheck its
clients. A changed public effect/range/type row invalidates direct clients;
if their interface or validity changes, their reverse dependents are checked
or marked blocked. A repaired dependency can reuse previously accepted
summaries. Resident sessions additionally avoid rechecking a previously accepted module when
its own source bytes are unchanged, all direct dependency export names and their
order are unchanged, and only unused externally visible rows changed. The
frontend records a conservative parsed-name footprint (false positives may
cost extra checks). All changed rows must be valid and outside that footprint.
Changes to namespace membership, invalid or blocked dependencies, changed local
source, and previously failed modules take the normal full-interface path.
`work.modulesInterfaceReused` counts these resident-only skips; it is a subset
of `modulesUnchanged`. The persistent cache still uses the complete dependency
interface key; a resident shortcut does not publish a newly keyed disk summary.
This is not a fresh-process CLI or function-granularity cache guarantee.

Unreported external file edits are **not** detected by a delta
unless encountered during required propagation; use the full scan to discover
them. Manifest changes require reopening the graph and are refused on stale
sessions.

By default the persisted store lives outside the input workspace in a
local OS temporary-cache root scoped to the current POSIX user and a hash
of the workspace directory. It persists across processes; the operating
system may clear temporary storage, which simply loses cache reuse. Use
`--cache DIRECTORY` for a chosen owner-private storage directory, and
`--no-cache` to disable persistence. Cache record SHA-256 keys/checksums
and HMAC authentication use an independent per-machine/per-user cache key
kept outside the source workspace and outside any explicitly supplied
record directory. An imported `.auth-key` file is not trusted. Cache
directories, keys and records are owner-only on POSIX; symbolic input/cache
paths are refused. On Windows persistent caching is disabled pending
independent ACL validation (the live in-memory delta session still works).
Records are atomically written as local data, never executable code.
Do not ship cache records/keys or build proofs from cached summaries. A
same-account malicious process with the independent cache authentication
key is outside this editor cache trust boundary. Tier 1 does not
authenticate a source's author, grant capabilities or authorize release.
Full proof/build pipelines compile actual source independently.

## Evidence and tests

`node --test --test-concurrency=1 test/incremental-forge.test.js` runs actual
frontend checks, demonstrates deferred false contracts, persistent cold
reopen, body-only and effect/range interface invalidation, dependency
blocking/repair, private and undeclared references, capability ceilings,
source directive normalization, altered record authentication failures, imported-key forgery refusal,
symlink/cycle/path rejection and full-scan discovery of an unreported edit.

`node tools/tier1-bench.js` generates a large real module graph with 10
nonempty lines of code per function, no blank/comment padding. It measures
cold full analysis, unchanged full scan, warm local source updates
(not including file writes, which are reported separately), unchanged-file
delta, empty delta, actual transitive interface failure and repair, and
fresh-session persistent cache reuse. Benchmark artifacts are temporary and
cleaned up. The reported evidence includes exact generated LOC, source bytes,
function/module counts, work counters, CPU and platform.

### Actual million-line acceptance result

The final independent-key cache implementation was tested on the Linux x64
development machine (Node v24.24.0, AMD EPYC 9V74, 9 visible logical CPUs).
The generated workspace contained **1,020,000 nonempty physical code lines,
102,000 real functions, 2,000 modules, 15,117,151 source bytes**. The
targeted test suite separately passed 11/11, including the imported-key
forgery test. No benchmark measurements from the earlier interrupted cache
implementation are used.

| Operation | Observed result |
| --- | ---: |
| Cold full disk scan, actual parse/type/ownership/effect checks, persistent cache writes | 59,174.609 ms |
| Warm full no-change disk scan and hash of every 2,000 source files | 788.498 ms |
| Fresh session full scan with persistent cache; 2,000/2,000 module-summary hits | 1,736.434 ms |
| 20 real changed-module editor deltas, median | **31.718 ms** |
| Same 20 edits, p95 / max | **51.208 / 114.524 ms** |
| Unchanged-file delta median | 0.462 ms |
| Empty delta median | 0.316 ms |
| Real public interface change (2 modules checked, 30 transitive clients blocked) | 35.240 ms |
| Repair public interface (32 cached summaries recovered) | 25.570 ms |

All 20 genuine local-edit checks stayed below the requested **150 ms**
warm incremental threshold in this measured generated modular workload.
Each local sample reported exactly one 510-code-line module read and
actually reparsed/rechecked, with unchanged public interface (the selected
local-edit module is independently scoped; the dependency-chain work was
tested separately by the transitive interface change). File write time was
measured separately (median 0.103 ms). The maximum observed check latency
was 114.524 ms. This is an explicit complete edit-batch callback benchmark:
it is not an arbitrary million-line single-file check, nor a claim that
discovering and hashing all project changes can be accomplished in less
than 150 ms. No editor rendering, LSP transport, native code generation,
release obligation evaluation or proof work is counted. This is one
observed run, not a cross-machine latency guarantee.

Evidence: `evidence/forge/tier1-million-loc.json` (full raw metrics/work
counts), `tier1-million-loc-progress.log`, `tier1-tests.log`, and
`tier1-cli.json` (live root CLI with deferred `@replayable`).
