'use strict';
const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
// Validated arithmetic kernels. All intermediate values are checked statically.
// INT_MIN is a sentinel only at the ABI boundary.
const {compile} = require('./iron');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const MIN = -2147483648;
const targets = ['wasm','llvm','linux','windows','macos','ios','android','glsl','spirv','metal','cuda','header','rust','python'];

function representation(source) {
  const {program} = compile(source,{strictTypes:true});
  const kernels = program.filter(d=>d.kind==='kernel');
  if (kernels.length !== 1 || program.some(d=>!['kernel','mode'].includes(d.kind)))
    throw new Error('Build accepts a standalone file with one kernel declaration and optional mode.');
  return require('./selfhost-parser').lower(source,kernels[0],kernelIR(kernels[0]));
}
function kernelIR(f){
  const [lo,hi] = f.args[0].bounds;
  const ops = [];
  function lower(n) {
    if (n.kind==='literal') ops.push(['const',n.value]);
    else if (n.kind==='var') ops.push(['input']);
    else if (n.kind==='unary' && n.op==='-') { ops.push(['const',0]); lower(n.arg); ops.push(['-']); }
    else if (n.kind==='binary' && ['+','-','*'].includes(n.op)) {
      lower(n.left); lower(n.right); ops.push([n.op]);
    } else throw new Error('Unsupported kernel expression.');
  }
  lower(f.body.result);
  return {name:'iron_'+f.name,lo,hi,ops};
}
function fold(k,constant,variable,binary) {
  const stack = [];
  for (const [op,val] of k.ops) {
    if (op==='const') stack.push(constant(val));
    else if (op==='input') stack.push(variable);
    else { const right = stack.pop(); stack.push(binary(op,stack.pop(),right)); }
  }
  return stack[0];
}
function llvm(k) {
  function fn(vector) {
    const type = vector?'<4 x i32>':'i32', predicate = vector?'<4 x i1>':'i1';
    const constant = n=>vector?'<'+Array(4).fill('i32 '+n).join(', ')+'>':String(n);
    const instr=[];
    const add = text=>{const id = '%v'+instr.length;instr.push('  '+id+' = '+text);return id;};
    const low = add('icmp sge '+type+' %x, '+constant(k.lo));
    const high = add('icmp sle '+type+' %x, '+constant(k.hi));
    const check = add('and '+predicate+' '+low+', '+high);
    const result = fold(k,constant,'%x',(op,a,b)=>add(({'+':'add','-':'sub','*':'mul'})[op]+' '+type+' '+a+', '+b));
    const out = add('select '+predicate+' '+check+', '+type+' '+result+', '+type+' '+constant(MIN));
    return 'define '+type+' @'+k.name+(vector?'_v4':'')+'('+type+' %x) {\n'+instr.join('\n')+'\n  ret '+type+' '+out+'\n}\n';
  }
  return fn(false)+'\n'+fn(true);
}
function shader(k,target) {
  const expr = fold(k,String,'x',(op,a,b)=>'('+a+' '+op+' '+b+')');
  const stmt = '  int x = src[i];\n  if (x < '+k.lo+' || x > '+k.hi+') { dst[i] = -2147483647 - 1; return; }\n  dst[i] = '+expr+';\n}\n';
  if (target==='metal') return '#include <metal_stdlib>\nusing namespace metal;\nkernel void '+k.name+
    '(device const int* src [[buffer(0)]], device int* dst [[buffer(1)]], constant uint& n [[buffer(2)]], uint i [[thread_position_in_grid]]) {\n  if (i >= n) return;\n'+stmt;
  if (target==='cuda') return 'extern "C" __global__ void '+k.name+
    '(const int* src, int* dst, unsigned n) {\n  unsigned i = blockIdx.x * blockDim.x + threadIdx.x;\n  if (i >= n) return;\n'+stmt;
  return '#version 450\nlayout(local_size_x=64) in;\n'+
    'layout(set=0,binding=0,std430) readonly buffer Input { int src[]; };\n'+
    'layout(set=0,binding=1,std430) writeonly buffer Output { int dst[]; };\n'+
    'void main() {\n  uint i = gl_GlobalInvocationID.x;\n  if (i >= uint(src.length()) || i >= uint(dst.length())) return;\n'+stmt;
}
function wasm(k) {
  const uleb = n=>n<128?[n]:[(n&127)|128,...uleb(n>>>7)];
  function sleb(n) {
    const bytes=[];
    while (true) {
      const b=n&127; n >>= 7;
      if ((n===0 && !(b&64)) || (n===-1 && (b&64))) return bytes.concat(b);
      bytes.push(b|128);
    }
  }
  const sized = a=>[...uleb(a.length),...a];
  const section = (n,a)=>[n,...sized(a)];
  const name=Array.from(Buffer.from(k.name));
  const body=[0,0x20,0,0x41,...sleb(k.lo),0x4e,0x20,0,0x41,...sleb(k.hi),0x4c,0x71,0x04,0x7f];
  for(const [op,n] of k.ops) {
    if(op==='input') body.push(0x20,0);
    else if(op==='const') body.push(0x41,...sleb(n));
    else body.push(({'+':0x6a,'-':0x6b,'*':0x6c})[op]);
  }
  body.push(0x05,0x41,...sleb(MIN),0x0b,0x0b);
  const bytes=Buffer.from([0,97,115,109,1,0,0,0,...section(1,[1,0x60,1,0x7f,1,0x7f]),
    ...section(3,[1,0]),...section(7,[1,...sized(name),0,0]),...section(10,[1,...sized(body)])]);
  if (!WebAssembly.validate(bytes)) throw new Error('Invalid generated WebAssembly.');
  return bytes;
}
function build(source,target) {
  if (!targets.includes(target)) throw new Error('Targets: '+targets.join(', '));
  const k = representation(source);
  if (target==='wasm') return require('./selfhost-backend').emit(k,wasm(k));
  if (target==='llvm') return llvm(k);
  if (['glsl','cuda','metal'].includes(target)) return shader(k,target);
  if (target==='header') return '#pragma once\n#include <stdint.h>\n#ifdef __cplusplus\nextern "C" {\n#endif\nint32_t '+k.name+'(int32_t);\n#ifdef __cplusplus\n}\n#endif\n';
  if (target==='rust') return 'unsafe extern "C" { pub fn '+k.name+'(x: i32) -> i32; }\n';
  if (target==='python') return 'import ctypes as c\n\ndef load(path):\n    fn = c.CDLL(str(path)).'+k.name+
    '\n    fn.argtypes = [c.c_int32]\n    fn.restype = c.c_int32\n    def run(x):\n        if type(x) is not int or not '+k.lo+' <= x <= '+k.hi+
    ':\n            raise ValueError("outside IRON kernel domain")\n        return fn(x)\n    return run\n';
  const result = spawnSync(process.env.IRON_PYTHON || (process.platform==='win32'?'python':'python3'),
    [path.join(__dirname,'lower.py'),target],{input:target==='spirv'?shader(k,target):llvm(k),timeout:30000});
  if(result.error) throw result.error;
  if(result.status!==0 || !result.stdout.length) throw new Error(result.stderr.toString()||'Backend failed: '+result.signal);
  return result.stdout;
}
function opencl(kernel) {
  const k=kernelIR(kernel);
  const expr=fold(k,String,'x',(op,a,b)=>'('+a+' '+op+' '+b+')');
  return '__kernel void iron_map(__global const int* src, __global int* dst) {\n'+
    '  size_t i = get_global_id(0); int x=src[i];\n'+
    '  dst[i] = '+expr+';\n}';
}
module.exports = {build,targets,representation,opencl};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
