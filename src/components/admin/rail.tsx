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
import { categoryLabel, timingText } from "@/lib/concierge/requests";
import { Avatar, Status } from "./common";
import { OutreachDialog } from "./outreach";
import {
  card,
  chip,
  cn,
  focusRing,
  iconButton,
  outline,
  token,
} from "./ui/kit";

const section = "space-y-3 px-4 py-4 sm:px-5";
const contactRow = "flex items-center justify-between gap-2";
const contactLink = cn(token, "h-auto py-1.5 wrap-anywhere");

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
}: {
  readonly request: StaffRequestDetail;
}) {
  const search = useSearchParams();
  const { email, phone } = request.family;
  const name = request.family.name?.trim() || email || "Family";
  const choice = request.provider_choice;
  const facts = [
    ["Category", categoryLabel(request.category)],
    ["Timing", timingText(request.timing)],
    ["For whom", request.for_whom?.trim() || "Not specified"],
    [
      "Where",
      [request.town, request.service_zip].filter(Boolean).join(" · ") ||
        "Not specified",
    ],
    ["Request", `#${request.id.slice(0, 8)}`],
  ];
  const others = request.family.other_requests.filter(
    (other) => other.id !== request.id,
  );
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
    <aside
      className="min-w-0 divide-y border-t border-border bg-card text-sm wrap-anywhere @min-[48rem]/record:max-h-[calc(100dvh-3.25rem)] @min-[48rem]/record:overflow-y-auto @min-[48rem]/record:sticky @min-[48rem]/record:top-0 @min-[48rem]/record:self-start @min-[48rem]/record:border-t-0 @min-[48rem]/record:border-l"
      aria-labelledby="request-details-rail"
    >
      <section className={section}>
        <h2 id="request-details-rail" className="font-semibold">
          Request details
        </h2>
        <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {choice?.kind !== "provider" ? (
            <div className="contents">
              <dt className="text-muted-foreground">Provider</dt>
              <dd>Harbor decides</dd>
            </div>
          ) : (
            <div className="contents">
              <dt className="text-muted-foreground">Provider</dt>
              <dd>
                {request.providers.find(({ id }) => id === choice.provider_id)
                  ?.name ||
                  choice.name ||
                  "Family’s chosen provider"}
              </dd>
            </div>
          )}
        </dl>
      </section>
      <section
        className={section}
        id="family-contacts"
        tabIndex={-1}
        aria-label="Family and providers"
      >
        <h2 className="font-semibold">Family</h2>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="shrink-0">
            <Avatar name={name} />
          </span>
          <strong className="min-w-0">{name}</strong>
        </div>
        {email && (
          <div className={contactRow}>
            <Button
              className={contactLink}
              render={
                <a
                  href={mailtoHref(
                    `Your Harbor request: ${requestDisplayTitle(request.title, request.details)}`,
                    "",
                    email,
                  )}
                />
              }
            >
              <Mail size={15} aria-hidden="true" />
              <span className="min-w-0">{email}</span>
            </Button>
            <Button
              className={iconButton}
              aria-label="Copy family email"
              onClick={() => copy(email)}
            >
              <Copy size={14} aria-hidden="true" />
            </Button>
          </div>
        )}
        {phone ? (
          <>
            <div className={contactRow}>
              {telHref(phone) ? (
                <Button
                  className={contactLink}
                  render={<a href={telHref(phone)} />}
                >
                  <Phone size={15} aria-hidden="true" />
                  <span className="min-w-0">{phoneText(phone)}</span>
                </Button>
              ) : (
                <span>{phone}</span>
              )}
              <Button
                className={iconButton}
                aria-label="Copy family phone"
                onClick={() => copy(phone)}
              >
                <Copy size={14} aria-hidden="true" />
              </Button>
            </div>
            {smsHref(phone) && (
              <Button className={outline} render={<a href={smsHref(phone)} />}>
                <MessageSquare size={14} aria-hidden="true" />
                Text family
              </Button>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">No phone on file</p>
        )}
      </section>
      <section className={section}>
        <h2 className="font-semibold">Other requests</h2>
        {others.length ? (
          <ul className="space-y-1">
            {others.map((other) => (
              <li key={other.id}>
                <Link
                  className={cn(
                    "flex min-h-11 flex-wrap items-center justify-between gap-1 rounded-md px-2 py-1.5 hover:bg-muted",
                    focusRing,
                  )}
                  href={`/admin/requests/${encodeURIComponent(other.id)}${query ? `?${query}` : ""}`}
                >
                  <span>{requestDisplayTitle(other.title)}</span>
                  <Status status={other.status} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No other requests.</p>
        )}
      </section>
    </aside>
  );
}

export function ProviderContacts({
  request,
  staffName,
  onChanged,
}: {
  readonly request: StaffRequestDetail;
  readonly staffName: string;
  readonly onChanged: () => Promise<void>;
}) {
  const [outreach, setOutreach] = useState<{
    readonly provider?: StaffProvider;
    readonly channel: "call" | "text" | "email" | "website";
  } | null>(null);
  const brief = providerBrief(request, staffName);
  const choice = request.provider_choice;
  const chosen = request.providers.find((provider) =>
    choice?.kind === "provider"
      ? provider.id === choice.provider_id
      : provider.chosen,
  );
  const providers = chosen
    ? [chosen, ...request.providers.filter(({ id }) => id !== chosen.id)]
    : request.providers;
  return (
    <section
      className="space-y-3 text-sm wrap-anywhere"
      aria-label="Contact a provider"
    >
      <h2 className="font-semibold">Contact a provider</h2>
      {choice?.kind === "provider" && !chosen && (
        <div className={cn(card, "space-y-1 p-4")}>
          <strong>{choice.name || "Selected provider"}</strong>
          <p className={cn(chip, "bg-tone-green-bg text-tone-green-fg")}>
            Family&apos;s pick
          </p>
          <p className="text-muted-foreground">
            Contact details aren’t available in the curated list.
          </p>
        </div>
      )}
      {providers.length ? (
        <ul className="space-y-3">
          {providers.map((provider) => {
            const website = websiteHref(provider.website);
            return (
              <li
                key={provider.id}
                className={cn(card, "space-y-2 p-4")}
                aria-label={provider.name}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{provider.name}</h3>
                  <Button
                    className={outline}
                    aria-label={"Log outreach for " + provider.name}
                    onClick={() => setOutreach({ provider, channel: "call" })}
                  >
                    Log outreach
                  </Button>
                </div>
                {provider.id === chosen?.id && (
                  <p
                    className={cn(chip, "bg-tone-green-bg text-tone-green-fg")}
                  >
                    Family&apos;s pick
                  </p>
                )}
                {(provider.town || provider.service) && (
                  <p className="text-muted-foreground">
                    {[provider.town, provider.service]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {provider.summary && <p>{provider.summary}</p>}
                {provider.phone && (
                  <p className="text-muted-foreground">
                    {phoneText(provider.phone)}
                  </p>
                )}
                {provider.evidence && (
                  <p className="text-muted-foreground">{provider.evidence}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {provider.phone && telHref(provider.phone) && (
                    <Button
                      className={outline}
                      render={<a href={telHref(provider.phone)} />}
                      onClick={() => setOutreach({ provider, channel: "call" })}
                    >
                      <Phone size={13} aria-hidden="true" />
                      Call
                    </Button>
                  )}
                  {provider.phone && smsHref(provider.phone) && (
                    <Button
                      className={outline}
                      render={<a href={smsHref(provider.phone, brief.body)} />}
                      onClick={() => setOutreach({ provider, channel: "text" })}
                    >
                      <MessageSquare size={13} aria-hidden="true" />
                      Text
                    </Button>
                  )}
                  <Button
                    className={outline}
                    render={<a href={mailtoHref(brief.subject, brief.body)} />}
                    onClick={() => setOutreach({ provider, channel: "email" })}
                  >
                    <Mail size={13} aria-hidden="true" />
                    Email
                  </Button>
                  {website && (
                    <Button
                      className={outline}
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
        <p className="text-muted-foreground">
          No curated providers for this request.
        </p>
      )}
      <Button
        className={outline}
        onClick={() => setOutreach({ channel: "call" })}
      >
        Contact another provider
      </Button>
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
    </section>
  );
}
