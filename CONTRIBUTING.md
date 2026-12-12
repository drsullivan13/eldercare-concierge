# Working on Harbor

Start with [the architecture map](docs/architecture.md) and [domain terms](GLOSSARY.md). The [documentation index](docs/README.md) links to the rest.

## Local workflow

Use Node 24, Bun and the committed `bun.lock`.

```sh
bun install
bun run dev
```

Set `HARBOR_BACKEND_URL` to a Harbor backend. Accounts are off by default; to work on sign-in or requests, follow "Enable accounts" in the README.

Install Bun for local hooks, then run `bunx --no-install lefthook install` from the checkout after `bun install`. On commit, Harbor formats staged files with Prettier and runs Oxlint on staged JavaScript and TypeScript. Oxlint prints agent-format diagnostics and treats warnings as failures. The hook uses the locked project tools and preserves unstaged edits.

On push, Harbor checks formatting, Oxlint and types on changed source. The hook uses Bun 1.4.4 through `bunx` and may download it on first use. It reads the commits being pushed. If your working files differ, it checks an isolated copy. For new branches it compares against the common ancestor with `origin/HEAD` when available.

For a focused React review, run `bunx react-doctor@0.9.23 src/components/brand.tsx --no-score` with the component path you want to inspect.

Before publishing a code change:

```sh
bun run lint
bunx knip
bun run test
bun run build
```

For the opt-in desktop browser smoke, follow the [browser runbook](tests/fixtures/admin-instructions.md).

Stop any server using `.next` before rebuilding it. Playwright uses system Chromium when available; otherwise install its browser with `bunx --no-install playwright install chromium`. Use Node 24 for these local checks.

Run focused tests while changing a module, then the complete relevant checks at integration. Tests should exercise behavior through a module's interface: request drafts and sends, Desk mutations, auth redirects and actual user actions. Avoid tests that merely repeat implementation details.

## Vercel deployments

Vercel builds production from `main`. Push to a `preview/<name>` branch when a hosted preview is needed. Use local checks on ordinary feature branches. After a deployment starts, inspect the Vercel result attached to the commit. Running `vercel deploy` or `vercel --prod` alongside the Git deployment starts a second build. Reserve CLI deployments for an intentional recovery or a separately requested release.

## Code organization

- Keep business rules in the backend. The site renders, validates input at the form, and calls `/api`.
- Prefer a small interface that owns a complete job. Do not extract a wrapper solely to shorten a file or introduce a generic framework for one caller.
- Export only declarations used outside their file. Knip checks routes, browser tests and standalone scripts.
- Use existing CSS rules and component styles deliberately; avoid stacking contradictory overrides to fix one screen size.
- Keep provider evidence meaning intact: what the site shows about a provider comes from the backend unchanged. Missing evidence stays missing.

## Engineering skills

The full released Matt Pocock plugin is installed in the current Codex environment: `mattpocock-skills@mattpocock`, version 1.3.2, with 27 engineering and productivity skills. Its experimental and miscellaneous source folders are not part of the released plugin.

To install it in another Codex environment:

```sh
codex plugin marketplace add mattpocock/skills
codex plugin add mattpocock-skills@mattpocock
```

Use `codebase-design` for module design and `code-review` for separate standards and requirement checks. The current cleanup uses commit `c45b6d1` as its review baseline and the user's cleanup request as its scope. Installation does not create issue labels or change the repository's issue workflow. See the [upstream instructions](https://github.com/mattpocock/skills) for optional tracker setup.
