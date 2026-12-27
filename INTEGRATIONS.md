# Using the toolchain

## Local packages

A package has an iron.json manifest and a single .iron entry. Each dependency maps a unique name to a child directory. Paths are relative to the declaring folder. Use plain UTF-8 files. Every named dependency entry is included. No registry queries, install scripts, build hooks, version backtracking or network resolution run.

~~~json
{"name":"nova","entry":"main.iron","allow":["Clock"],"dependencies":{"review":"vendor/review"}}
~~~

~~~sh
node iron.js pkg audit examples/project
node iron.js pkg verify examples/project
node iron.js run examples/project/main.iron --locked --policy --simulate
~~~

For a new project run pkg lock DIRECTORY once. Review any changes to the audit and source before using pkg lock DIRECTORY --update. Lock creation refuses an existing file without --update.

Each hash covers the package name, manifest digest, source digest and child identities. SHA-256 uses the Node crypto library. Dependencies are sorted for stable resolution. Manifest or source whitespace changes identity. The lock uses UTF-8 and LF newlines. Verification compares the reconstructed lock with its stored contents. Locked runs execute the same in-memory source snapshot that was checked.

- Dependencies may supply declarations and imports only. Cross-package calls require a declared direct dependency and a public function. Names share a flat namespace.
- A package and every ancestor must allow all its requested capabilities, including unused declarations. Imports count even if unused. An audit lists transitive effects and denied capabilities. Passing this audit supplies no host permissions.
- Paths cannot climb out of the package or traverse symbolic links. The resolver bounds depth, fanout, package count and combined source size. The sample vendor tree lives inside the project.
- Lockfiles establish consistency with a trusted snapshot. They do not authenticate publishers, secure a concurrently modified filesystem or make native libraries trustworthy. External Python and native dependencies are outside iron.lock.

## Python bridge

~~~sh
node iron.js examples/numpy.iron --python numpy
node iron.js examples/fastapi.iron --python fastapi
node iron.js examples/torch.iron --python torch
~~~

Select an existing Python installation with IRON_PYTHON. The worker uses Python isolated mode, so install dependencies in that interpreter's environment. Profiles are explicitly selected. A missing package produces a handler error. The sample NumPy computation returns 55. The FastAPI example constructs a real application object and reads its title without starting an HTTP server.

~~~iron
use Python.module as py
use Python.call
use Python.apply
use Python.integer

pub fn total() -> Int needs { Python } {
  let np = py("numpy")
  let xs = call(np, "arange", [1, 6])
  let squares = apply(np, "square", xs)
  integer(apply(np, "sum", squares))
}
emit total()
~~~

A Py value is an opaque reference valid during one run. Objects stay in the Python worker across requests. The control protocol uses JSON. Data returned as scalar results or integer lists is copied. IRON inputs cannot fabricate handles. Imported profiles expose selected constructors, integer array operations, reductions, attributes and conversions. Arbitrary Python execution, unrestricted method names, large tensor transport and zero-copy sharing are outside this release.

## C and C++ header translation

The importer uses the libclang C API through Python. Set IRON_CLANG to the shared library path if discovery fails. Start from a trusted local header and a matching library with a known ABI. For a Linux example run the following in the extracted folder.

~~~sh
node iron.js import-c examples/interop/arithmetic.h -o api.iron
gcc -shared -fPIC examples/interop/arithmetic.c -o arithmetic.so
echo 'emit c_twice(21)' | node iron.js run - --native api.iron --library ./arithmetic.so --permit twice
~~~

The importer writes effect-annotated wrappers and a companion .iron.json report. It lists each translated or skipped declaration. Names receive a c_ prefix. C++ .hpp, .hxx and .hh headers are detected automatically. Use --cpp for a C++ .h. The C++ sample has a namespaced noexcept function and a deliberately unsupported function.

The integer profile handles up to eight signed or unsigned 32-bit arguments and one 32-bit integer result. The importer also recognizes selected single-argument records of one to sixteen naturally aligned 32-bit fields, a pointer to a const record, const char pointers and an integer paired with a synchronous int-to-int callback. C++ mangled symbols require noexcept. Struct layouts are checked against ctypes for the active host.

~~~sh
node iron.js import-c examples/interop/queue.h --borrow bytes,waiting,filter_job -o queue-api.iron
gcc -shared -fPIC examples/interop/queue.c -o queue.so
node iron.js examples/interop/queue.iron --native queue-api.iron --library ./queue.so --permit bytes,completed,waiting,filter_job
~~~

