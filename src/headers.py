"""Read public function declarations using libclang. Never compile or load the header."""
import ctypes as c
from ctypes.util import find_library
import sys, os, json, shutil, subprocess, re

P,S,I,U=c.c_void_p,c.c_char_p,c.c_int,c.c_uint
lib=c.CDLL(os.getenv('IRON_CLANG') or find_library('clang-19') or find_library('clang') or 'libclang-19.so.19')
def fn(name,out,*args):
    f=getattr(lib,'clang_'+name)
    f.restype,f.argtypes=out,args
    return f
class String(c.Structure):
    _fields_=[('data',P),('flags',U)]
class Cursor(c.Structure):
    _fields_=[('kind',I),('xdata',I),('data',P*3)]
class Type(c.Structure):
    _fields_=[('kind',I),('data',P*2)]
class Location(c.Structure):
    _fields_=[('ptr',P*2),('value',U)]
def string(s):
    try:return (fn('getCString',S,String)(s) or b'').decode('utf-8','replace')
    finally:fn('disposeString',None,String)(s)
Visitor=c.CFUNCTYPE(U,Cursor,Cursor,P)
def translate(file,cpp,options=None):
    index=fn('createIndex',P,I,I)(0,0)
    args=['-x','c++' if cpp else 'c','-std=c++17' if cpp else '-std=c11']
    if shutil.which('gcc'):
        d=subprocess.check_output(['gcc','-print-file-name=include'],text=True,timeout=4).strip()
        if os.path.isabs(d):args+=['-isystem',d]
    for directory in (options or {}).get('includeDirs',[]):
        if not os.path.isabs(directory) or not os.path.isdir(directory):raise ValueError('Expected existing include directory')
        args+=['-I',directory]
    for define in (options or {}).get('defines',[]):
        if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*(?:=[A-Za-z0-9_+.-]{1,128})?',define):raise ValueError('Invalid simple preprocessor define')
        args+=['-D'+define]
    raw=(S*len(args))(*(a.encode() for a in args))
    tu=fn('parseTranslationUnit',P,P,S,c.POINTER(S),I,P,U,U)(index,os.fsencode(file),raw,len(args),None,0,64)
    if not tu:raise ValueError('Unable to read translation unit')
    records=[]; failures=[]
    try:
        for i in range(fn('getNumDiagnostics',U,P)(tu)):
            diag=fn('getDiagnostic',P,P,U)(tu,i)
            if fn('getDiagnosticSeverity',I,P)(diag)>=3:
                failures.append(string(fn('getDiagnosticSpelling',String,P)(diag)))
            fn('disposeDiagnostic',None,P)(diag)
        if failures:raise ValueError('; '.join(failures[:4]))
        def typ(t):
            t=fn('getCanonicalType',Type,Type)(t)
            # libclang canonical type and target layout, not a host-language typedef guess.
            # Int128, floats, enums, references, handles and all returned pointers remain refused.
            size=fn('Type_getSizeOf',c.c_longlong,Type)(t)
            if t.kind==3 and size==1:return 'bool'
            if size not in (1,2,4,8):return None
            if t.kind in (4,5,8,9,10,11):return 'u'+str(size*8)
            if t.kind in (13,14,16,17,18,19):return 'i'+str(size*8)
            return None
        def arg(t):
            t=fn('getCanonicalType',Type,Type)(t)
            if typ(t):return typ(t)
            borrowed=t.kind==101
            if borrowed:
                t=fn('getCanonicalType',Type,Type)(fn('getPointeeType',Type,Type)(t))
                if t.kind==111:
                    if fn('getNumArgTypes',I,Type)(t)==1 and not fn('isFunctionTypeVariadic',U,Type)(t) and fn('getFunctionTypeCallingConv',I,Type)(t)==1 and typ(fn('getResultType',Type,Type)(t))=='i32' and typ(fn('getArgType',Type,Type,U)(t,0))=='i32':
                        return 'callback'
                    return None
                if not fn('isConstQualifiedType',U,Type)(t):return None
                if t.kind in (4,13):return 'cstring'
            if t.kind!=105 or not fn('isPODType',U,Type)(t):return None
            decl=fn('getTypeDeclaration',Cursor,Type)(t)
            if decl.kind!=2:return None
            fields=[];invalid=[]
            @Visitor
            def field(cur,parent,data):
                try:
                    if cur.kind!=6 or fn('Cursor_isBitField',U,Cursor)(cur):
                        invalid.append(True);return 0
                    kind=typ(fn('getCursorType',Type,Cursor)(cur))
                    offset=fn('Cursor_getOffsetOfField',c.c_longlong,Cursor)(cur)
                    if not kind or offset<0 or offset%8:invalid.append(True);return 0
                    fields.append(dict(name=string(fn('getCursorSpelling',String,Cursor)(cur)),kind=kind,offset=offset//8))
                except Exception:invalid.append(True);return 0
                return 1
            fn('visitChildren',U,Cursor,Visitor,P)(decl,field,None)
            size=fn('Type_getSizeOf',c.c_longlong,Type)(t)
            align=fn('Type_getAlignOf',c.c_longlong,Type)(t)
            # Require a naturally laid out record in the actual ctypes host ABI;
            # no packing, opaque nested fields, union, or alignment override.
            abi=dict(i8=c.c_int8,u8=c.c_uint8,i16=c.c_int16,u16=c.c_uint16,
                     i32=c.c_int32,u32=c.c_uint32,i64=c.c_int64,u64=c.c_uint64,bool=c.c_bool)
            if invalid or not 1<=len(fields)<=16:return None
            record=type('Candidate',(c.Structure,),{'_fields_': [('f'+str(i),abi[f['kind']]) for i,f in enumerate(fields)]})
            if c.sizeof(record)!=size or c.alignment(record)!=align or any(getattr(record,'f'+str(i)).offset!=f['offset'] for i,f in enumerate(fields)):return None
            return dict(kind='struct',size=size,align=align,fields=fields,borrowed=borrowed)
        @Visitor
        def visit(cur,parent,data):
            try:
                loc=fn('getCursorLocation',Location,Cursor)(cur)
                if not fn('Location_isFromMainFile',I,Location)(loc):return 1
                if cur.kind in (22,23,1):return 2
                if cur.kind!=8:return 1
                name=string(fn('getCursorSpelling',String,Cursor)(cur))
                ctype=fn('getCursorType',Type,Cursor)(cur)
                mangled=string(fn('Cursor_getMangling',String,Cursor)(cur)) or name
                result=typ(fn('getResultType',Type,Type)(ctype))
                count=fn('getNumArgTypes',I,Type)(ctype)
                reason=None
                if not re.fullmatch('[A-Za-z_][A-Za-z_0-9]*',name):reason='name'
                elif fn('getCursorLinkage',I,Cursor)(cur)!=4:reason='non-external'
                elif fn('getFunctionTypeCallingConv',I,Type)(ctype)!=1:reason='calling convention'
                elif fn('isFunctionTypeVariadic',U,Type)(ctype) or not 0<=count<=8:reason='variadic or unsupported arity'
                elif not result:reason='unsupported return type'
                elif cpp and mangled!=name and fn('getCursorExceptionSpecificationType',I,Cursor)(cur)!=4:
                    reason='C++ function must declare noexcept'
                types=[] if reason else [arg(fn('getArgType',Type,Type,U)(ctype,i)) for i in range(count)]
                if not reason and None in types:reason='unsupported argument type'
                records.append(dict(name=name,symbol=mangled,args=types,result=result,skip=reason))
            except Exception as err:failures.append(str(err));return 0
            return 1
        root=fn('getTranslationUnitCursor',Cursor,P)(tu)
        fn('visitChildren',U,Cursor,Visitor,P)(root,visit,None)
        if failures:raise ValueError(failures[0])
        return records
    finally:
        fn('disposeTranslationUnit',None,P)(tu);fn('disposeIndex',None,P)(index)
if __name__=='__main__':
    try:print(json.dumps(translate(sys.argv[1],sys.argv[2]=='cpp',json.loads(sys.argv[3]) if len(sys.argv)>3 else None)))
    except Exception as e:sys.exit(str(e))
