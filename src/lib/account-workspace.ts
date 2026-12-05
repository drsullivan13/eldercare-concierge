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

// The backend owns the revision format; the site only returns it unchanged as expectedRevision.
function isWorkspaceRevision(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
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
