"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { toast } from "@ui-sdk/react/toast";
import { Copy, Mail, MessageSquare, Phone, Globe } from "lucide-react";
import type { StaffProvider, StaffRequestDetail } from "@/lib/admin/api";
import {
  providerBrief,
  telHref,
  smsHref,
  mailtoHref,
  phoneText,
} from "@/lib/admin/contact";
import { requestDisplayTitle } from "@/lib/admin/display";
import { Avatar, Status } from "./common";
import { OutreachDialog } from "./outreach";
import { Appointments } from "./appointments";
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
  } | null>(null);
  const name = request.family.name?.trim() || request.family.email || "Family";
  const brief = providerBrief(request, staffName);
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
                        render={
                          <a href={smsHref(provider.phone, brief.body)} />
                        }
                        onClick={() =>
                          setOutreach({ provider, channel: "text" })
                        }
                      >
                        <MessageSquare size={13} aria-hidden="true" />
                        Text
                      </Button>
                    )}
                    <Button
                      className={styles.action}
                      render={
                        <a href={mailtoHref(brief.subject, brief.body)} />
                      }
                      onClick={() =>
                        setOutreach({ provider, channel: "email" })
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
          onClick={() => setOutreach({ channel: "call" })}
        >
          Contact another provider
        </Button>
      </section>
      <Appointments request={request} onChanged={onChanged} />
      {outreach && (
        <OutreachDialog
          key={`${request.id}:${outreach.provider?.id ?? "other"}`}
          request={request}
          staffName={staffName}
          provider={outreach.provider}
          channel={outreach.channel}
          onClose={() => setOutreach(null)}
          onChanged={onChanged}
        />
      )}
    </aside>
  );
}
