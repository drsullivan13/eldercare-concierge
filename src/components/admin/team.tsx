"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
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
import dialog from "./dialogs.module.css";
import styles from "./team.module.css";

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
      <DialogContent className={dialog.dialog}>
        <header className={dialog.header}>
          <DialogTitle className={dialog.title}>
            {invite ? "Invite ready" : "Invite a teammate"}
          </DialogTitle>
          <DialogDescription className={dialog.muted}>
            {invite
              ? "Only the invited email address can accept this invite."
              : "Give a teammate access to Harbor Desk."}
          </DialogDescription>
        </header>
        {invite ? (
          <>
            <div className={dialog.fields}>
              <p className={styles.copy}>
                {invite.emailed
                  ? `We emailed the invite to ${email.trim()}.`
                  : `Copy this link and send it to ${email.trim()}. It expires ${new Date(invite.expires_at).toLocaleString()}.`}
              </p>
              <label className={dialog.field}>
                Invite link
                <Input
                  className={dialog.input}
                  readOnly
                  value={invite.invite_url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <Button
                className={dialog.secondary}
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
              <span role="status" className={dialog.muted}>
                {copied ? "Invite link copied." : ""}
              </span>
              {error && (
                <p className={dialog.error} role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer className={dialog.footer}>
              <DialogClose className={dialog.primary}>Done</DialogClose>
            </footer>
          </>
        ) : (
          <form className={dialog.form} onSubmit={submit}>
            <div className={dialog.fields}>
              <label className={dialog.field}>
                Email
                <Input
                  type="email"
                  autoComplete="email"
                  className={dialog.input}
                  value={email}
                  onValueChange={setEmail}
                  required
                  maxLength={254}
                  disabled={pending}
                />
              </label>
              <label className={dialog.field}>
                Display name
                <Input
                  autoComplete="name"
                  className={dialog.input}
                  value={name}
                  onValueChange={setName}
                  required
                  maxLength={200}
                  disabled={pending}
                />
              </label>
              <div className={dialog.field}>
                <span>Role</span>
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
                <p className={dialog.error} role="alert">
                  {error}
                </p>
              )}
            </div>
            <footer className={dialog.footer}>
              <DialogClose className={dialog.secondary} disabled={pending}>
                Cancel
              </DialogClose>
              <Button
                type="submit"
                className={dialog.primary}
                disabled={pending}
              >
                {pending ? "Creating invite…" : "Send invite"}
              </Button>
            </footer>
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
    <section className={styles.team}>
      <header className={styles.header}>
        <div>
          <h1>Team</h1>
          <p>
            {canManage
              ? "Manage the people who help families at Harbor."
              : "The people who help families at Harbor."}
          </p>
        </div>
        {canManage && (
          <Button className={dialog.primary} onClick={() => setInviting(true)}>
            Invite teammate
          </Button>
        )}
      </header>
      {!canManage && (
        <p className={styles.hint}>
          Only administrators can invite teammates or change access.
        </p>
      )}
      {error && (
        <div className={styles.error}>
          <p role="alert">{error}</p>
          <Button
            className={dialog.secondary}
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
        <p role="status">Loading team…</p>
      ) : members.length ? (
        <ul className={styles.members} aria-label="Team members">
          {members.map((member) => {
            const self = member.user_id === me.user_id;
            const inactive = member.active === false;
            return (
              <li key={member.user_id} className={styles.member}>
                <Avatar name={member.display_name} />
                <div className={styles.identity}>
                  <strong>
                    {member.display_name}
                    {self ? " (you)" : ""}
                  </strong>
                  <span>{inactive ? "Inactive" : "Active"}</span>
                  {canManage && self && (
                    <span id="team-self-hint">
                      You can’t change your own role or access.
                    </span>
                  )}
                </div>
                {canManage ? (
                  <div
                    className={styles.controls}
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
                      className={dialog.secondary}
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
                  <span className={styles.role}>
                    {member.role === "admin" ? "Administrator" : "Operator"}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        !error && <p>No team members to show.</p>
      )}
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </section>
  );
}
