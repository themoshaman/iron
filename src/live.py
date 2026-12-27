"""A local single-threaded tick host. Commands arrive on stdin at safe points."""
import ctypes as c,sys,json,os,tempfile,pathlib,subprocess
node,first=sys.argv[1:3]
stage=str(pathlib.Path(__file__).resolve().parent/'stage.js')
target={'linux':'linux','win32':'windows','darwin':'macos'}[sys.platform]
ext={'linux':'.so','windows':'.dll','macos':'.dylib'}[target]
current=previous=signature=None
calls=total=0
def status(event,**details):
    print(json.dumps(dict(event=event,pid=os.getpid(),calls=calls,total=total,**details)),flush=True)
def load(name):
    global current,previous,signature
    if type(name)!=str or not name or len(name)>4096:raise ValueError('Expected a kernel file')
    if len(libraries)>=32:raise ValueError('32-version host limit reached')
    dest=os.path.join(root,'v'+str(len(libraries))+ext)
    result=subprocess.run([node,stage,name,dest,target],capture_output=True,text=True,timeout=40)
    if result.returncode:raise ValueError(result.stderr[:300])
    data=json.loads(result.stdout)
    ident=(data['name'],data['lo'],data['hi'])
    if signature and signature!=ident:
        os.remove(dest)
        raise ValueError('Signature or input bounds changed')
    lib=c.CDLL(dest)
    libraries.append(lib)
    fn=getattr(lib,data['name'])
    fn.argtypes,fn.restype=[c.c_int32],c.c_int32
    for pair in data['rows']:
        if fn(*pair['args'])!=pair['value']:raise ValueError('Compiled kernel differs from reference')
    signature=ident
    current,previous=fn,current
    status('loaded',symbol=ident[0],cases=len(data['rows']))
libraries=[]
with tempfile.TemporaryDirectory(prefix='iron-live-') as root:
    try:
        load(first)
        for line in sys.stdin:
            try:
                command=json.loads(line)
                if type(command)!=dict or len(command)!=1:raise ValueError('Use one operation')
                op,value=next(iter(command.items()))
                if op=='tick':
                    if type(value)!=int or not signature[1]<=value<=signature[2]:raise ValueError('Outside input bounds')
                    r=current(value)
                    calls+=1
                    total+=r
                    status('tick',value=r)
                elif op=='load':load(value)
                elif op=='rollback' and value is True and previous:
                    current,previous=previous,current
                    status('rollback')
                else:raise ValueError('Unknown operation or no previous version')
            except Exception as e:status('rejected',message=str(e)[:300])
    finally:
        if target=='windows':
            import _ctypes
            for lib in libraries:_ctypes.FreeLibrary(lib._handle)
