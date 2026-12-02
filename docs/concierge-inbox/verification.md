# Slice A follow-up verification

The initial follow-up on December 1, 2026 was local. The coordinator ran the dedicated hosted preview separately later that day. See the hosted results below.

## Focused local checks

Node 24.20.0. Commands run from the web checkout:

```sh
node node_modules/tsx/dist/cli.mjs --test --test-concurrency=2 \
  tests/concierge-inbox-db.test.ts \
  tests/concierge-inbox-preview-script.test.ts \
  tests/concierge-inbox-contract.test.ts

node node_modules/prettier/bin/prettier.cjs --check \
  docs/concierge-inbox/README.md docs/concierge-inbox/preview-setup.md \
  docs/concierge-inbox/attempt-protocol.md docs/concierge-inbox/attempt-protocol.v1.json \
  docs/concierge-inbox/verification.md docs/concierge-inbox/fixtures.v1.json \
  scripts/concierge-inbox-contract.mjs scripts/concierge-inbox-verify-preview.mjs \
  tests/concierge-inbox-db.test.ts tests/concierge-inbox-preview-script.test.ts \
  tests/concierge-inbox-contract.test.ts

node node_modules/eslint/bin/eslint.js \
  scripts/concierge-inbox-contract.mjs scripts/concierge-inbox-verify-preview.mjs \
  tests/concierge-inbox-db.test.ts tests/concierge-inbox-preview-script.test.ts \
  tests/concierge-inbox-contract.test.ts
```

Focused tests: **51 passed, 0 failed, 0 skipped** (15 PGlite, 9 preview-script, 27 attempt-contract). The existing 16 tests comprised 13 PGlite and 3 preview-script tests; this follow-up adds 35. New checks include accepted `Asia/Calcutta` readback, execution of the documented count query against synthetic optional-schema tables before/after submission, attempt decisions/frozen bytes and hosted-script evidence gates. The first run passed 49/50: one negative header test expected `no-store` in the diagnostic, but the assertion only named the RPC. That diagnostic was corrected; the added snapshot-query test and all subsequent focused checks pass.

The coordinator subsequently ran the separate local real-connection concurrency test using cached embedded PostgreSQL 16.16. The exact command, from the web checkout, was:

```sh
node node_modules/tsx/dist/cli.mjs --test --test-concurrency=2 \
  tests/concierge-inbox-concurrency.test.ts
```

It passed **6/6, 0 skipped, 0 failed** in about 1.7 seconds. This brings the observed local total to **57 passing tests** (the 51 focused tests above plus these 6). The separate test asserts `listen_addresses=''`, creates and removes its private temporary cluster and socket, and opens no network listener. It demonstrates: same-payload wait then original receipt; different-payload wait then `PT409` with the winner unchanged; winner rollback followed by the follower's first insert; an uncommitted receipt hidden from read/list; validation rollback followed by a clean retry; and recovery of a committed lost response from a new connection while preserving ID, time and snapshot. This test was authored by another worker; it was not authored or edited in this follow-up. The earlier statement that it had not been run described the worker's status at that time; the coordinator's subsequent run is now observed evidence.

SQL formatting is not covered by Prettier; the migration and documented count SQL execute in PGlite. Focused Prettier passed for all 11 listed files (`All matched files use Prettier code style!`, exit 0). Focused ESLint passed for the five script/test files (exit 0, no diagnostics).

## Precise evidence boundary