Expect 4, 3, 1 and 1 on separate lines. A record uses an ordered Int list. The wrapper rejects incorrect arity or ranges before the native call. A borrowed string is UTF-8 with no embedded NUL. A callback policy may be identity, positive or even. The example gives consent for call-scoped loans at import and grants each symbol independently at execution. The developer must check that the library never stores any borrowed address or callback. The importer cannot prove this. Mutable raw pointers, returned pointers, ownership transfer and arbitrary closures are unsupported. The companion manifest and matching library must be trusted. The interop worker is outside the IRON ownership model.

## Compute

~~~sh
node iron.js gpu list
node iron.js examples/device.iron --gpu --json
node iron.js examples/device.iron --simulate
~~~

An OpenCL driver and a visible GPU are required for --gpu. The runtime chooses the first enumerated GPU, creates a context and queue on demand, uploads signed integer inputs, dispatches one work item per value and downloads the results. It caches the kernel by generated source for that run, releases buffers on failure and checks every output against the CPU reference. This check intentionally costs extra work. No implicit CPU fallback occurs.

The OpenCL execution path is distinct from compilation to SPIR-V, CUDA and Metal. This release has no CUDA or Metal device dispatcher. The device contract test uses a Python driver double. This environment reported zero GPUs.

## Kernel targets and linking

~~~sh
node iron.js build examples/score.iron --target wasm -o score.wasm
node iron.js build examples/score.iron --target linux --link -o score.so
node iron.js build examples/score.iron --target windows --link -o score.dll
node iron.js build examples/score.iron --target spirv -o score.spv
~~~

Choose a new output filename. The builder accepts a single kernel with optional mode. It rejects applications containing guards, checks or unrelated statements. Wasm uses Node only. LLVM object output needs Python and a compatible shared LLVM library. SPIR-V requires a shaderc shared library. IRON_LLVM and IRON_SHADERC override discovery.

| Target | Default output | With --link |
|---|---|---|
| wasm | Instantiable i32 module | Same module |
| linux | x86-64 ELF object | Shared object via ld.lld or x86_64-linux-gnu-ld |
| windows | x86-64 COFF object | DLL via lld-link or compatible GNU PE linker |
| android | ARM64 ELF object | Shared object via ld.lld or AArch64 GNU linker |
| macos, ios | ARM64 Mach-O object | Dynamic library via ld64.lld |
| llvm, glsl, cuda, metal | Compiler or shader source | Unsupported |
| spirv | Compute shader binary | Unsupported |
| header, python, rust | Native declarations or binding | Unsupported |

Set IRON_LLD_DIR to select a directory of external linkers. Only the minimal kernel integer headers in sysroot/include are bundled. No LLD distribution, vendor SDKs, platform frameworks, application packaging or signing is included. Apple and Android shared libraries require an appropriate external linker and remain untested here. The Windows DLL was inspected. The Linux library was linked and run.

The native scalar ABI takes one signed 32-bit integer and returns one signed 32-bit integer. Legal kernel operations are bounded addition, subtraction, negation and multiplication. No intermediate may reach INT_MIN. Native and Wasm use INT_MIN for invalid inputs. The interpreter reports a range error. The Linux object additionally exports a four-lane SIMD function with a compiler-specific ABI. The artifacts folder contains the generated score examples.

## Registry packages and enforcement

Each dependency may instead be an object containing **url** and **sha256**. The pin is the exact lowercase 64-hex SHA-256 digest of the UTF-8 response body. A packet contains exactly a manifest and one source string. For example, a server could return this JSON.

~~~json
{"manifest":{"name":"math","entry":"lib.iron","allow":[]},"source":"pub fn one() -> Int needs {} { 1 }"}
~~~

Supply the expected digest from a trusted source. The origin argument is the scheme and host, plus a port when needed. Fetch is the only online command. The remaining package operations read the cache offline. See **test/registry.test.js** for a complete disposable registry that builds packets, pins them, shuts down and verifies the tree.

~~~sh
node iron.js pkg fetch project --origin https://registry.example
node iron.js pkg audit project
node iron.js pkg lock project
node iron.js pkg verify project
node iron.js run project/main.iron --locked
~~~

