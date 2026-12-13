# Harbor

**This repository is retired.** Harbor's website and Desk now live in [`drsullivan13/harbor`, under `apps/web`](https://github.com/drsullivan13/harbor/tree/main/apps/web). Open new issues and pull requests in the monorepo. The notes below describe this historical checkout.

The website for Harbor, an elder-care concierge in North Jersey. Families tell Harbor what they need on **Today**, follow it under **Your requests**, and manage their **Account**. Harbor staff work requests in **Harbor Desk** at `/admin`.

Every `/api` request goes to the Harbor backend ([harbor-backend](https://github.com/drsullivan13/harbor-backend)) through one proxy, `src/app/api/[...path]/route.ts`. The API, workers, catalog, notifications and production migrations live there. This repository holds no Supabase functions, workers or production SQL.

For a code walkthrough, start with [the architecture map](docs/architecture.md), [CONTRIBUTING](CONTRIBUTING.md) and [the domain terms](GLOSSARY.md).

## Run locally

Use Node 24 and Bun. Accounts are part of every build. For local development, use the synthetic auth and API server. Start it in one terminal:

```bash
bun install
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 HARBOR_ADMIN_E2E=1 bun tests/fixtures/admin-server.ts
```

In a second terminal, load the loopback settings from [`.env.example`](.env.example) and start the site:

```bash
set -a
source .env.example
set +a
bun run dev
```

Open `http://127.0.0.1:3000`. The fixture provides a synthetic staff session via `/__admin/session` on port 43129. It does not accept real passwords. The [browser runbook](tests/fixtures/admin-instructions.md) covers signed-in Desk and family flows. Stop both servers before running that suite, which manages its own fixtures.

For a production-mode local check, stop the dev server and run these commands in the same terminal with the fixture settings loaded:

```bash
bun run build
bun run start
```

Stop the server before rebuilding its `.next` directory.

## Account configuration

Next.js requires `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for development, type generation and builds. Set `HARBOR_BACKEND_URL` for the API proxy. Rebuild when either public value changes because Next.js embeds them in the browser bundle.

For deployment, set the dedicated Harbor project's URL and publishable key and the Harbor backend URL in the target environment. Never use a secret or service-role key. Configure the Supabase Site URL and allow `/auth/callback` on the exact deployed HTTPS origin. Keep email confirmation enabled.

## Checks

```bash
bun run lint
bunx knip
bunx next typegen && bunx tsc --noEmit
bun run test
bun run build
```

Install the browser once with `bunx playwright install chromium`. `node scripts/check-accessibility.mjs` runs axe against the public pages of a running server and writes a report under `artifacts/`.

## Structure

- `src/app/`: Today (`/`), `/requests`, `/account`, the auth pages, `/methodology`, Harbor Desk (`/admin`), the assistant consent routes and the `/api` proxy.
- `src/components/concierge/`: the family screens. `src/components/admin/`: Harbor Desk.
- `src/lib/`: the backend proxy origin, Supabase clients, request and Desk API helpers, and the MCP consent flow.
- `tests/`: unit, security-boundary and browser-flow tests.

The research catalog and its offline pipeline were removed from this repository on 2026-12-10. The last `main` commit that contains `research/`, `src/data/` and the research workspace is `7ec6fd4`.
