# Foundry 0.8: broader foreign-library interoperability

The v0.8 foreign bridge expands the existing libclang → IRON wrapper → separate
Python/ctypes native host workflow. It does **not** claim all C/C++ declarations,
arbitrary Python classes, or a complete platform ABI model.

## C and C++ headers

The main header is parsed with libclang, using canonical scalar types and target
size/alignment rather than matching typedef names. Supported signed/unsigned
integer widths now include 8, 16, 32 and 64 bits, plus C/C++ bool as 0/1.
IRON's exact integer range remains ±9,007,199,254,740,991, so a 64-bit ABI value
outside that range is refused, not rounded or truncated.

Natural-layout POD structs with up to 16 scalar fields are checked by size,
alignment and each field byte offset both at translation and at runtime. Mixed
scalar and null-terminated, call-scoped borrowed const char* arguments use the
new Native.mixed operation and exact decimal encoding for numeric arguments.
The old integer, single-string, record and limited callback operations remain.
C++ free functions must have external C calling convention, and named C++
functions whose ABI symbol is mangled must be explicitly noexcept. Ambiguous
overloads, non-PODs, void and pointer returns, mutable pointers, unsupported
callbacks, arrays, variadics, floating-point arguments/returns, packed layouts and
complex handle lifetimes remain unsupported. Direct C declaration macros are
expanded by libclang, not regex guessing.

- --include DIR[,DIR] adds existing include roots.
- --define NAME[=VALUE][,...] permits only simple validated preprocessor defines;
  arbitrary clang driver arguments are not accepted.
- --only NAME[,NAME] restricts output to exact declaration names and refuses
  if any selected declaration is missing, ambiguous or unsupported.
- --borrow NAME[,NAME] is an explicit human assertion that the library expects
  immutable NUL-terminated text / a borrowed record / callback and never stores
  or consumes the pointer beyond the call. It does not establish a native proof.
- --permit NAME[,NAME] authorizes the exact wrapper symbols actually loaded.
  Native calls not on this list are refused, even if a wrapper exists.

ABI/2 sidecars include a SHA-256 digest of the semantic declarations (actual
symbol, shape, parameter widths, layout, ownership, header digest, target and
parse options) embedded as a comment in the generated wrapper. Runtime checks
the exact wrapper hash, declaration digest, target and descriptor schema before
loading its library. Old ABI/1 sidecars remain readable for original narrow
forms. These are consistency checks, not a signature or proof that the selected
shared library actually implements the declared semantics; review and trust
the library and header together. The digest covers the supplied main header
bytes, not every transitive include file. The bridge intentionally refuses
unsupported declarations rather than substituting an approximate ABI.

### Real vendor example: OpenSSL

On Linux with the installed OpenSSL development header and matching libcrypto:

    node iron.js import-c /usr/include/openssl/crypto.h \
      --only OpenSSL_version_num,OPENSSL_version_major,OPENSSL_strncasecmp \
      --borrow OPENSSL_strncasecmp -o /tmp/openssl.iron
    node iron.js run examples/interop/foundry/openssl.iron \
      --native /tmp/openssl.iron \
      --library /lib/x86_64-linux-gnu/libcrypto.so.3 \
      --permit OpenSSL_version_num,OPENSSL_version_major,OPENSSL_strncasecmp

Actual Linux execution returned **810549408, 3, 0** with OpenSSL 3. The test
independently invokes those exact installed symbols with ctypes and compares all
three results. A complete header translation additionally accepted 16/101
declarations when both strcasecmp and strncasecmp were explicitly borrowed;
85 were withheld. This is evidence of real ingestion of a widely used library,
not full OpenSSL/FFmpeg/Postgres wrapper coverage. FFmpeg and PostgreSQL
development headers were absent in this test environment; no claim of use.

