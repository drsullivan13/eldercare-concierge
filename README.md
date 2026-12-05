# Harbor

An elder-care research and coordination proof of concept for North Jersey and Greater Boston. Families can search by ZIP and radius, inspect public evidence, compare resources, save a shortlist, and build a transition plan.

**Status:** Harbor has two workspace modes. A build with accounts enabled requires sign-in and saves each family's shortlist, notes and tasks to their own Supabase workspace. The explicitly labeled local demo at `/dashboard?demo=1` needs no sign-in and keeps its plan in the current browser. Accounts are off by default, so local runs open the demo. Export is available in both modes. Source is published to GitHub and a protected Vercel preview is available. No hosted result for email delivery, the confirmation callback, session refresh or two-user isolation has been recorded yet. The dated hosted checks in [the verification record](docs/verification.md) predate the account flow.

![Harbor care workspace](docs/screenshots/dashboard.png)

## North Jersey research

Enter **07960** for Morristown or **07083** for Union in the care workspace. The six-county catalog covers Union, Morris, Essex, Bergen, Hudson and Passaic. Each record represents a licensed unit, campus or service office. For home care, use the office address for location and the separately sourced service area for coverage.

The app shows dated published prices, clinical evidence and consumer ratings on the provider detail page. For an exact location, Harbor labels an estimate from one source family with at least 30 reported reviews. Two independent source families can qualify with at least five each. When the published averages or recent review accounts materially disagree, families can inspect the underlying ratings and accounts directly. The market coverage export includes the source family and next research action for each provider. Run the following command to compare current coverage with Massachusetts.

```sh
python3 -B scripts/regions/workflow-evidence.py comparison
```

The [regional workflow](docs/region-workflow.md) covers refreshing source data, reproducing a release, checking both markets and onboarding another geography. The [Facebook handoff](research/north-jersey/facebook/reconciliation/followup-agent-prompt.md) identifies the seven remaining original assignments.

## What is built

- Public landing page. With accounts enabled, it leads to signup and sign-in, with the local demo one link away. With accounts off, it opens the local demo directly.
- A family dashboard with a 90-day planning outline, saved options and next steps.
- The Massachusetts baseline includes ZIP/radius search across 521 resource records: 280 nursing homes, 224 assisted-living residences, 10 home-service organizations and 7 continuing-care campuses.
- List and map views, care-category filters, name/town search and nursing-home-only CMS rating order.
- Source links, source dates, published staffing metrics, actual CMS inspection findings and penalty events, explicit unknowns and provider follow-up questions.
- Massachusetts CMS home-health clinical-quality ratings and patient surveys for seven certified agencies across six organizations, with response counts, response rates, five experience measures and separate clinical measures.
- The Massachusetts baseline includes location details for 86 providers, published prices with billing periods at 35, and dated observations of public opening and waitlist claims.
- As of November 12, 2026, 21 of 521 Massachusetts locations and 56 of 974 North Jersey locations qualify for a numeric experience score under version 2. Provider details show source ratings and review counts even when Harbor withholds its own score.
- Research filters, category-specific score sorting, and a property overview with rooms, pricing, amenities and attributed resident or family accounts. Facebook and unrated filters plus a downloadable 521-location checklist make research gaps visible.
- Three-option comparison, research notes, task creation/completion/deletion and Markdown plan export.
- A configured Supabase database where each signed-in user can access only their own `user_workspaces` row. Account UI is off unless the build enables it; no service-role key is used by the app.
- Research collection moved to harbor-backend's catalog refresh script; the 521-record registry and source coverage ship with the backend catalog. Yelp collection stays paused under the free-sources-only plan.
- A strict CSV importer for Facebook research batches, plus 31 curated findings across 10 locations in the Reviews tab. Promotion, recommendations, tours and resident/family accounts are labeled separately; 32 unresolved or unsuitable observations remain withheld. Facebook findings never change scores.

