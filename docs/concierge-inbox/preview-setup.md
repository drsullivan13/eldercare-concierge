# Concierge inbox preview setup

Use a dedicated preview project with synthetic test accounts. The first founder preview uses `harbor-concierge-preview`.

## Minimal order

1. Choose the isolated preview project. Confirm its ref is not `bewwwrokhfowjmzqrglo`, the project referenced by committed production code. The verification script refuses that ref and any other ref it finds in those files.
2. Inspect the project's existing schemas. The migration requires only Supabase Auth (`auth.users` with `is_anonymous`, `deleted_at` and `banned_until`; `auth.sessions` with `not_after`; `auth.uid()`; `auth.jwt()`). It creates the `harbor_inbox` and `harbor_inbox_api` schemas and fails if either already exists.
3. Apply `supabase/migrations/20261202001500_concierge_inbox.sql` and then `supabase/migrations/20261202003856_concierge_inbox_pagination.sql` to the intended preview project. Do not use `supabase db push` or `supabase migration up`: they would apply every file in `supabase/migrations/`, including MCP OAuth, consultation and first-week changes that this preview does not need.
4. In **API settings → Exposed schemas**, add `harbor_inbox_api`. Never add `harbor_inbox`. Then reload the schema cache (Supabase usually does this automatically after DDL; otherwise run `notify pgrst, 'reload schema';`). Do not copy the documentation's broad `grant all … to anon, authenticated` sample. The migration already grants exactly what is needed.
5. Configure auth and test users (below). Then run the verification script.

The existing account workspace (`supabase/schema.sql`, `user_workspaces`) is a separate decision. Review its compatibility with this preview on its own if the web account workspace must work there. The inbox neither reads nor writes it.

### Post-apply checks (run as `postgres`)

```sql
-- Five definer routines, all in the private schema, all with an empty search_path.
select n.nspname, p.proname, p.prosecdef, p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('harbor_inbox', 'harbor_inbox_api', 'public') and p.prosecdef;

-- No API role or PUBLIC can touch the table.
select r.rolname, has_table_privilege(r.oid, 'harbor_inbox.requests', 'select,insert,update,delete')
from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role');

-- No non-internal triggers on this table. This alone does not prove no outbound integrations.
select tgname from pg_trigger where tgrelid = 'harbor_inbox.requests'::regclass and not tgisinternal;
```

