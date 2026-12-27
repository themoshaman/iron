"""Real libtpms TPM 2.0 emulation test only. Never use against a physical TPM.
Takes an explicitly supplied libtpms.so path, starts a disposable private state
directory, sets a known simulated PCR measurement, creates an ephemeral RSA AK,
and returns standard quote/public/signature structures. No device I/O.
"""
import base64, ctypes as c, hashlib, json, os, pathlib, struct, sys, tempfile
U=c.c_uint32; P=c.c_void_p
pack32=lambda *v:struct.pack(">"+"I"*len(v),*v)
pack16=lambda *v:struct.pack(">"+"H"*len(v),*v)
t2b=lambda b:pack16(len(b))+b
sha=lambda b:hashlib.sha256(b).hexdigest()
b64=lambda b:base64.b64encode(b).decode()
def need(v,m):
    if not v:raise ValueError(m)
def tagged(receipt):
    return hashlib.sha256(b"IRON/TPM-RECEIPT/QUOTE/1\0"+json.dumps(receipt,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode()).digest()
class Reader:
    def __init__(self,b):self.b=b;self.o=0
    def take(self,n):need(self.o+n<=len(self.b),"short TPM data");x=self.b[self.o:self.o+n];self.o+=n;return x
    def u16(self):return int.from_bytes(self.take(2),"big")
    def u32(self):return int.from_bytes(self.take(4),"big")
    def sized(self):return self.take(self.u16())
class TPM:
    def __init__(self,path):
        self.d=c.CDLL(path)
        for name,args in (("TPMLIB_ChooseTPMVersion",[c.c_int]),("TPMLIB_MainInit",[]),("TPMLIB_Process",[c.POINTER(P),c.POINTER(U),c.POINTER(U),P,U])):
            f=getattr(self.d,name);f.argtypes=args;f.restype=U
        self.d.TPMLIB_Terminate.argtypes=[];self.d.TPMLIB_Terminate.restype=None
        self.buf=P();self.n=U();self.cap=U()
        need(self.d.TPMLIB_ChooseTPMVersion(1)==0,"libtpms TPM2 unavailable")
        need(self.d.TPMLIB_MainInit()==0,"libtpms init failure")
        self.command(0x144,pack16(0))
    def command(self,cc,body=b"",auth=False):
        data=pack16(0x8002 if auth else 0x8001)+pack32(10+len(body),cc)+body
        inp=c.create_string_buffer(data)
        rc=self.d.TPMLIB_Process(c.byref(self.buf),c.byref(self.n),c.byref(self.cap),inp,len(data))
        need(rc==0 and self.n.value>=10 and self.n.value<=65536,"libtpms process failure")
        raw=c.string_at(self.buf,self.n.value);tag,size,error=struct.unpack(">HII",raw[:10])
        need(size==len(raw) and error==0,"TPM "+hex(cc)+" response "+hex(error))
        return raw[10:]
    def close(self):
        self.d.TPMLIB_Terminate()
        if self.buf:
            libc=c.CDLL(None);libc.free.argtypes=[P];libc.free(self.buf)
def generate(path,receipt):
    state=tempfile.TemporaryDirectory(prefix="iron-tpm-quote-simulator-")
    cwd=os.getcwd();os.chdir(state.name)
    t=None;ak=None
    auth=pack32(9,0x40000009)+pack16(0)+b"\0"+pack16(0)
    selector=pack32(1)+pack16(0xb)+b"\x03\x81\x00\x00"
    public=pack16(1,0xb)+pack32(0x50472)+pack16(0)+pack16(0x10,0x14,0xb,2048)+pack32(0)+pack16(0)
    measurement=hashlib.sha256(b"IRON-ASCENSION-LIBTPMS-TEST-MEASUREMENT/1").digest()
    pcrExpected={"0":bytes(32).hex(),"7":sha(bytes(32)+measurement)}
    try:
        t=TPM(path)
        t.command(0x182,pack32(7)+auth+pack32(1)+pack16(0xb)+measurement,True)
        resp=t.command(0x131,pack32(0x40000007)+auth+t2b(pack16(0,0))+t2b(public)+pack16(0)+pack32(0),True)
        ak=int.from_bytes(resp[:4],"big")
        rd=Reader(t.command(0x173,pack32(ak)));area=rd.sized();name=rd.sized();qualified=rd.sized()
        need(rd.o==len(rd.b),"trailing public structure")
        need(name==pack16(0xb)+hashlib.sha256(area).digest(),"public name mismatch")
        pcr=Reader(t.command(0x17e,selector));counter=pcr.u32()
        need(pcr.take(len(selector))==selector and pcr.u32()==2,"unexpected PCR selection")
        values={"0":pcr.sized().hex(),"7":pcr.sized().hex()}
        need(values==pcrExpected and pcr.o==len(pcr.b),"simulated PCR independent baseline mismatch")
        raw=t.command(0x158,pack32(ak)+auth+t2b(tagged(receipt))+pack16(0x14,0xb)+selector,True)
        pr=Reader(raw);parameters=Reader(pr.take(pr.u32()));att=parameters.sized();sig=parameters.take(len(parameters.b)-parameters.o)
        bundle={"publicArea":b64(area),"attest":b64(att),"signature":b64(sig),"pcrValues":values}
        enrollment={"akSha256":sha(area),"qualifiedName":qualified.hex(),"approvedPCRs":pcrExpected}
        t.command(0x165,pack32(ak));ak=None
        return {"bundle":bundle,"enrollment":enrollment,"provenance":{"kind":"libtpms simulator, not physical hardware","measurementSha256":measurement.hex(),"PCRUpdateCounter":counter,"ephemeralAKFlushed":True,"attestationBindsHistoricalPCPReceipt":True}}
    finally:
        try:
            if ak is not None and t:t.command(0x165,pack32(ak))
        finally:
            if t:t.close()
            os.chdir(cwd);state.cleanup()
if __name__=="__main__":
    need(len(sys.argv)==3,"Usage: tpm-simulator.py LIBTPMS_ABSOLUTE_PATH RECEIPT.json")
    lib=str(pathlib.Path(sys.argv[1]).resolve(strict=True))
    with open(sys.argv[2],"rb") as f:
        receipt=json.load(f)
    print(json.dumps(generate(lib,receipt),indent=2))
