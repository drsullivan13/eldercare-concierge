"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogBackdrop,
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
import {
  card,
  alertContent,
  cn,
  field,
  focusRing,
  groupLabel,
  workspace,
  outline,
  primary,
} from "./ui/kit";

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
      <AlertDialogBackdrop className="fixed inset-0 z-50 bg-primary/35" />
      <AlertDialogContent className={alertContent}>
        <header className="grid gap-1.5">
          <AlertDialogTitle className="text-lg font-semibold">
            Remove this family?
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere text-muted-foreground">
            {email} will no longer be able to send Harbor new requests.
          </AlertDialogDescription>
        </header>
        {error && (
          <p className="wrap-anywhere text-destructive" role="alert">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          <AlertDialogClose className={outline} disabled={pending}>
            Cancel
          </AlertDialogClose>
          <Button className={primary} disabled={pending} onClick={remove}>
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
    if (saving.current || !families || !email.trim()) return;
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
      if (emailed) toast.success("Family added and invite sent.");
      else if (sendInvite)
        toast.warning("Family added, but the invite wasn’t emailed.");
      else toast.success("Family added without sending an invite.");
    } catch (issue) {
      setAddError(errorMessage(issue));
    } finally {
      saving.current = false;
      setAdding(false);
    }
  }

  return (
    <section className={workspace}>
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Families</h1>
        <p className="text-muted-foreground">
          Only these email addresses can send Harbor a request.
        </p>
      </header>
      <form
        className={cn(card, "grid min-w-0 gap-3 p-4 sm:p-5")}
        onSubmit={add}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="grid min-w-0 flex-1 gap-1.5">
            <span className={groupLabel}>Family email</span>
            <Input
              type="email"
              autoComplete="off"
              className={field}
              value={email}
              onValueChange={setEmail}
              placeholder="name@example.com"
              required
              maxLength={254}
              disabled={adding}
            />
          </label>
          <Button
            type="submit"
            className={primary}
            disabled={adding || !families}
          >
            {adding ? "Adding…" : "Add family"}
          </Button>
        </div>
        <label className="flex w-fit min-h-11 cursor-pointer items-center gap-2">
          <Checkbox
            className={cn(
              focusRing,
              "grid size-6 shrink-0 cursor-pointer place-items-center rounded-md bg-card text-foreground ring-1 ring-inset ring-muted-foreground data-checked:bg-primary data-checked:text-primary-foreground data-checked:ring-primary disabled:cursor-not-allowed disabled:opacity-50",
            )}
            checked={sendInvite}
            onCheckedChange={(value) => setSendInvite(value === true)}
            disabled={adding}
          >
            <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
          </Checkbox>
          Send invite email
        </label>
        {addError && (
          <p className="wrap-anywhere text-destructive" role="alert">
            {addError}
          </p>
        )}
      </form>
      {loadError ? (
        <div className={cn(card, "grid justify-items-start gap-3 p-4")}>
          <p className="wrap-anywhere text-destructive" role="alert">
            {loadError}
          </p>
          <Button
            className={outline}
            onClick={() => {
              setLoadError("");
              setRetry((value) => value + 1);
            }}
          >
            Reload families
          </Button>
        </div>
      ) : !families ? (
        <p className="text-muted-foreground" role="status">
          Loading families…
        </p>
      ) : families.length ? (
        <ul
          className={cn(card, "divide-y divide-border")}
          aria-label="Invited families"
        >
          {families.map((family) => (
            <li
              key={family.email}
              className="flex items-center gap-3 px-4 py-3 sm:px-5"
            >
              <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
                <strong className="font-semibold">
                  {/* A long address breaks before the domain first. */}
                  {family.email.split("@")[0]}
                  <wbr />@{family.email.split("@")[1]}
                </strong>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                  <span>Added {day(family.created_at)}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium",
                      family.invited_at
                        ? "bg-tone-green-bg text-tone-green-fg"
                        : "bg-tone-yellow-bg text-tone-yellow-fg",
                    )}
                  >
                    {family.invited_at
                      ? `Invited ${day(family.invited_at)}`
                      : "Not emailed"}
                  </span>
                </div>
              </div>
              <Button
                className={outline}
                aria-label={`Remove ${family.email}`}
                onClick={() => setRemoving(family.email)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No families yet.</p>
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
