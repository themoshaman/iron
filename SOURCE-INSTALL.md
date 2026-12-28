# Source distribution and local packaging

IRON is distributed as an Apache-2.0 source release. The versioned source ZIP
(and its release SHA-256 digest when published) is the canonical release artifact:
extract it to a new directory, inspect it, and use Node.js 24.

```sh
node iron.js --version
node iron.js run examples/hello.iron
node iron.js install ../iron-local --verify
```

The install destination must be a new directory outside the source tree.
The local installer verifies all SHA256SUMS entries, copies source and bundled
synthetic evidence, and provides iron/iron.cmd launchers under bin. It never
downloads dependencies or alters PATH. Use Node directly if preferred.

The private npm package metadata permits local packaging; IRON does not
publish to the npm registry. To inspect an offline local package:

```sh
npm pack --offline --ignore-scripts
```

The tarball contains the same manifest-listed payload, including .gitignore
and .npmignore. Extract the tarball directly if you need the verified local
installer: npm install can transform or remove package metadata (including
.gitignore on npm 11). An npm-installed node_modules copy is not the canonical
source distribution, and its integrity manifest may refuse it. This local
packaging path is not a substitute for checking the source ZIP's published
digest.

The optional VSIX can be created locally without additional dependencies:

```sh
node iron.js vscode -o iron.vsix
```

The output includes the project notices, local runtime source and exact pinned
import-free scalar bootstrap WASM needed by the bounded frontend passes; VS Code
installation remains a separate user action. A structural VSIX/OPC check
does not certify every host editor integration.

The portable CI smoke checks distribution integrity, local installation,
basic interpreter and frontend diagnostics, locked sample packages, local
npm packaging and VSIX contents on the configured operating-system matrix.
Full source tests retain their Linux gate. Portable Node-level tests are not
native sandbox enforcement, Windows persistent-cache validation, platform
toolchain verification, TPM/hardware validation or an OS security boundary.
Hosted platform results should be checked for the exact release commit. The preceding pre-RC evidence is limited to selected Linux and Windows x64 configurations; the macOS workflow is configured but its acceptance is not asserted. See [source acceptance](SOURCE-ACCEPTANCE.md) for exact RC results and [migration](MIGRATION.md) for clean upgrade guidance.
