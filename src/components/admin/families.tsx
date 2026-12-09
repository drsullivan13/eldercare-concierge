"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Input } from "@ui-sdk/react/input";
import { toast } from "@ui-sdk/react/toast";
import {
  addStaffFamily,
  listStaffFamilies,
  removeStaffFamily,
  type StaffFamily,
} from "@/lib/admin/api";
import dialog from "./dialogs.module.css";
import team from "./team.module.css";
import styles from "./families.module.css";

function errorMessage(issue: unknown) {
  return issue instanceof Error
    ? issue.message
    : "Couldn’t complete that. Please try again.";
}

function day(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
}

function RemoveDialog({
  email,
  onRemoved,
  onClose,
}: {
  email: string;
  onRemoved: () => void;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);

  async function remove() {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await removeStaffFamily(email);
      onRemoved();
      toast.success("Family removed");
    } catch (issue) {
      saving.current = false;
      setPending(false);
      setError(errorMessage(issue));
    }
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogContent className={dialog.dialog}>
        <header className={dialog.header}>
          <AlertDialogTitle className={dialog.title}>
            Remove this family?
          </AlertDialogTitle>
          <AlertDialogDescription
            className={`${dialog.muted} ${styles.warning}`}
          >
            {email} will no longer be able to send Harbor new requests.
          </AlertDialogDescription>
        </header>
        {error && (
          <div className={dialog.fields}>
            <p className={dialog.error} role="alert">
              {error}
            </p>
          </div>
        )}
        <footer className={dialog.footer}>
          <AlertDialogClose className={dialog.secondary} disabled={pending}>
            Cancel
          </AlertDialogClose>
          <Button
            className={dialog.primary}
            disabled={pending}
            onClick={remove}
          >
            {pending ? "Removing…" : "Remove family"}
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AdminFamilies() {
  const [families, setFamilies] = useState<StaffFamily[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [email, setEmail] = useState("");
  const [sendInvite, setSendInvite] = useState(true);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    listStaffFamilies(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setFamilies(value);
        setLoadError("");
      })
      .catch((issue) => {
        if (!controller.signal.aborted) setLoadError(errorMessage(issue));
      });
    return () => controller.abort();
  }, [retry]);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !email.trim()) return;
    saving.current = true;
    setAdding(true);
    setAddError("");
    try {
      const { emailed, ...family } = await addStaffFamily({
        email: email.trim(),
        send_invite: sendInvite,
      });
      setFamilies(
        (current) =>
          current && [
            family,
            ...current.filter((item) => item.email !== family.email),
          ],
      );
      setEmail("");
      if (emailed) toast.success("Invite sent");
      else toast.warning("Added - invite link not emailed");
    } catch (issue) {
      setAddError(errorMessage(issue));
    } finally {
      saving.current = false;
      setAdding(false);
    }
  }

  return (
    <section className={team.team}>
      <header className={team.header}>
        <div>
          <h1>Families</h1>
          <p>Only these email addresses can send Harbor a request.</p>
        </div>
      </header>
      <form className={styles.add} onSubmit={add}>
        <label className={dialog.field}>
          Family email
          <span className={styles.row}>
            <Input
              type="email"
              autoComplete="off"
              className={dialog.input}
              value={email}
              onValueChange={setEmail}
              placeholder="name@example.com"
              required
              maxLength={254}
              disabled={adding}
            />
            <Button type="submit" className={dialog.primary} disabled={adding}>
              {adding ? "Adding…" : "Add family"}
            </Button>
          </span>
        </label>
        <label className={dialog.checkLabel}>
          <Checkbox
            className={dialog.checkbox}
            checked={sendInvite}
            onCheckedChange={(value) => setSendInvite(value === true)}
            disabled={adding}
          >
            <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
          </Checkbox>
          Send invite email
        </label>
        {addError && (
          <p className={dialog.error} role="alert">
            {addError}
          </p>
        )}
      </form>
      {loadError ? (
        <div className={team.error}>
          <p role="alert">{loadError}</p>
          <Button
            className={dialog.secondary}
            onClick={() => {
              setLoadError("");
              setRetry((value) => value + 1);
            }}
          >
            Reload families
          </Button>
        </div>
      ) : !families ? (
        <p role="status">Loading families…</p>
      ) : families.length ? (
        <ul className={team.members} aria-label="Invited families">
          {families.map((family) => (
            <li
              key={family.email}
              className={`${team.member} ${styles.family}`}
            >
              <div className={team.identity}>
                <strong>
                  {/* A long address breaks before the domain first. */}
                  {family.email.split("@")[0]}
                  <wbr />@{family.email.split("@")[1]}
                </strong>
                <span>
                  Added {day(family.created_at)} ·{" "}
                  {family.invited_at
                    ? `Invited ${day(family.invited_at)}`
                    : "Not emailed"}
                </span>
              </div>
              <Button
                className={dialog.secondary}
                aria-label={`Remove ${family.email}`}
                onClick={() => setRemoving(family.email)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.none}>No families yet.</p>
      )}
      {removing && (
        <RemoveDialog
          email={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setFamilies(
              (current) =>
                current?.filter((item) => item.email !== removing) ?? null,
            );
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}
