"""A cooperative host. Only this host's own scalar kernel is replaceable."""
import ctypes as c, sys, json, os, subprocess
job=json.load(sys.stdin)
target='windows' if sys.platform=='win32' else 'linux' if sys.platform=='linux' else 'macos'
def prepare(item):
    src=item['file']
    lib=src+'.'+{'linux':'so','macos':'dylib','windows':'dll'}[target]
    subprocess.run([job['node'],job['cli'],'build',src,'--target',target,'--link','-o',lib],
                   stdout=subprocess.PIPE,check=True,timeout=15)
    fn=getattr(c.CDLL(lib),job['name'])
    fn.argtypes,fn.restype=[c.c_int32],c.c_int32
    for pair in item['rows']:
        if fn(*pair['args'])!=pair['value']:raise ValueError('Staged code diverged. Swap cancelled.')
    return fn
state={'calls':0,'total':0}
events=[]
def tick(stage):
    value=current(job['value'])
    state['calls']+=1
    state['total']+=value
    events.append(dict(pid=os.getpid(),stage=stage,value=value,**state))
current=prepare(job['manifest'][0])
tick('original')
previous=current
current=prepare(job['manifest'][1])
tick('updated')
current=previous
tick('rollback')
print(json.dumps(events))