- The registry name above is illustrative. An explicit HTTPS origin is required outside the IPv4 loopback test exception. Redirects, URL credentials, query strings and unpinned remote children are rejected. The fetch deadline is 15 seconds. Packet size is capped at 512 KiB and total downloaded bytes at 8 MiB. No live external registry was contacted in testing.
- Packets live under iron_cache in the project. A bad pin fails before storage. Verification rehashes every packet. Files fetched before a failed graph check may remain cached. There are no install hooks or solver backtracking. Unique names and a tree-shaped graph are required.
- The root and every intermediate dependency set a permission ceiling for their entire subtree. Declared capabilities, imports and inferred call effects are audited. A separate compiler pass checks every declaration's source span against its effective allowed set. Manifest entry runs, checks and verification automatically require the verified lock when iron.json is beside the entry file.
- Running arbitrary loose source or directly calling the standalone interpreter has no package context. This tool controls IRON operations. Native library internals, Python code, file-level ACLs, signatures and host OS sandboxing are outside this check.

## Standalone executables

~~~sh
node iron.js build examples/contracts/rate.iron --target linux --exe -o rate
node iron.js build examples/score.iron --target linux --exe -o score
node iron.js build examples/score.iron --target windows --exe --value 4 -o score.exe
node iron.js build examples/score.iron --target android --exe --value 4 -o score-android
~~~

The Linux kernel driver accepts one decimal argument and prints its result. The separate Linux trap backend accepts a single pure integer function of one to eight bounded arguments with at most 16,384 legal tuples. It validates the full domain before lowering supported arithmetic, comparisons and conditionals to C. It needs a Linux GCC-compatible toolchain with static libraries. Set IRON_LINUX_CC to select an installed compiler. Exit 64 rejects inputs. Exit 70 carries the controlled division trap on stderr.

The other --exe paths compile a fixed-input test driver for a single kernel. **--value 4** computes 19 in the sample. Its result is an exit value. Windows x64 PE and Android ARM64 command-line ELF headers were inspected here. Neither was run on target. The Android fallback handles a single freestanding object and one local ARM64 call relocation. It has no libc, Android framework, APK packaging or device validation. Apple targets attempt ld64.lld and failed here. The macOS and iOS artifacts are objects. The build supplies no signed app bundles or complete SDKs.

## State-preserving swap

Start **node iron.js live examples/score.iron**. Supply one JSON object per line on standard input. Any replacement file must be a trusted, local IRON kernel. Use end of input to stop.

~~~json
{"tick":4}
{"load":"examples/contracts/score-v2.iron"}
{"tick":4}
{"rollback":true}
{"tick":4}
~~~

The host keeps its PID, call count and running sum. It compiles a fresh library between ticks, checks the symbol and bounds and compares every legal input with the interpreter. It swaps the function pointer only after verification. A wrong name or changed domain leaves the current function in place. Rollback restores the previous function and retains the current counters. Old libraries remain loaded for the host lifetime, capped at 32. Input domains are capped at 16,384. The host pauses during staging. No executing frame is rewritten. This prototype omits general ABI migration, concurrent readers and updates to arbitrary running processes.

## Sharing traces

Copy service recordings to one folder and describe them in a spans.json array. Each item has a unique id and a relative file path. A child also has a parent object with the caller id and the zero-based effect event index. See **evidence/queue/spans.json** for an exact example.

~~~sh
node iron.js stitch evidence/queue/spans.json -o grouped.irontrace
node iron.js replay --json grouped.irontrace
~~~

The stitcher replays every source, verifies one child per Net.get, checks the route input and returned text, and rejects reused, cyclic or mismatched spans. Root order follows the descriptor file. A service span appears between the caller's request and response. The format is bounded to 64 spans and an 8 MB grouped file. This release covers complete request and response pairs with a single text result. It provides no clock synchronization, transport authentication or deterministic thread scheduler.

## Hardware validation

On Windows, **check-hardware.cmd** runs **node tools/hardware.js**. It requires an existing Node and Python installation, CUDA-capable PyTorch and a visible OpenCL GPU. Set IRON_PYTHON to the Python executable if needed. Nothing is installed. The script exits with status 2 on missing hardware or missing packages.

The IRON workload in **examples/accelerator.iron** selects a stride-two CUDA view, squares the noncontiguous integer tensor, synchronizes, copies values through a host list and dispatches a bounded OpenCL bias kernel twice. It checks both outputs against [19, 3, 7, 67, 1027] and requires one kernel cache hit. This is a host-staged transfer. The two runtimes may select different devices. A successful run requires actual dispatch. Simulation remains a separate command.
