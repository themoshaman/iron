"""Gatebreak end-to-end simulator-only EK credential activation + enrolled quote.
Requires explicitly supplied libtpms .so and cryptography. Never accesses hardware.
Synthetic CA/EK enrollment is intentionally classified test, never hardware.
"""
import base64 as B, datetime as D, hashlib as H, importlib.util as I, json as J, os, pathlib as P, struct, subprocess as S, sys, tempfile as T
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, ed25519
from cryptography.x509.oid import NameOID, ObjectIdentifier
src=P.Path(__file__).resolve().parent
spec=I.spec_from_file_location("ascension_tpm_sim",src/"tpm-simulator.py")
sim=I.module_from_spec(spec);spec.loader.exec_module(sim)
def sha(b):return H.sha256(b).hexdigest()
def b64(b):return B.b64encode(b).decode()
P32=sim.pack32;P16=sim.pack16;t2b=sim.t2b
def need(v,m):
    if not v:raise ValueError(m)
def put_cert(pub):
    now=D.datetime.now(D.timezone.utc)
    rootkey=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"IRON Gatebreak TEST CA")])
    root=(x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(rootkey.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-D.timedelta(days=1)).not_valid_after(now+D.timedelta(days=2))
        .add_extension(x509.BasicConstraints(ca=True,path_length=0),True)
        .add_extension(x509.KeyUsage(False,False,False,False,False,True,True,False,False),True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(rootkey.public_key()),False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(rootkey.public_key()),False)
        .sign(rootkey,hashes.SHA256()))
    leafname=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"IRON Gatebreak TEST simulator EK")])
    ek=(x509.CertificateBuilder().subject_name(leafname).issuer_name(name).public_key(pub).serial_number(x509.random_serial_number()).not_valid_before(now-D.timedelta(days=1)).not_valid_after(now+D.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=False,path_length=None),True)
        .add_extension(x509.KeyUsage(False,False,True,False,False,False,False,False,False),True)
        .add_extension(x509.ExtendedKeyUsage([ObjectIdentifier("2.23.133.8.1")]),False)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(pub),False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(rootkey.public_key()),False)
        .sign(rootkey,hashes.SHA256()))
    crl=(x509.CertificateRevocationListBuilder().issuer_name(name).last_update(now-D.timedelta(minutes=2)).next_update(now+D.timedelta(days=1))
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(rootkey.public_key()),False)
        .add_extension(x509.CRLNumber(1),False)
        .sign(rootkey,hashes.SHA256()))
    pem=lambda c:c.public_bytes(serialization.Encoding.PEM).decode()
    return pem(root),pem(ek),pem(crl),sha(ek.public_bytes(serialization.Encoding.DER))
# Use trusted authority in separate Node process, with private state in temporary
# authority directory; no plaintext activation secret or private key in output.
NODE=r"""
const fs=require('node:fs'),e=require(process.argv[1]),m=process.argv[2];
const j=JSON.parse(fs.readFileSync(0,'utf8')),pin=e.hashPolicy(j.policy);
let r;if(m==='begin')r=e.begin(j.candidate,j.policy,pin,'test',j.ledger,j.now);
else if(m==='finish')r=e.finish(j.response,j.policy,pin,'test',j.ledger,j.privateKey,j.now);
else if(m==='verify')r=e.verifyEnrolled(j.quote,j.receipt,j.expected,j.signerPin,j.enrollment,j.policy,pin,'test',j.ledger,j.now);
else throw Error('unknown test step');
console.log(JSON.stringify(r));
"""
def node(mode,args):
    p=S.run(["node","-e",NODE,str(src/"tpm-enrollment.js"),mode],input=J.dumps(args),text=True,capture_output=True,timeout=20)
    if p.returncode:raise RuntimeError("test authority "+mode+" failed: "+p.stderr)
    return J.loads(p.stdout)
