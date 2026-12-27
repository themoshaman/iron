"""Trusted, opt-in bridges. Live foreign objects never leave this process."""
import sys, os, json, ctypes as c, importlib, operator, re, contextlib, math
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
modules=set()
grants={}
profiles={'numpy','fastapi','torch','pandas','scipy.special','sympy','math','statistics'}
SAFE=9007199254740991
abi={'i8':c.c_int8,'u8':c.c_uint8,'i16':c.c_int16,'u16':c.c_uint16,
     'i32':c.c_int32,'u32':c.c_uint32,'i64':c.c_int64,'u64':c.c_uint64,'bool':c.c_bool}
def bounds(t):
    if t=='bool':return 0,1
    bits=int(t[1:])
    lo=-(2**(bits-1)) if t[0]=='i' else 0
    hi=2**(bits-1)-1 if t[0]=='i' else 2**bits-1
    return max(-SAFE,lo),min(SAFE,hi)
def integer(v,t):
    a,b=bounds(t)
    allow(type(v)==int and a<=v<=b,'Outside ABI range')
    return v
def bridge_integer(v):
    v=operator.index(v)
    allow(-SAFE<=v<=SAFE,'Outside IRON safe integer range')
    return v
def receive_string(v):
    allow(type(v)==str and chr(0) not in v,'Embedded NUL or invalid text')
    data=v.encode('utf-8')
    allow(len(data)<=65536,'C string too long')
    return data
def native_result(v):
    return bridge_integer(v)
def json_value(value,depth=0,budget=None,output=False):
    # Strict tree, not arbitrary Python object serialization. No user-defined hooks,
    # pickles, runtime reflection or stringification of unsupported objects.
    if budget is None:budget=[8192]
    budget[0]-=1
    allow(depth<=16 and budget[0]>=0,'JSON depth or item budget exceeded')
    t=type(value)
    if value is None or t==bool:return value
    if t==int:
        allow(abs(value)<=SAFE,'Outside IRON safe integer range')
        return value
    if t==float:
        allow(math.isfinite(value),'Non-finite JSON number')
        return value
    if t==str:
        allow(len(value)<=16384,'JSON text too long')
        return value
    if t==list or (output and t==tuple):
        allow(len(value)<=4096,'JSON sequence too long')
        return [json_value(v,depth+1,budget,output) for v in value]
    if t==dict:
        allow(len(value)<=1024 and all(type(k)==str and len(k)<=512 for k in value),'JSON object requires bounded string keys')
        return {k:json_value(v,depth+1,budget,output) for k,v in value.items()}
    raise ValueError('Unsupported Python JSON result type')
def unique_json_pairs(pairs):
    out={}
    for k,v in pairs:
        allow(k not in out,'Duplicate JSON key')
        out[k]=v
    return out