C and C++ compiled examples are in examples/interop/foundry. The C fixture
passes a naturally padded (int8, uint16, int64) record by value and performs a
mixed-width bool-controlled call plus a borrowed-text comparison. Exact
return values exceeded 32 bits. C++ fixture runs a namespaced noexcept
int64 function; both ambiguous overloads and a possibly throwing function
are withheld. Unsupported result ranges, malformed mixed decimal args,
out-of-range fields, ungranted symbols and modified manifest declarations
are rejected. The host runs on demand and effect traces replay without the
library present.

## Python package ingestion

Existing profiles (NumPy, Torch and FastAPI) are unchanged in concept. Additional
opt-in profiles include integer-oriented operations from SciPy Special, SymPy,
pandas, math and statistics, with bounded input checks. The pandas Series sum
is independently checked against exact Python integer arithmetic so an int64
wraparound will not be silently accepted. NumPy and Torch still have their
existing library-width arithmetic semantics.

More general installed Python packages can now be used **without editing
IRON's bridge source**, using explicitly granted public callables, e.g.:

    node iron.js run examples/interop/foundry/python.iron \
      --python scipy.special,sympy,pandas,math:gcd

The grant syntax is module:function (comma separated; dotted public module
paths accepted), e.g. sympy:totient. Import only packages installed in your
Python environment; IRON does not download or install packages for you.
A grant to module:function does not grant sibling functions or arbitrary
attribute access. Module and function names must have public identifier
components. The existing curated profile names are separate opt-ins;
granting math:gcd alone does not allow math:isqrt. Python.call continues
to accept flat integer positional arguments and checked scalar/flat
sequence results.

### JSON invocation: real text, lists, dictionaries and kwargs

Python.invoke accepts a Py module handle, an explicitly granted callable
name, and IRON Text containing an object with exactly args and kwargs.
Python.json returns a strict JSON text representation of the result.
Python.integer / Python.text / Python.values can extract appropriate
integer, text, flat integer-list JSON results directly.

    node iron.js run examples/interop/foundry/python-json.iron \
      --python PIL.ImageColor:getrgb,scipy.special:comb,json:loads

The actual example uses installed Pillow to convert "#123456" to
[18,52,86], SciPy to compute comb(52,5,exact=True) → 2598960, and Python
json.loads to process a nested object containing integer, boolean, null,
and finite floating point values. IRON floating point arithmetic is not
introduced; floats in this explicit JSON boundary have Python's finite
binary-float semantics. Results must be primitive Python JSON data or
list/tuple/dict trees; arbitrary objects, handles, arrays outside these
types, generators, nonstring dict keys, nonfinite values and unsafe integers
are refused. No eval, pickle or reflective object traversal exists.

JSON duplicate keys, nonfinite input/output, unsafe integer range, depth
greater than 16, more than 8,192 visited values, sequences larger than 4,096,
object keys longer than 512 characters, non-public kwargs, and >16,384
character request/result JSON are refused. Ordinary Python print diagnostics
are redirected away from the JSON host protocol. Callable execution itself
is trusted and not mathematically verified; importing Python modules or
loading native shared libraries can execute arbitrary native/host code with
the process's OS permissions. Effect declaration and callable grants constrain
guest dispatch, not the internals of a granted package. Do not grant untrusted
libraries, and do not mistake this host for IRON's separately verified
seccomp-native environment.

## Reproduction

    node --test --test-concurrency=1 test/interop-foundry.test.js

The tests build real local C/C++ shared libraries, call OpenSSL and compare
with independent ctypes, execute installed SciPy/SymPy/pandas/Pillow functions,
verify missing permission and malformed boundaries, and replay recorded
results. Optional package/header tests explicitly skip when those dependencies
are absent. The recorded Linux package versions in this environment:
Pillow 13.0.0, SciPy 1.17.0, pandas 2.2.3, SymPy 1.14.0.

Remaining blockers for a truly universal bridge: opaque ownership and
stateful native handles, C++ class/templates, platform-specific ABI variations,
variadic calls, wide exact integers and native floating IRON types, arbitrary
Python object lifetimes/keyword protocols, process resource enforcement,
independent cryptographic library provenance and full transitive dependency
identity pinning. None are claimed solved by Foundry.
