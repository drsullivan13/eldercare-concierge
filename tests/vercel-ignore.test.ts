import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";

const scriptPath = "scripts/ci/vercel-ignore.mjs";
const config = JSON.parse(
  readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
) as { ignoreCommand: string };
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const researchInput =
  "research/north-jersey/review-catalog-editorial/resident-interview-profiles.json";
type EnvironmentOverrides = Partial<
  Record<
    | "VERCEL_GIT_COMMIT_REF"
    | "NEXT_PUBLIC_SUPABASE_URL"
    | "NEXT_PUBLIC_ENABLE_ACCOUNTS"
    | "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    string | undefined
  >
>;

function write(root: string, path: string, contents: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "vercel-ignore-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "Fixture change");
    return git("rev-parse", "HEAD");
  };

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Vercel ignore test");
  git("config", "user.email", "test@example.invalid");
  git("config", "core.symlinks", "true");
  write(root, "README.md", "Original docs");
  write(root, "docs/old.md", "Old docs");
  write(root, "src/app/page.tsx", "Original app");
  write(root, researchInput, "[]");
  mkdirSync(join(root, dirname(scriptPath)), { recursive: true });
  copyFileSync(
    new URL("../scripts/ci/vercel-ignore.mjs", import.meta.url),
    join(root, scriptPath),
  );
  const baseline = commit();
  return {
    root,
    git,
    commit,
    baseline,
    write: (path: string, contents = "Changed") => write(root, path, contents),
  };
}

