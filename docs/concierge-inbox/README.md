# Concierge inbox contract, version 1

The concierge inbox stores one reviewed request per send intent and returns a receipt. It is private to the account that sent it. Saving a request does not contact, message, book, quote or pay anyone, and nothing in the backend reacts to a new row. The only result is a readback receipt.

- Migration: [`supabase/migrations/20261202001500_concierge_inbox.sql`](../../supabase/migrations/20261202001500_concierge_inbox.sql)
- Shared fixtures: [`fixtures.v1.json`](fixtures.v1.json) (synthetic data, valid requests, invalid requests with exact errors, and replay scenarios)
- Database tests: [`tests/concierge-inbox-db.test.ts`](../../tests/concierge-inbox-db.test.ts)
- Hosted check: [`scripts/concierge-inbox-verify-preview.mjs`](../../scripts/concierge-inbox-verify-preview.mjs), described in [preview setup](preview-setup.md)
- Attempt decisions: [`attempt-protocol.v1.json`](attempt-protocol.v1.json), executable helper and independent client examples in [attempt protocol](attempt-protocol.md)
- Observed checks and remaining gaps: [verification](verification.md)

## Boundary

| Piece                   | Where                                                                                                                                       | Who can use it                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `harbor_inbox.requests` | Private schema, never exposed through the Data API                                                                                          | No API role has any table privilege. RLS is enabled with no policies.   |
| Private routines        | `harbor_inbox.submit`, `list`, `read`, `read_by_submission` are `SECURITY DEFINER` with `search_path = ''`. Validation helpers are invoker. | `authenticated` may execute the four entries. Helpers have no grants.   |
| RPC wrappers            | Exposed schema `harbor_inbox_api`: `SECURITY INVOKER`, `search_path = ''`                                                                   | `authenticated` only. `anon`, `service_role` and `PUBLIC` have nothing. |

There is no privileged routine in `public` or in the exposed schema. The owner always comes from the verified session. No call accepts an owner or user ID.

Every call first checks the session. It requires a JWT with `role = authenticated`, an unexpired numeric `exp`, `is_anonymous` false, and a `session_id` that is still present in `auth.sessions` for the same user and within `not_after`. The user must not be anonymous, banned or deleted. Each failure returns the same `PT401` error. Signing out removes the session, so an access token that has not yet expired stops working right away.

## HTTP calls

Base: `https://<preview-ref>.supabase.co/rest/v1/rpc/<function>`. Every call is a `POST` with:

```http
apikey: <publishable key>
Authorization: Bearer <user access token>
Content-Profile: harbor_inbox_api
Content-Type: application/json
Accept: application/json
```

Successful responses carry `Cache-Control: no-store`. Clients must not cache them elsewhere, and web pages must not server-render them for guests. Use `POST` even for reads: Data API `GET` would put IDs in the query string.

| Function                     | Body                                          | 200 response                                                                                     |
| ---------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `submit_request`             | `{"submission_id": "<uuid>", "request": {…}}` | Receipt plus `"replayed": false` for the first write, `true` for an identical retry              |
| `read_request`               | `{"receipt_id": "<uuid>"}`                    | Receipt                                                                                          |
| `read_request_by_submission` | `{"submission_id": "<uuid>"}`                 | Receipt, used to check an uncertain send                                                         |
| `list_requests`              | `{}`                                          | `{"items": [{receiptId, submissionId, contractVersion, receivedAt, title}], "hasMore": boolean}` |

A receipt is:

```json
{
  "receiptId": "4b0c…",
  "submissionId": "7d4f3c1e-2b8a-4f6d-9c3e-1a2b3c4d5e6f",
  "contractVersion": 1,
  "receivedAt": "2026-12-02T15:04:05.123Z",
  "request": { "…": "exactly the stored request" }
}
```

`submissionId` comes back lowercase. `receivedAt` is UTC with millisecond precision. The list is newest first: up to 100 items, ordered by `receivedAt` and then `receiptId`. When `hasMore` is true, call `list_requests_page` with the last item’s `receivedAt` as `before_received_at` and its `receiptId` as `before_receipt_id`. Both fields are required. The response has the same shape and returns the next older items for the signed-in account.

supabase-js: `supabase.schema("harbor_inbox_api").rpc("submit_request", { submission_id, request })`.
Swift: build a `URLRequest` with the headers above, `httpMethod = "POST"`, and a `JSONSerialization` or `JSONEncoder` body. See the encoding rules below.

### Errors

PostgREST returns `{"code", "message", "details", "hint"}`. Branch on `code` and `message`. `details` is a JSON Pointer into `request` for validation errors, and `hint` is a stable reason code.

