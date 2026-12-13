"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Textarea } from "@ui-sdk/react/textarea";
import { toast } from "@ui-sdk/react/toast";
import { Copy, Mail, MessageSquare, Phone, Globe } from "lucide-react";
import type { StaffProvider, StaffRequestDetail } from "@/lib/admin/api";
import {
  providerBrief,
  type ProviderDraft,
  telHref,
  smsHref,
  mailtoHref,
  phoneText,
} from "@/lib/admin/contact";
import { requestDisplayTitle } from "@/lib/admin/display";
import { Avatar, Status } from "./common";
import { OutreachDialog } from "./outreach";
import { Appointments } from "./appointments";
import dialog from "./dialogs.module.css";
import styles from "./rail.module.css";

function websiteHref(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function RequestRail({
  request,
  staffName,
  onChanged,
}: {
  request: StaffRequestDetail;
  staffName: string;
  onChanged: () => Promise<void>;
}) {
  const search = useSearchParams();
  const [outreach, setOutreach] = useState<{
    provider?: StaffProvider;
    channel: "call" | "text" | "email" | "website";
    review?: boolean;
    draft?: ProviderDraft;
  } | null>(null);
  const name = request.family.name?.trim() || request.family.email || "Family";
  // The manual phone entry in OutreachDialog builds its SMS from this request.
  const reviewedRequest = { ...request, providerDraft: outreach?.draft };
  const choice = request.provider_choice;
  const availableProviders = request.providers ?? [];
  const chosen = availableProviders.find((provider) =>
    choice?.kind === "provider"
      ? provider.id === choice.provider_id
      : provider.chosen,
  );
  const providers = chosen
    ? [
        chosen,
        ...availableProviders.filter((provider) => provider.id !== chosen.id),
      ]
    : availableProviders;
  const others =
    request.family.other_requests?.filter((other) => other.id !== request.id) ??
    [];
  const query = search.toString();
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied");
    } catch {
      toast.error(
        "Couldn’t copy. Select the contact details and copy them manually.",
      );
    }
  }

  return (
    <aside className={styles.rail} aria-label="Family and providers">
      <section className={styles.card}>
        <h2>Family</h2>
        <div className={styles.identity}>
          <Avatar name={name} />
          <strong>{name}</strong>
        </div>
        {request.family.email && (
          <div className={styles.contact}>
            <Button
              render={
                <a
                  href={mailtoHref(
                    `Your Harbor request: ${requestDisplayTitle(request.title, request.details)}`,
                    "",
                    request.family.email,
                  )}
                />
              }
            >
              <Mail size={15} aria-hidden="true" />
              {request.family.email}
            </Button>
            <Button
              className={styles.iconButton}
              aria-label="Copy family email"
              onClick={() => copy(request.family.email!)}
            >
              <Copy size={14} aria-hidden="true" />
            </Button>
          </div>
        )}
        {request.family.phone ? (
          <>
            <div className={styles.contact}>
              {telHref(request.family.phone) ? (
                <Button render={<a href={telHref(request.family.phone)} />}>
                  <Phone size={15} aria-hidden="true" />
                  {phoneText(request.family.phone)}
                </Button>
              ) : (
                <span>{request.family.phone}</span>
              )}
              <Button
                className={styles.iconButton}
                aria-label="Copy family phone"
                onClick={() => copy(request.family.phone!)}
              >
                <Copy size={14} aria-hidden="true" />
              </Button>
            </div>
            {smsHref(request.family.phone) && (
              <Button
                className={styles.textLink}
                render={<a href={smsHref(request.family.phone)} />}
              >
                <MessageSquare size={14} aria-hidden="true" />
                Text family
              </Button>
            )}
          </>
        ) : (
          <p className={styles.muted}>No phone on file</p>
        )}
        {(request.for_whom || request.town || request.service_zip) && (
          <dl className={styles.facts}>
            {request.for_whom && (
              <div>
                <dt>For</dt>
                <dd>{request.for_whom}</dd>
              </div>
            )}
            {(request.town || request.service_zip) && (
              <div>
                <dt>Location</dt>
                <dd>
                  {[request.town, request.service_zip]
                    .filter(Boolean)
                    .join(" ")}
                </dd>
              </div>
            )}
          </dl>
        )}
        {others.length > 0 && (
          <div className={styles.otherRequests}>
            <h3>Other requests</h3>
            <ul>
              {others.map((other) => (
                <li key={other.id}>
                  <Button
                    render={
                      <Link
                        href={`/admin/requests/${encodeURIComponent(other.id)}${query ? `?${query}` : ""}`}
                      />
                    }
                  >
                    <span>{requestDisplayTitle(other.title)}</span>
                    <Status status={other.status} />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <h2>Contact a provider</h2>
        {choice?.kind === "provider" && !chosen && (
          <div className={styles.unavailable}>
            <strong>{choice.name || "Selected provider"}</strong>
            <p className={styles.pick}>Family&apos;s pick</p>
            <p className={styles.muted}>
              Contact details aren’t available in the curated list.
            </p>
          </div>
        )}
        {providers.length ? (
          <ul className={styles.providers}>
            {providers.map((provider) => {
              const website = websiteHref(provider.website);
              return (
                <li key={provider.id} className={styles.provider}>
                  <div className={styles.providerHeading}>
                    <h3>{provider.name}</h3>
                    <Button
                      className={styles.logOutreach}
                      onClick={() => setOutreach({ provider, channel: "call" })}
                    >
                      Log outreach
                    </Button>
                  </div>
                  {provider.id === chosen?.id && (
                    <p className={styles.pick}>Family&apos;s pick</p>
                  )}
                  {(provider.town || provider.service) && (
                    <p className={styles.muted}>
                      {[provider.town, provider.service]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  {provider.summary && (
                    <p className={styles.summary}>{provider.summary}</p>
                  )}
                  {provider.phone && (
                    <p className={styles.muted}>
                      {telHref(provider.phone) ? (
                        <Button
                          className={styles.phone}
                          render={<a href={telHref(provider.phone)} />}
                        >
                          {phoneText(provider.phone)}
                        </Button>
                      ) : (
                        phoneText(provider.phone)
                      )}
                    </p>
                  )}
                  {provider.evidence && (
                    <p className={styles.evidence}>{provider.evidence}</p>
                  )}
                  <div className={styles.actions}>
                    {provider.phone && telHref(provider.phone) && (
                      <Button
                        className={styles.action}
                        render={<a href={telHref(provider.phone)} />}
                        onClick={() =>
                          setOutreach({ provider, channel: "call" })
                        }
                      >
                        <Phone size={13} aria-hidden="true" />
                        Call
                      </Button>
                    )}
                    {provider.phone && smsHref(provider.phone) && (
                      <Button
                        className={styles.action}
                        onClick={() =>
                          setOutreach({
                            provider,
                            channel: "text",
                            review: true,
                          })
                        }
                      >
                        <MessageSquare size={13} aria-hidden="true" />
                        Text
                      </Button>
                    )}
                    <Button
                      className={styles.action}
                      onClick={() =>
                        setOutreach({
                          provider,
                          channel: "email",
                          review: true,
                        })
                      }
                    >
                      <Mail size={13} aria-hidden="true" />
                      Email
                    </Button>
                    {website && (
                      <Button
                        className={styles.action}
                        render={
                          <a
                            href={website}
                            target="_blank"
                            rel="noopener noreferrer"
                          />
                        }
                        onClick={() =>
                          setOutreach({ provider, channel: "website" })
                        }
                      >
                        <Globe size={13} aria-hidden="true" />
                        Website
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={styles.muted}>No curated providers for this request.</p>
        )}
        <Button
          className={styles.another}
          onClick={() => setOutreach({ channel: "call", review: true })}
        >
          Contact another provider
        </Button>
      </section>
      <Appointments request={request} onChanged={onChanged} />
      {outreach?.review ? (
        <DraftReview
          request={request}
          staffName={staffName}
          provider={outreach.provider}
          email={outreach.channel === "email"}
          onClose={() => setOutreach(null)}
          onContinue={(draft) =>
            setOutreach({
              ...outreach,
              review: false,
              draft: outreach.provider ? undefined : draft,
            })
          }
        />
      ) : (
        outreach && (
          <OutreachDialog
            key={`${request.id}:${outreach.provider?.id ?? "other"}`}
            request={reviewedRequest}
            staffName={staffName}
            provider={outreach.provider}
            channel={outreach.channel}
            onClose={() => setOutreach(null)}
            onChanged={onChanged}
          />
        )
      )}
    </aside>
  );
}

function DraftReview({
  request,
  staffName,
  provider,
  email,
  onClose,
  onContinue,
}: {
  request: StaffRequestDetail;
  staffName: string;
  provider?: StaffProvider;
  email: boolean;
  onClose: () => void;
  onContinue: (draft: ProviderDraft) => void;
}) {
  const [detail, setDetail] = useState("");
  const [confirmedOutcome, setConfirmedOutcome] = useState<string>();
  const outcome = request.brief?.outcome?.trim();
  const providerDraft = { detail, confirmedOutcome };
  const brief = providerBrief({ ...request, providerDraft }, staffName);
  const href = email
    ? mailtoHref(brief.subject, brief.body)
    : smsHref(provider?.phone ?? "", brief.body);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className={dialog.dialog}>
        <header className={dialog.header}>
          <DialogTitle className={dialog.title}>
            Review provider draft
          </DialogTitle>
          <DialogDescription className={dialog.muted}>
            {provider?.name ?? "Another provider"}
            {!email && provider?.phone && ` · ${phoneText(provider.phone)}`}
            <br />
            Share only what this provider needs.
          </DialogDescription>
        </header>
        <div className={dialog.fields} style={{ overflowWrap: "anywhere" }}>
          {email && <strong>{brief.subject}</strong>}
          <div style={{ whiteSpace: "pre-wrap" }}>{brief.body}</div>
          {outcome && (
            <label className={dialog.checkLabel}>
              <Checkbox
                className={dialog.checkbox}
                checked={confirmedOutcome === outcome}
                onCheckedChange={(checked) =>
                  setConfirmedOutcome(checked === true ? outcome : undefined)
                }
              >
                <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
              </Checkbox>
              Include reviewed outcome: {outcome}
            </label>
          )}
          <label className={dialog.field}>
            Add detail
            <Textarea
              className={dialog.input}
              rows={2}
              value={detail}
              onValueChange={setDetail}
            />
          </label>
        </div>
        <footer className={dialog.footer}>
          <DialogClose className={dialog.secondary}>Cancel</DialogClose>
          <Button
            className={dialog.primary}
            render={provider ? <a href={href} /> : undefined}
            onClick={() => onContinue(providerDraft)}
          >
            {provider
              ? email
                ? "Open email"
                : "Open text"
              : "Continue to contact details"}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