def make(lib,receipt,expected):
    ctx=T.TemporaryDirectory(prefix="iron-gatebreak-tpm-test-")
    cwd=os.getcwd();os.chdir(ctx.name);t=None;ak=None;ek=None
    auth_pw=P32(0x40000009)+P16(0)+b"\0"+P16(0);auth=P32(len(auth_pw))+auth_pw
    sel=P32(1)+P16(0xb)+b"\x03\x81\0\0"
    ak_template=P16(1,0xb)+P32(0x50472)+P16(0)+P16(0x10,0x14,0xb,2048)+P32(0)+P16(0)
    # This is a simulator-only restricted decrypt key with empty user auth,
    # not an OEM AK/EK template or a physical enrollment.
    ek_template=P16(1,0xb)+P32(0x30472)+P16(0)+P16(6,128,0x43,0x10,2048)+P32(0)+P16(0)
    measurement=H.sha256(b"IRON-GATEBREAK-SIMULATOR-TEST/1").digest()
    baseline={"0":bytes(32).hex(),"7":sha(bytes(32)+measurement)}
    try:
        t=sim.TPM(lib)
        t.command(0x182,P32(7)+auth+P32(1)+P16(0xb)+measurement,True)
        # distinct restricted decrypt EK and restricted sign AK, simulator only
        data=t.command(0x131,P32(0x4000000b)+auth+t2b(P16(0,0))+t2b(ek_template)+P16(0)+P32(0),True)
        ek=int.from_bytes(data[:4],"big")
        rd=sim.Reader(t.command(0x173,P32(ek)));earea=rd.sized();rd.sized();rd.sized()
        er=sim.Reader(earea);need(er.u16()==1 and er.u16()==0xb,"EK type");er.u32();er.sized()
        need(er.take(8)==P16(6,128,0x43,0x10),"EK symmetric/scheme");need(er.u16()==2048,"EK size");ex=er.u32() or 65537;n=int.from_bytes(er.sized(),"big")
        ep=rsa.RSAPublicNumbers(ex,n).public_key()
        data=t.command(0x131,P32(0x40000007)+auth+t2b(P16(0,0))+t2b(ak_template)+P16(0)+P32(0),True)
        ak=int.from_bytes(data[:4],"big")
        rd=sim.Reader(t.command(0x173,P32(ak)));area=rd.sized();name=rd.sized();qualified=rd.sized()
        need(name==P16(0xb)+H.sha256(area).digest(),"AK name mismatch")
        rootpem,ekpem,crlpem,ekpin=put_cert(ep)
        authkey=ed25519.Ed25519PrivateKey.generate()
        authpub=authkey.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        authpriv=authkey.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()).decode()
        now=int(D.datetime.now(D.timezone.utc).timestamp()*1000)
        assert receipt["payload"]["context"]==expected["context"]
        signerpin=receipt["payload"]["keySha256"]
        policy={"format":"IRON-TPM-TRUST-POLICY/1","mode":"test","audience":expected["context"]["audience"],"issuedAt":now-1000,"expiresAt":now+3600000,"authorityPublicKey":authpub,"trustedRoots":[rootpem],"crls":[crlpem],"devices":{"simulator":{"ekCertificateSha256":ekpin,"approvedPCRs":baseline,"receiptSignerPins":[signerpin]}},"revokedEnrollments":[]}
        candidate={"deviceId":"simulator","ekCertificate":ekpem,"intermediates":[],"akPublicArea":b64(area),"qualifiedName":qualified.hex()}
        ledger=os.path.join(ctx.name,"activation");os.mkdir(ledger,0o700)
        common={"policy":policy,"ledger":ledger,"now":now}
        challenge=node("begin",dict(common,candidate=candidate))
        # genuine TPM2_ActivateCredential, two independent userAuth handles
        blob=B.b64decode(challenge["credentialBlob"]);enc=B.b64decode(challenge["encryptedSecret"])
        data=t.command(0x147,P32(ak,ek)+P32(2*len(auth_pw))+auth_pw*2+blob+enc,True)
        rr=sim.Reader(data);pr=sim.Reader(rr.take(rr.u32()));secret=pr.sized()
        need(len(secret)==32 and pr.o==len(pr.b),"activation output size")
        response={"format":"IRON-TPM-ACTIVATION-RESPONSE/1","requestId":challenge["requestId"],"activationSecret":b64(secret)}
        enrolled=node("finish",dict(common,response=response,privateKey=authpriv))
        # validate the quote on the *same* AK that activated the credential.
        pcr=sim.Reader(t.command(0x17e,sel));pcr.u32();need(pcr.take(len(sel))==sel and pcr.u32()==2,"PCR selection")
        values={"0":pcr.sized().hex(),"7":pcr.sized().hex()};need(values==baseline,"PCR independent baseline mismatch")
        raw=t.command(0x158,P32(ak)+auth+t2b(sim.tagged(receipt))+P16(0x14,0xb)+sel,True)
        pr=sim.Reader(raw);pars=sim.Reader(pr.take(pr.u32()));att=pars.sized();sig=pars.take(len(pars.b)-pars.o)
        quote={"publicArea":b64(area),"attest":b64(att),"signature":b64(sig),"pcrValues":values}
        verify_dir=os.path.join(ctx.name,"verify");os.mkdir(verify_dir,0o700)
        ticket={"run":expected,"issuedAt":now-1000,"expiresAt":now+299000}
        verification=node("verify",dict(common,ledger=verify_dir,quote=quote,receipt=receipt,expected=ticket,signerPin=signerpin,enrollment=enrolled))
        need(verification["hardwareAttestation"] is False and verification["credentialActivationVerified"] is True and verification["pcrPolicyMatched"] is True,"unsafe test result")
        t.command(0x165,P32(ak));ak=None;t.command(0x165,P32(ek));ek=None
        return {"format":"IRON-GATEBREAK-SIMULATOR-ENROLLMENT-TEST/1","simulated":True,"policy":policy,"policyPin":verification["deploymentPolicyPin"],"candidate":candidate,"enrollment":enrolled,"quote":quote,"receipt":receipt,"expected":ticket,"signerPin":signerpin,"verifiedAt":now,"verification":verification,"measurementSha256":measurement.hex(),"activatedCredentialOnSameTPM":True,"activationSecretExportedInEvidence":False,"privateKeysExportedInEvidence":False,"ephemeralHandlesFlushed":True}
    finally:
        try:
            for h in (ak,ek):
                if h and t:t.command(0x165,P32(h))
        finally:
            if t:t.close()
            os.chdir(cwd);ctx.cleanup()
if __name__=="__main__":
    need(len(sys.argv)==4,"Usage: tpm-gatebreak-simulator.py LIBTPMS RECEIPT.json EXPECTED.json")
    lib=str(P.Path(sys.argv[1]).resolve(strict=True));receipt=J.loads(P.Path(sys.argv[2]).read_text());expected=J.loads(P.Path(sys.argv[3]).read_text())
    print(J.dumps(make(lib,receipt,expected),indent=2))
