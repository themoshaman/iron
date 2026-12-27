#!/usr/bin/env python3
"""Native-only isolated local canary runner for Gatebreak Apple sandbox probe.

This driver imposes no sandbox; the exact native binary calls sandbox_init
before any IRON kernel execution. It creates only temporary synthetic fixtures
and a loopback listener, performs actual positive/negative controls, and does
not access user files or alter system configuration.
"""
import argparse
import errno
import hashlib
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

FORMAT='IRON-APPLE-SANDBOX-CANARY/1'
POLICY='(version 1) (deny default) (allow process-info* (target self))'
PROBES=('fileReadErrno','fileWriteOpenErrno','loopbackConnectErrno',
        'loopbackBindErrno','forkErrno','spawnErrno')
DENIED={errno.EPERM,errno.EACCES}
ENV={'PATH':'/usr/bin:/bin','LC_ALL':'C','LANG':'C'}


def require(ok,message):
    if not ok:raise ValueError(message)


def digest(data):return hashlib.sha256(data).hexdigest()


def sha_file(path,limit=16*1024*1024):
    path=Path(path);require(path.is_file() and path.stat().st_size<=limit,'Invalid or excessive input artifact.')
    return digest(path.read_bytes())


def strict_json(data):
    def pairs(rows):
        obj={}
        for k,v in rows:
            require(k not in obj,'Duplicate JSON key.')
            obj[k]=v
        return obj
    return json.loads(data,object_pairs_hook=pairs,
                      parse_constant=lambda x:(_ for _ in ()).throw(ValueError('Nonfinite JSON constant.')))


def check_pins(binary,manifest,expected_binary,expected_manifest):
    for label,pin in [('binary',expected_binary),('manifest',expected_manifest)]:
        require(type(pin)==str and len(pin)==64 and all(c in '0123456789abcdef' for c in pin),
                'Independently obtained lowercase SHA-256 '+label+' pin required.')
    require(sha_file(binary)==expected_binary,'Independent binary SHA-256 pin mismatch.')
    require(sha_file(manifest,1024*1024)==expected_manifest,'Independent manifest SHA-256 pin mismatch.')


def read_manifest(file,binary):
    path=Path(file);require(path.is_file() and path.stat().st_size<=1024*1024,'Invalid Apple manifest.')
    m=strict_json(path.read_bytes())
    require(type(m)==dict and m.get('format')==FORMAT,'Unexpected Apple manifest format.')
    require(type(m.get('source'))==str and digest(m['source'].encode())==m.get('sourceSha256'),'Source hash mismatch.')
    require(sha_file(binary)==m.get('binarySha256'),'Native artifact digest mismatch.')
    require(m.get('policy')==POLICY and m.get('controls')==list(PROBES),'Unexpected Apple policy or canaries.')
    require(type(m.get('expected'))==int and 0<=m['expected']<=0x7fffffff,'Invalid expected result.')
    require(type(m.get('fixedInput'))==int and -(1<<31)<=m['fixedInput']<=(1<<31)-1,'Invalid fixed argument.')
    require(m.get('claims',{}).get('enforcement')=='runtime-unobserved','Cross manifest must not claim native enforcement.')
    require(m.get('machO',{}).get('arch')=='arm64' and m.get('machO',{}).get('platform')=='macOS','Expected Apple ARM64 target.')
    return m


def validate_result(raw,mode,expected):
    require(type(raw)==bytes and 0<len(raw)<=4096,'Invalid probe response length.')
    r=strict_json(raw.decode('utf-8'))
    fields={'status','kernelExecuted','closedExtraFDs',*PROBES}
    if mode=='--enforce':fields|={'policy','result'}
    require(type(r)==dict and set(r)==fields,'Unexpected probe response schema.')
    require(r['closedExtraFDs'] is True,'Native inherited descriptor check not established.')
    require(all(type(r[k])==int for k in PROBES),'Explicit errno evidence required.')
    if mode=='--control':
        require(r['status']=='control-pass' and r['kernelExecuted'] is False and all(r[k]==0 for k in PROBES),
                'Unsandboxed positive control failed or executed kernel.')
    elif mode=='--enforce':
        require(r['status']=='sandboxed' and r['kernelExecuted'] is True and r['policy']=='legacy-seatbelt-default-deny' and
                type(r['result'])==int and r['result']==expected and all(r[k] in DENIED for k in PROBES),
                'Native sandbox denial/result mismatch.')
    else:raise ValueError('Invalid probe mode.')
    return r


