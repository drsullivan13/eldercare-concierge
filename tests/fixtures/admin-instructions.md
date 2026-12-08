# Admin route E2E

Start Next from this checkout (the tests start the loopback fixture themselves):

```sh
NEXT_PUBLIC_ENABLE_ACCOUNTS=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43129 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=admin-e2e-public-dummy HARBOR_BACKEND_URL=http://127.0.0.1:43129 bun run dev --hostname 127.0.0.1 --port 43128
```

Then run, with that server available:

```sh
HARBOR_ADMIN_E2E=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:43128 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" bun run test:e2e tests/e2e/admin.spec.ts --project=desktop-1440 --workers=1 --output=test-results/admin-acceptance --reporter=list
```

The spec covers 1440, 1000 and 390 widths itself. Do not also start the fixture manually for this run. For manual UI exploration only, use `HARBOR_ADMIN_E2E=1 bun tests/fixtures/admin-server.ts`.

Cookie strategy: fixture `GET /__admin/session` returns a synthetic Supabase session and SSR cookie (`sb-127-auth-token`, `base64-` + base64url JSON). The test adds that cookie on the Next origin before navigation. The access token is signed with an ephemeral fixture RSA key; `/auth/v1/.well-known/jwks.json` supports proxy `getClaims()`, and `/auth/v1/user` supports server `getUser()`. No production credentials, real accounts, browser route interception, or source mocks are used. Requests pass through the real `/admin` server gate and `/api` proxy; the fixture records the bearer token and writes for assertions.

If the Next server described above is already running, only the fixture port must be free. Override with `HARBOR_ADMIN_FIXTURE_PORT` and `PLAYWRIGHT_BASE_URL` when necessary, and change the Next launch Supabase/backend URLs to the same fixture port. The spec refuses non-loopback origins and runs serially because fixture scenarios are shared.

The fixture follows the staff API contract, not extra fields inferred from the UI:

- Provider seeds are `StaffRequestDetail[]`, with no provider email. Every provider offers a blank-recipient `mailto:?subject=<subject>&body=<brief>` draft, including No Contact Office. Only unavailable phone and website actions are hidden.
- Queue reads honor `q`, `category`, `status`, and `assignee` (`me`, `none`, or a staff UUID).
- Request PATCH accepts `{ revision, status?, assigned_staff_user_id? }`.
- Appointment POST accepts `title`, `starts_at`, `ends_at`, `location`, `provider_id`, `provider_name`, and `status`, and rejects `revision`. Appointment PATCH uses `/api/staff/requests/:id/appointments/:appointmentId` and requires the appointment's `revision`, not the request's.
- `/__admin/control` can fail the next detail reads with `detailFailures` or trigger a concurrent write with `conflictNext`. For nested appointment edits, a conflict advances that appointment's revision and changes its title; for request edits, it advances the request revision and changes its status.

Regression assertions cover search focus after the 250ms URL commit and continued typing, category and assignee filtering through the API, saved status retention after a failed refresh, and appointment conflict recovery. Outreach outcomes retain “Left a message” in the select and use “Left message” in activity; appointment activity is attributed to Harbor, and the outreach toast is exactly “Outreach logged”.
