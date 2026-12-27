"""Optional native object and SPIR-V emission from compiler-generated text."""
import ctypes as c
import ctypes.util
import os
import sys

P, S, I, Z = c.c_void_p, c.c_char_p, c.c_int, c.c_size_t
TRIPLES = {
    'windows': ('X86', b'x86_64-pc-windows-msvc'),
    'linux': ('X86', b'x86_64-unknown-linux-gnu'),
    'android': ('AArch64', b'aarch64-linux-android24'),
    'macos': ('AArch64', b'arm64-apple-macosx12.0.0'),
    'ios': ('AArch64', b'arm64-apple-ios15.0.0')
}

def library(env, names):
    paths = [os.environ[env]] if env in os.environ else [ctypes.util.find_library(n) for n in names]
    for path in paths:
        if not path:
            continue
        try:
            lib = c.CDLL(path)
        except OSError:
            continue
        def call(symbol, result, *types):
            func = getattr(lib, symbol)
            func.restype, func.argtypes = result, types
            return func
        return call
    raise RuntimeError("Missing optional backend library. Set " + env + " to its absolute path.")

def spirv(code):
    api = library('IRON_SHADERC', ['shaderc', 'shaderc_shared'])
    compiler = api('shaderc_compiler_initialize', P)()
    if not compiler:
        raise RuntimeError('shaderc initialization failed')
    result = api('shaderc_compile_into_spv', P, P, S, Z, I, S, S, P)(
        compiler, code, len(code), 2, b'iron.comp', b'main', None)
    try:
        if not result:
            raise RuntimeError('shaderc returned no result')
        if api('shaderc_result_get_compilation_status', I, P)(result):
            raise RuntimeError(api('shaderc_result_get_error_message', S, P)(result).decode())
        n = api('shaderc_result_get_length', Z, P)(result)
        return c.string_at(api('shaderc_result_get_bytes', P, P)(result), n)
    finally:
        if result:
            api('shaderc_result_release', None, P)(result)
        api('shaderc_compiler_release', None, P)(compiler)

def native(code, target):
    arch, triple = TRIPLES[target]
    api = library('IRON_LLVM', ['LLVM-19', 'LLVM-18', 'LLVM-17', 'LLVM'])
    for suffix in ('TargetInfo', 'Target', 'TargetMC', 'AsmPrinter', 'AsmParser'):
        api('LLVMInitialize' + arch + suffix, None)()
    ctx = api('LLVMContextCreate', P)()
    buf = api('LLVMCreateMemoryBufferWithMemoryRangeCopy', P, S, Z, S)(code, len(code), b'iron')
    err, mod, dst, out = S(), P(), P(), P()
    if api('LLVMParseIRInContext', I, P, P, P, P)(ctx, buf, c.byref(mod), c.byref(err)):
        raise ValueError(err.value.decode())
    if api('LLVMVerifyModule', I, P, I, P)(mod, 2, c.byref(err)):
        raise ValueError(err.value.decode())
    if api('LLVMGetTargetFromTriple', I, S, P, P)(triple, c.byref(dst), c.byref(err)):
        raise ValueError(err.value.decode())
    tm = api('LLVMCreateTargetMachine', P, P, S, S, S, I, I, I)(dst, triple, b'generic', b'', 3, 2, 0)
    if not tm:
        raise RuntimeError('Cannot initialize LLVM target machine')
    api('LLVMSetTarget', None, P, S)(mod, triple)
    layout = api('LLVMCreateTargetDataLayout', P, P)(tm)
    api('LLVMSetModuleDataLayout', None, P, P)(mod, layout)
    if api('LLVMTargetMachineEmitToMemoryBuffer', I, P, P, I, P, P)(tm, mod, 1, c.byref(err), c.byref(out)):
        raise RuntimeError(err.value.decode())
    n = api('LLVMGetBufferSize', Z, P)(out)
    data = c.string_at(api('LLVMGetBufferStart', P, P)(out), n)
    api('LLVMDisposeMemoryBuffer', None, P)(out)
    api('LLVMDisposeTargetData', None, P)(layout)
    api('LLVMDisposeTargetMachine', None, P)(tm)
    api('LLVMDisposeModule', None, P)(mod)
    api('LLVMContextDispose', None, P)(ctx)
    return data

if __name__ == '__main__':
    text = sys.stdin.buffer.read()
    name = sys.argv[1]
    sys.stdout.buffer.write(spirv(text) if name == 'spirv' else native(text, name))
