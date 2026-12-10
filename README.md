# Harbor

The website for Harbor, an elder-care concierge in North Jersey. Families tell Harbor what they need on **Today**, follow it under **Your requests**, browse Harbor's **Providers**, and manage their **Account**. Harbor staff work requests in **Harbor Desk** at `/admin`.

Every `/api` request goes to the Harbor backend ([harbor-backend](https://github.com/drsullivan13/harbor-backend)) through one proxy, `src/app/api/[...path]/route.ts`. The API, workers, catalog, notifications and production migrations live there. This repository holds no Supabase functions, workers or production SQL.

For a code walkthrough, start with [the architecture map](docs/architecture.md), [CONTRIBUTING](CONTRIBUTING.md) and [the domain terms](GLOSSARY.md).

## Run locally

Requires Node 24 and Bun. All dependencies are locked in `bun.lock`.

```bash
bun install
bun run dev
```

Open `http://localhost:3000`. Set `HARBOR_BACKEND_URL` to the Harbor backend (`https://harbor-booking-api.fly.dev`, or a local backend such as `http://localhost:8080`).

For a production-mode local check:

```bash
bun run build
bun run start
```

Do not run a fresh build while serving the previous `.next` build from the same directory. Stop the server, build, then start it again.

## Enable accounts

`NEXT_PUBLIC_ENABLE_ACCOUNTS` defaults to false. In this mode sign-in links are hidden and account pages redirect home. Accounts turn on only in a build that sets the flag to `true` and also has `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.

1. Copy `.env.example` to `.env.local` and set the dedicated Harbor Supabase project's URL and publishable key. The publishable key is designed for client use. Never substitute a secret or service-role key.
2. Configure the Supabase Site URL and allowed callback URL for the exact app origin, including `http://localhost:3000/auth/callback` for development and the deployed HTTPS callback for production.
3. Keep email confirmation enabled.
4. Add the same two public values and `NEXT_PUBLIC_ENABLE_ACCOUNTS=true` to the intended Vercel environment, then rebuild. `NEXT_PUBLIC_` values are compiled into client bundles, so a change takes effect only after a rebuild.

The app fails closed when account infrastructure is unavailable: sign-in is disabled with a clear explanation.

## Checks

```bash
bun run lint
bunx knip
bunx next typegen && bunx tsc --noEmit
bun run test
bun run build
PLAYWRIGHT_START_SERVER=1 bun run test:e2e
```

Install the browser once with `bunx playwright install chromium`. `node scripts/check-accessibility.mjs` runs axe against the public pages of a running server and writes a report under `artifacts/`.

## Structure

- `src/app/`: Today (`/`), `/providers`, `/requests`, `/account`, the auth pages, `/methodology`, Harbor Desk (`/admin`), the assistant consent routes and the `/api` proxy.
- `src/components/concierge/`: the family screens. `src/components/admin/`: Harbor Desk.
- `src/lib/`: the backend proxy origin, Supabase clients, request and Desk API helpers, and the MCP consent flow.
- `supabase/schema.sql`: reference schema for the local row-security tests.
- `tests/`: unit, security-boundary and browser-flow tests.

The research catalog and its offline pipeline were removed from this repository on 2026-12-10. The last `main` commit that contains `research/`, `src/data/` and the research workspace is `7ec6fd4`.
