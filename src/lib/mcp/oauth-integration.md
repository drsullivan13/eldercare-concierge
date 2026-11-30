# Harbor MCP OAuth

Harbor issues its own short-lived MCP bearer tickets. Supabase continues to issue the website session. Users sign in through `/login` only if necessary, then choose individual permissions on Harbor. There is no refresh grant or dynamic registration. When a ticket expires, reconnect.

## Enablement

1. Set `NEXT_PUBLIC_ENABLE_ACCOUNTS=true`, `NEXT_PUBLIC_SUPABASE_URL` to the HTTPS origin of the website's Supabase project, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to that project's `sb_publishable_` key or legacy `anon` JWT. Never put a project admin credential in a public variable. MCP OAuth does not need a Supabase secret or service-role key.
2. Set `HARBOR_MCP_ORIGIN=https://eldercare-concierge-one.vercel.app` in production, with no trailing slash. Set `HARBOR_MCP_OAUTH_KEY` to a dedicated, cryptographically random 32-byte key encoded as canonical standard Base64 or unpadded Base64url. Rotating it invalidates outstanding envelopes and tickets. Set `HARBOR_MCP_BROKER_KEY` to a separate random 32-byte key encoded as canonical unpadded Base64url. Generate each value separately (for example, with Node's `randomBytes(32).toString("base64url")`). Keep both values server-only.
3. Apply `supabase/migrations/20261129000100_harbor_mcp_oauth.sql`, then `supabase/migrations/20261129000200_harbor_mcp_storage.sql`, to the same Supabase project. Leave `harbor_mcp_oauth` out of PostgREST's exposed schemas. As a database administrator over a private connection, provision the singleton digest with the parameterized statement below. Bind `$1` to the lowercase SHA-256 hex digest of the **UTF-8 encoded broker key string**, not of the decoded key bytes. Compute it server-side, for example with Node's `createHash("sha256").update(key, "utf8").digest("hex")`. Do not log or commit either key or the provisioning digest. On broker key rotation, update the digest and the server environment together; broker calls fail while they differ.
4. Register `harbor-claude` with `https://claude.ai/api/mcp/auth_callback`. To enable `harbor-chatgpt`, set `HARBOR_MCP_CHATGPT_REDIRECT_URI` to the exact HTTPS callback supplied by that connector's configuration. Both clients use token endpoint authentication method `none`, PKCE S256, and the exact resource `<origin>/api/mcp` in both OAuth requests. Using a connector requires support for static client configuration.

```sql
insert into harbor_mcp_oauth.broker_key (singleton, digest)
values (true, decode($1, 'hex'))
on conflict (singleton) do update set digest = excluded.digest;
```

The `start`, `pending`, `live_grant`, and `revoke_grant` operations and the connection verification RPC use the broker, over the pinned Supabase origin with the publishable credential and the server-only broker header. Consent decisions use the verified user's credential, and account operations run under that user's RLS. The token endpoint redeems authorization codes as `anon` without the broker header. User verification and account operations never carry that header either.

Discovery routes are `/.well-known/oauth-authorization-server/api/mcp-auth` and `/.well-known/oauth-protected-resource/api/mcp`. The authorization and token endpoints are `/api/mcp-auth/authorize` and `/api/mcp-auth/token`. `/mcp-consent` is the existing login's same-origin return target, carrying only a cookie-bound transaction reference. The existing login sanitizer intentionally rejects API paths as return targets.

Authorization codes expire after 60 seconds and are stored only as SHA-256 digests. An encrypted grant lives at most ten minutes and never outlives the snapshotted access token or the underlying session's deadline at issue. Deleting the backing Supabase session or grant invalidates the ticket at its next use. The raw access token is not part of the ticket, callback, or MCP `AuthInfo`. Harbor uses it only on the pinned Supabase project for Auth verification and user-scoped database operations under RLS. No refresh credential enters the grant.

The MCP transport uses `resolveHarborAuth` to validate Harbor tickets and `scopedWebsiteAccount` to authorize individual account tool calls. Public discovery and the separate consultation/first-week credentials remain independent.

## Send and read back a first-week inquiry

- `harbor_send_first_week_inquiry` requires `harbor:first-week:inquire`. It is permission to send one explicitly approved inquiry to one exact office for an exact saved draft, not to start the week, open the search to other offices, or arrange or book care.
- `harbor_get_first_week_inquiry` requires `harbor:first-week:read`. Use it to read the saved inquiry and its status. Read permission does not authorize sending, and inquiry permission does not grant read access. Reconnect and select the missing permission if the existing grant lacks it.

OAuth consent is not approval to send. Review the saved draft and its current revision. Show the exact receiving office, the fixed subject `Harbor care availability inquiry`, and the exact plain-text body. Disclose that Harbor shares the account's verified email with that office for replies. Get explicit approval for this one send, including as a one-time exception if the draft prohibits outreach. Do not ask again if that exact action was already approved. Use the original `request_id` and identical arguments for any exact retry. If the outcome is uncertain, check the inquiry using the original `case_id` and `request_id` instead of sending a new one. A receipt does not mean an office replied or any care was booked.

If the inquiry cannot be sent, stop and explain what is missing. Do not fall back to starting the week, choosing a different office, or using a consultation, outreach tool, or another channel to send the inquiry.

The website uses the authenticated `first-week-agent/first-week-inquiry` Edge route and the family-only `get_first_week_inquiry` RPC. Both backend interfaces must be available. Edge can omit the message and receipt; the family RPC returns the stored message. Do not expose the delivery carrier ID or the account reply address in an MCP result.

Request only the permissions the connector needs. Requesting all 17 advertised scopes at once requires a database migration that raises the OAuth transaction limit from 16 to 17.

## Stop a first-week search

`harbor_stop_first_week_search` requires the signed account permission `harbor:first-week:stop-search`. A connector with an older grant must reconnect and authorize this scope. The family must also explicitly direct Harbor to stop looking for that saved week without cancelling booked visits. Use the exact `case_id` and `revision` reviewed with `harbor_get_first_weeks`, send `confirmed: true`, and keep the same `request_id` and identical arguments for an exact retry.

The account tool calls the owner-scoped `first_week` RPC with operation `stop_search`. Deploy the RPC and OAuth scope migrations before enabling the tool. It stops queued inquiries; a message already being sent may still arrive. The receipt and signed readback's `search_stopped_at` do not establish that any visit was booked or cancelled. Read the week if the outcome is uncertain. Do not use either the signed `harbor_withdraw_first_week` or the case-grant `withdraw` as a fallback. Whole-week withdrawal requests cancellation of booked visits and requires separate authorization.

## Revocation

Apply `20261130033600_harbor_mcp_revocation.sql` before serving the revocation endpoint. It uses the existing broker configuration.
The authorization server metadata advertises `POST /api/mcp-auth/revoke` over HTTPS.
Send `token` in an `application/x-www-form-urlencoded` body, optionally with `client_id` and `token_type_hint`.
If `client_id` is omitted, Harbor uses the client bound to the sealed ticket. A supplied client ID must match.
Harbor issues only access tickets, so the hint does not change which tokens it checks.
An invalid or already revoked ticket returns an empty `200`; a `503` means the client must not assume revocation succeeded and can retry.

Revocation affects only the ticket's backing OAuth grant. It prevents subsequent MCP authorization but does not cancel work already authorized or erase care cases, outreach, or connection receipts.

## Connection history

Apply `20261130003905_mcp_connection_history.sql` after the broker migrations.
A family can ask its assistant to check its Harbor connection.
The client calls `harbor_check_connection` with an empty object for the original
receipt. Harbor verifies the grant and records the registered client ID and
server time for that account.

To diagnose a missing signed account tool, pass its exact name as `account_action`
(1–128 ASCII letters, digits, `.`, `_`, or `-`). After successful verification,
the receipt adds `account_action: { name, status, recovery? }`. `unknown` means
the name does not match a signed action with a dedicated account permission and
has no recovery advice. `denied` means Harbor offers the action but the grant
lacks its permission; reconnect and reauthorize with the required permission.
`granted` means Harbor offers the action and the grant has its permission. If a
supported action is missing locally, refresh the client's tools list or reconnect.
The check does not run the action, change a case, disclose scope strings, or
verify that the client has installed or discovered the tool.

A signed-in app reads `harbor_mcp_connection_history()` using its account JWT.
Opening the provider app does not create a receipt. History remains available
after a grant expires and does not certify that the provider still has the connector installed.