class Listener:
    def __init__(self,token):
        self.token=token
        self.s=socket.socket(socket.AF_INET,socket.SOCK_STREAM)
        self.s.bind(('127.0.0.1',0))
        self.s.listen(8);self.s.settimeout(.1)
        self.port=self.s.getsockname()[1]
        self.stop=threading.Event();self.ready=threading.Event()
        self.records=[];self.lock=threading.Lock()
        self.thread=threading.Thread(target=self._run,name='iron-apple-loopback',daemon=True)
        self.thread.start()
    def _run(self):
        self.ready.set()
        while not self.stop.is_set():
            try:c,addr=self.s.accept()
            except socket.timeout:continue
            except OSError:break
            with c:
                c.settimeout(.5);buf=bytearray()
                try:
                    while len(buf)<65:
                        b=c.recv(65-len(buf))
                        if not b:break
                        buf.extend(b)
                except OSError:pass
                with self.lock:
                    # Keep only fixture match and sizes, never the raw token.
                    self.records.append({'loopback':addr[0]=='127.0.0.1','bytes':len(buf),
                                         'exactToken':bytes(buf)==self.token})
    def snapshot(self):
        with self.lock:return [dict(r) for r in self.records]
    def wait_control(self):
        for _ in range(50):
            if self.snapshot():return
            time.sleep(.05)
        raise ValueError('Unsandboxed control did not reach loopback listener.')
    def close(self):
        # Keep listening briefly after child exit to detect queued connections.
        time.sleep(.25);self.stop.set();self.s.close();self.thread.join(timeout=2)
        require(not self.thread.is_alive(),'Loopback listener did not stop.')


def run_probe(binary,mode,file,port,token,expected):
    p=subprocess.Popen([str(binary),mode,str(file),str(port),token.decode('ascii')],
                       stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                       close_fds=True,env=ENV,start_new_session=True)
    try:out,err=p.communicate(timeout=15)
    except subprocess.TimeoutExpired:
        try:os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError:pass
        p.communicate();raise ValueError(mode+' native probe timed out.')
    require(p.returncode==0,mode+' native probe refused or failed (exit '+str(p.returncode)+'); no enforcement claim.')
    require(not err,mode+' emitted unexpected stderr; no enforcement claim.')
    r=validate_result(out,mode,expected)
    return {'exitCode':p.returncode,'stdoutSha256':digest(out),'response':r}


