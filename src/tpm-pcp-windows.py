"""One ephemeral Windows Platform Crypto Provider key signs one pinned WASM job.
No persistent key name, private export, TPM provisioning, or raw blocked TPM commands.
The caller must trust enrollment via another channel; no PCR quote is claimed.
"""
import base64, ctypes as c, hashlib, json, os, re, struct, subprocess, sys
U=c.c_uint32; P=c.c_void_p
SIGN=b"IRON/TPM-RECEIPT/SIGN/1\x00"
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(o):return json.dumps(o,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode("ascii")
def fail(m):raise ValueError(m)
def need(v,m):
    if not v:fail(m)
def status(v,m):
    if v:raise RuntimeError(m+" "+hex(v))
def fields(o,n):
    need(type(o) is dict and set(o)==set(n),"unexpected fields")
def hexdigest(s):
    need(type(s) is str and re.fullmatch("[a-f0-9]{64}",s),"bad digest")
    return s
def readB64(s,limit):
    need(type(s) is str and len(s)<=4*((limit+2)//3),"base64 too large")
    b=base64.b64decode(s,validate=True)
    need(len(b)>0 and len(b)<=limit and base64.b64encode(b).decode()==s,"invalid base64")
    return b
def i32(v):
    need(type(v) is int and -2147483647<=v<=2147483647,"bad i32")
    return v
def nodup(pairs):
    o={}
    for k,v in pairs:
        need(k not in o,"duplicate JSON member")
        o[k]=v
    return o
def decode(line):
    need(len(line)<=3*1024*1024,"oversized request")
    return json.loads(line,object_pairs_hook=nodup,parse_constant=lambda x:fail("invalid number"))
def bind(dll,n,args):
    f=getattr(dll,n);f.argtypes=args;f.restype=U;return f
class Padding(c.Structure):
    _fields_=[("pszAlgId",c.c_wchar_p)]
class Signer:
    def __init__(self):
        need(os.name=="nt","Windows only")
        d=c.WinDLL("ncrypt.dll")
        self.open=bind(d,"NCryptOpenStorageProvider",[c.POINTER(P),c.c_wchar_p,U])
        self.create=bind(d,"NCryptCreatePersistedKey",[P,c.POINTER(P),c.c_wchar_p,c.c_wchar_p,U,U])
        self.final=bind(d,"NCryptFinalizeKey",[P,U])
        self.free=bind(d,"NCryptFreeObject",[P])
        self.get=bind(d,"NCryptGetProperty",[P,c.c_wchar_p,P,U,c.POINTER(U),U])
        self.set=bind(d,"NCryptSetProperty",[P,c.c_wchar_p,P,U,U])
        self.exp=bind(d,"NCryptExportKey",[P,P,c.c_wchar_p,P,P,U,c.POINTER(U),U])
        self.sign=bind(d,"NCryptSignHash",[P,P,P,U,P,U,c.POINTER(U),U])
        self.prov=P();self.key=P()
        try:
            status(self.open(c.byref(self.prov),"Microsoft Platform Crypto Provider",0),"PCP open")
            impl=self.property(self.prov,"Impl Type",4)
            need(len(impl)==4 and int.from_bytes(impl,"little")&1,"provider did not report hardware implementation")
            platform=self.property(self.prov,"PCP_PLATFORM_TYPE",512).decode("utf-16-le")
            need(platform.startswith("TPM-Version:2.0"),"not TPM 2.0 PCP")
            status(self.create(self.prov,c.byref(self.key),"RSA",None,0,0x40),"ephemeral PCP RSA create")
            policy=U(1)
            status(self.set(self.key,"PCP_KEY_USAGE_POLICY",c.byref(policy),4,0x40),"sign-only policy")
            status(self.final(self.key,0x40),"ephemeral key finalize")
            need(int.from_bytes(self.property(self.key,"Export Policy",4),"little")==0,"exportable key refused")
            need(int.from_bytes(self.property(self.key,"Length",4),"little")==2048,"expected RSA2048")
            for name in ("Name","Unique Name"):
                out=c.create_string_buffer(512);n=U()
                rc=self.get(self.key,name,out,len(out),c.byref(n),0)
                need(rc==0x80090011,"ephemeral key must have no stored name")
            self.provider={"name":"Microsoft Platform Crypto Provider","tpmVersion":"2.0","hardwareImplementation":True,"exportPolicy":0,"ephemeral":True}
            size=U()
            status(self.exp(self.key,None,"RSAPUBLICBLOB",None,None,0,c.byref(size),0x40),"public export size")
            need(size.value==283,"unexpected public RSA blob size")
            out=c.create_string_buffer(size.value)
            status(self.exp(self.key,None,"RSAPUBLICBLOB",None,out,len(out),c.byref(size),0x40),"public export")
            self.blob=out.raw[:size.value]
            need(self.blob.startswith(b"RSA1"),"invalid public key type")
        except:
            self.close();raise
    def property(self,h,name,size):
        out=c.create_string_buffer(size);n=U()
        status(self.get(h,name,out,size,c.byref(n),0),"property "+name)
        need(n.value<=size,"property size mismatch")
        return out.raw[:n.value]
    def sign_once(self,data):
        digest=hashlib.sha256(data).digest();msg=c.create_string_buffer(digest);pad=Padding("SHA256");n=U()
        # NCryptSignHash size query does not sign the message.
        status(self.sign(self.key,c.byref(pad),msg,len(digest),None,0,c.byref(n),0x42),"signature size")
        need(n.value==256,"unsupported signature length")
        out=c.create_string_buffer(n.value)
        status(self.sign(self.key,c.byref(pad),msg,len(digest),out,len(out),c.byref(n),0x42),"TPM signature")
        return out.raw[:n.value]
    def close(self):
        clean=True
        if self.key:
            clean=self.free(self.key)==0 and clean;self.key=P()
        if self.prov:
            clean=self.free(self.prov)==0 and clean;self.prov=P()
        return clean
WASM_JS=r"""
const c=require('node:crypto'), [encoded,hash,entry,input,expect]=process.argv.slice(1);
const b=Buffer.from(encoded,'base64');
if(c.createHash('sha256').update(b).digest('hex')!==hash)throw Error('artifact digest mismatch');
const m=new WebAssembly.Module(b);
if(WebAssembly.Module.imports(m).length!==0)throw Error('imports forbidden');
const ex=WebAssembly.Module.exports(m);
if(ex.length!==1||ex[0].name!==entry||ex[0].kind!=='function')throw Error('bad export');
const inst=new WebAssembly.Instance(m), out=inst.exports[entry](Number(input));
if(out!==Number(expect))throw Error('output mismatch');
process.stdout.write(JSON.stringify({output:out}));
"""
def run_job(job,node):
    fields(job,("binary","proof","expected"))
    e=job["expected"]
    fields(e,("context","artifactSha256","proofSha256","entry","input","output"))
    fields(e["context"],("audience","jobId","challenge"))
    for name in ("audience","jobId"):
        need(type(e["context"][name]) is str and re.fullmatch("[A-Za-z0-9._:/-]{1,128}",e["context"][name]),"invalid context")
    hexdigest(e["context"]["challenge"]);hexdigest(e["artifactSha256"]);hexdigest(e["proofSha256"])
    b=readB64(job["binary"],524288);p=readB64(job["proof"],2097152)
    need(sha(b)==e["artifactSha256"] and sha(p)==e["proofSha256"],"pinned digest mismatch")
    need(type(e["entry"]) is str and re.fullmatch("iron_[A-Za-z0-9_]{1,96}",e["entry"]),"invalid entry")
    i32(e["input"]);i32(e["output"])
    # This host runs one no-import WASM job; the trusted authority independently
    # verifies the proof and expected input/output. We don't trust a receipt alone.
    cp=subprocess.run([node,"-e",WASM_JS,job["binary"],e["artifactSha256"],e["entry"],str(e["input"]),str(e["output"])],capture_output=True,text=True,timeout=20,check=True)
    result=decode(cp.stdout);fields(result,("output",))
    need(i32(result["output"])==e["output"],"actual output mismatch")
    return dict(e,output=result["output"])
def main():
    node=sys.argv[1]
    need(os.path.isabs(node) and os.path.isfile(node),"explicit existing node executable required")
    signer=Signer()
    try:
        pin=sha(signer.blob);blob=base64.b64encode(signer.blob).decode()
        print(json.dumps({"enrollment":{"keySha256":pin,"publicBlob":blob,"provider":signer.provider}},separators=(",",":")),flush=True)
        job=decode(sys.stdin.readline(3*1024*1024+1));actual=run_job(job,node)
        payload=dict(actual,format="IRON-TPM-COMPUTE-RECEIPT/1",profile="windows-pcp-rsa2048-sha256-sign-only",keySha256=pin,provider=signer.provider)
        signature=signer.sign_once(SIGN+canonical(payload))
        receipt={"payload":payload,"publicBlob":blob,"signature":base64.b64encode(signature).decode()}
    finally:
        clean=signer.close()
    need(clean,"ephemeral handle cleanup failed")
    print(json.dumps({"receipt":receipt,"observed":{"wasmExecuted":True,"output":actual["output"],"ephemeralHandlesFreed":True}},separators=(",",":")),flush=True)
if __name__=="__main__":
    main()

