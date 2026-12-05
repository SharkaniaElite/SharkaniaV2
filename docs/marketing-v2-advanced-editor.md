# Marketing V2 — advanced editor candidate (2026-12-05)
Preceding head d7b7079: 8/8, real loopback HTTP and read-only reconciliation PASS (47520508057).
New SQL retains the original simple writer, adds an independently named advanced writer allowing unapproved private creatives to survive metadata updates, but rejects changing partner after attachment, advanced assignments, legal permissions, approval and non-draft edits. Role and campaign row locks; revision and audit; paused/archived transitions preserve assets and disable assignments. No resume or approval API. Local synthetic real JWT integration tests; no production migration.
Next: connect guarded Vite proxy, browser editor and private library, conflict recovery and visual QA. No merge/deploy/activation.
