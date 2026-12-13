"use client";

import { useRef, useState, type ComponentProps, type FormEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { cn, field, focusRing, outline, primary } from "./ui/kit";

export const formField = "grid min-w-0 gap-1.5 text-sm font-medium";
export const formColumns = "grid min-w-0 gap-3 min-[480px]:grid-cols-2";

type Channel = "call" | "text" | "email" | "website";

export function DialogSelect(props: ComponentProps<typeof AdminSelect>) {
  return (
    <div className={formField}>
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
      setError("Enter a provider name.");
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
          toast.warning(
            "Someone else just updated this request. Showing the latest.",
          );
          onClose();
        } catch {
          const message =
            "Couldn’t load the latest request. Close and refresh before trying again.";
          setError(message);
        }
      } else {
        const message =
          issue instanceof Error
            ? issue.message
            : "Couldn’t log outreach. Please try again.";
        setError(message);
      }
      saving.current = false;
      setPending(false);
      return;
    }
    try {
      await onChanged();
      toast.success(
        waiting ? "Outreach logged. Waiting on provider." : "Outreach logged.",
      );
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
      <DialogContent className="p-4 sm:p-6">
        <DialogHeader className="text-left">
          <DialogTitle>
            {provider ? "Log provider outreach" : "Contact another provider"}
          </DialogTitle>
          <DialogDescription>
            Opening a link doesn’t confirm contact. Log what happened here.
            Saving won’t send a message.
          </DialogDescription>
        </DialogHeader>
        <form className="grid min-w-0 gap-4" onSubmit={save}>
          <div className="grid min-w-0 gap-3">
            <label className={formField}>
              Provider name
              <Input
                className={field}
                value={name}
                onValueChange={setName}
                required
                maxLength={200}
                disabled={pending}
                readOnly={!!provider}
              />
            </label>
            {previous && (
              <p className="text-sm text-muted-foreground wrap-anywhere">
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
                <label className={formField}>
                  Phone (optional)
                  <Input
                    className={field}
                    type="tel"
                    value={phone}
                    onValueChange={setPhone}
                    disabled={pending}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {telHref(phone) && (
                    <Button
                      className={outline}
                      render={<a href={telHref(phone)} />}
                      onClick={() => changeChannel("call")}
                    >
                      Call
                    </Button>
                  )}
                  {smsHref(phone) && (
                    <Button
                      className={outline}
                      render={<a href={smsHref(phone, brief.body)} />}
                      onClick={() => changeChannel("text")}
                    >
                      Text
                    </Button>
                  )}
                </div>
              </>
            )}
            <div className={formColumns}>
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
            <label className={formField}>
              Internal note (optional)
              <Textarea
                className={cn(field, "resize-y")}
                rows={4}
                maxLength={4000}
                value={note}
                onValueChange={setNote}
                disabled={pending}
              />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded border border-muted-foreground data-checked:bg-primary data-checked:text-primary-foreground disabled:opacity-50",
                  focusRing,
                )}
                checked={waiting}
                onCheckedChange={(value) => setWaiting(value === true)}
                disabled={pending}
              >
                <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
              </Checkbox>
              Mark as waiting on provider
            </label>
            {error && (
              <p
                className="text-sm wrap-anywhere text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="flex-row justify-end border-t pt-3">
            <DialogClose className={outline} disabled={pending}>
              Cancel
            </DialogClose>
            <Button
              className={primary}
              type="submit"
              disabled={pending || !outcome}
            >
              {pending ? "Saving…" : "Log outreach"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
