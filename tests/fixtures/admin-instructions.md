# Website browser smoke

Run from the web repository root. The nine cases use one desktop project (1440 × 1000) and one worker. Desk and Agents each start and stop the same loopback fixture; do not start it separately during the run.

## Eight synthetic Desk, Agents and concierge cases

Build with the synthetic auth and API settings below. Never set a real backend, auth URL, or account when running them.

```sh
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43129
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=admin-e2e-public-dummy
export HARBOR_BACKEND_URL=http://127.0.0.1:43129

# On macOS, use the existing browser rather than downloading one:
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

bun run build
HARBOR_ADMIN_E2E=1 HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL=1 PLAYWRIGHT_START_SERVER=1 \
  bun run test:e2e tests/e2e/admin.spec.ts tests/e2e/admin-agents.spec.ts tests/e2e/concierge-production.spec.ts
```

If Next is already serving this build on another loopback port, omit `PLAYWRIGHT_START_SERVER` and set `PLAYWRIGHT_BASE_URL` to that origin. If you override `HARBOR_ADMIN_FIXTURE_PORT`, rebuild with the matching Supabase URL and use the matching backend URL. The family cases check Sign in from Today and new requests, and intercept auth and request traffic for the send flow; the credential guard uses fresh JavaScript-disabled contexts for click and Enter.

The Desk fixture issues a cookie with a locally signed Supabase session. The real Desk gate and API proxy check the session and forward its bearer to the fixture. The fixture records calls for auth, note visibility, appointment wall time and revision assertions. Agents serve the final Claude callback locally and use synthetic grants; these cases do not exercise token exchange or a live MCP service.

For manual Desk UI exploration only, run `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 HARBOR_ADMIN_E2E=1 bun tests/fixtures/admin-server.ts` separately and use `GET /__admin/session` to obtain the test cookie. `POST /__admin/reset` clears data and request logs. `POST /__admin/control` supports `role` (`admin`/`operator`), `meStatus` (staff lookup status), and `conflictNext` (simulate a competing edit). Update the fixture's `PLAYWRIGHT_BASE_URL` if the app is not on port 3000.

## One read-only public score probe

Run this separately: the synthetic fixture does not serve the public catalog. To use the same local build, stop any existing app server and start it against the read-only Harbor catalog backend for this run only:

```sh
HARBOR_BACKEND_URL=https://harbor-booking-api.fly.dev PLAYWRIGHT_START_SERVER=1 \
  bun run test:e2e tests/e2e/score-confidentiality.spec.ts
```

Alternatively, set `PLAYWRIGHT_BASE_URL` to the catalog website under test and omit `PLAYWRIGHT_START_SERVER`. Only run the score spec with this profile. The GitHub Actions **Check Harbor** workflow runs both profiles only when dispatched with **browser** enabled.
