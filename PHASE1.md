# IRON v0.4.0 â€” Phase 1 target-validation candidate

This isolated compatibility build starts from the original v0.4.0 archive SHA-256
82c1f053052bca0f2326853c63733cf54cf536ceceb4ebd729fcbee3ea5d0415.
The original archive contained 175 verified manifest entries and independently passed 113 tests.
The engine/trace version remains 0.4.0 so existing native traces replay byte-for-byte.
The five later God Sent features are not included.

## Actual results

- **macOS and iOS cross-linking:** genuine LLD 19.1.7 from an authenticated Debian package,
  extracted privately, produced deterministic ARM64 MH_EXECUTE files. Independent Mach-O
  platform, entry and relocation checks passed. macOS native execution was not tested;
  iOS is unsigned and requires authorized signing/deployment. No claim of a complete SDK.
- **Windows x64 physical (the Windows test device):** shipped score.exe exit 19; 2,049 scalar C ABI
  comparisons and four out-of-domain sentinels passed. New general bounded integer
  function backend generated a PE executable, exit 70 on zero denominator and exact
  206-byte stderr trace, offline replay exit 2 with ZERO. Both original/repaired executables
  ran 1,024 pairs each: 992 preserved successful outputs, 32 repaired traps.
  Differential on Linux API shim: 2,324 cases. Windows actual tests used only the rate pair.
- **Android-target ARM64:** QEMU **Linux-user** ran actual emitted freestanding ARM64 ELF
  (both internal linker and genuine LLD), with expected exits and separate scalar/SIMD ABI
  caller. New bounded integer function trap backend emits actual ELF with no dynamic
  interpreter/relocations; 1,024 rate inputs and 140 additional signed conditional inputs,
  boundary and invalid controls passed. 206-byte trace exact, replay reproduced ZERO.
  **Physical Android-based Quest 3, API 34:** the original kernel, four LLD kernel
  canaries, independent linked scalar/SIMD ARM64 ABI caller, actual exact 206-byte
  trap, successful and invalid arguments all passed. The raw on-device trace replayed
  on Windows (ZERO, line 3, column 16). Actual NDK C frontend and broader Android phone
  or APK ecosystem compatibility are not claimed.
- **Physical GPU:** the Windows test device RTX 5060, OpenCL cached kernel, 4,098 outputs checked across two
  dispatches; 32,784 transferred bytes. Full 2,049 inputs independently matched NumPy
  vector reference and native Windows C ABI.
- **CUDA and PyTorch:** official PyTorch 2.8.0+cu128 installed into a separate project venv;
  native CUDA capability 12.0 confirmed. IRON's original hardware harness passed all four
  checks on retest. Noncontiguous stride-2 CUDA tensors were squared on GPU and marshalled
  through host to OpenCL; 2,049 outputs matched CPU and native scalar ABI. Not zero-copy.
- **Actual CPU SIMD, Linux x64:** 2,091 four-lane SSE2 calls, 8,364 outputs matched
  independent integer reference and scalar; 48 invalid-lane sentinels tested.

## Changes and scope

- `src/windows-native.js`: freestanding Windows PE native bounded function backend
  (using GNU PE linker plus LLVM object emission, real imported system APIs).
- `src/android-trap.js` and `src/android-trap-runtime.ll`: freestanding ARM64 Linux userspace
  ABI for Android-target bounded function executable. Actual device validation remains held.
- `src/native.js` dispatches only non-kernel executable builds to these new targets; existing
  kernels and Linux paths are unchanged. Dynamic function commands take argv and reject --value.
- `src/host.js`: after observing the first-ever PyTorch module load exceed the existing
  20-second host deadline, gave only the first explicitly granted torch module import and
  CUDA strided initialization a bounded 90-second deadline. Ordinary operations remain 20s,
  no retries or added permissions. Physical hardware retest with this candidate passed;
  a new first-install cold start was not independently reproduced.
- The original v0.4 proof/verification artifacts are retained as historical evidence; fresh
  Phase 1 measurements reside under `evidence/phase1/`. The official toolchain binaries and
  large PyTorch environment are not bundled. Cross-building requires the installed tool paths.

## Reproduce

Existing CLI, using the proper LLVM runtime and available GNU PE linker or genuine LLD:
```sh
node iron.js build examples/score.iron --target macos --exe --value 5 -o score.macos
node iron.js build examples/score.iron --target ios --exe --value 5 -o score.ios
node iron.js build examples/contracts/rate.iron --target windows --exe -o rate.exe
node iron.js build examples/contracts/rate.iron --target android --exe -o rate.android-arm64
node iron.js replay --json evidence/native/failure.irontrace
```
Use the `IRON_LLD_DIR` environment variable for an extracted genuine LLD installation and
`IRON_ANDROID_QEMU` for the specific QEMU aarch64 Linux-user binary when running optional
ARM64 integration tests.

On Windows, set `IRON_PYTHON` to the isolated CUDA-enabled Python executable and run
`node tools/hardware.js`. Original tests and benchmarks can still run independently.
The Windows and Android trace executables are bounded numerical prototypes, not general
OS native runtime, memory-safety proof, or unrestricted native-code execution guarantees.

**Phase 1 requested target gates passed:** actual Quest 3 Android-based runtime, Windows,
physical CUDA/PyTorch/OpenCL and Apple executable cross-linking. Apple native launch/signing
and broader Android device/NDK/APK coverage remain future platform qualification. God Sent
is not included in this archive.
