# IRON Foundry: first ten minutes

A quick script requires no project file, dependency installation, native compiler,
SDK, proof solver or Docker. IRON still type-checks programs, checks effect
contracts and enforces current runtime limits. Shipping a certified native
program remains a separate decision and workflow.

## 1. Install locally

Extract the release ZIP and open a terminal in its directory. Node.js 18+
is the declared runtime prerequisite. The normal release tests use Node 24.

**Linux / macOS:**
```sh
node tools/install.js "$HOME/iron-local" --verify
export PATH="$HOME/iron-local/bin:$PATH"
iron --version
iron doctor
```

**Windows PowerShell:**
```powershell
node tools/install.js "$HOME\iron-local" --verify
$env:Path = "$HOME\iron-local\bin;$env:Path"
iron --version
iron doctor
```

The destination must be a **new** directory whose parent exists. Installation
copies the trusted extracted release locally and writes platform launchers,
including Windows `iron.cmd`. It never modifies the user's PATH, runs a package
manager, contacts a registry, installs globally or executes project source.
The PATH commands above modify only the current shell. Relocating the copied
tree preserves the launcher as long as PATH points to its new `bin` directory.

`--verify` checks the release's SHA-256 manifest, rejects missing/changed listed
files, and refuses copied files not in that manifest. It does not authenticate
the archive or its publisher; obtain the release and checksum through a trusted
channel. For a deliberately edited development checkout, omit `--verify`.
Existing destinations are refused, not merged or replaced. A setup failure
after creating a new destination leaves the partial output for inspection
rather than recursively deleting anything.

There is **not yet a single standalone native IRON executable**. The launchers
invoke Node from PATH and the installed JS source. This build does not automate
Node installation or guarantee a five-second setup on every machine.
`iron doctor` checks Node and common optional commands (Python, Clang, Z3,
VS Code). It is a discovery aid, not proof their SDKs or packages are working.
Native proof, Python/C bridges, GPU drivers and cross-target builds have
additional platform requirements documented in the corresponding guides.
No external installer or editor is installed automatically.

## 2. Start a project

```sh
iron new demo
cd demo
iron run
iron check
iron fmt main.iron
```

The scaffold runs immediately, prints `Hello, IRON and world!`, and includes
`main.iron`, a small README and a trace-file gitignore. Edit it and rerun.
`iron run main.iron` is explicit and also works from other directories with
an appropriate path. With no other options, `iron run`, `iron check` and
`iron verify` select the current directory's `main.iron`.

```iron
let names = ["IRON", "world"]
emit "Hello, " + join(names, " and ") + "!"
emit [i * i for i in range(1, 6)]
```

Default templates intentionally have no package lock, permitting quick local
edits. This does not enable filesystem, networking or foreign effects.
For a package whose inputs and capability ceilings must be pinned, use
`iron new demo --locked` instead. After a deliberate source change, inspect
the diff and run `iron pkg lock --update` in that project before running it.
Never update a lock merely to silence an unexpected integrity failure.

For a gradual path to shipping, read LANGUAGE.md, CONTRACTS.md and V06.md.
Ordinary execution defaults to checked script semantics. Stronger range
checking (`--strict`), explicit policy gates (`--policy`), certification and
native sandbox builds are opt-in workflows. Underlying semantics are
unchanged; a successful script run is not a Z3 proof or an OS sandbox claim.

## 3. Add VS Code language support

Create a self-contained local VSIX from the extracted or installed release:

```sh
iron vscode -o iron.vsix
code --install-extension iron.vsix
code .
```

If the `code` command is unavailable, use the VS Code Extensions view,
**Install from VSIX…**, and choose the generated file. Use a compatible
VS Code release (1.85+ declared in the extension manifest). This local
development extension is not published or signed by the Marketplace.

The archive includes the same compiler and IRON-authored standard passes
that power the CLI; no npm packages or registry calls are needed.
It adds IRON syntax highlighting, comment/bracket configuration, diagnostics,
effect/ownership inlay hints, hover, formatting and reviewed quick fixes.
It runs the trusted language service bundled with the extension in the
extension host, not workspace scripts. A delayed Quick Fix rechecks the
document version and exact source before applying a compiler-derived edit;
changes require explicit selection by the editor user.

Neovim and other compatible editors can continue to use stdio
`iron lsp`. See editors/README.md.

## 4. Fix the first error

Try this in a standalone file:

```iron
emit 1 + false
```

The IDE reports the type mismatch, source range, original compiler code and
a contextual tip. Terminal diagnostics retain the compiler error and source
caret. Machine-readable JSON retains its existing schema.

