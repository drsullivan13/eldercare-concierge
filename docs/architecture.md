# Architecture

Harbor is a Next.js application with a family workspace and a separate private research collector. Every `/api` route is served by the Harbor backend (`HARBOR_BACKEND_URL`) through one proxy, `src/app/api/[...path]/route.ts`, which forwards the signed-in family's Supabase session as a bearer token. The workspace is saved per user by the backend, or in the browser for the explicit local demo. The public app does not read unreviewed collection results.

```mermaid
flowchart LR
  Inputs[Reviewed source inputs] --> Rebuild[Offline Python rebuilds]
  Rebuild --> Snapshots[Application JSON snapshots]
  Snapshots --> Search[Search and evidence modules]
  Search --> Routes[Harbor backend API via the /api proxy]
  Routes --> Dashboard[Care search and provider details]
  Dashboard <--> Workspace[Account or browser-demo plan]
  CMS[Official CMS sources] --> Worker[Private scheduled collector]
  Worker --> Queue[Snapshots and review candidates]
  Queue -. editorial review .-> Inputs
```

## Family workflow

`src/app/dashboard/page.tsx` renders the browser-local demo for `/dashboard?demo=1` and redirects other visits there while accounts are disabled. With accounts enabled, it requires a signed-in user before rendering the account workspace. `Dashboard` waits for the workspace to initialize, then coordinates navigation and actions shared by the views.

The modules under `src/components/dashboard/` own search, overview, shortlist, plan and dialogs. Search request state lives in `use-care-search`; it separates form edits from submitted filters and cancels superseded requests. `use-saved-providers` resolves the shortlist's IDs to current catalog records. The workspace remains the source of truth for saved IDs and notes when that lookup is loading or fails.

`use-workspace` validates every change before storing it. The demo path writes to browser storage. The account path loads and saves through `/api/workspace`, which the backend answers for the signed-in user only. The site treats the returned revision as opaque and sends it back unchanged as `expectedRevision`. Demo data is never imported into an account silently. A failed write in either path does not claim a save succeeded. The browser loads the Supabase SDK when a cloud account action requests a client.

Provider cards show the information needed to choose which options to investigate. Details expose source-linked offerings, costs, availability, consumer reviews, Facebook findings and applicable CMS evidence. Location research and home-health panels share a request hook that checks the returned provider ID, cancels superseded requests and supports retry. The provider detail disclosure preserves the complete list of source-reported services. Material care warnings remain visible on cards.

### Today and Your requests

In production the home page is Today (`src/components/concierge/home.tsx`). A family picks a category, says what they need, sets timing (as soon as possible, this week, or a day with optional hours and a weekly repeat) and either picks one of Harbor's researched providers from `/api/curated-providers` or leaves the choice to Harbor. Send posts to the backend's `/api/requests` with a client-generated `submission_id`, so a retried send replays the original request instead of creating a second one. A signed-out family's draft waits in this browser while they sign up or log in; returning to `/?send=1` sends it once. `/requests` lists the family's requests and `/requests/[id]` shows details, timing, provider choice, appointments, family-visible notes and activity. `src/lib/concierge/requests.ts` owns the contract types, validation and calls.

### Account outreach requests

The backend's `/api/outreach-requests` endpoint creates a request for a published North Jersey home-care office and returns a receipt. The caller supplies a stable request UUID. Retrying with the same brief and office returns the original receipt. Changing either under the same UUID returns a conflict.

Families can read their own requests and events. The initial event records when Harbor accepted the request. A real agency confirmation comes through the consultation workflow. Existing demo and workspace history retain their original provenance.

## Staff workspace

`src/app/admin/(desk)/layout.tsx` gates `/admin`, `/admin/requests/[id]` and `/admin/team` on the server: it sends the session bearer token to the backend's `/api/staff/me`, where staff role authorization lives. Signed-out or expired sessions go to login, non-staff users go home, and unavailable or invalid responses show a retry screen rather than the workspace. Only `admin` and `operator` roles enter. The route group does not change public URLs. `/admin/join` stays outside the staff gate so a signed-in invitee can accept an invite before becoming staff; signed-out invitees return through login with the full join query preserved. The backend validates invite tokens and the signed-in email. All staff can read Team; only administrators can invite people or change another member's role and active state.

