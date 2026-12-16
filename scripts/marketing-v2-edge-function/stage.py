#!/usr/bin/env python3
"""Stage exact private function locally. No credentials, link, deploy or network."""
import argparse, hashlib, shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
HASH="521f63f623280351cc65befa6fd108efe44efa1c83ff4ff284e678d1a81df51a"
p=argparse.ArgumentParser(description=__doc__)
p.add_argument("--wasm",type=Path,required=True)
p.add_argument("--output",type=Path,required=True,help="New staging directory")
a=p.parse_args()
b=a.wasm.read_bytes()
if hashlib.sha256(b).hexdigest()!=HASH: raise SystemExit("Unexpected decoder")
a.output.mkdir(parents=True,exist_ok=False)
try:
 f=a.output/"supabase/functions/marketing-v2-creative"
 f.mkdir(parents=True)
 for rel in ["scripts/marketing-v2-local/wasm-gateway.mjs","scripts/marketing-v2-edge-decoder/adapter.mjs"]:
  dest=f/rel;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/rel,dest)
 for name in ["index.ts","handler.mjs"]:
  shutil.copyfile(Path(__file__).with_name(name),f/name)
 (f/"marketing_v2_decoder.wasm").write_bytes(b)
 (f/"deno.json").write_text('{"imports":{"@supabase/supabase-js":"npm:@supabase/supabase-js@2.99.1"}}\n')
 (a.output/"supabase/config.toml").write_text('project_id = "marketing-v2-isolated-stage"\n[functions.marketing-v2-creative]\nverify_jwt = true\nimport_map = "./functions/marketing-v2-creative/deno.json"\nstatic_files = ["./functions/marketing-v2-creative/marketing_v2_decoder.wasm"]\n')
except BaseException:
 shutil.rmtree(a.output);raise
print("Staged exact WASM and private gateway; no deployment")
