#!/usr/bin/env python3
"""Stage only the UX06B delta after the exact 13-file disposable rehearsal."""
import hashlib, json, os, re, subprocess
from pathlib import Path
REPO=Path(os.environ["GITHUB_WORKSPACE"]).resolve()
TMP=Path(os.environ["RUNNER_TEMP"]).resolve()/"marketing-migration-rehearsal"
assert os.environ.get("GITHUB_ACTIONS")=="true" and Path.cwd().resolve()==TMP.resolve()
assert not (TMP/"supabase/.temp/project-ref").exists()
assert not os.environ.get("SUPABASE_ACCESS_TOKEN") and not os.environ.get("SUPABASE_DB_PASSWORD")
CLI=REPO/"node_modules/.bin/supabase"
def git(*args):
    return subprocess.check_output(["git","-C",str(REPO),*args],env={**os.environ,"GIT_NO_LAZY_FETCH":"1","GIT_NO_REPLACE_OBJECTS":"1"})
base=REPO/"supabase/marketing-v2-release"
m=json.loads((base/"ux06b-manifest.json").read_text())
assert m["production_apply_authorized"] is False and m["previous_release_files"]==13
assert git("rev-parse","HEAD:supabase/marketing-v2-release/manifest.json").decode().strip()==m["previous_manifest_blob"]
item=m["file"]
assert item["order"]==14 and item["remote_version"] is None
assert git("rev-parse",item["source_commit"]+":"+item["source"]).decode().strip()==item["git_blob_sha1"]
assert git("rev-parse","HEAD:"+item["source"]).decode().strip()==item["git_blob_sha1"]
data=git("cat-file","blob",item["git_blob_sha1"])
assert len(data)==item["bytes"] and hashlib.sha256(data).hexdigest()==item["sha256"]
assert hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()==item["git_blob_sha1"]
assert (REPO/item["source"]).read_bytes()==data and (base/item["file"]).read_bytes()==data
data.decode("utf-8",errors="strict")
local=json.loads((TMP/"manifest.json").read_text())
assert local["kind"]=="disposable-only" and local["production_apply_authorized"] is False and len(local["files"])==13
folder=TMP/"supabase/migrations"
before=set(folder.iterdir())
assert len(before)==13
for row in local["files"]:
    assert hashlib.sha256((folder/row["filename"]).read_bytes()).hexdigest()==row["sha256"]
versions=[x["version"] for x in local["files"]]
assert (TMP/"expected-versions.txt").read_text()=="\n".join(versions)+"\n"
subprocess.run([str(CLI),"migration","new","qa_marketing_14_editorial_private"],check=True)
new=set(folder.iterdir())-before
assert len(new)==1
path=new.pop()
match=re.fullmatch(r"(\d{14})_qa_marketing_14_editorial_private\.sql",path.name)
assert match and match[1]>versions[-1] and path.read_bytes()==b""
path.write_bytes(data)
assert path.read_bytes()==data
local["files"].append({"order":14,"version":match[1],"filename":path.name,"source_commit":item["source_commit"],"git_blob_sha1":item["git_blob_sha1"],"sha256":item["sha256"],"bytes":item["bytes"]})
(TMP/"manifest.json").write_text(json.dumps(local,indent=2)+"\n")
(TMP/"expected-versions.txt").write_text("\n".join(versions+[match[1]])+"\n")
print("PASS: exact UX06B delta staged after thirteen immutable disposable migrations")