def reject_json_constant(_):raise ValueError('Non-finite JSON number')
def json_request(text):
    allow(type(text)==str and len(text)<=16384,'JSON request too large')
    req=json_value(json.loads(text,object_pairs_hook=unique_json_pairs,parse_constant=reject_json_constant))
    allow(type(req)==dict and set(req)=={'args','kwargs'},'Expected JSON object with args and kwargs')
    args,kwargs=req['args'],req['kwargs']
    allow(type(args)==list and len(args)<=128 and type(kwargs)==dict and len(kwargs)<=128 and
          all(re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*',k) for k in kwargs),'Expected bounded positional arguments and public keyword names')
    return args,kwargs
def json_text(value):
    text=json.dumps(value,ensure_ascii=True,allow_nan=False,separators=(',',':'))
    allow(len(text)<=16384,'JSON result text too large')
    return text
objects={}
native={}
gpu=None
configured=False
def allow(ok,msg):
    if not ok:raise ValueError(msg)
def ref(value,kind):
    key=len(objects)+1
    allow(key<=1024,'Too many live Python references')
    objects[key]=(value,kind)
    return {'pyRef':key}
def init(conf):
    global gpu,configured
    allow(not configured,'Already configured')
    configured=True
    allow(type(conf['modules'])==list and len(conf['modules'])<=32,'Invalid Python profile configuration')
    # User-given, exact qualified module + public function grants. Guest code cannot
    # manufacture these grants, resolve arbitrary attributes or supply arbitrary objects.
    namepart=r'[A-Za-z][A-Za-z0-9_]*'
    for item in conf['modules']:
        if item in profiles:
            modules.add(item)
            continue
        allow(type(item)==str and bool(re.fullmatch(namepart+r'(?:\.'+namepart+r')*:'+namepart,item)),'Unknown Python profile or invalid function grant')
        name,call=item.split(':')
        grants.setdefault(name,set()).add(call)
    if conf.get('native'):
        dll=c.CDLL(conf['library'])
        for d in conf['native']:
            f=dll[d['symbol']]
            shape=d.get('shape','call')
            if shape=='call':f.argtypes=[abi[a] for a in d['args']]
            elif shape=='string':f.argtypes=[c.c_char_p]
            elif shape=='mixed':f.argtypes=[c.c_char_p if a=='cstring' else abi[a] for a in d['args']]
            elif shape=='callback':f.argtypes=[c.c_int32,c.CFUNCTYPE(c.c_int32,c.c_int32)]
            elif shape=='record':
                spec=d['args'][0]
                fields=[('m'+str(i),abi[a['kind']]) for i,a in enumerate(spec['fields'])]
                record=type('Record',(c.Structure,),{'_fields_':fields})
                allow(c.sizeof(record)==spec['size'] and c.alignment(record)==spec['align'] and
                      all(getattr(record,key).offset==a['offset'] for (key,_),a in zip(fields,spec['fields'])),'ABI layout mismatch')
                f.argtypes=[c.POINTER(record) if spec['borrowed'] else record]
            else:raise ValueError('Unsupported signature')
            if shape in ('string','callback','mixed') or (shape=='record' and spec['borrowed']):
                allow(d.get('ownership')=='borrowed-call','Borrow contract missing')
            f.restype=abi[d['result']]
            native[d['name']]=(f,d['args'],shape)
    if conf['gpu']:
        from gpu import GPU
        gpu=GPU()
    return True

def py(op,args):
    if op=='module':
        name=args[0]
        allow(name in modules or name in grants,'Python module not granted')
        return ref(importlib.import_module(name),name if name in modules else 'grant:'+name)
    obj,kind=objects[args[0]['pyRef']]
    if op=='invoke':
        _,name,text=args
        grant_module=kind[6:] if kind.startswith('grant:') else kind
        allow(grant_module in grants and name in grants[grant_module],'Python function not explicitly granted')
        values,kwargs=json_request(text)
        func=getattr(obj,name)
        allow(callable(func),'Granted Python attribute is not callable')
        result=json_value(func(*values,**kwargs),output=True)
        json_text(result)  # Limit serialized result before retaining it.
        return ref(result,'generic.json')
    if op=='json':
        allow(kind=='generic.json','Expected a JSON invocation result')
        return json_text(obj)
    if op=='call':
        _,name,values=args
        allow(type(values)==list and len(values)<=4096 and all(type(v)==int and abs(v)<=SAFE for v in values),'Python integer argument limit')
        # Explicit opt-in generic callable. There is no reflective method or attribute
        # access; result must be primitive, exact integer-like, or flat integer sequence.
        grant_module=kind[6:] if kind.startswith('grant:') else kind
        if grant_module in grants and name in grants[grant_module]:
            func=getattr(obj,name)
            allow(callable(func),'Granted Python attribute is not callable')
            out=func(*values)
            if isinstance(out,str):
                allow(type(out)==str and len(out)<=16384,'Unsupported Python text result')
                return ref(out,'scalar')
            if type(out) in (tuple,list):
                allow(len(out)<=4096,'Python sequence too long')
                return ref([bridge_integer(x) for x in out],'generic.sequence')
            return ref(bridge_integer(out),'scalar')
        # Additional explicit integer-oriented profiles.
        if kind=='math' and name in ('gcd','lcm','isqrt'):
            allow((name in ('gcd','lcm') and len(values)<=128) or (name=='isqrt' and len(values)==1 and values[0]>=0),'Math argument domain')
            return ref(bridge_integer(getattr(obj,name)(*values)),'scalar')
        if kind=='statistics' and name in ('median_low','median_high','mode'):
            allow(bool(values),'Statistics requires data')
            return ref(bridge_integer(getattr(obj,name)(values)),'scalar')
        if kind=='sympy' and name in ('gcd','lcm','isprime','factorial','binomial'):
            allow((name in ('gcd','lcm') and len(values)==2) or
                  (name=='isprime' and len(values)==1 and 0<=values[0]<=1000000000) or
                  (name=='factorial' and len(values)==1 and 0<=values[0]<=18) or
                  (name=='binomial' and len(values)==2 and 0<=values[1]<=values[0]<=64),'Symbolic argument domain')
            out=getattr(obj,name)(*values)
            return ref(bridge_integer(out),'scalar')
        if kind=='scipy.special' and name in ('comb','perm'):
            allow(len(values)==2 and 0<=values[1]<=values[0]<=64,'Combinatorics argument domain')
            return ref(bridge_integer(getattr(obj,name)(*values,exact=True)),'scalar')
        if kind=='pandas' and name=='Series':
            return ref(obj.Series(values,dtype='int64'),'pandas.series')
        if kind=='pandas.series' and name in ('sum','min','max','count','sort_values','unique') and not values:
            # The library executes the operation. For the integer-profile sum,
            # independently ensure exact arithmetic and reject dtype wraparound.
            expected=sum(operator.index(x) for x in obj.tolist()) if name=='sum' else None
            if expected is not None:bridge_integer(expected)
            out=getattr(obj,name)()
            if expected is not None:allow(bridge_integer(out)==expected,'Pandas fixed-width sum disagrees with exact integer sum')
            if name in ('sort_values','unique'):
                return ref(out,'pandas.series')
            return ref(bridge_integer(out),'scalar')
        if kind=='torch' and name=='cuda_stride2':
            allow(obj.cuda.is_available(),'No CUDA device')
            allow(2<=len(values)<=4096 and all(-1024<=i<=1024 for i in values),'Tensor domain')
            arr=obj.tensor(values,dtype=obj.int32,device='cuda')[::2]
            allow(arr.is_cuda and arr.stride()==(2,),'Expected a strided GPU tensor')
            obj.cuda.synchronize()
            return ref(arr,'torch.array')
        if kind in ('numpy','torch') and name in ('arange','zeros','ones','array','tensor'):
            if name=='arange':
                allow(1<=len(values)<=3 and len(range(*values))<=4096,'Invalid range')
                out=obj.arange(*values)
            elif name in ('zeros','ones'):
                allow(len(values)==1 and 0<=values[0]<=4096,'Invalid length')
                out=getattr(obj,name)(values[0],dtype=obj.int64)
            else:
                allow((kind,name) in [('numpy','array'),('torch','tensor')],'Wrong constructor')
                out=getattr(obj,name)(values,dtype=obj.int64)
            return ref(out,kind+'.array')
        if kind=='fastapi' and name=='FastAPI' and not values:
            return ref(obj.FastAPI(),'app')
        if kind in ('numpy.array','torch.array') and name in ('sum','min','max','prod','sort','unique') and not values:
            # Fixed width reductions follow library semantics, not IRON integer semantics.
            if name=='unique' or name=='sort':
                lib=importlib.import_module(kind.split('.')[0])
                out=getattr(lib,name)(obj)
                if name=='sort' and kind=='torch.array':out=out.values
                return ref(out,kind)
            return ref(getattr(obj,name)(),'scalar')
    if op=='apply':
        _,name,other=args
        arg,tag=objects[other['pyRef']]
        allow(kind in ('numpy','torch') and tag==kind+'.array' and name in ('sum','min','max','abs','square'),'Unsupported array operation')
        return ref(getattr(obj,name)(arg),tag if name in ('abs','square') else 'scalar')
    if op=='attr':
        name=args[1]
        allow((kind=='app' and name in ('title','version','openapi_url')) or
              (kind.endswith('.array') and name in ('ndim','dtype')) or
              (kind in modules and name=='__version__'),'Attribute not permitted')
        return ref(getattr(obj,name),'scalar')
    if op=='integer' and kind=='generic.json':
        allow(type(obj) in (int,bool),'Expected exact JSON integer')
        return bridge_integer(obj)
    if op=='text' and kind=='generic.json':
        allow(type(obj)==str,'Expected JSON text')
        return obj
    if op=='values' and kind=='generic.json':
        allow(type(obj)==list and all(type(x)==int for x in obj),'Expected flat JSON integer list')
        return obj
    if op=='values' and kind in ('generic.sequence','pandas.series'):
        return [bridge_integer(x) for x in (obj.tolist() if kind=='pandas.series' else obj)]
    if op=='values' and kind.endswith('.array'):
        if kind=='torch.array' and obj.is_cuda:importlib.import_module('torch').cuda.synchronize()
        return [bridge_integer(x) for x in obj.tolist()]
    if op=='integer' and kind=='scalar':return bridge_integer(obj)
    if op=='text' and kind=='scalar':return str(obj)
    raise ValueError('Unsupported Python operation for '+kind)
def dispatch(req):
    if 'setup' in req:return init(req['setup'])
    op=req['op'];args=req.get('args',[])
    if op=='devices':return gpu.devices if gpu else []
    if op=='stats':return {'objects':len(objects),'gpu':gpu.stats() if gpu else None}
    if op=='Compute.Gpu.map' and gpu:return gpu.run(*args)
    if op.startswith('Native.'):
        name,values=args[:2]
        allow(name in native,'Native symbol was not granted')
        func,types,shape=native[name]
        allow(op=='Native.'+shape,'ABI operation mismatch')
        if shape=='string':
            return native_result(func(receive_string(values)))
        if shape=='mixed':
            allow(type(values)==list and len(values)==len(types),'Arity mismatch')
            decoded=[]
            for t,v in zip(types,values):
                if t=='cstring':
                    decoded.append(receive_string(v))
                else:
                    allow(type(v)==str and bool(re.fullmatch('-?(?:0|[1-9][0-9]*)',v)) and len(v)<=17,'Invalid ABI decimal argument')
                    decoded.append(integer(int(v),t))
            return native_result(func(*decoded))
        if shape=='callback':
            allow(-2147483648<=values<=2147483647,'Outside ABI range')
            allow(args[2] in ('identity','positive','even'),'Unknown callback policy')
            handler={'identity':lambda x:x,'positive':lambda x:int(x>0),'even':lambda x:int(x%2==0)}[args[2]]
            cb=func.argtypes[1](handler)
            return native_result(func(values,cb))
        if shape=='record':
            spec=types[0]
            types=[item['kind'] for item in spec['fields']]
        allow(len(values)==len(types),'Arity mismatch')
        for t,x in zip(types,values):integer(x,t)
        if shape=='record':
            typ=func.argtypes[0]
            obj=(typ._type_ if spec['borrowed'] else typ)(*values)
            return native_result(func(c.byref(obj) if spec['borrowed'] else obj))
        return native_result(func(*values))
    if op.startswith('Python.'):return py(op.split('.')[1],args)
    raise ValueError('No matching bridge')
if __name__=='__main__':
    try:
        for line in sys.stdin:
            try:
                # Prevent ordinary Python package print() diagnostics corrupting the JSON wire.
                with contextlib.redirect_stdout(sys.stderr):
                    value=dispatch(json.loads(line))
                out=json.dumps({'value':value},allow_nan=False)
            except Exception as err:out=json.dumps({'error':str(err)[:2048]})
            print(out,flush=True)
    finally:
        if gpu:gpu.close()