Most fixes are ordinary source edits. If `iron check FILE.iron --json`
includes a fix, preview it without overwriting the original:

```sh
iron fix FILE.iron -o NEW.iron
```

Inspect changes before accepting them. Declaring an effect, altering a bound
or clamping a value changes semantics; it is not authorization. A missing
host handler remains a runtime error even when the source type-checks.

## 5. What was tested

Tests in test/dx-foundry.test.js exercise the actual CLI for scaffold,
editable and locked projects, no-file entry selection, portable install and
relocation, missing/changed/duplicate/traversing manifest rows, symlink
refusal, stdio JSON-RPC framing, diagnostics and formatting, an independently
unpacked VSIX runtime, syntax grammar and stale Quick Fix refusal with a
mocked VS Code host API. The generated VSIX is also checked with the system
ZIP validator where available.

The native VS Code GUI and Windows/macOS launchers have not been exercised
on those physical devices in this sprint. The real compiler-backed LSP
ran in the Linux environment; the adapter test used a mocked VS Code host.
Local installation and process-start timing are measured on this machine,
not guaranteed elsewhere. There is no claim that install time proves
runtime or LSP speed.

### Measured local smoke (development snapshot)

On Linux with Node 24.24.0, five fresh processes and new install destinations
copied a 9,277,934-byte release-shaped snapshot and verified all 534 file
hashes before installing. Median install: **242.79 ms**. Slowest: **426.73 ms**.
Median scaffold: **139.94 ms**. Median startup and hello script: **153.37 ms**.
All five ran the generated project using an installed portable launcher;
each printed the expected hello message. These are warm-filesystem measurements
during the development round, not a clean OS boot or final-release benchmark.

The generated VSIX passed ZIP integrity checking. The eight DX tests passed.
Raw evidence: evidence/foundry/dx-measure.json and evidence/foundry/dx-tests.log.

## Optional self-contained Linux x86_64 installer

A separately built `.run` artifact provides the full release plus the actual
official Node v24.24.0 LTS runtime. It does not require an installed Node,
Python, npm or a network connection at install time:

```sh
sh IRON-Foundry-linux-x64.run "$HOME/iron-local"
export PATH="$HOME/iron-local/bin:$PATH"
iron --version
iron new demo
cd demo
iron run
```

Use a new destination directory whose parent exists. The installed `bin/iron`
launches the bundled Node binary by path, not PATH discovery. The installer
requires Linux x86_64, a compatible system glibc/dynamic linker and standard
GNU shell tools (including tar, gzip and sha256sum). No PATH, system packages
or global editor configuration is changed. This is a single-file
self-extracting installer, not a single native compiler executable.
The source ZIP and other-platform launchers retain the Node prerequisite.

The build-only Python 3.11+ tool `tools/foundry-standalone.py` accepts a
finalized ZIP with a complete SHA256SUMS manifest, the official Node archive,
and official matching SHASUMS256.txt. It never downloads or installs those
itself. The Node archive must match the exact pinned release digest fetched
from <https://nodejs.org/dist/v24.24.0/SHASUMS256.txt>. Only the official
Node ELF, LICENSE and README are bundled, not npm/corepack. User-installed
bridges/SDKs remain separate. The install checks embedded payload integrity
before creating a directory; verifies release files and runtime hashes after
extracting; refuses existing destinations. Embedded hashes detect corruption
but are not cryptographic publisher authentication. Check the delivered
whole-installer SHA-256 through a trusted channel. Neither installer path
claims to defend against an adversarial concurrently modified directory.

Development-snapshot proof: a 47,868,320-byte installer contained 555 exact
release files and the official 126,954,960-byte Node ELF with its 157,609-byte
LICENSE file. Two independent installs (6.50 s and 7.11 s) passed under
`PATH=/usr/bin:/bin` where Node was absent and a tool-only PATH containing
neither Node nor Python. Both installed launchers still worked after relocation,
ran a freshly scaffolded IRON project and refused existing destinations;
a changed payload was rejected before target-directory creation.
These observations do **not** guarantee five-second setup on all machines.
The snapshot was tested while other release tests were running; the final
release is separately packaged and checked after manifest freeze.

Build evidence: evidence/foundry/dx-standalone-package.json and
evidence/foundry/dx-standalone-snapshot.json. The final standalone bundle
is a separate deliverable, not embedded in the source ZIP.

## Forge progressive disclosure

For ordinary scripts, native builds, manual migration starters and local
`@sandbox` / `@replayable` opt-ins, see PROGRESSIVE-FORGE.md.
