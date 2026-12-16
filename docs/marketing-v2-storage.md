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

## Isolated decoder / gateway candidate
Uses a local-only Node Request/Response handler and Python Pillow 13.0.0 locked to
CPython 3.12 Linux x64 wheel SHA-256 (PyPI). No frontend dependency, remote resource,
HTTP listener, deployment or production runtime choice. Restrict decode to declared PNG,
JPEG or WebP, exact dimensions, single frame, bounded input and pixels, verify and full
load, reconstruct RGBA PNG without metadata; reject non-normalized EXIF orientation.
Separate subprocess, 256 MiB address-space / CPU and wall limits, sanitized environment.
Not a complete production sandbox; deployment/runtime security still requires approval.
Gateway verifies real JWT and current profile, caps request, derives operation UUID from
server secret plus actor/campaign/request UUID, never overwrites objects, compares actual
stored bytes, calls service-only transactional RPC. Failed/ambiguous operations keep
unregistered objects private; no deletion until explicit reconciliation. Stable secret
must be retained across retries in future production. Preview via bearer auth, no-store,
checksum verification, no signed URL. Current tests exercise handler directly (not HTTP
transport or UI); no network-facing service enabled. Canonical PNG means input JPEG/WebP
are normalized, not preserved byte-for-byte. Future work: orphan reconciliation, HTTP
transport hardening and runtime choice, advanced editor and UI tests. No publish.

## Local HTTP and safe reconciliation
Node HTTP adapter binds exclusively to 127.0.0.1:54323, validates Host, loopback peer,
Origin, method, content encoding and bounded body. No CORS grants, cookies, proxy,
public listener, Cloudflare deployment or production runtime. Explicit local CLI flag,
loopback Supabase URL and server-only stable operation secret are required.
GET /reconcile/:draftId compares current draft metadata with object listing, for admin
only, capped at 100 each. Returns counts and missing registered IDs, not public URLs.
Snapshot can race with uploads; never delete based on this report. An ambiguous object
stays private and can be recovered by repeating its original operation ID and evidence.
No automatic destructive cleanup. Real HTTP test includes upload, preview, forbidden
origin, anonymous denial, body cap and synthetic orphan report. Next: guarded Vite
proxy and persistent editor, advanced revision/archive, dry-run, visual QA.
