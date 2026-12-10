# Architecture

Harbor's website is a Next.js application with two audiences: families (Today, Providers, Your requests, Account) and Harbor staff (Harbor Desk at `/admin`). Every `/api` route is served by the Harbor backend (`HARBOR_BACKEND_URL`) through one proxy, `src/app/api/[...path]/route.ts`, which forwards the signed-in user's Supabase session as a bearer token. The site keeps no catalog data or business logic of its own.

```mermaid
flowchart LR
  Family[Family pages] --> Proxy[/api proxy]
  Desk[Harbor Desk] --> Proxy
  Proxy --> Backend[Harbor backend API]
```

## Family pages

### Today and Your requests

The home page is Today (`src/components/concierge/home.tsx`). A family picks a category, says what they need, sets timing (as soon as possible, this week, or a day with optional hours and a weekly repeat) and either picks one of Harbor's researched providers from `/api/curated-providers` or leaves the choice to Harbor. Send posts to the backend's `/api/requests` with a client-generated `submission_id`, so a retried send replays the original request instead of creating a second one. A signed-out family's draft waits in this browser while they sign up or log in; returning to `/?send=1` sends it once. `/requests` lists the family's requests and `/requests/[id]` shows details, timing, provider choice, appointments, family-visible notes and activity. `src/lib/concierge/requests.ts` owns the contract types, validation and calls.

### Providers

`/providers` (`src/components/concierge/directory.tsx`) lists in-home care offices from the backend's `/api/search` and `/api/providers`, and loads a provider's ratings and review links from `/api/research`. `directory-evidence.ts` declares only the response fields the page reads. The cleaning list is still hard-coded there.

## Harbor Desk

`src/app/admin/(desk)/layout.tsx` gates `/admin`, `/admin/requests/[id]` and `/admin/team` on the server: it sends the session bearer token to the backend's `/api/staff/me`, where staff role authorization lives. Signed-out or expired sessions go to login, non-staff users go home, and unavailable or invalid responses show a retry screen rather than the Desk. Only `admin` and `operator` roles enter. The route group does not change public URLs. `/admin/join` stays outside the staff gate so a signed-in invitee can accept an invite before becoming staff; signed-out invitees return through login with the full join query preserved. The backend validates invite tokens and the signed-in email. All staff can read Team; only administrators can invite people or change another member's role and active state.

`src/components/admin/` shares one queue/detail shell between `/admin` and `/admin/requests/[id]`. The URL carries the view, search, category and assignee filters, preserving queue context when opening a request or returning to the inbox. `src/lib/admin/api.ts` sends reads and mutations through same-origin `/api/staff/*` routes and the existing backend proxy. Status, assignment and appointment changes send the relevant revision; a `409` conflict reloads current data and warns staff instead of silently overwriting another edit. Failed optimistic status or assignment changes roll back.

Internal notes stay with Harbor staff; family messages are explicitly marked `family` and appear on the family's request. Provider outreach records the channel, outcome and optional note, and can mark the request as waiting on the provider; opening a contact link is not proof of contact. Appointment scheduling uses `America/New_York`, rejects daylight-saving gaps and asks which occurrence is intended when a time repeats.

## Verification

Unit and local PostgreSQL tests cover request, Desk, auth, OAuth and database rules. Playwright covers Harbor Desk and the production concierge build. Knip checks unused files, exports and dependencies. See [CONTRIBUTING](../CONTRIBUTING.md) for commands.

## Assistant connections

The backend serves MCP, OAuth metadata, token and revocation. Consent stays on this site: `/api/mcp-auth/authorize` and `/mcp-consent` keep the browser-bound transaction cookie and same-origin decision check, then record the family's decision at the backend's `/oauth/authorizations` with the family's bearer token. `HARBOR_MCP_ORIGIN` is this site; `HARBOR_MCP_ISSUER` and `HARBOR_MCP_RESOURCE` are the backend's issuer and `/mcp` resource.
