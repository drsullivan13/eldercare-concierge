import { postgresInstantMicros } from "./postgres-instant";
import { validateWorkspace, type Workspace } from "./workspace";

export type AccountSnapshot = {
  owner: string;
  revision: string | null;
  workspace: Workspace | null;
};

export function isWorkspaceOwner(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function isWorkspaceRevision(value: unknown): value is string {
  return postgresInstantMicros(value) !== null;
}

export function nextWorkspaceRevision(
  previous: string | null,
  now = Date.now(),
): string {
  const prior = previous === null ? null : postgresInstantMicros(previous);
  if (previous !== null && prior === null) throw new Error("Invalid revision.");
  const clock = BigInt(now) * BigInt(1000);
  const next = prior !== null && prior >= clock ? prior + BigInt(1) : clock;
  const timestamp = new Date(Number(next / BigInt(1000))).toISOString();
  return (
    timestamp.slice(0, 19) +
    "." +
    (next % BigInt(1000000)).toString().padStart(6, "0") +
    "Z"
  );
}

export function parseAccountSnapshot(value: unknown): AccountSnapshot {
  if (
    typeof value !== "object" ||
    value === null ||
    !("owner" in value) ||
    !isWorkspaceOwner(value.owner) ||
    !("revision" in value) ||
    !(value.revision === null || isWorkspaceRevision(value.revision)) ||
    !("workspace" in value)
  )
    throw new Error("Invalid workspace response.");
  if (value.revision === null && value.workspace === null)
    return { owner: value.owner, revision: null, workspace: null };
  const checked = validateWorkspace(value.workspace);
  if (value.revision === null || !checked.ok)
    throw new Error("Invalid workspace response.");
  return {
    owner: value.owner,
    revision: value.revision,
    workspace: checked.workspace,
  };
}