Published offerings and consumer reviews are a research snapshot. Current vacancies and personalized prices still require confirmation. Individual caregivers have not been vetted, reference checks have not been completed, and no automated social-review feeds are connected. The consumer experience index summarizes eligible published ratings; clinical and regulatory evidence remains separate. See [location research coverage](docs/location-research.md) and [the score policy](docs/experience-score.md).

The scheduled research collector was retired; its source adapters live in [harbor-backend](https://github.com/drsullivan13/harbor-backend). Read [the Facebook publication audit](docs/facebook-publication.md) for the current editorial selection and [the pilot import review](docs/facebook-pilot-review.md) for the original private batch, and [data access](docs/data-access.md) for the requirements and inquiry draft for licensed review analysis.

For a code walkthrough and development checks, start with [CONTRIBUTING](CONTRIBUTING.md), [the architecture map](docs/architecture.md), and [the documentation index](docs/README.md).

## Run locally

Requires Node 24 and Bun. All dependencies are locked in `bun.lock`.

```bash
bun install
bun run dev
```

Open `http://localhost:3000`, then choose **Open your care workspace**. Or open `http://localhost:3000/dashboard?demo=1` directly. Set `HARBOR_BACKEND_URL` to the Harbor backend (`https://harbor-booking-api.fly.dev`, or a local backend such as `http://localhost:8080`); every `/api` request goes there. No secrets are needed for provider research and the demo plan. Demo storage uses `harbor.demo.workspace.v1`; clearing browser storage removes it. Real-account state is never written to that storage key, and a demo plan is never imported into an account silently.

For a production-mode local check:

```bash
bun run build
bun run start
```

Do not run a fresh build while serving the previous `.next` build from the same directory. Stop the server, build, then start it again.

## Enable accounts

`NEXT_PUBLIC_ENABLE_ACCOUNTS` defaults to false. In this mode, signup/login links are hidden and account URLs, including `/dashboard`, redirect into the local demo. Accounts turn on only in a build that sets the flag to `true` and also has `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. That build sends `/dashboard` visitors to sign in and keeps the demo at `/dashboard?demo=1`. Keep the flag off while testing care search locally. A dedicated Supabase project is already provisioned for this repository; the steps below also describe setup for a fresh copy.

1. Select a **new, dedicated Supabase project**. Inspect its schema before applying SQL. Do not apply this app's schema to an unrelated project.
2. Review and run `supabase/schema.sql` once. It creates `user_workspaces`, enables RLS, and grants authenticated users access only to their own row. Policies are deliberately not blindly reapplied.
3. Copy `.env.example` to `.env.local` and set the project's URL and publishable key. The publishable key is designed for client use. Never substitute a secret/service-role key.
4. Configure the Supabase Site URL and allowed callback URL for the exact app origin, including `http://localhost:3000/auth/callback` for development and the deployed HTTPS callback for production.
5. Keep email confirmation enabled. Configure a production email sender before opening signup beyond Supabase's default email restrictions.
6. Add the same two public values and `NEXT_PUBLIC_ENABLE_ACCOUNTS=true` to the intended Vercel environment, then rebuild. `NEXT_PUBLIC_` values are compiled into client bundles, so a change takes effect only after a rebuild.
7. Run the live-account checklist in `docs/verification.md` against that build with controlled test accounts. Enabling the build does not show that email delivery, the confirmation callback, session refresh, sign-out or two-user isolation work. Record each result only after observing it. Static code review and a local demo do not prove a hosted auth setup works.
8. If a check fails, set `NEXT_PUBLIC_ENABLE_ACCOUNTS=false` and rebuild. Account URLs then return to the local demo.

The app fails closed when account infrastructure is unavailable. Signup is disabled with a clear explanation; `/api/workspace` returns 503. Anonymous calls return 401 once configured. Personal responses are `private, no-store`; writes validate browser origin, payload size and every accepted field. Owner identity comes from `auth.getUser()`, not a submitted user ID or editable metadata.

## Data and ordering

The Massachusetts catalog starts with a **November 11, 2026 research snapshot**, with eight provider-confirmed address corrections dated November 12. Original state records and map coordinates are retained. CMS nursing-home processing date is October 1; its release date is October 28. Massachusetts directory records and the June 25 certified-residence spreadsheet are separate evidence. Home-health records and agency websites have their own dates.

Massachusetts facility coverage extends to locations within 55 straight-line miles of central Boston. Search origins are Massachusetts ZIPs inside that pilot region, and the selectable radius is 1–50 miles. A search near the boundary is clipped by the catalog's coverage; no result is not proof that no care exists.

Distances use published Census/GeoNames ZIP points, not an exact home location or driving time. Home-service distances refer to offices, not confirmed service availability. One agency without a reliable coordinate remains in the catalog but is excluded from radius and map results. Two continuing-care campuses use explicitly labeled published Census ZIP-area estimates, not borrowed nursing-unit coordinates. Categories keep each record’s primary service; four agencies with documented private-care services also appear under Help at home. Campus and licensed-unit records are separate resources, not a count of unique parent organizations.

Default order is distance. Nursing-home searches can sort by published CMS overall rating, with missing ratings last and distance/name/ID as tie-breakers. Assisted living and home services never receive CMS nursing-home stars. Counts, zero values and missing values stay distinct.

Within a selected care category, families can also sort by the consumer experience index. At least ten eligible reported reviews are required. Missing scores sort after rated records without becoming zeroes. Source-family deduplication, freshness checks and exclusions are described in the score policy.

Read [`docs/data-sources.md`](docs/data-sources.md) for provenance, licenses, field meanings and known gaps. GeoNames postal data is used under CC BY 4.0; Census coordinates are US government data. Maps credit OpenStreetMap contributors.

```bash
python scripts/prepare-data.py
python scripts/prepare-inspections.py
python scripts/prepare-home-health.py
python scripts/prepare-location-research.py
```

This rebuilds the catalog from retained, reviewed input snapshots. It does not refresh upstream sources or change their dates. Review source changes and matching before replacing those inputs. Do not change a retrieval date without retrieving the underlying source.

## Checks

```bash
bun run lint
bun run test
bun run build
bun run test:e2e
```

For E2E tests, start the production server first, or use `PLAYWRIGHT_START_SERVER=1 bun run test:e2e`. Install the browser once with `bunx playwright install chromium`. Desktop and mobile cases use the actual provider API and data.

`node scripts/check-accessibility.mjs` checks public and demo screens with axe against a running server and writes a local report under `artifacts/`.
`node scripts/check-location-research.mjs` checks the four research sections on desktop and mobile, verifies the close control after scrolling, and captures review/price screenshots.

## Structure

- `src/lib/search.ts`: geographic validation, filtering and deterministic order.
- `src/data/`: sourced catalog, retained input records and ZIP provenance.
- `src/components/`: dashboard, provider evidence, map and auth screens.
- `src/hooks/use-workspace.ts`: separate local-demo and cloud persistence paths.
- `src/app/api/workspace/`: authenticated workspace reads/writes.
- `supabase/schema.sql`: database setup and owner policies, applied to the dedicated Harbor project.
- `supabase/migrations/`: only the concierge inbox preview migrations (see [preview setup](docs/concierge-inbox/preview-setup.md)).

The API, workers, booking robot, catalog refresh and every production database migration live in [harbor-backend](https://github.com/drsullivan13/harbor-backend). This repository holds no Supabase functions, workers or production SQL.

- `scripts/import-research.ts`: dry-run validation and optional private staging of research-kit CSVs.
- `tests/`: data, security-boundary and browser-flow tests.

## Current boundaries

This is a personal research workspace. Participating home-care offices support [consultation booking](docs/consultation-booking.md). Multi-person workspace invitations, payments and clinical record uploads are outside this pilot. A full-document workspace save is last-write-wins across devices; the UI serializes saves within a session. Multi-user collaboration needs revisions and conflict handling before it is enabled.

The product does not diagnose care needs, confirm suitability or promise that a provider is safe. See [`docs/quality-roadmap.md`](docs/quality-roadmap.md) for the next evidence and workflow milestones.
