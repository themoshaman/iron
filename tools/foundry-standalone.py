#!/usr/bin/env python3
"""Build one offline Linux/x64 .run installer from a finalized IRON ZIP and
a pinned official Node distribution. Python is build-time only.
Never executes the release source or downloads a dependency itself."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tarfile
import tempfile
import zipfile

NODE_VERSION = "v24.24.0"
NODE_DIST = f"node-{NODE_VERSION}-linux-x64"
NODE_ARCHIVE = NODE_DIST + ".tar.xz"
NODE_URL = f"https://nodejs.org/dist/{NODE_VERSION}/{NODE_ARCHIVE}"
NODE_CHECKSUMS_URL = f"https://nodejs.org/dist/{NODE_VERSION}/SHASUMS256.txt"
NODE_ARCHIVE_SHA = "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17"
LAUNCHER = b'''#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
exec "$HERE/../runtime/node/bin/node" "$HERE/../iron.js" "$@"
'''
HEADER = '''#!/bin/sh
# IRON offline Linux x86_64 installer; a trusted release plus official Node.
set -eu
export LC_ALL=C
umask 022
if [ "${1:-}" = "--help" ]; then
  printf '%s\\n' "Usage: sh $0 NEW_INSTALL_DIRECTORY" "Linux x86_64, compatible glibc, GNU shell tools; no installed Node needed."
  exit 0
fi
if [ "$#" -ne 1 ] || [ -z "$1" ]; then printf '%s\\n' "Supply one new destination directory." >&2; exit 2; fi
if [ "$(uname -s)" != Linux ] || [ "$(uname -m)" != x86_64 ]; then printf '%s\\n' "Requires Linux x86_64." >&2; exit 2; fi
for tool in tail sha256sum tar gzip mkdir dirname; do command -v "$tool" >/dev/null || { printf '%s\\n' "Missing tool: $tool" >&2; exit 2; }; done
case "$0" in /*) self=$0 ;; *) self=$(pwd -P)/$0 ;; esac
case "$1" in /*) dest=$1 ;; *) dest=$(pwd -P)/$1 ;; esac
if [ -e "$dest" ] || [ -L "$dest" ]; then printf '%s\\n' "Destination already exists; nothing changed." >&2; exit 2; fi
actual=$(tail -n +@LINE@ -- "$self" | sha256sum)
actual=${actual%% *}
if [ "$actual" != '@HASH@' ]; then printf '%s\\n' "Installer payload checksum mismatch." >&2; exit 2; fi
mkdir -- "$dest"
if ! tail -n +@LINE@ -- "$self" | tar --extract --gzip --no-same-owner --no-same-permissions --directory="$dest" --file=-; then
  printf '%s\\n' "Extraction failed. Inspect the newly created destination." >&2; exit 2
fi
if ! (cd -- "$dest" && sha256sum --check --strict SHA256SUMS >/dev/null); then
  printf '%s\\n' "Release manifest verification failed. Do not use this destination." >&2; exit 2
fi
if ! (cd -- "$dest/runtime/node" && sha256sum --check --strict SHA256SUMS >/dev/null); then
  printf '%s\\n' "Bundled Node checksum failed. Do not use this destination." >&2; exit 2
fi
if [ "$("$dest/runtime/node/bin/node" --version)" != '@VERSION@' ]; then
  printf '%s\\n' "Bundled runtime could not start on this system." >&2; exit 2
fi
printf '%s\\n' "Installed IRON to: $dest" "Launcher: $dest/bin/iron" "No PATH or system configuration was modified."
exit 0
'''

def sha_file(path: Path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def safe_path(name: str):
    if not name or name.startswith("/") or "\\" in name or "\x00" in name or any(p in ("", ".", "..") for p in name.split("/")):
        raise ValueError("Unsafe archive path: " + repr(name))
    if re.match(r"^[A-Za-z]:", name):
        raise ValueError("Unsafe drive-prefixed path")
    return PurePosixPath(name)

def verify_node(archive: Path, published: Path):
    rows = [line.split() for line in published.read_text(encoding="utf-8").splitlines()]
    match = [r[0] for r in rows if len(r)==2 and r[1].lstrip("*") == NODE_ARCHIVE]
    if match != [NODE_ARCHIVE_SHA]:
        raise ValueError("Expected exact pinned checksum from the official Node release")
    if sha_file(archive) != NODE_ARCHIVE_SHA:
        raise ValueError("Official Node archive SHA-256 mismatch")

def validate_release(z: zipfile.ZipFile):
    all_rows={}
    roots=set()
    for entry in z.infolist():
        if entry.is_dir():
            safe_path(entry.filename.rstrip("/"))
            continue
        p=safe_path(entry.filename)
        if len(p.parts)<2:
            raise ValueError("Expected a single enclosing release directory")
        roots.add(p.parts[0])
        rel="/".join(p.parts[1:])
        if rel.split("/")[0] in {"runtime", "bin"}:
            raise ValueError("Reserved standalone install path: "+rel)
        mode=entry.external_attr>>16
        if stat.S_IFMT(mode) not in (0,stat.S_IFREG):
            raise ValueError("Non-regular ZIP member: "+rel)
        if rel in all_rows:
            raise ValueError("Duplicate ZIP member: "+rel)
        all_rows[rel]=entry
    if len(roots)!=1 or not {"SHA256SUMS","iron.js","src/iron.js","package.json","tools/install.js"}.issubset(all_rows):
        raise ValueError("Incomplete release ZIP")
    manifest=z.read(all_rows["SHA256SUMS"]).decode("utf-8")
    sums={}
    for row in manifest.splitlines():
        m=re.fullmatch(r"([0-9a-f]{64})  (.+)",row)
        if not m:
            raise ValueError("Malformed release manifest")
        digest,rel=m.groups()
        safe_path(rel)
        if rel in sums or rel=="SHA256SUMS":
            raise ValueError("Duplicate or recursive release manifest")
        sums[rel]=digest
    if set(sums) != set(all_rows)-{"SHA256SUMS"}:
        raise ValueError("Release manifest must cover every ZIP file except itself")
    for rel,digest in sums.items():
        with z.open(all_rows[rel]) as f:
            if hashlib.file_digest(f,"sha256").hexdigest()!=digest:
                raise ValueError("Release contents mismatch: "+rel)
    return all_rows

def tar_bytes(tar, rel, data, perms=0o644):
    info=tarfile.TarInfo(rel)
    info.mode=perms
    info.mtime=0
    info.size=len(data)
    tar.addfile(info,io.BytesIO(data))

def build(release: Path, node_archive: Path, node_checksums: Path, output: Path):
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    verify_node(node_archive,node_checksums)
    release_sha=sha_file(release)
    with zipfile.ZipFile(release) as z, tarfile.open(node_archive,"r:xz") as node:
        entries=validate_release(z)
        selected={}
        for rel in ("bin/node","LICENSE","README.md"):
            m=node.getmember(f"{NODE_DIST}/{rel}")
            if not m.isfile():
                raise ValueError("Official Node member was not regular: "+rel)
            with node.extractfile(m) as f:
                selected[rel]=f.read()
        if not selected["bin/node"].startswith(b"\x7fELF"):
            raise ValueError("Expected an official native ELF Node runtime")
        node_bin_sha=hashlib.sha256(selected["bin/node"]).hexdigest()
        provenance=(json.dumps({
            "nodeVersion":NODE_VERSION,"officialArchive":NODE_URL,
            "publishedChecksums":NODE_CHECKSUMS_URL,"archiveSha256":NODE_ARCHIVE_SHA,
            "binarySha256":node_bin_sha,"releaseZipSha256":release_sha,
            "selection":"Official bin/node, LICENSE and README.md only; npm/corepack are not bundled.",
            "trust":"Archive checksum matches the pinned published HTTPS digest; no independent signature verification."
        },indent=2)+"\n").encode()
        selected["PROVENANCE.json"]=provenance
        selected["SHA256SUMS"]="".join(hashlib.sha256(data).hexdigest()+"  "+rel+"\n" for rel,data in sorted(selected.items())).encode()
        with tempfile.TemporaryDirectory(dir=output.parent,prefix="iron-bundle-build-") as tmp:
            payload=Path(tmp)/"payload.tar.gz"
            with payload.open("xb") as raw, gzip.GzipFile(filename="",mode="wb",fileobj=raw,mtime=0,compresslevel=6) as gz, tarfile.open(mode="w|",fileobj=gz,format=tarfile.PAX_FORMAT) as t:
                for rel,entry in sorted(entries.items()):
                    info=tarfile.TarInfo(rel);info.mtime=0;info.size=entry.file_size
                    info.mode=0o755 if (entry.external_attr>>16)&0o111 else 0o644
                    with z.open(entry) as f:
                        t.addfile(info,f)
                for rel,data in sorted(selected.items()):
                    tar_bytes(t,"runtime/node/"+rel,data,0o755 if rel=="bin/node" else 0o644)
                tar_bytes(t,"bin/iron",LAUNCHER,0o755)
            payload_hash=sha_file(payload)
            header=HEADER.replace("@HASH@",payload_hash).replace("@VERSION@",NODE_VERSION)
            header=header.replace("@LINE@",str(header.count("\n")+1))
            with output.open("xb") as dest, payload.open("rb") as src:
                dest.write(header.encode("utf-8"));shutil.copyfileobj(src,dest)
            output.chmod(0o755)
        return {"status":"written","output":str(output.resolve()),"installerSha256":sha_file(output),
                "installerBytes":output.stat().st_size,"payloadSha256":payload_hash,"releaseZipSha256":release_sha,
                "releaseMembers":len(entries),"nodeArchiveSha256":NODE_ARCHIVE_SHA,"nodeBinarySha256":node_bin_sha,
                "nodeBinaryBytes":len(selected["bin/node"]),"nodeVersion":NODE_VERSION}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("release_zip",type=Path)
    p.add_argument("--node-archive",required=True,type=Path)
    p.add_argument("--node-checksums",required=True,type=Path)
    p.add_argument("-o","--output",required=True,type=Path)
    a=p.parse_args()
    try:
        print(json.dumps(build(a.release_zip,a.node_archive,a.node_checksums,a.output),indent=2))
    except (OSError,ValueError,tarfile.TarError,zipfile.BadZipFile) as e:
        p.exit(2,str(e)+"\n")
if __name__=="__main__":
    main()
