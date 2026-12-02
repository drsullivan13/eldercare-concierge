import { execFileSync } from "node:child_process";

const nonDeploymentFiles = new Set([
  "README.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "GLOSSARY.md",
  "docs/ci-audit/jobs.csv",
  "docs/ci-audit/runs.csv",
  "docs/ci-audit/steps.csv",
  ".github/workflows/ci.yml",
  ".github/actions/install-dependencies/action.yml",
]);
const docsMarkdown =
  /^docs\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const regularChange =
  /^:(?:000000 100644|100644 000000|100644 100644) [0-9a-f]+ [0-9a-f]+ [ADM]$/;

const git = (...args) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });

function canSkipBuild() {
  // Vercel supplies the last successful deployment for this project and branch.
  const baseline = process.env.VERCEL_GIT_PREVIOUS_SHA;
  if (!baseline || !/^[0-9a-f]{40}$/i.test(baseline)) return false;
  if (
    git("rev-parse", "--verify", `${baseline}^{commit}`).trim() !==
    baseline.toLowerCase()
  )
    return false;
  git("merge-base", "--is-ancestor", baseline, "HEAD");

  const diff = git(
    "diff",
    "--raw",
    "-z",
    "--no-relative",
    "--no-renames",
    "--no-ext-diff",
    "--ignore-submodules=none",
    baseline,
    "HEAD",
    "--",
  );
  if (!diff.endsWith("\0")) return false;

  // Raw records include both modes. Disabling renames gives each path its own
  // record, so a move across the allowlist cannot hide the runtime path.
  const fields = diff.slice(0, -1).split("\0");
  return (
    fields.length % 2 === 0 &&
    fields.every((field, index) =>
      index % 2 === 0
        ? regularChange.test(field)
        : nonDeploymentFiles.has(field) || docsMarkdown.test(field),
    )
  );
}

// Vercel's Ignored Build Step uses 0 to skip and 1 to build.
try {
  if (
    process.env.VERCEL_GIT_COMMIT_REF === "preview/concierge-inbox" &&
    (process.env.NEXT_PUBLIC_SUPABASE_URL !==
      "https://dssnegltthemvksmdyyy.supabase.co" ||
      process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS !== "true" ||
      !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim())
  ) {
    console.log(
      "Skipping preview: isolated account configuration is not ready.",
    );
    process.exitCode = 0;
  } else {
    process.exitCode = canSkipBuild() ? 0 : 1;
  }
} catch {
  process.exitCode = 1;
}
