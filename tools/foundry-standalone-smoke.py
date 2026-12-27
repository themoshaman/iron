#!/usr/bin/env python3
"""Verify/exercise an already built standalone installer without preinstalled Node.
Build/verification automation only; Python is not an installation requirement."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import zipfile

def digest(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("installer",type=Path)
    p.add_argument("release_zip",type=Path)
    a=p.parse_args()
    installer=a.installer.resolve(strict=True)
    archive=a.release_zip.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="iron-standalone-smoke-") as tmp:
        root=Path(tmp); tools=root/"tools";tools.mkdir()
        for tool in ("tail","sha256sum","tar","gzip","mkdir","dirname","uname"):
            found=shutil.which(tool)
            if not found:raise ValueError("Missing smoke tool: "+tool)
            (tools/tool).symlink_to(found)
        restricted={"PATH":str(tools),"HOME":str(root),"LC_ALL":"C"}
        system={"PATH":"/usr/bin:/bin","HOME":str(root),"LC_ALL":"C"}
        assert subprocess.run(["/bin/sh","-c","command -v node"],env=restricted,capture_output=True).returncode!=0
        system_node=subprocess.run(["/bin/sh","-c","command -v node"],env=system,capture_output=True,text=True).stdout.strip() or None
        records=[]
        with zipfile.ZipFile(archive) as z:
            files=[x for x in z.infolist() if not x.is_dir()]
            for number,env in enumerate((system,restricted)):
                install=root/f"installed release {number}"
                t=time.perf_counter()
                result=subprocess.run(["/bin/sh",str(installer),str(install)],env=env,capture_output=True,text=True,check=True)
                elapsed=(time.perf_counter()-t)*1000
                for row in files:
                    path=install/row.filename.split("/",1)[1]
                    with z.open(row) as f:expected=hashlib.file_digest(f,"sha256").hexdigest()
                    assert digest(path)==expected,(row.filename,"release member mismatch")
                verify=subprocess.run(["/bin/sh",str(installer),str(install)],env=env,capture_output=True,text=True)
                assert verify.returncode==2 and "already exists" in verify.stderr
                moved=root/f"relocated release {number}";install.rename(moved)
                launcher=moved/"bin"/"iron";runtime=moved/"runtime"/"node"/"bin"/"node"
                version=subprocess.check_output([str(launcher),"--version"],env=env,text=True).strip()
                exec_path=subprocess.check_output([str(runtime),"-p","process.execPath"],env=env,text=True).strip()
                assert Path(exec_path)==runtime
                program=root/f"demo project {number}"
                subprocess.run([str(launcher),"new",str(program)],env=env,capture_output=True,text=True,check=True)
                output=subprocess.check_output([str(launcher),"run"],cwd=program,env=env,text=True).strip()
                assert output=="Hello, IRON and world!"
                records.append({"path":"/usr/bin:/bin" if number==0 else "GNU tool-only PATH, no node/python executable",
                  "installMs":round(elapsed,2),"allExactReleaseFiles":len(files),"ironVersion":version,
                  "nodeVersion":subprocess.check_output([str(runtime),"--version"],env=env,text=True).strip(),
                  "bundledExecPathConfirmed":True,"relocated":True,"existingDestinationRefused":True,
                  "hello":output,"nodeLicenseBytes":(moved/"runtime"/"node"/"LICENSE").stat().st_size,
                  "installedRuntimeSha256":digest(runtime),"installerStatus":result.stdout.splitlines()[0].split("Installed IRON to:")[0]+"installed"})
        tampered=root/"tampered.run";shutil.copyfile(installer,tampered)
        with tampered.open("r+b") as f:
            f.seek(-12,os.SEEK_END);b=f.read(1);f.seek(-1,os.SEEK_CUR);f.write(bytes([b[0]^1]))
        target=root/"must not exist"
        r=subprocess.run(["/bin/sh",str(tampered),str(target)],env=restricted,capture_output=True,text=True)
        assert r.returncode==2 and not target.exists() and "checksum mismatch" in r.stderr
        print(json.dumps({"status":"pass","installerSha256":digest(installer),"releaseZipSha256":digest(archive),
           "installerBytes":installer.stat().st_size,"systemPathNode":system_node,"tests":records,
           "tamperRejectedBeforeCreation":True,
           "scope":"Two local Linux/x64 extraction tests, exact ZIP bytes independently checked after install; no Windows/macOS or different glibc validation."},indent=2))
if __name__=="__main__":main()
