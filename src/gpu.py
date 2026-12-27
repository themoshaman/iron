"""OpenCL device runtime for IRON bounded one-dimensional signed integer kernels."""
import ctypes as c
from ctypes.util import find_library
import sys
P,I,U,Z,Q,S=c.c_void_p,c.c_int32,c.c_uint32,c.c_size_t,c.c_uint64,c.c_char_p
ref=c.byref

def checked(status,label):
    if status: raise RuntimeError(f'{label} failed with OpenCL status {status}')

class GPU:
    def __init__(self):
        self.devices=[];self.ids=[];self.cache={};self.queue=None;self.context=None
        self.hits=self.transfers=0
        path=find_library('OpenCL') or ('OpenCL.dll' if sys.platform=='win32' else None)
        if not path:return
        self.lib=(c.WinDLL if sys.platform=='win32' else c.CDLL)(path)
        def bind(name,ret,*args):
            f=getattr(self.lib,'cl'+name)
            f.restype,f.argtypes=ret,args
            setattr(self,name,f)
        bind('GetPlatformIDs',I,U,P,P)
        bind('GetDeviceIDs',I,P,Q,U,P,P)
        bind('GetDeviceInfo',I,P,U,Z,P,P)
        bind('CreateContext',P,P,U,P,P,P,P)
        bind('CreateCommandQueue',P,P,P,Q,P)
        bind('CreateProgramWithSource',P,P,U,P,P,P)
        bind('BuildProgram',I,P,U,P,S,P,P)
        bind('CreateKernel',P,P,S,P)
        bind('CreateBuffer',P,P,Q,Z,P,P)
        bind('SetKernelArg',I,P,U,Z,P)
        bind('EnqueueNDRangeKernel',I,P,P,U,P,P,P,U,P,P)
        bind('EnqueueReadBuffer',I,P,P,U,Z,Z,P,U,P,P)
        for t in ('Program','Kernel','MemObject','CommandQueue','Context'):bind('Release'+t,I,P)
        n=U()
        rc=self.GetPlatformIDs(0,None,ref(n))
        if rc==-1001 or (rc==0 and not n.value):return
        checked(rc,'platform enumeration')
        platforms=(P*n.value)()
        checked(self.GetPlatformIDs(n,platforms,None),'platform list')
        for platform in platforms:
            num=U()
            rc=self.GetDeviceIDs(platform,4,0,None,ref(num))
            if rc==-1:continue
            checked(rc,'device enumeration')
            ids=(P*num.value)()
            checked(self.GetDeviceIDs(platform,4,num,ids,None),'GPU list')
            for device in ids:
                name=c.create_string_buffer(1024)
                checked(self.GetDeviceInfo(device,0x102B,len(name),name,None),'device name')
                self.devices.append(name.value.decode('utf8','replace'))
                self.ids.append(device)

    @staticmethod
    def create(f,*args):
        error=I()
        handle=f(*args,ref(error))
        checked(error.value,f.__name__)
        if not handle:raise RuntimeError('Null OpenCL handle')
        return P(handle)
    def setup(self):
        if not self.ids:raise RuntimeError('No OpenCL GPU found. Use explicit CPU simulation for reference results.')
        if self.queue:return
        self.context=self.create(self.CreateContext,None,1,ref(P(self.ids[0])),None,None)
        self.queue=self.create(self.CreateCommandQueue,self.context,self.ids[0],0)
    def kernel(self,source):
        if source in self.cache:
            self.hits+=1
            return self.cache[source]
        if len(self.cache)>=64:raise RuntimeError('Per-run kernel cache limit reached')
        program=self.create(self.CreateProgramWithSource,self.context,1,ref(S(source.encode())),None)
        try:
            checked(self.BuildProgram(program,0,None,None,None,None),'kernel build')
            kernel=self.create(self.CreateKernel,program,b'iron_map')
            self.cache[source]=kernel
            return kernel
        finally:self.ReleaseProgram(program)
    def run(self,source,values):
        self.setup()
        if not values:return []
        kernel=self.kernel(source)
        n=len(values)
        src=(I*n)(*values);result=(I*n)()
        size=c.sizeof(src);buffers=[]
        try:
            # READ_ONLY | COPY_HOST_PTR, then WRITE_ONLY
            buffers.append(self.create(self.CreateBuffer,self.context,4|32,size,src))
            buffers.append(self.create(self.CreateBuffer,self.context,2,size,None))
            for idx,buf in enumerate(buffers):
                checked(self.SetKernelArg(kernel,idx,c.sizeof(P),ref(buf)),'bind buffer')
            checked(self.EnqueueNDRangeKernel(self.queue,kernel,1,None,ref(Z(n)),None,0,None,None),'dispatch')
            checked(self.EnqueueReadBuffer(self.queue,buffers[1],1,0,size,result,0,None,None),'download')
            self.transfers+=2*size
            return list(result)
        finally:
            for buf in buffers:self.ReleaseMemObject(buf)
    def stats(self):
        return {'devices':self.devices,'cached':len(self.cache),'hits':self.hits,'transferBytes':self.transfers}
    def close(self):
        for kernel in self.cache.values():self.ReleaseKernel(kernel)
        self.cache.clear()
        if self.queue:self.ReleaseCommandQueue(self.queue)
        if self.context:self.ReleaseContext(self.context)
        self.queue=self.context=None