| HTTP | `code`     | `message`                     | Meaning and client action                                                                                                        |
| ---- | ---------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 401  | `42501`    | permission denied …           | No user token (anon key only). Sign in.                                                                                          |
| 403  | `42501`    | permission denied …           | SQL-level insufficient privileges for an authenticated caller. Do not treat as a missing session.                                |
| 401  | `PGRST301` | JWT …                         | JWT cannot be decoded or is invalid, including invalid signatures. Not evidence of expiration.                                   |
| 401  | `PGRST302` | …                             | Bearer token missing when the anonymous role is disabled. Sign in.                                                               |
| 401  | `PGRST303` | JWT …                         | JWT claims validation or parsing failed. Expiration evidence additionally requires an expiration-specific message/details.       |
| 500  | `PGRST300` | …                             | Server JWT secret is missing. Configuration failure, not an authentication rejection.                                            |
| 401  | `PT401`    | `inbox.session_required`      | Session missing, signed out, expired, anonymous, banned or deleted. Sign in again; keep the frozen attempt for the same account. |
| 400  | `PT400`    | `inbox.invalid_submission_id` | Not a hyphenated RFC 9562 UUID (versions 1–8). Nil, braced and unhyphenated forms are rejected.                                  |
| 400  | `PT400`    | `inbox.invalid_receipt_id`    | Same rule for `receipt_id`.                                                                                                      |
| 413  | `PT413`    | `inbox.request_too_large`     | More than 32,768 bytes of serialized request. Checked before fields.                                                             |
| 422  | `PT422`    | `inbox.unsupported_version`   | `version` missing, stale, newer, or not the integer `1`. Do not send. Show the draft for review in a supported client.           |
| 422  | `PT422`    | `inbox.invalid_request`       | First failing field in `details`, reason in `hint` (below).                                                                      |
| 409  | `PT409`    | `inbox.submission_conflict`   | The submission ID already holds different content. Nothing was overwritten. Read it back by submission ID.                       |
| 404  | `PT404`    | `inbox.not_found`             | Missing or another account's: the two cases are identical.                                                                       |
| 503  | `PT503`    | `inbox.try_again`             | Not expected in normal use. Retry the same intent.                                                                               |
| 404  | PGRST202   | Could not find the function … | Unknown top-level body key or misspelled function.                                                                               |
| 406  | PGRST106   | …schema…                      | A profile other than `harbor_inbox_api` was requested.                                                                           |

Reasons: `expected_object`, `expected_array`, `expected_string`, `expected_integer`, `unknown_key`, `missing_key`, `unsupported_value`, `too_long` (code points), `too_many_bytes` (UTF-8), `empty`, `untrimmed`, `forbidden_character`, `not_nfc`, `too_few`, `too_many`, `out_of_range`, `invalid_date`, `invalid_time`, `invalid_time_zone`, `time_zone_required`, `end_not_after_start`, `not_canonical_order`, `days_or_frequency_required`, `frequency_days_mismatch`, `exception_day_not_shared`, `exception_matches_shared`, `request_task_required`, `invalid_provider_id`.

## Request, version 1

Every key is required. Absent values are explicit `null`. Unknown keys are rejected at every level. Swift's `JSONEncoder` omits `nil` by default, so encode optionals with `encodeNil` or build the object explicitly. Otherwise the server returns `missing_key` (see the `omitted-nullable-key` fixture).