function expectDecision(
  root: string,
  baseline: string | undefined,
  expected: 0 | 1,
  target = "preview",
  overrides: EnvironmentOverrides = {},
) {
  const commandEnv: NodeJS.ProcessEnv = {
    ...env,
    VERCEL_ENV: target,
    VERCEL_GIT_COMMIT_REF: "main",
    ...overrides,
  };
  if (baseline === undefined) {
    delete commandEnv.VERCEL_GIT_PREVIOUS_SHA;
  } else {
    commandEnv.VERCEL_GIT_PREVIOUS_SHA = baseline;
  }
  const result = spawnSync("sh", ["-c", config.ignoreCommand], {
    cwd: root,
    env: commandEnv,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stderr);
  return result;
}

test("holds the concierge preview until isolated accounts are ready", (t) => {
  const repo = fixture(t);
  const ready = {
    VERCEL_GIT_COMMIT_REF: "preview/concierge-inbox",
    NEXT_PUBLIC_SUPABASE_URL: "https://dssnegltthemvksmdyyy.supabase.co",
    NEXT_PUBLIC_ENABLE_ACCOUNTS: "true",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-publishable-key",
  };
  repo.write("src/app/page.tsx");
  const runtime = repo.commit();
  for (const missing of [
    { NEXT_PUBLIC_SUPABASE_URL: undefined },
    { NEXT_PUBLIC_SUPABASE_URL: "https://production.example.invalid" },
    { NEXT_PUBLIC_ENABLE_ACCOUNTS: undefined },
    { NEXT_PUBLIC_ENABLE_ACCOUNTS: "false" },
    { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined },
    { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "   " },
  ]) {
    for (const baseline of [undefined, repo.baseline]) {
      const result = expectDecision(repo.root, baseline, 0, "preview", {
        ...ready,
        ...missing,
      });
      assert.equal(
        result.stdout,
        "Skipping preview: isolated account configuration is not ready.\n",
      );
      assert.equal(result.stderr, "");
    }
  }
  expectDecision(repo.root, repo.baseline, 1, "preview", ready);
  const noConfig = {
    NEXT_PUBLIC_SUPABASE_URL: undefined,
    NEXT_PUBLIC_ENABLE_ACCOUNTS: undefined,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
  };
  for (const branch of ["main", "preview/unrelated"]) {
    expectDecision(repo.root, repo.baseline, 1, "preview", {
      ...noConfig,
      VERCEL_GIT_COMMIT_REF: branch,
    });
  }
  repo.write("README.md");
  repo.commit();
  expectDecision(repo.root, runtime, 0, "preview", ready);
  for (const branch of ["main", "preview/unrelated"]) {
    expectDecision(repo.root, runtime, 0, "preview", {
      ...noConfig,
      VERCEL_GIT_COMMIT_REF: branch,
    });
  }
});

test("skips only allowlisted docs and GitHub checks in preview and production", (t) => {
  const repo = fixture(t);
  for (const path of [
    "README.md",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "GLOSSARY.md",
    "docs/nested/Notes.md",
    "docs/ci-audit/jobs.csv",
    "docs/ci-audit/runs.csv",
    "docs/ci-audit/steps.csv",
    ".github/workflows/ci.yml",
    ".github/actions/install-dependencies/action.yml",
  ]) {
    repo.write(path);
  }
  repo.git("rm", "docs/old.md");
  repo.commit();
  expectDecision(repo.root, repo.baseline, 0);
  expectDecision(repo.root, repo.baseline, 0, "production");
});

test("builds for a mixed diff or an earlier runtime commit followed by docs", (t) => {
  const repo = fixture(t);
  repo.write("src/app/page.tsx");
  repo.write("README.md");
  const runtime = repo.commit();
  expectDecision(repo.root, repo.baseline, 1);

  repo.write("docs/new.md");
  repo.commit();
  expectDecision(repo.root, repo.baseline, 1);
  expectDecision(repo.root, repo.baseline, 1, "production");
  expectDecision(repo.root, runtime, 0);
});

test("builds for files outside the exact allowlist", (t) => {
  const repo = fixture(t);
  let baseline = repo.baseline;
  for (const path of [
    "public/icon.svg",
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "vercel.json",
    "tsconfig.json",
    "supabase/schema.sql",
    "scripts/prepare-data.ts",
    "tests/new.test.ts",
    researchInput,
    "research/README.md",
    "docs/asset.json",
    "docs/ci-audit/other.csv",
    ".github/workflows/deploy.yml",
    "extra/README.md",
    "unknown.txt",
  ]) {
    repo.write(path);
    const head = repo.commit();
    expectDecision(repo.root, baseline, 1);
    baseline = head;
  }
});

test("builds for a missing, malformed, unavailable, or non-ancestor baseline", (t) => {
  const repo = fixture(t);
  repo.git("checkout", "-qb", "other");
  repo.write("docs/other.md");
  const other = repo.commit();
  repo.git("checkout", "-q", "main");
  const hexRef = "f".repeat(40);
  repo.git("branch", hexRef, repo.baseline);
  repo.write("README.md");
  const head = repo.commit();
  for (const baseline of [
    undefined,
    "",
    "HEAD^",
    repo.baseline.slice(0, 12),
    "0".repeat(40),
    hexRef,
    repo.git("rev-parse", "HEAD:README.md"),
    other,
    head,
  ]) {
    expectDecision(repo.root, baseline, 1);
  }
  expectDecision(repo.root, repo.baseline, 0);
});

test("builds when a shallow checkout cannot prove the baseline", (t) => {
  const repo = fixture(t);
  repo.write("README.md");
  repo.commit();
  const origin = pathToFileURL(repo.root).href;
  for (const depth of [1, 2] as const) {
    const clone = mkdtempSync(join(tmpdir(), "vercel-ignore-shallow-"));
    t.after(() => rmSync(clone, { recursive: true, force: true }));
    repo.git("clone", "-q", `--depth=${depth}`, origin, clone);
    expectDecision(clone, repo.baseline, depth === 1 ? 1 : 0);
  }
});

test("builds for moves across the allowlist in both directions", (t) => {
  const repo = fixture(t);
  repo.git("config", "diff.renames", "true");
  repo.git("mv", "src/app/page.tsx", "docs/page.md");
  const movedToDocs = repo.commit();
  expectDecision(repo.root, repo.baseline, 1);
  repo.git("mv", "docs/page.md", "src/app/page.tsx");
  const movedToApp = repo.commit();
  expectDecision(repo.root, movedToDocs, 1);

  repo.git("mv", "docs", "renamed-docs");
  repo.git("mv", "renamed-docs", "DOCS");
  repo.commit();
  expectDecision(repo.root, movedToApp, 1);
});

test("builds for symlinks, unusual paths, and mode changes under docs", (t) => {
  const repo = fixture(t);
  symlinkSync("../README.md", join(repo.root, "docs/link.md"));
  const link = repo.commit();
  expectDecision(repo.root, repo.baseline, 1);

  rmSync(join(repo.root, "docs/old.md"));
  symlinkSync("../README.md", join(repo.root, "docs/old.md"));
  const typeChange = repo.commit();
  expectDecision(repo.root, link, 1);

  repo.write("docs/unusual\nname.md");
  const unusual = repo.commit();
  expectDecision(repo.root, typeChange, 1);

  repo.git("update-index", "--chmod=+x", "README.md");
  repo.git("commit", "-qm", "Change executable bit");
  expectDecision(repo.root, unusual, 1);
});

test("builds when Git diff or the command script fails", (t) => {
  const repo = fixture(t);
  repo.write("README.md");
  repo.commit();
  repo.git("config", "diff.orderFile", "missing-order-file");
  expectDecision(repo.root, repo.baseline, 1);
  rmSync(join(repo.root, scriptPath));
  expectDecision(repo.root, repo.baseline, 1);
});
