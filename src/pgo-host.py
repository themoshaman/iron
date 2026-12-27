#!/usr/bin/env python3
"""Cooperative native PGO safe-point host for a validated scalar IRON program.

The profile engine, exact state and active function pointer are native C.
This Python shell handles JSON, background compilation and publication gates.
No documents, arbitrary plugins, external code or GPU are loaded.
"""
import ctypes as C
import concurrent.futures as F
import hashlib
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time

FLAGS=['-O2','-std=c11','-shared','-fPIC','-fvisibility=hidden','-Wall','-Wextra','-Werror','-Wl,--no-undefined']
PROFILE_THRESHOLD=512
MAX_BATCH=16384
MIN_HOT_SHARE=.50
MIN_SPEEDUP=1.05
MAX_RECENT=2048
FN=C.CFUNCTYPE(C.c_int64,C.c_int64)
U64=C.c_uint64
I64=C.c_int64
SIZE=C.c_size_t
SAFE=9007199254740991
MASK=(1<<64)-1

def sha(data):return hashlib.sha256(data).hexdigest()
def canonical(obj):return json.dumps(obj,sort_keys=True,separators=(',',':')).encode()
def integer(n):
    if type(n)!=int or not -SAFE<=n<=SAFE:raise ValueError('Not an exact IRON Int.')
    return '(-INT64_C(%d))'%(-n) if n<0 else 'INT64_C(%d)'%n

def native_source(spec,hot=()):
    # hot values are computed by the existing IRON finite-domain evaluator,
    # selected from the real native histogram. All unmatched arguments take
    # the original expression. Both versions enforce the same bounds.
    guard=''
    for row in hot:
        x,val=row['input'],row['value']
        if not spec['lo']<=x<=spec['hi'] or spec['rows'][x-spec['lo']]!=val:
            raise ValueError('Hot value outside the validated IRON domain.')
        guard+='  if(__builtin_expect(x == '+integer(x)+',1)) return '+integer(val)+';\n'
    return ('#include <stdint.h>\n'
        '__attribute__((visibility("default"),noinline)) int64_t iron_pgo_kernel(int64_t x){\n'
        '  if(x < '+integer(spec['lo'])+' || x > '+integer(spec['hi'])+') return INT64_MIN;\n'+guard+
        '  return '+spec['expression']+';\n}\n')

def compile_shared(cc,source,dest):
    start=time.monotonic_ns()
    if dest.exists():raise ValueError('Native stage already exists.')
    command=[cc,*FLAGS,str(source),'-o',str(dest)]
    r=subprocess.run(command,capture_output=True,text=True,timeout=30,check=False)
    if r.returncode!=0 or not dest.is_file():
        raise ValueError('GCC native stage failed: '+r.stderr[:1200])
    return {'sha256':sha(dest.read_bytes()),'bytes':dest.stat().st_size,
            'compileDurationMs':round((time.monotonic_ns()-start)/1e6,3)}

def loaded(candidate):
    lib=C.CDLL(str(candidate))
    fn=lib.iron_pgo_kernel
    fn.argtypes=[I64];fn.restype=I64
    return lib,fn

def verify_native(fn,spec):
    for i,expected in enumerate(spec['rows']):
        x=spec['lo']+i
        if fn(x)!=expected:raise ValueError('Native full-domain equivalence failed at input '+str(x)+'.')
    for x in [spec['lo']-1,spec['hi']+1,-(1<<63),(1<<63)-1]:
        if fn(x)!=-(1<<63):raise ValueError('Native outside-domain sentinel failed.')
    return {'cases':len(spec['rows']),'outsideDomainControls':4,'referenceRowsSha256':spec['rowsSha256']}

def signature(engine,name,args,res):
    fn=getattr(engine,name);fn.argtypes=args;fn.restype=res;return fn

