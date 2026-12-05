import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("draft writer is restricted, revisioned and audited",()=>{
 const s=read("docs/marketing-v2-draft-writer-candidate.sql");
 assert.match(s,/not coalesce\(public\.is_super_admin\(\),false\)/);
 assert.match(s,/for update/);
 assert.match(s,/p_expected_revision is distinct from v_existing\.revision/);
 assert.match(s,/insert into public\.marketing_change_log/);
 assert.match(s,/security invoker set search_path = ''/);
 assert.match(s,/revoke all on function public\.marketing_save_draft.*from public,anon,authenticated,service_role/);
 assert.match(s,/select v_id,x,false/);
 assert.doesNotMatch(s,/set status\s*=\s*'approved'/i);
});
test("API cannot use production or a remote Supabase preview",()=>{
 const s=read("src/lib/marketing-v2/draft-persistence.ts");
 assert.match(s,/!dev \|\| flag !== "true"/);
 assert.match(s,/\["localhost","127\.0\.0\.1"\]/);
 assert.match(s,/u\.port === "54321"/);
 assert.match(s,/guard\(\);[\s\S]*supabase\.rpc/);
});
