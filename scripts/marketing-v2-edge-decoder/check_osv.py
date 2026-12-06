"""Query OSV for only the public locked crates; no credentials or project data."""
import json
import pathlib
import tomllib
import urllib.request

lock = pathlib.Path(__file__).with_name("Cargo.lock")
packages = tomllib.loads(lock.read_text())["package"]
queries = []
for package in packages:
    source = package.get("source")
    if source is None and package["name"] == "marketing-v2-decoder":
        continue
    if source != "registry+https://github.com/rust-lang/crates.io-index" or not package.get("checksum"):
        raise SystemExit("Unexpected package source or missing checksum")
    queries.append({"package": {"name": package["name"], "ecosystem": "crates.io"},
                    "version": package["version"]})
assert queries, "Empty registry dependency set"
request = urllib.request.Request(
    "https://api.osv.dev/v1/querybatch",
    data=json.dumps({"queries": queries}).encode(),
    headers={"Content-Type": "application/json", "User-Agent": "Sharkania-isolated-lock-review"},
    method="POST",
)
with urllib.request.urlopen(request, timeout=30) as response:
    results = json.load(response)["results"]
if not isinstance(results, list) or len(results) != len(queries):
    raise SystemExit("Incomplete OSV response")
findings = []
for query, result in zip(queries, results):
    if not isinstance(result, dict) or set(result) - {"vulns"}:
        raise SystemExit("Unexpected OSV response or pagination; inspect manually")
    vulns = result.get("vulns", [])
    if not isinstance(vulns, list) or any(not isinstance(v, dict) or not v.get("id") for v in vulns):
        raise SystemExit("Invalid advisory response")
    label = query["package"]["name"] + "@" + query["version"]
    ids = [v["id"] for v in vulns]
    print(label, json.dumps(ids))
    findings.extend((label, advisory) for advisory in ids)
if findings:
    raise SystemExit("OSV advisory matches require review before integration")
print(f"PASS: OSV returned no advisory matches for {len(queries)} exact registry versions")
