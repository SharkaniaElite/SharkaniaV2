#!/usr/bin/env python3
"""Disposable migration staging only: exact 0AB inventory + approved tenth blob.
Never link or apply to a remote project; the caller is the isolated CI workflow."""
import hashlib, json, os, re, subprocess, time
from pathlib import Path

REPO=Path(os.environ["GITHUB_WORKSPACE"]).resolve()
TMP=Path(os.environ["RUNNER_TEMP"]).resolve()/"marketing-migration-rehearsal"
assert os.environ.get("GITHUB_ACTIONS")=="true" and Path.cwd().resolve()==TMP.resolve()
assert not (TMP/"supabase/.temp/project-ref").exists()
assert not os.environ.get("SUPABASE_ACCESS_TOKEN") and not os.environ.get("SUPABASE_DB_PASSWORD")
CLI=REPO/"node_modules/.bin/supabase"
OLD="16d045326ec4a5233f750f31646d8695c1db0213"
TREE="2586df3a3b4b942c95221980db6135e17997627f"
CONSENT="10082262b3e44cfeb5c64bfa70c15a207764b0bf"
entries=[
("schema","fa733867519ad2ad5def07b10cf732bbfb7c03d8",5803),
("draft-writer","d80b7908b377ecc1b5d6146124883bee99bbc17e",8593),
("storage","545c8755c2b2f9f21a2333283a1a36c204068fc4",2849),
("creative-register","fad167d6ffe3da0c86578998f55a9750184a91b6",6181),
("advanced-editor","323b409252dc941cc5ca6f41719d4eed2d84012f",9768),
("page-projection","e6396ab60b86d264f92876b57c93505e4bdd8c52",8303),
("asset-proof","2c69d84265ba5e5ad907ce7aecbf5526805ccd8d",2213),
("editor-control","29cd97591de43da906728bbeb71302e83a148d81",15484),
("upload-control","4f31289f25e1955be7b4bcaba28b9107e26dbd53",8413),
("consent","8512f01ff227b20c03630fee34b531bb5dd0ffcb",12911)]
def git(*args):
    return subprocess.check_output(["git","-C",str(REPO),*args],env={**os.environ,"GIT_NO_LAZY_FETCH":"1","GIT_NO_REPLACE_OBJECTS":"1"})
assert git("rev-parse",OLD+"^{tree}").decode().strip()==TREE
assert git("rev-parse",CONSENT+"^{tree}").decode().strip()=="7b465f1c840436a08952691063d87510415fe1cf"
payloads=[]
for i,(name,sha,size) in enumerate(entries,1):
    path=f"docs/marketing-v2-{name}-candidate.sql"
    ref=OLD if i<=9 else CONSENT
    assert git("rev-parse",ref+":"+path).decode().strip()==sha
    assert git("rev-parse","HEAD:"+path).decode().strip()==sha
    data=git("cat-file","blob",sha)
    assert len(data)==size and hashlib.sha1(b"blob "+str(size).encode()+b"\0"+data).hexdigest()==sha
    assert (REPO/path).read_bytes()==data
    data.decode("utf-8",errors="strict")
    payloads.append((name,sha,data,ref))
folder=TMP/"supabase/migrations"
folder.mkdir(exist_ok=True)
assert not list(folder.iterdir()),"Refuse nonempty migration directory"
manifest=[]
last=""
for i,(name,sha,data,ref) in enumerate(payloads,1):
    before=set(folder.iterdir())
    subprocess.run([str(CLI),"migration","new",f"qa_marketing_{i:02d}_{name.replace('-','_')}"],check=True)
    new=set(folder.iterdir())-before
    assert len(new)==1
    path=new.pop()
    match=re.fullmatch(r"(\d{14})_qa_marketing_[a-z0-9_]+\.sql",path.name)
    assert match and match[1]>last and path.read_bytes()==b""
    last=match[1]
    path.write_bytes(data)
    assert path.read_bytes()==data
    manifest.append({"order":i,"version":last,"filename":path.name,"source_commit":ref,"git_blob_sha1":sha,"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data)})
    time.sleep(1.2)
(TMP/"manifest.json").write_text(json.dumps({"kind":"disposable-only","production_apply_authorized":False,"files":manifest},indent=2)+"\n")
(TMP/"expected-versions.txt").write_text("\n".join(x["version"] for x in manifest)+"\n")
print("PASS: exact ten candidate blobs staged with disposable CLI-generated migration versions")