- PGlite executes the actual migration with minimal Supabase Auth stand-ins, owner isolation, validation/replay and SQL-level no-store headers. Its overlapping operations use one serialized connection; it does not prove real concurrent commits.
- The coordinator-run `tests/concierge-inbox-concurrency.test.ts` supplies separate local real-connection concurrency evidence as described above. It does not close hosted PostgREST or HTTP evidence gaps.
- Attempt tests execute a dedicated pure helper against the platform-neutral fixture, including frozen retry bytes, revision/serializer rejection, account hiding and receipt mismatches. This is contract evidence, not UI evidence. Native fixture port, Swift compilation, native/browser UI tests, persistence, restart and overlapping/cancelled IO tests remain pending.
- Preview-script tests use synthetic inputs and mocked RPC responses, plus subprocesses that stop at configuration preflight. They verify expiry evidence gates, extra-key checks, no-store assertions and exit-code selection. They do not prove hosted behavior.
- Hosted PostgREST HTTP mapping, actual JWT signature/expiration checks, schema exposure, HTTP no-store headers, parallel writes and sign-out revocation remain pending. A captured expired token from the exact preview is needed; absent evidence is a GAP.
- No client can independently prove absence of outbound integrations. The hosted script always prints `GAP no outbound side effects`, with the explanation that a client cannot independently prove outbound integrations. Completion exits **3** if any GAP remains, **1** if any check fails, **2** for configuration/not-run, and **0** only with no failures or gaps. There is no client-only route to a complete exit 0.
- No type check, build, Knip, broad test suite, `.next`, dependency installation or UI run was performed. The coordinator's separate concurrency test was run as noted above.

## Hosted before/after snapshot

Coordinator only, when separately authorized to run hosted verification: execute this identical read-only SQL before and after the script, from a session with SELECT access to every listed table. It returns schema/table names and counts only, no row contents or PII. Save the outputs outside this checkout and compare them. The query creates no functions or tables and performs no writes.

```sql
begin transaction isolation level repeatable read read only;

select
  n.nspname as schema_name,
  c.relname as table_name,
  ((xpath('/table/row/row_count/text()',
    query_to_xml(
      format('select count(*) as row_count from %I.%I', n.nspname, c.relname),
      false, false, ''
    )
  ))[1]::text)::bigint as row_count
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'f', 'm')
  and n.nspname <> 'auth'
  and n.nspname <> 'information_schema'
  and n.nspname !~ '^pg_'
order by n.nspname, c.relname;

commit;
```

This inventories **all** non-system/non-auth ordinary, partitioned and foreign tables and materialized views. Partition parents and children both appear; do not sum them. Foreign tables may access their configured read-only remote source. A permissions or query failure means the snapshot is incomplete, not a zero count.

If installed, `cron.job`, `cron.job_run_details`, `net.http_request_queue`, `net._http_response` and all `pgmq` queue/archive tables are included automatically, without assuming those schemas exist. Absence of an extension produces no rows for it. Persistent `harbor_inbox.requests` grows by 4 synthetic rows per successful hosted run (3 for A, 1 for B); unrelated table counts should remain unchanged on a quiescent isolated preview.

Count changes require investigation, including background jobs not caused by the inbox. Count equality cannot prove no updates, enqueue-and-drain, deleted transient rows, external messages or uninstrumented integrations. Compare integration configuration/logs separately with privileged operator evidence. Even that does not turn the client script's unconditional GAP into a pass.

## Hosted preview results, December 1, 2026

- Ran the hosted verification against the isolated preview with two synthetic accounts. The run recorded 15 passes and no failures, with explicit gaps for an actually expired JWT and privileged inspection of outbound side effects. The HTTP replay checks used simultaneous requests and confirmed the original receipt on identical replay, a conflict on altered replay, and equivalent responses for missing and other-owner receipts.
- The database inspection separately showed row-level security enabled, no custom trigger on inbox inserts, and no delivery tables or job/network extensions on the isolated preview. The absence of those objects applies to this isolated project.
- Verified the expiry probe through real UTC expiry. The same probe received HTTP 401 from the inbox guard just after its JWT expiry and HTTP 401 `PGRST303` with an expiry-specific diagnostic 74 seconds after expiry. A separately expired synthetic server session also received HTTP 401 from the inbox guard. No credentials are included in this record.
- The local inbox contract and pagination checks later passed 65 cases across the focused and real-connection suites. Hosted backend checks and service-local reads establish the inbox contract. Cross-device readback through both user-facing clients remains a release gate.

## Sources

Official documentation checked December 1, 2026:

- [Supabase custom schemas](https://supabase.com/docs/guides/api/using-custom-schemas)
- [Supabase Auth sessions](https://supabase.com/docs/guides/auth/sessions)
- [PostgREST errors](https://docs.postgrest.org/en/stable/references/errors.html), including `PTxyz`, authenticated/anonymous `42501` mapping, and the distinct `PGRST300`–`303` meanings.