Before and after a verification run, execute the [read-only count snapshot query](verification.md#hosted-beforeafter-snapshot). It covers every non-system/non-auth table, including cron, net and pgmq tables when installed. Count equality cannot prove no external calls, drained queues, updates or transient activity. The client therefore always reports an outbound-evidence GAP and exits 3 unless a check fails (exit 1).

## Auth configuration

- Site URL: the private preview web origin, for example `https://<preview-web-host>`.
- Redirect URLs: list exact entries, such as `https://<preview-web-host>/auth/callback` and `http://localhost:3000/auth/callback` for local work. Do not use `*` or `**` wildcards, and do not add a production host. A placeholder such as `<preview-web-host>` must be replaced with the real host before saving. Never save placeholder text.
- The native app signs in with email and password and verifies pasted reset links directly. It registers no custom URL scheme, so it needs no redirect entry. If one is added later, register its exact URL.
- Keep anonymous sign-ins off. The inbox rejects anonymous users anyway.
- The web client uses `NEXT_PUBLIC_SUPABASE_URL` and the publishable key. The native client uses the same project URL and publishable key. Neither client ever holds a secret or service-role key.

## Test users

Create two confirmed users from a trusted machine with the preview's secret key. Supabase sends no email for an admin-created user with `email_confirm: true`:

```js
// Run by the coordinator only. Read the key and passwords from the environment; never print them.
const admin = createClient(previewUrl, process.env.PREVIEW_SECRET_KEY, {
  auth: { persistSession: false },
});
await admin.auth.admin.createUser({
  email: process.env.HARBOR_INBOX_USER_A_EMAIL,
  password: process.env.HARBOR_INBOX_USER_A_PASSWORD,
  email_confirm: true,
});
// Repeat for user B.
```

Use addresses on a domain you control or a reserved test domain. Generate long random passwords and keep them in the shell environment or a password manager, not in files, commits, logs or screenshots.

## Verification script

`scripts/concierge-inbox-verify-preview.mjs` checks the hosted RPC boundary with two existing users. It is not run in this slice.

```sh
HARBOR_INBOX_PREVIEW_REF=<ref> HARBOR_INBOX_PREVIEW_CONFIRM=<ref> \
HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY=<publishable key> \
HARBOR_INBOX_USER_A_EMAIL=… HARBOR_INBOX_USER_A_PASSWORD=… \
HARBOR_INBOX_USER_B_EMAIL=… HARBOR_INBOX_USER_B_PASSWORD=… \
node scripts/concierge-inbox-verify-preview.mjs
```

It refuses a missing or unconfirmed ref, a known production ref, a URL other than `https://<ref>.supabase.co`, a secret or service-role key, a key belonging to another project, and identical users. A supplied expired token must decode to a past numeric `exp`, the exact preview Auth issuer (`https://<ref>.supabase.co/auth/v1`) and `role: authenticated` before any call. This preflight does not verify its signature. The hosted response must be HTTP 401 with `PGRST303` and an expiration-specific message/details; `PGRST301` invalid signature is a failure, never expiry evidence.

It prints PASS, FAIL or GAP per check, never tokens, passwords, emails or bodies. Exit codes: `2` configuration/not-run, `1` any failed check, `3` incomplete evidence (one or more GAPs), `0` only all checks passed with no GAP. The outbound integration GAP is unconditional, so this client alone cannot complete verification with exit 0. The optional expired token remains optional; omitting it adds another GAP, not a pass.

Checks: the anon key alone is rejected on every function; malformed, re-signed and forged-`sub` JWTs are rejected; an expired token produces genuine expiration failure (only when `HARBOR_INBOX_EXPIRED_ACCESS_TOKEN` is supplied, otherwise GAP); a signed-out session's unexpired token returns `PT401`; extra top-level RPC body keys return `PGRST202` on all four functions; eight parallel first writes of one intent produce one receipt, time and snapshot; an uppercase retry replays; an altered replay conflicts without overwriting; eight parallel mixed writes keep one snapshot, with the rest `PT409`; a distinct intent with identical content gets a new receipt; reads by ID, by submission and in the list return `no-store` results; B cannot read, find or list A's receipt, and foreign and missing errors are identical; B reusing A's submission ID stays isolated; every invalid fixture returns its published error; and direct table and private-schema requests return 406 or 404.

Each run writes synthetic rows: 3 in A's inbox and 1 in B's. They stay until the preview is reset or the users are deleted.

## Retention, drafts and sign-out

- Drafts live only on the originating device or browser. The server never sees one before an explicit send. Removing a local draft does not touch sent receipts.
- A sent request is a read-only snapshot. This version has no edit or delete API. Rows are removed when the owning auth user is deleted (`on delete cascade`) or when the coordinator resets the preview. Preview data is synthetic and disposable. A production retention period is a later release decision.
- Sign-out ends the session in `auth.sessions`, after which the inbox rejects that session's tokens. Clients must also clear cached receipts and hide frozen attempts belonging to the signed-out account.
- The backend sends no notifications and does no forwarding.

## Verification coverage

- PGlite runs with one connection. The separate socket-only PostgreSQL 16.16 test exercises six real concurrent scenarios and removes its temporary cluster and socket. See [verification](verification.md) for the commands.
- The local `auth` schema stands in for the Supabase Auth functions and tables. The hosted preview check exercises real Auth and PostgREST.
- Supabase enforces session inactivity and time-boxed sessions on refresh. The inbox also checks `exp`, `not_after` and session presence on every call.

## Hosted founder preview evidence

On December 1, 2026, the isolated HTTPS project accepted two synthetic email/password accounts and blocked public signup. The two inbox migrations were applied. A separate owner-only workspace table supports the existing account workspace in the preview.

The hosted check passed 14 scenarios, including 42 invalid payloads, parallel identical and conflicting submissions, durable receipt readback and two-account isolation. The preview denied a previously authorized JWT after that test session expired server-side. The older-page endpoint returned the remaining owned items in order and rejected a malformed cursor. All verified receipt and list responses used `no-store`.

The database had four synthetic receipts across two owners after the first replay, with RLS enabled and zero custom inbox triggers, delivery tables, or job and network extensions. The run did not use a JWT whose signature was valid after its own `exp` claim elapsed.