`src/components/admin/` shares one queue/detail shell between `/admin` and `/admin/requests/[id]`. The URL carries the view, search, category and assignee filters, preserving queue context when opening a request or returning to the inbox. `src/lib/admin/api.ts` sends reads and mutations through same-origin `/api/staff/*` routes and the existing backend proxy. Status, assignment and appointment changes send the relevant revision; a `409` conflict reloads current data and warns staff instead of silently overwriting another edit. Failed optimistic status or assignment changes roll back.

Internal notes stay with Harbor staff; family messages are explicitly marked `family` and appear on the family's request. Provider outreach records the channel, outcome and optional note, and can mark the request as waiting on the provider; opening a contact link is not proof of contact. Appointment scheduling uses `America/New_York`, rejects daylight-saving gaps and asks which occurrence is intended when a time repeats.

## Search and evidence

| Module                         | Responsibility and test surface                                                                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/search.ts`            | Validates ZIP, radius, care category and sorting; returns actual catalog matches. Search tests verify geography, missing values and category constraints.                    |
| `src/lib/location-research.ts` | Builds one provider's research response and compact search summary. Tests verify exact source provenance and exclusions.                                                     |
| `src/lib/experience-score.ts`  | Computes the experience score from eligible aggregates, freshness and source families. Its policy and tests are separate from UI layout.                                     |
| `src/lib/inspections.ts`       | Returns bounded inspection and penalty history for an allowlisted nursing-home CCN.                                                                                          |
| `src/lib/home-health.ts`       | Keeps agency clinical measures and patient surveys separate, including periods, units and suppression.                                                                       |
| `src/lib/facebook-research.ts` | Supplies the curated qualitative projection and deduplicates eligible original threads into separate family-experience evidence. It does not feed numeric score calculation. |
| `src/lib/research-coverage.ts` | Produces a complete catalog checklist with missing-score reasons and a spreadsheet-safe CSV export.                                                                          |
| `src/lib/workspace.ts`         | Validates the complete plan and its limits; callers do not bypass that validation.                                                                                           |

The backend's catalog routes run its port of these modules; the site's copies still render server pages. The published registry indexes stable provider IDs once for search and coverage lookups. The scorer evaluates freshness against the requested date, defaulting to the current UTC date.

`location-research` exposes the same optional `familyExperience` object in detail and compact research. It counts only editorially released exact-provider resident-family findings with recognized original thread links. Missing coverage stays unsearched, distinct from a covered zero. Search uses this qualitative count only to break equal non-null numeric experience scores within the selected care category. Unrated, unequal-score, distance and CMS ordering remain unchanged. Cards and detail disclose the selected scope and lack of prevalence or positivity inference. See [the experience policy](experience-score.md#family-experience-evidence-and-tie-only-ordering).

## Research collection and publication

The scripts under `scripts/prepare-*.py` rebuild snapshots offline from retained inputs. Provider address corrections are explicit records with original values and source provenance. A rebuild fails when a correction no longer matches its expected original record.

`src/lib/research-pipeline/import.ts` validates external CSV batches and prepares private staging results. Its larger implementation stays together because the validation rules form one cohesive import contract; splitting it into generic parsing wrappers would make that contract harder to follow.

The scheduled collector and its database pipeline were retired. Its source adapters live in [harbor-backend](https://github.com/drsullivan13/harbor-backend). Yelp remains disabled; no cleanup change enables a paid source.

Collection does not publish evidence. Review the exact care unit, source, date and meaning before updating application inputs. `prepare-research-registry.py` generates an initial seed with conflict-preserving inserts, not an ongoing sync of catalog edits or coverage.

## Verification

Unit and actual local PostgreSQL tests cover domain behavior and database rules. Playwright covers desktop/mobile flows against the built app, including failed requests, wrong-location evidence, storage failures and export. Knip checks unused exports and dependencies, including standalone tools and the separately deployed Deno entrypoint. See [CONTRIBUTING](../CONTRIBUTING.md) for commands and [verification](verification.md) for observed results.

## Assistant connections

The backend serves MCP, OAuth metadata, token and revocation. Consent stays on this site: `/api/mcp-auth/authorize` and `/mcp-consent` keep the browser-bound transaction cookie and same-origin decision check, then record the family's decision at the backend's `/oauth/authorizations` with the family's bearer token. `HARBOR_MCP_ORIGIN` is this site; `HARBOR_MCP_ISSUER` and `HARBOR_MCP_RESOURCE` are the backend's issuer and `/mcp` resource.