| Field                | Type and limits                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`            | Integer `1`                                                                                                                                                                                                                                |
| `title`              | Single-line text, 1–120 code points, ≤ 360 bytes                                                                                                                                                                                           |
| `originalWords`      | The person's reviewed words, multi-line, 1–2,000 code points, ≤ 6,000 bytes                                                                                                                                                                |
| `what`               | Multi-line, 1–500 code points, ≤ 1,500 bytes                                                                                                                                                                                               |
| `where`              | 0–3 `{role, text}` in order `service`, `from`, `to`, each role at most once. `text` is single-line, ≤ 160 code points. Use the person's words, such as a town or "the new place"; do not add an exact household address they did not give. |
| `forWhom`            | `null`, `{"kind": "self"}`, or `{"kind": "other", "label": "Mom"}` (label ≤ 80)                                                                                                                                                            |
| `timing`             | Timing, below                                                                                                                                                                                                                              |
| `tasks`              | 1–12 ordered tasks; at least one has `origin: "request"`                                                                                                                                                                                   |
| `providerPreference` | `null` or `{"providerId": "<catalog slug>", "name": "<branch name>"}`. This is a preference, not a recipient or permission to contact anyone. No ratings, evidence or contact details.                                                     |

Task: `{"text", "origin", "group", "timing", "note"}`. `text` is single-line, ≤ 160. `origin` is `request` or `suggestion`; include a suggestion only after the person opts in. `group` is `null` or a heading of ≤ 40, such as `Moving day`. `timing` is `null` to inherit the request's timing, or a concrete override (any kind except `unspecified`). `note` is `null` or a short dependency note of ≤ 160, such as `After the move`.

Text must be NFC-normalized (JS `s.normalize("NFC")`; Swift `precomposedStringWithCanonicalMapping`) and trimmed. The only allowed control character is a newline, and only in multi-line fields; send `\n`, never `\r`. Bidi embedding, override and isolate characters, U+2028/2029, BOM and U+FFF9–FFFF are rejected.

Never put these in a request: hidden or private notes, transcripts, analytics, ratings or review counts, access codes, credentials, clinical records, or account identifiers. The closed schema rejects every key outside the list above.

### Timing

| `kind`        | Shape                                                                    | Use                                                               |
| ------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `unspecified` | `{"kind"}`                                                               | The person said nothing about timing                              |
| `flexible`    | `{"kind"}`                                                               | The person said any time is fine                                  |
| `window`      | `{"kind", "window", "timeZone"}`, where the window is `rough` or `exact` | `After lunch` with no date; `timeZone` may be `null` unless exact |
| `date`        | `{"kind", "date": "YYYY-MM-DD", "timeZone", "window"}`                   | A resolved local date in the service location's IANA zone         |
| `recurring`   | `{"kind", "timeZone", "frequency", "days", "window", "exceptions"}`      | Repeating help                                                    |

Window: `{"kind": "unspecified"}`, `{"kind": "flexible"}`, `{"kind": "rough", "period": "morning" | "midday" | "after_lunch" | "afternoon" | "evening" | "night"}`, or `{"kind": "exact", "start": "HH:MM", "end": "HH:MM" | null}`. A rough period has no clock time. Use exact times only when the person supplied or edited them. `end` must be later than `start`.

Recurring: `frequency` is `null` or `{"count", "per": "week" | "month"}` (1–7 per week, 1–31 per month). `days` lists unique days in Monday-first order (`mon`…`sun`). Do not invent days: "three days a week" has `days: []` until the person picks some. At least one of `frequency` or `days` is required. With both a weekly frequency and named days, the count must equal the number of days. `exceptions` lists day overrides in Monday-first order, each `{"day", "window"}`. The day must be one of `days`, and the window must differ from the shared window.

`timeZone` is an IANA area/location identifier registered in the server's installed `pg_timezone_names` catalog (`America/New_York`), including registered aliases (`Asia/Calcutta`), or `UTC`. The accepted area prefixes are Africa, America, Antarctica, Asia, Atlantic, Australia, Europe, Indian and Pacific. This is not a canonical-only rule. Abbreviations (`EST`), non-area aliases (`US/Eastern`), offsets and `posix/` or `right/` trees are rejected. The supplied identifier is stored without rewriting. Dates must exist on the calendar between 2020 and 2100; a date always requires a zone.

## Send protocol for both clients

1. Review shows the exact normalized `request` object and binds it to both the current review revision and original-words revision. When the person taps **Send to my Harbor inbox**, create a `submission_id` once (`crypto.randomUUID()` / `UUID()`). Persist the account-local frozen attempt with exact request/body JSON, revisions and ID before the network call. Draft metadata never enters the RPC body.
2. `POST submit_request`. Show **Saved to your Harbor inbox** only after a 200 and a valid receipt UUID, matching submission ID, contract version and exact frozen request. For a read by receipt ID or a previously known receipt, require that receipt ID to match too. Then clear the frozen attempt and keep the receipt. Any mismatch fails closed, retaining the attempt without claiming success.
3. If the outcome is unknown (timeout, offline, app killed, 5xx), keep the attempt frozen and offer **Check or retry**. First call `read_request_by_submission`; on 404, resend the same frozen bytes with the same ID. Never re-serialize from the edited draft. Retry on explicit user action only, never on reconnect or sign-in.
4. Editing a frozen draft starts a new intent only after the old one is resolved (a matching receipt read back, or a definite rejection confirmed not to have saved the attempt). A `PT409` requires reconciliation, not a new send. A differing stored receipt is conflict evidence, not a successful receipt for the attempted payload. Do not silently send the edit or clear the frozen attempt.
5. `PT422 inbox.unsupported_version` means the client serializer is stale or ahead. Do not send, and do not drop the draft.
6. On `PT401`, sign in again. Resume the frozen attempt only for the same account ID. On sign-out or account switch, hide that account's cached receipts and frozen attempts.

Uppercase and lowercase forms of one UUID name the same intent. Two different intents with identical content get two receipts. Owners are isolated: if account B reuses account A's submission ID, B gets its own receipt and A cannot tell.

## Official sources

Checked December 1, 2026:

- [Supabase custom schemas](https://supabase.com/docs/guides/api/using-custom-schemas): exposure and schema selection. Use this migration's narrow grants, not the guide's broad example grants.
- [Supabase sessions](https://supabase.com/docs/guides/auth/sessions): access-token expiry, session IDs, and refresh-time enforcement of inactivity/time-box settings.
- [PostgREST errors](https://docs.postgrest.org/en/stable/references/errors.html): `PTxyz` HTTP statuses; `42501` maps to 403 authenticated / 401 otherwise; `PGRST301` invalid JWT, `302` missing bearer with anon disabled, `303` failed claims, and `300` configuration error (500).
