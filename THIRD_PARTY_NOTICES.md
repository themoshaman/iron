# Third-party notices and distribution boundaries

This source-focused distribution contains IRON project source and selected original synthetic fixtures rather than vendored runtime libraries. The root and VS Code package manifests declare no npm dependencies. Optional integrations locate separately installed host libraries and tools. The example directory named `examples/project/vendor/review` is a small IRON package-resolution fixture, not an imported npm dependency.

The following upstream components are used or referenced by IRON; links identify upstream terms but do not imply that every referenced component is packaged here.

| Component | Role and upstream terms |
|---|---|
| Node.js | Host runtime; not bundled here. Node's [upstream repository](https://github.com/nodejs/node) identifies its MIT license and separate bundled dependency notices. The separate offline installer must retain the exact version's combined upstream LICENSE (the installer generator explicitly selects official bin/node, LICENSE and README). |
| Z3 | Optional real SMT verifier via a separately installed library. [Upstream MIT license and project](https://github.com/Z3Prover/z3). |
| LLVM / Clang / LLD | Optional lowering, header import and cross-target build tools. Modern releases use [Apache-2.0 with LLVM exceptions](https://llvm.org/docs/DeveloperPolicy.html); verify exact runtime objects if redistributing compiler-linked binaries. |
| SQLite | Optional system/Python SQLite integration; core library [public-domain dedication](https://www.sqlite.org/copyright.html). |
| OpenSSL | Optional C ABI/TLS integration. The [upstream license explanation](https://openssl-library.org/source/license/index.html) identifies Apache-2.0 for 3.x and the prior dual license for older releases; identify exact installed version before redistribution. |
| GNU libc / GCC runtime | Host native builds can include C-library and compiler-runtime code. A retained Linux executable contains `__libc_start_main` and `__libc_malloc` and was statically linked. Do not treat such binaries as exclusively Apache-2.0. Review the exact [LGPL v2.1 terms](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) (notices, corresponding library source, and applicable relinking obligations) and [GCC runtime exception](https://www.gnu.org/licenses/gcc-exception-3.1.html) for the actual linked files and versions. |
| Other installed integrations and build/test tools | CPython, NumPy, PyTorch, FastAPI, cryptography, aioquic, libtpms, OpenCL/driver interfaces, shaderc/SPIR-V, Zig, QEMU, Chrome/Playwright, and operating-system SDK/API components are optional external prerequisites, not included as third-party library binaries in this source archive. The exact upstream license/NOTICE and necessary distribution obligations must be reconciled for any future bundle. |

The project also references a TextMate language JSON schema URL and Apple property-list DTD URL; those are interface/specification references, not a claim that their copyrights transfer to IRON.

## Evidence retained privately

The original full TEMPER test archive contains generated native artifacts, historical cross-machine/TPM and signed evidence, and raw test logs. These are intentionally held from this source-only candidate pending per-artifact license, privacy, and redistribution review. The user-selected Apache-2.0 grant applies only to rights the IRON contributors can license.
