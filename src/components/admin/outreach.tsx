"use client";

import { useRef, useState, type ComponentProps, type FormEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { toast } from "@ui-sdk/react/toast";
import {
  staffCall,
  StaffApiError,
  type StaffProvider,
  type StaffRequestDetail,
} from "@/lib/admin/api";
import { providerBrief, telHref, smsHref } from "@/lib/admin/contact";
import { previousOutreach } from "@/lib/admin/request-activity";
import { dateTimeText } from "@/lib/concierge/requests";
import { AdminSelect } from "./common";
import styles from "./dialogs.module.css";

type Channel = "call" | "text" | "email" | "website";

export function DialogSelect(props: ComponentProps<typeof AdminSelect>) {
  return (
    <div className={styles.field}>
      <span>{props.label}</span>
      <AdminSelect {...props} />
    </div>
  );
}

export function OutreachDialog({
  request,
  staffName,
  provider,
  channel: initialChannel = "call",
  onClose,
  onChanged,
}: {
  request: StaffRequestDetail;
  staffName: string;
  provider?: StaffProvider;
  channel?: Channel;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [name, setName] = useState(provider?.name ?? "");
  const [phone, setPhone] = useState(provider?.phone ?? "");
  const [channel, setChannel] = useState<Channel>(initialChannel);
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [waiting, setWaiting] = useState(
    request.status === "new" || request.status === "in_progress",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const brief = providerBrief(request, staffName);
  const previous = previousOutreach(request.events, name, provider?.id);

  function changeChannel(value: Channel) {
    setChannel(value);
    setOutcome("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !outcome) return;
    if (!name.trim()) {
      const message = "Enter a provider name.";
      setError(message);
      toast.error(message);
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await staffCall(`requests/${encodeURIComponent(request.id)}/outreach`, {
        method: "POST",
        body: JSON.stringify({
          ...(provider ? { provider_id: provider.id } : {}),
          provider_name: name.trim(),
          channel,
          outcome,
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(waiting ? { set_status: "waiting_on_provider" } : {}),
        }),
      });
    } catch (issue) {
      if (issue instanceof StaffApiError && issue.status === 409) {
        try {
          await onChanged();
          toast("Someone else just updated this request. Showing the latest.");
          onClose();
        } catch {
          const message =
            "Couldn’t load the latest request. Close and refresh before trying again.";
          setError(message);
          toast.error(message);
        }
      } else {
        const message =
          issue instanceof Error
            ? issue.message
            : "Couldn’t log outreach. Please try again.";
        setError(message);
        toast.error(message);
      }
      saving.current = false;
      setPending(false);
      return;
    }
    toast.success("Outreach logged");
    try {
      await onChanged();
    } catch {
      toast.error(
        "Outreach was saved, but the request couldn’t refresh. Refresh to see the latest.",
      );
    }
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      dismissible={!pending}
    >
      <DialogContent className={styles.dialog}>
        <header className={styles.header}>
          <DialogTitle className={styles.title}>
            {provider ? "Log provider outreach" : "Contact another provider"}
          </DialogTitle>
          <DialogDescription className={styles.muted}>
            Opening a link doesn’t confirm contact. Log what happened here.
            Saving won’t send a message.
          </DialogDescription>
        </header>
        <form className={styles.form} onSubmit={save}>
          <div className={styles.fields}>
            <label className={styles.field}>
              Provider name
              <Input
                className={styles.input}
                value={name}
                onValueChange={setName}
                required
                maxLength={200}
                disabled={pending}
                readOnly={!!provider}
              />
            </label>
            {previous && (
              <p className={styles.muted}>
                Last log · {previous.title}
                <br />
                {previous.actor} ·{" "}
                <time dateTime={previous.date}>
                  {dateTimeText(previous.date)} ET
                </time>
              </p>
            )}
            {!provider && (
              <>
                <label className={styles.field}>
                  Phone (optional)
                  <Input
                    className={styles.input}
                    type="tel"
                    value={phone}
                    onValueChange={setPhone}
                    disabled={pending}
                  />
                </label>
                <div className={styles.links}>
                  {telHref(phone) && (
                    <Button
                      className={styles.secondary}
                      render={<a href={telHref(phone)} />}
                      onClick={() => changeChannel("call")}
                    >
                      Call
                    </Button>
                  )}
                  {smsHref(phone) && (
                    <Button
                      className={styles.secondary}
                      render={<a href={smsHref(phone, brief.body)} />}
                      onClick={() => changeChannel("text")}
                    >
                      Text
                    </Button>
                  )}
                </div>
              </>
            )}
            <div className={styles.columns}>
              <DialogSelect
                label="Channel"
                value={channel}
                onValueChange={(value) => changeChannel(value as Channel)}
                disabled={pending}
                items={[
                  { value: "call", label: "Call" },
                  { value: "text", label: "Text" },
                  { value: "email", label: "Email" },
                  { value: "website", label: "Website" },
                ]}
              />
              <DialogSelect
                label="Outcome"
                value={outcome}
                onValueChange={setOutcome}
                disabled={pending}
                items={[
                  { value: "", label: "Choose outcome" },
                  { value: "reached", label: "Reached" },
                  { value: "left_message", label: "Left a message" },
                  { value: "no_answer", label: "No answer" },
                  { value: "sent", label: "Sent" },
                  { value: "other", label: "Other" },
                ]}
              />
            </div>
            <label className={styles.field}>
              Note (optional)
              <Textarea
                className={styles.input}
                rows={4}
                maxLength={4000}
                value={note}
                onValueChange={setNote}
                disabled={pending}
              />
            </label>
            <label className={styles.checkLabel}>
              <Checkbox
                className={styles.checkbox}
                checked={waiting}
                onCheckedChange={(value) => setWaiting(value === true)}
                disabled={pending}
              >
                <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
              </Checkbox>
              Mark as waiting on provider
            </label>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className={styles.footer}>
            <DialogClose className={styles.secondary} disabled={pending}>
              Cancel
            </DialogClose>
            <Button
              className={styles.primary}
              type="submit"
              disabled={pending || !outcome}
            >
              {pending ? "Saving…" : "Log outreach"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