class Host:
    def __init__(self,spec,root):
        self.spec=spec
        self.root=root
        self.cc=os.environ.get('IRON_LINUX_CC','gcc')
        self.compiler=subprocess.run([self.cc,'--version'],capture_output=True,check=True,text=True,timeout=5).stdout.splitlines()[0]
        engine=root/'engine.so'
        self.engine_build=compile_shared(self.cc,Path(__file__).with_name('pgo-engine.c'),engine)
        self.engine=C.CDLL(str(engine))
        S=lambda n,a,r:signature(self.engine,'pgo_'+n,a,r)
        self.init=S('init',[I64,I64,FN],C.c_int)
        self.batch=S('batch',[C.POINTER(I64),SIZE,C.POINTER(I64)],C.c_int)
        self.calls=S('calls',[],U64);self.total=S('total',[],I64);self.revision=S('revision',[],U64)
        self.can_rollback=S('can_rollback',[],C.c_int)
        self.publish=S('publish',[FN],C.c_int);self.rollback=S('rollback',[],C.c_int)
        self.histogram=S('histogram',[C.POINTER(U64),SIZE],SIZE)
        self.recent=S('recent',[C.POINTER(I64),SIZE],SIZE)
        self.measure=S('measure',[FN,C.POINTER(I64),SIZE,SIZE,C.POINTER(U64)],U64)
        source=root/'baseline.c';source.write_text(native_source(spec),encoding='utf8')
        baseline=root/'baseline.so'
        self.baseline_build=compile_shared(self.cc,source,baseline)
        self.baseline_lib,self.baseline=loaded(baseline)
        self.baseline_gate=verify_native(self.baseline,spec)
        if not self.init(spec['lo'],spec['hi'],C.cast(self.baseline,FN)):
            raise ValueError('Native engine initialization failed.')
        self.executor=F.ThreadPoolExecutor(max_workers=1,thread_name_prefix='iron-pgo')
        self.future=None;self.profile=None;self.benchmark=None;self.candidate_build=None
        self.candidate_lib=None;self.candidate=None;self.equivalence=None
        self.compile_state='collecting';self.reason='need >=512 native calls and one input with >=50% share'
        self.next_trigger=PROFILE_THRESHOLD
        self.published_at_calls=None
    def state(self):
        return {'calls':self.calls(),'total':str(self.total())}
    def state_sha(self):return sha(canonical(self.state()))
    def status(self,event,**extra):
        active='optimized' if self.can_rollback() else 'baseline'
        return {'event':event,'pid':os.getpid(),'state':self.state(),'stateSha256':self.state_sha(),
            'revision':self.revision(),'active':active,'rollbackAvailable':bool(self.can_rollback()),
            'compileState':self.compile_state,'reason':self.reason,'sourceSha256':self.spec['sourceSha256'],
            'compiler':self.compiler,'nativeEngineSha256':self.engine_build['sha256'],
            'baseline':self.baseline_build,'baselineGate':self.baseline_gate,'profile':self.profile,
            'candidate':self.candidate_build,'candidateGate':self.equivalence,'benchmark':self.benchmark,
            'publishedAtCalls':self.published_at_calls,'physicalGpuDispatched':False,**extra}
    def stage_candidate(self,profile):
        # Background compiler writes only its private stage files. It has no
        # access to native function pointer, live state or profile counters.
        source=self.root/'candidate.c';dest=self.root/'candidate.so'
        source.write_text(native_source(self.spec,profile['hot']),encoding='utf8')
        result=compile_shared(self.cc,source,dest)
        return {'path':dest,'receipt':{**result,'generatedCSourceSha256':sha(source.read_bytes()),
            'profileSha256':profile['profileSha256'],'optimization':'guarded-hot-input-specialization'}}
    def observe(self):
        if self.compile_state!='collecting' or self.calls()<self.next_trigger:return
        n=len(self.spec['rows'])
        arr=(U64*n)()
        if self.histogram(arr,n)!=n:raise ValueError('Native histogram read failed.')
        counts=list(arr);total=sum(counts)
        if total!=self.calls():raise ValueError('Native histogram count disagrees with live calls.')
        ranked=sorted(range(n),key=lambda i:(-counts[i],i))
        if counts[ranked[0]]*2<total:
            self.reason='no dominant input in measured native profile; no specialization staged'
            self.next_trigger=total+PROFILE_THRESHOLD;return
        positions=[i for i in ranked[:4] if counts[i]*10>=total]
        hot=[{'input':self.spec['lo']+i,'count':counts[i],'value':self.spec['rows'][i]} for i in positions]
        buf=(I64*MAX_RECENT)()
        nn=self.recent(buf,MAX_RECENT)
        recent=list(buf[:nn])
        profile={'samples':total,'hot':hot,'hotShare':sum(row['count'] for row in hot)/total,
            'histogramSha256':sha(canonical(counts)),'representativeCount':nn,
            'representativeSha256':sha(canonical(recent)),'triggerSamples':PROFILE_THRESHOLD,
            'sourceSha256':self.spec['sourceSha256']}
        profile['profileSha256']=sha(canonical(profile))
        self.profile=profile
        self.training_inputs=recent
        self.compile_state='compiling';self.reason='profile threshold met; compiler running in background'
        self.future=self.executor.submit(self.stage_candidate,profile)
    def measure_versions(self,baseline,candidate):
        xs=self.training_inputs
        if not xs:raise ValueError('Missing representative input sequence.')
        n=len(xs);a=(I64*n)(*xs)
        loops=max(1,1000000//n)  # approximately one million native calls per measurement.
        expected=(sum(self.spec['rows'][x-self.spec['lo']] for x in xs)*loops)&MASK
        base=[];opt=[]
        for k in range(5):
            # Alternate ordering to reduce systematic warmup bias.
            order=[(baseline,base),(candidate,opt)] if k%2==0 else [(candidate,opt),(baseline,base)]
            for fn,record in order:
                checksum=U64(0)
                elapsed=self.measure(C.cast(fn,FN),a,n,loops,C.byref(checksum))
                if elapsed<=0 or checksum.value!=expected:raise ValueError('Native benchmark checksum disagreement.')
                record.append(elapsed)
        bm=statistics.median(base);om=statistics.median(opt);ratio=bm/om
        return {'scope':'native kernel calls on observed recent profile, no state mutation; excludes training, compilation and host I/O',
            'representativeCount':n,'callsPerMeasurement':n*loops,'rounds':5,
            'baselineNs':base,'optimizedNs':opt,'baselineMedianNs':bm,'optimizedMedianNs':om,
            'speedup':ratio,'requiredSpeedup':MIN_SPEEDUP,'checksum':str(expected),
            'sameOutput':True,'stateUnchanged':True}
    def collect(self,wait=False):
        if not self.future or (not wait and not self.future.done()):return
        before=self.state_sha()
        try:
            stage=self.future.result(timeout=35)
            self.candidate_build=stage['receipt']
            if sha(stage['path'].read_bytes())!=self.candidate_build['sha256']:raise ValueError('Candidate artifact digest mismatch.')
            if self.candidate_build['profileSha256']!=self.profile['profileSha256']:raise ValueError('Candidate profile digest mismatch.')
            self.candidate_lib,self.candidate=loaded(stage['path'])
            self.equivalence=verify_native(self.candidate,self.spec)
            self.benchmark=self.measure_versions(self.baseline,self.candidate)
            if self.state_sha()!=before:raise ValueError('Native validation modified live state.')
            if self.benchmark['speedup']<MIN_SPEEDUP:
                self.compile_state='withheld';self.reason='candidate did not meet measured speedup gate; baseline retained'
                return
            if not self.publish(C.cast(self.candidate,FN)):raise ValueError('Native atomic publication refused.')
            if self.state_sha()!=before:raise ValueError('Native publication modified live state.')
            self.published_at_calls=self.calls()
            self.compile_state='optimized';self.reason='equivalent faster candidate published at native safe point'
        except Exception as e:
            self.compile_state='withheld';self.reason=str(e)[:500]
        finally:self.future=None
    def tick(self,values,event):
        if type(values)!=list or not values or len(values)>MAX_BATCH or any(type(x)!=int or not self.spec['lo']<=x<=self.spec['hi'] for x in values):
            raise ValueError('Expected bounded integer inputs, at most 16384 per batch.')
        a=(I64*len(values))(*values);out=(I64*len(values))()
        used='optimized' if self.can_rollback() else 'baseline'
        if not self.batch(a,len(values),out):raise ValueError('Native batch refused input/call count/aggregate overflow; state unchanged.')
        self.observe()
        # A queued live tick is always handled before publication. No call
        # can see a half-installed candidate. Compilation ran off-thread.
        self.collect()
        return self.status(event,output=list(out),executedWith=used)
    def command(self,c):
        if type(c)!=dict or len(c)!=1:raise ValueError('Use exactly one operation.')
        op,value=next(iter(c.items()))
        if op=='tick':return self.tick([value],'tick')
        if op=='batch':return self.tick(value,'batch')
        if op=='status' and value is True:
            self.collect();return self.status('status')
        if op=='wait' and value is True:
            self.collect(wait=True);return self.status('wait')
        if op=='rollback' and value is True:
            before=self.state_sha()
            if not self.rollback():raise ValueError('No previously published native version to roll back.')
            if self.state_sha()!=before:raise ValueError('Rollback unexpectedly changed state.')
            self.compile_state='rolled-back';self.reason='original function pointer restored; current native state retained'
            return self.status('rollback')
        raise ValueError('Unknown operation.')
    def close(self):
        self.executor.shutdown(wait=True,cancel_futures=True)

def run(filename):
    spec=json.loads(Path(filename).read_text(encoding='utf8'))
    host=Host(spec,Path(filename).parent)
    def send(row):print(json.dumps(row,separators=(',',':')),flush=True)
    try:
        send(host.status('loaded'))
        for line in sys.stdin:
            try:
                if len(line)>1000000:raise ValueError('Input line too large.')
                send(host.command(json.loads(line)))
            except Exception as e:send(host.status('rejected',message=str(e)[:500]))
    finally:host.close()
if __name__=='__main__':
    try:run(sys.argv[1])
    except Exception as e:
        print(str(e),file=sys.stderr);sys.exit(2)
