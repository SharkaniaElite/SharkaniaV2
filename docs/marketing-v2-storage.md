# Marketing V2 / 3B.1 — private storage boundary
2026-12-05. Isolated SQL candidate; no migration or production resource.
Based on validated PR #118 head 03a8015f; earlier draft writer is preserved.

- Bucket marketing-v2-drafts, private, max 2 MiB, PNG/JPEG/WebP only.
- Restrictive policies for storage.objects and storage.buckets block all client access,
  including direct super-admin downloads, signed URLs, uploads and moves.
  Other buckets remain unchanged. Service-role bypass is a server-only trust boundary.
- Metadata requires SHA-256, byte count, MIME, verifier and timestamp, alt, canonical
  campaign UUID/creative UUID path; existing dimension constraints still apply.
  No creative write grants or registration RPC; existing rows/name collisions fail closed.
- SQL tests run with synthetic storage tables and deliberately broad legacy policy.
  They do not validate the actual Storage API, GoTrue, HTTP uploads or decoded images.
- Future server must authenticate with getUser and check current super-admin profile,
  reject non-draft or stale revision, bound request and pixel count before decoding,
  reject unsupported/animated/malformed files, decode full image and sanitize metadata,
  hash actual stored bytes, allocate UUID path server-side, upload without upsert,
  register evidence and audit in one DB transaction with optimistic revision.
  On ambiguous network failure reconcile by server-generated operation ID; never delete
  an object that a committed creative references. Quarantine unreachable objects and
  reconcile them without public access. Preview via authenticated server response,
  no-store and correct MIME; no direct client or public URLs. Never trust client checksum.
- No production runtime or decoder dependency selected in this increment.
  Next: choose/test decoder, server gateway, actual local Supabase Auth/Storage tests;
  only then advanced editor and import/visual QA. No real files or player data.
- References: https://supabase.com/docs/guides/storage/security/access-control
  and https://supabase.com/docs/guides/storage/buckets/fundamentals.

## Real local integration test candidate
Adds a real GoTrue/PostgREST/Storage test in the existing isolated runner, using the
already locked CLI and synthetic profile roles. No linked project, no production secrets,
no new remote resources. Verifies actual user JWTs (including spoofed user_metadata),
admin/non-admin/anon API denials, service-only upload/download, MIME/size enforcement,
private public-URL denial, and legacy test bucket access. Still not the image decoder,
trusted registration gateway, or editor; a synthetic one-pixel file tests only Storage.

## Transactional registration candidate
After the local Storage boundary PASS, a service-only invoker RPC delegates to a private
SECURITY DEFINER function, with explicit role recheck and profile/campaign row locks.
It requires canonical UUID object name, matching actual Storage size/MIME metadata,
validated evidence from the future trusted gateway, current draft revision and audit.
A retry of the same creative UUID and evidence returns the original receipt; conflicting
retry, missing object, stale revision and direct user RPC fail. Creative remains unapproved;
assignments and permissions are untouched. Storage metadata is read, not modified by SQL.
Real local API test generates a valid synthetic 970x250 PNG and hashes it; tests registration,
rollback, current role, private reads and idempotency. The test fixture's known dimensions
are NOT a server decoder. Decoder, bounded HTTP request, authenticated gateway, upload
reconciliation and preview endpoint still need implementation before editor integration.