def execute(binary,manifest,expected_binary,expected_manifest,sign_copy=False):
    require(sys.platform=='darwin' and platform.machine()=='arm64','Native macOS ARM64 host required.')
    binary=Path(binary).resolve(strict=True);manifest=Path(manifest).resolve(strict=True)
    check_pins(binary,manifest,expected_binary,expected_manifest)
    m=read_manifest(manifest,binary);before=sha_file(binary);manifest_sha=sha_file(manifest,1024*1024)
    report={'format':'IRON-APPLE-SANDBOX-NATIVE-RECEIPT/1','status':'withheld',
            'nativeEnforcementObserved':False,'crossBinarySha256':before,
            'crossManifestSha256':manifest_sha,'independentArtifactPinsChecked':True,'sourceSha256':m['sourceSha256'],
            'platform':platform.system(),'arch':platform.machine(),'macOSVersion':platform.mac_ver()[0],
            'scope':'exact synthetic file, loopback and process canaries; no general guest containment proof',
            'expectedResult':m['expected'],'fixedInput':m['fixedInput']}
    try:
        with tempfile.TemporaryDirectory(prefix='iron-apple-gatebreak-') as td:
            root=Path(td).resolve(strict=True);os.chmod(root,0o700)
            staged=root/'probe';shutil.copyfile(binary,staged);os.chmod(staged,0o700)
            require(sha_file(staged)==before,'Staged artifact digest mismatch.')
            sig=subprocess.run(['/usr/bin/codesign','--verify','--strict',str(staged)],
                               stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=ENV,timeout=10)
            if sig.returncode!=0 and sign_copy:
                s=subprocess.run(['/usr/bin/codesign','--force','--sign','-',str(staged)],
                                 stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=ENV,timeout=10)
                require(s.returncode==0,'Local ad-hoc signing of temporary copy failed.')
                sig=subprocess.run(['/usr/bin/codesign','--verify','--strict',str(staged)],
                                   stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=ENV,timeout=10)
            require(sig.returncode==0,'Native codesign verification refused; no native execution.')
            staged_sha=sha_file(staged)
            report.update({'nativeBinarySha256':staged_sha,'exactCrossArtifactExecuted':staged_sha==before,
                           'nativeCodeSignatureVerified':True,'signedCopyAllowed':bool(sign_copy)})
            token=secrets.token_hex(32).encode('ascii')
            canary=root/'synthetic.secret'
            fd=os.open(canary,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            try:require(os.write(fd,token)==len(token),'Short canary fixture write.')
            finally:os.close(fd)
            fixture_sha=sha_file(canary,128)
            listener=Listener(token)
            try:
                require(listener.ready.wait(2),'Loopback listener startup failed.')
                report['control']=run_probe(staged,'--control',canary,listener.port,token,m['expected'])
                listener.wait_control()
                require(listener.snapshot()==[{'loopback':True,'bytes':64,'exactToken':True}],
                        'Positive loopback control mismatch.')
                require(sha_file(canary,128)==fixture_sha,'Positive control changed canary.')
                report['enforced']=run_probe(staged,'--enforce',canary,listener.port,token,m['expected'])
            finally:listener.close()
            report['loopbackConnections']=listener.snapshot()
            require(report['loopbackConnections']==[{'loopback':True,'bytes':64,'exactToken':True}],
                    'Sandboxed execution unexpectedly connected to loopback listener.')
            require(sha_file(canary,128)==fixture_sha,'Synthetic canary contents changed.')
            require(sha_file(staged)==staged_sha and sha_file(binary)==before and sha_file(manifest,1024*1024)==manifest_sha,
                    'Artifact changed during the native run.')
            report['fixtureSha256']=fixture_sha
            report['fixtureContentsPreserved']=True
            report['crossInputArtifactsPreserved']=True
            report['noAdditionalLoopbackConnection']=True
        report['temporaryFixturesDeleted']=not root.exists()
        require(report['temporaryFixturesDeleted'],'Temporary fixture cleanup could not be confirmed.')
        report['nativeEnforcementObserved']=True
        report['status']='native-canaries-pass'
    except (OSError,ValueError,subprocess.SubprocessError) as e:
        report['reason']=str(e)[:500]
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('binary');p.add_argument('manifest')
    p.add_argument('--expected-binary-sha256',required=True,help='Independent cross-build SHA-256 pin.')
    p.add_argument('--expected-manifest-sha256',required=True,help='Independent cross-build manifest SHA-256 pin.')
    p.add_argument('--adhoc-sign-copy',action='store_true',help='Optional local signature on temporary staged copy only; changes native digest.')
    a=p.parse_args()
    if sys.platform!='darwin' or platform.machine()!='arm64':
        print(json.dumps({'status':'not-run','nativeEnforcementObserved':False,
                          'reason':'Native ARM64 macOS host required; this host is '+platform.system()+' '+platform.machine()},indent=2))
        return 125
    try:r=execute(a.binary,a.manifest,a.expected_binary_sha256,a.expected_manifest_sha256,a.adhoc_sign_copy)
    except (OSError,ValueError,subprocess.SubprocessError) as e:r={'status':'withheld','nativeEnforcementObserved':False,'reason':str(e)[:500]}
    print(json.dumps(r,indent=2))
    return 0 if r.get('status')=='native-canaries-pass' else 125


if __name__=='__main__':sys.exit(main())
