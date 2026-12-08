# Admin route E2E

Run all commands from `/Users/dansullivan/workspace/harbor-web-wt/admin-crm`. Use only the synthetic settings below, never a production backend or account. The spec starts and stops its loopback fixture; do not start a second fixture during the suite.

For integration against a production build, stop any Next process using this checkout's `.next` directory, then build with the same public settings used at runtime:

```sh
NEXT_PUBLIC_ENABLE_ACCOUNTS=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43129 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=admin-e2e-public-dummy HARBOR_BACKEND_URL=http://127.0.0.1:43129 bun run build
```

Start the built app in another terminal:

```sh
NEXT_PUBLIC_ENABLE_ACCOUNTS=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43129 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=admin-e2e-public-dummy HARBOR_BACKEND_URL=http://127.0.0.1:43129 bun run start --hostname 127.0.0.1 --port 43128
```

For development instead of a build:

```sh
NEXT_PUBLIC_ENABLE_ACCOUNTS=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:43129 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=admin-e2e-public-dummy HARBOR_BACKEND_URL=http://127.0.0.1:43129 bun run dev --hostname 127.0.0.1 --port 43128
```

Then run, with that server available:

```sh
HARBOR_ADMIN_E2E=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:43128 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" bun run test:e2e tests/e2e/admin.spec.ts --project=desktop-1440 --workers=1 --output=test-results/admin-acceptance --reporter=list
```

The spec covers 1440, 1000 and 390 widths itself, including the 1440×900 composer regression. It checks centered appointment/outreach dialogs at all widths and the desktop invite dialog. Use the existing Chromium executable or omit `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if Playwright's browser is already available. No dependencies or browser downloads are needed for a preconfigured machine. Port 3100 is not used.

For manual UI exploration only, use `HARBOR_ADMIN_E2E=1 bun tests/fixtures/admin-server.ts`.

Cookie strategy: fixture `GET /__admin/session` returns a synthetic Supabase session and SSR cookie (`sb-127-auth-token`, `base64-` + base64url JSON). The test adds that cookie on the Next origin before navigation. The access token is signed with an ephemeral fixture RSA key; `/auth/v1/.well-known/jwks.json` supports proxy `getClaims()`, and `/auth/v1/user` supports server `getUser()`. No production credentials, real accounts, browser route interception, or source mocks are used. Requests pass through the real `/admin` server gate and `/api` proxy; the fixture records whether the bearer token was valid and the mutation bodies for assertions.

If the Next server described above is already running, only the fixture port must be free. Override with `HARBOR_ADMIN_FIXTURE_PORT` and `PLAYWRIGHT_BASE_URL` when necessary, and change the Next launch Supabase/backend URLs to the same fixture port. The spec refuses non-loopback origins and runs serially because fixture scenarios are shared.

The fixture follows `harbor-backend/packages/contracts/src/staff.ts` and `requests.ts`, not the UI's normalized models:

- Queue responses contain `details_excerpt`, never full `details` or detail-only fields. Details include `submission_id`, `request_hash`, `user_id`, `assigned_staff_user_id`, `closed_at`, counts and timestamps. Family contact fields are explicitly nullable, not omitted; only details include `family.other_requests`.
- Notes have flat `request_id`, `author_user_id`, and nullable `display_name`, not `author`. Events include `request_id`, `actor_user_id`, `display_name`, and `internal`. The initial submitted event carries internal contact metadata but remains family-visible.
- Providers contain every curated-provider field plus `chosen`, with no provider email. Every provider offers a blank-recipient `mailto:?subject=<subject>&body=<brief>` draft, including No Contact Office. Only unavailable phone and website actions are hidden.
- Queue reads honor `q`, `category`, `status`, and `assignee` (`me`, `none`, or a staff UUID).
- Request PATCH accepts `{ revision, status?, assigned_staff_user_id? }`.
- Note, outreach, request PATCH, appointment POST and appointment PATCH all return the full `StaffRequestView`. Appointment POST accepts `title`, `starts_at`, optional `ends_at`, `location`, `provider_id`, `provider_name`, and `status`, and rejects `revision`. Omitted status defaults to `proposed`. Appointment PATCH uses `/api/staff/requests/:id/appointments/:appointmentId`, accepts partial changes and requires the appointment's positive `revision`, not the request's. Appointments include `request_id`, `created_by`, `created_at`, and `updated_at`. Notes and appointment mutations do not advance the request revision; request PATCH and outreach status changes do.
- `GET /api/staff/members` lists active members without `active`. Only admins may use `?include_inactive=1`, which includes `active` on every member. Role/access PATCH and invite creation require admin access. Self-demotion and self-removal return 400.
- Invitations return exactly `invite_url`, `expires_at`, and `emailed`. Accepting posts `{ token }` and returns `StaffMe`, without requiring prior staff authorization. Invalid/expired tokens return 400; wrong-email and removed-member attempts return 403 with the backend's message. Existing member roles/access are not overwritten by an old invite.
- `/__admin/control` can fail the next detail reads with `detailFailures` or trigger a concurrent write with `conflictNext`. For nested appointment edits, a conflict advances that appointment's revision and changes its title; for request edits, it advances the request revision and changes its status.

Scenario controls are JSON POSTs to `/__admin/control`, or `/__admin/reset` to reset data, recorded requests and invite tokens first. Defaults are restored by reset:

| Control                           | Default                                          | Purpose                                                                 |
| --------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `role`                            | `operator`                                       | Set Avery's staff role to `admin` for management tests.                 |
| `active`                          | `true`                                           | Mark Avery removed; old invites must not restore access.                |
| `meStatus`                        | `200`                                            | Fail the server staff gate; successful acceptance clears this override. |
| `inviteStatus`, `inviteError`     | `200`, `Staff invitations are not configured.`   | Return a server invite failure without creating a link.                 |
| `inviteEmailed`                   | `false`                                          | Exercise copy-link fallback or emailed confirmation.                    |
| `acceptStatus`, `acceptError`     | `200`, `Sign in with the invited email address.` | Force an invitation acceptance error.                                   |
| `queueFailures`, `detailFailures` | `0`                                              | Fail the next N reads with 503.                                         |
| `conflictNext`, `delayMs`         | `false`, `0`                                     | Simulate a concurrent edit or delayed request.                          |
| `truncatedTitle`                  | `false`                                          | On reset, seed a title cut mid-word from its full details.              |

Stable synthetic acceptance tokens: `synthetic-valid-invite`, `synthetic-expired-invite`, `synthetic-wrong-email-invite`; unrecognized tokens are invalid. Created invite links also work. All tokens and signing keys are synthetic and local to the fixture.

Existing assertions for focus retention, filtering, retries, optimistic changes, visibility, contact drafts and appointment conflicts remain. Added assertions cover exact wire shapes, team role/remove/restore and invite link copying, operator restrictions, self-protection, invite failures/retry, signed-out join query preservation, acceptance and server rejection messages, internal tags, title recovery, normal-flow composer separation, compact provider actions, queue hierarchy and dialog centering. Browser integration must be run by the coordinator after the concurrent app edits are built.
