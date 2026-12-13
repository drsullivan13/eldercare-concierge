"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { toast } from "@ui-sdk/react/toast";
import {
  inviteStaffMember,
  listStaffMembers,
  updateStaffMember,
  type StaffInvite,
  type StaffMe,
  type StaffMember,
} from "@/lib/admin/api";
import { AdminSelect, Avatar } from "./common";
import { useAdmin } from "./shell";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { card, cn, field, groupLabel, outline, primary } from "./ui/kit";

const roles = [
  { value: "operator", label: "Operator" },
  { value: "admin", label: "Administrator" },
];
function errorMessage(issue: unknown) {
  return issue instanceof Error
    ? issue.message
    : "Couldn’t complete that. Please try again.";
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<StaffMe["role"]>("operator");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState<StaffInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const saving = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    if (!name.trim() || !email.trim()) {
      setError("Enter an email and display name.");
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      setInvite(
        await inviteStaffMember({
          email: email.trim(),
          display_name: name.trim(),
          role,
        }),
      );
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      dismissible={!pending}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-4 p-5 text-[13px] sm:p-6">
        <DialogHeader className="gap-1.5 text-left">
          <DialogTitle className="font-semibold">
            {invite ? "Invite ready" : "Invite a teammate"}
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            {invite
              ? "Only the invited email address can accept this invite."
              : "Give a teammate access to Harbor Desk."}
          </DialogDescription>
        </DialogHeader>
        {invite ? (
          <>
            <div className="grid min-w-0 justify-items-start gap-3">
              <p className="wrap-anywhere">
                {invite.emailed
                  ? `We emailed the invite to ${email.trim()}.`
                  : `Copy this link and send it to ${email.trim()}. It expires ${new Date(invite.expires_at).toLocaleString()}.`}
              </p>
              <label className="grid w-full min-w-0 gap-1.5">
                <span className={groupLabel}>Invite link</span>
                <Input
                  className={cn(field, "min-h-11 sm:min-h-8")}
                  readOnly
                  value={invite.invite_url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <Button
                className={cn(outline, "min-h-11 sm:min-h-0")}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invite.invite_url);
                    setCopied(true);
                    setError("");
                  } catch {
                    setError(
                      "Couldn’t copy the link. Select it above and copy it manually.",
                    );
                  }
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </Button>
              <span role="status" className="text-muted-foreground empty:-mt-3">
                {copied ? "Invite link copied." : ""}
              </span>
              {error && (
                <p className="wrap-anywhere text-destructive" role="alert">
                  {error}
                </p>
              )}
            </div>
            <DialogFooter className="flex-row flex-wrap justify-end border-t border-border pt-4">
              <DialogClose className={cn(primary, "min-h-11 sm:min-h-0")}>
                Done
              </DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form className="grid min-w-0 gap-4" onSubmit={submit}>
            <div className="grid min-w-0 gap-3">
              <label className="grid min-w-0 gap-1.5">
                <span className={groupLabel}>Email</span>
                <Input
                  type="email"
                  autoComplete="email"
                  className={cn(field, "min-h-11 sm:min-h-8")}
                  value={email}
                  onValueChange={setEmail}
                  required
                  maxLength={254}
                  disabled={pending}
                />
              </label>
              <label className="grid min-w-0 gap-1.5">
                <span className={groupLabel}>Display name</span>
                <Input
                  autoComplete="name"
                  className={cn(field, "min-h-11 sm:min-h-8")}
                  value={name}
                  onValueChange={setName}
                  required
                  maxLength={200}
                  disabled={pending}
                />
              </label>
              <div className="grid min-w-0 gap-1.5">
                <span className={groupLabel}>Role</span>
                <AdminSelect
                  label="Invite role"
                  value={role}
                  onValueChange={(value) => {
                    if (value === "admin" || value === "operator")
                      setRole(value);
                  }}
                  items={[
                    { value: "operator", label: "Operator" },
                    { value: "admin", label: "Admin" },
                  ]}
                  disabled={pending}
                />
              </div>
              {error && (
                <p className="wrap-anywhere text-destructive" role="alert">
                  {error}
                </p>
              )}
            </div>
            <DialogFooter className="flex-row flex-wrap justify-end border-t border-border pt-4">
              <DialogClose
                className={cn(outline, "min-h-11 sm:min-h-0")}
                disabled={pending}
              >
                Cancel
              </DialogClose>
              <Button
                type="submit"
                className={cn(primary, "min-h-11 sm:min-h-0")}
                disabled={pending}
              >
                {pending ? "Creating invite…" : "Send invite"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AdminTeam() {
  const { me, refreshMembers } = useAdmin();
  const canManage = me.role === "admin";
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    listStaffMembers(controller.signal, canManage)
      .then((value) => {
        if (!controller.signal.aborted) {
          setMembers(value);
          setError("");
        }
      })
      .catch((issue) => {
        if (!controller.signal.aborted) setError(errorMessage(issue));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [canManage, retry]);

  async function update(
    member: StaffMember,
    patch: { role?: StaffMe["role"]; active?: boolean },
  ) {
    if (saving.current || !canManage || member.user_id === me.user_id) return;
    saving.current = true;
    setPendingId(member.user_id);
    setError("");
    try {
      const updated = await updateStaffMember(member.user_id, patch);
      setMembers((current) =>
        current.map((item) =>
          item.user_id === updated.user_id ? updated : item,
        ),
      );
      refreshMembers();
      toast.success("Team member updated");
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      saving.current = false;
      setPendingId(null);
    }
  }

  return (
    <section className="mx-auto grid w-full min-w-0 max-w-[1100px] gap-5 px-4 py-6 text-[13px] text-foreground sm:px-8 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Team</h1>
          <p className="text-muted-foreground">
            {canManage
              ? "Manage the people who help families at Harbor."
              : "The people who help families at Harbor."}
          </p>
        </div>
        {canManage && (
          <Button
            className={cn(primary, "min-h-11 sm:min-h-0")}
            onClick={() => setInviting(true)}
          >
            Invite teammate
          </Button>
        )}
      </header>
      {!canManage && (
        <p className="text-muted-foreground">
          Only administrators can invite teammates or change access.
        </p>
      )}
      {error && (
        <div className={cn(card, "grid justify-items-start gap-3 p-4")}>
          <p className="wrap-anywhere text-destructive" role="alert">
            {error}
          </p>
          <Button
            className={outline}
            onClick={() => {
              setLoading(true);
              setRetry((value) => value + 1);
            }}
            disabled={loading}
          >
            Reload team
          </Button>
        </div>
      )}
      {loading ? (
        <p className="text-muted-foreground" role="status">
          Loading team…
        </p>
      ) : members.length ? (
        <ul
          className={cn(card, "divide-y divide-border")}
          aria-label="Team members"
        >
          {members.map((member) => {
            const self = member.user_id === me.user_id;
            const inactive = member.active === false;
            return (
              <li
                key={member.user_id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <Avatar name={member.display_name} />
                  <div className="grid min-w-0 justify-items-start gap-1 wrap-anywhere">
                    <strong className="font-semibold">
                      {member.display_name}
                      {self ? " (you)" : ""}
                    </strong>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium",
                        inactive
                          ? "bg-muted text-muted-foreground"
                          : "bg-tone-green-bg text-tone-green-fg",
                      )}
                    >
                      {inactive ? "Inactive" : "Active"}
                    </span>
                    {canManage && self && (
                      <span
                        id="team-self-hint"
                        className="text-muted-foreground"
                      >
                        You can’t change your own role or access.
                      </span>
                    )}
                  </div>
                </div>
                {canManage ? (
                  <div
                    className="flex min-w-0 flex-wrap items-center gap-2"
                    aria-describedby={self ? "team-self-hint" : undefined}
                  >
                    <AdminSelect
                      label={`Role for ${member.display_name}`}
                      value={member.role}
                      items={roles}
                      disabled={self || pendingId !== null}
                      onValueChange={(value) => {
                        if (value === "admin" || value === "operator")
                          void update(member, { role: value });
                      }}
                    />
                    <Button
                      className={cn(outline, "min-h-11 sm:min-h-0")}
                      disabled={self || pendingId !== null}
                      aria-describedby={self ? "team-self-hint" : undefined}
                      onClick={() => update(member, { active: inactive })}
                    >
                      {pendingId === member.user_id
                        ? "Saving…"
                        : inactive
                          ? "Restore access"
                          : "Remove access"}
                    </Button>
                  </div>
                ) : (
                  <span className="w-fit rounded-full bg-tone-blue-bg px-2 py-0.5 text-xs font-medium text-tone-blue-fg">
                    {member.role === "admin" ? "Administrator" : "Operator"}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        !error && (
          <p className="text-muted-foreground">No team members to show.</p>
        )
      )}
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </section>
  );
}
