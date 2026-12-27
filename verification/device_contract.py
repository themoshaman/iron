"""Exercise the runtime against an in-memory driver double. No GPU timing claim."""
import ctypes as c
import sys, pathlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'src'))
from gpu import GPU, I, P, Z
class DriverDouble(GPU):
    def __init__(self):
        self.ids=[1];self.devices=['test double'];self.queue=None;self.context=None
        self.cache={};self.hits=self.transfers=0;self.buffers={};self.args={}
        self.built=self.released=0;self.break_read=False;self.identifier=2
    def handle(self,err):
        self.identifier+=1;err._obj.value=0;return self.identifier
    def CreateContext(self,*args):return self.handle(args[-1])
    def CreateCommandQueue(self,*args):return self.handle(args[-1])
    def CreateProgramWithSource(self,context,n,source,sizes,err):
        assert source._obj.value.startswith(b'__kernel void iron_map(')
        return self.handle(err)
    def BuildProgram(self,*args):self.built+=1;return 0
    def CreateKernel(self,program,name,err):
        assert name==b'iron_map'
        return self.handle(err)
    def ReleaseProgram(self,p):return 0
    def CreateBuffer(self,context,flags,size,ptr,err):
        ident=self.handle(err)
        self.buffers[ident]=list(ptr) if ptr is not None else [None]*(size//4)
        assert flags==(36 if ptr is not None else 2)
        return ident
    def SetKernelArg(self,k,i,size,ptr):
        assert size==c.sizeof(P)
        self.args[i]=ptr._obj.value;return 0
    def EnqueueNDRangeKernel(self,q,k,d,offset,count,*args):
        source=self.buffers[self.args[0]];assert len(source)==count._obj.value
        self.buffers[self.args[1]]=[x*x+3 for x in source];return 0
    def EnqueueReadBuffer(self,q,buf,block,offset,size,out,*args):
        if self.break_read:return -5
        assert block==1 and size==4*len(out)
        out[:]=self.buffers[buf.value];return 0
    def ReleaseMemObject(self,obj):del self.buffers[obj.value];return 0
    def ReleaseKernel(self,obj):self.released+=1;return 0
    def ReleaseCommandQueue(self,obj):return 0
    def ReleaseContext(self,obj):return 0

code=sys.stdin.read()
device=DriverDouble()
assert device.run(code,[1,2,3,4])==[4,7,12,19]
assert device.run(code,[-2,0,2])==[7,3,7]
assert not device.buffers and device.built==1 and device.hits==1
assert device.transfers==56
device.break_read=True
try:device.run(code,[1])
except RuntimeError as e:assert 'download' in str(e)
else:raise AssertionError('Expected a readback failure')
assert not device.buffers
device.close()
assert device.released==1 and not device.cache
print('PASS  Driver double only. Allocation, argument binding, byte counts, cache reuse and cleanup after a failed read.')
