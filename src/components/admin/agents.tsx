"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { toast } from "@ui-sdk/react/toast";
import {
  listStaffConnections,
  revokeStaffConnection,
  staffMcpResource,
  type StaffConnection,
} from "@/lib/admin/api";
import dialog from "./dialogs.module.css";
import team from "./team.module.css";
import styles from "./agents.module.css";

const setupSteps = [
  "In Claude, choose Customize → Connectors → Add → Add custom connector.",
  "Name it Harbor Desk and paste the URL. Keep detected OAuth settings or choose OAuth → Automatic registration (DCR). Then select Connect.",
  "Sign in with your Harbor staff account, review access and choose Allow. Back in Claude, try “List new Harbor requests.”",
  "In Claude Duet, use the same Claude account. Start with a read-only routine and keep write tools blocked or approval-gated.",
];

function errorMessage(issue: unknown) {
  return issue instanceof Error
    ? issue.message
    : "Couldn’t complete that. Please try again.";
}

function ConnectionTime({ value }: { value: string }) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <>Not available</>;
  return (
    <time dateTime={value}>
      {date.toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "long",
        timeZone: "America/New_York",
      })}
    </time>
  );
}

function RevokeDialog({
  connection,
  onClose,
  onRevoked,
}: {
  connection: StaffConnection;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);

  async function revoke() {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await revokeStaffConnection(connection.id);
      onRevoked();
      toast.success("Agent connection revoked");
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
        if (!open && !saving.current) onClose();
      }}
    >
      <AlertDialogContent className={dialog.dialog}>
        <header className={dialog.header}>
          <AlertDialogTitle className={dialog.title}>
            Revoke {connection.client_name} access?
          </AlertDialogTitle>
          <AlertDialogDescription className={dialog.muted}>
            This connection’s access and refresh credentials will stop working
            on the next request. It does not stop a request already in progress
            or erase data already read. Also disconnect in Claude and pause any
            unwanted Duet routines there.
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
            onClick={revoke}
          >
            {pending ? "Revoking…" : "Revoke access"}
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AdminAgents() {
  const [connections, setConnections] = useState<StaffConnection[] | null>(
    null,
  );
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [revoking, setRevoking] = useState<StaffConnection | null>(null);
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    listStaffConnections(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setConnections(value);
        setLoadError("");
      })
      .catch((issue) => {
        if (!controller.signal.aborted) setLoadError(errorMessage(issue));
      });
    return () => controller.abort();
  }, [retry]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(staffMcpResource);
      setCopyStatus("Connector URL copied.");
    } catch {
      setCopyStatus(
        "Couldn’t copy. Select the URL above and copy it manually.",
      );
    }
  }

  return (
    <section className={`${team.team} ${styles.workspace}`}>
      <header className={team.header}>
        <div>
          <h1>Agents</h1>
          <p>Connect Claude to Harbor Desk with your own staff access.</p>
        </div>
        <Button
          className={dialog.primary}
          render={
            <a
              href="https://claude.ai/customize/connectors"
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          Connect Claude Duet
        </Button>
      </header>
      <section aria-labelledby="agents-setup" className={styles.panel}>
        <div className={dialog.sectionHeader}>
          <h2 id="agents-setup">Set up Claude</h2>
        </div>
        <div className={styles.copyRow}>
          <label className={team.identity}>
            <strong>Harbor Desk connector URL</strong>
            <Input
              className={dialog.input}
              readOnly
              value={staffMcpResource}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <Button className={dialog.secondary} onClick={copyUrl}>
            Copy URL
          </Button>
        </div>
        <p role="status" className={styles.copyStatus}>
          {copyStatus}
        </p>
        <ol className={styles.steps}>
          {setupSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className={dialog.muted}>
          On Team or Enterprise, an owner adds Harbor Desk under Organization
          settings → Connectors first. Each staff member then connects
          separately.
        </p>
      </section>
      <section aria-labelledby="agents-connections">
        <div className={dialog.sectionHeader}>
          <h2 id="agents-connections">Connected agents</h2>
        </div>
        <p className={team.hint}>
          Revoke here to stop future Harbor access, then disconnect Harbor Desk
          in Claude and pause any Duet routines you no longer want.
        </p>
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
              Reload connections
            </Button>
          </div>
        ) : !connections ? (
          <p role="status">Loading connections…</p>
        ) : connections.length ? (
          <ul className={team.members} aria-label="Your connected agents">
            {connections.map((connection) => (
              <li className={team.member} key={connection.id}>
                <div className={team.identity}>
                  <strong>{connection.client_name}</strong>
                  <span>
                    Connected: <ConnectionTime value={connection.created_at} />
                  </span>
                  <span>
                    Expires: <ConnectionTime value={connection.expires_at} />
                  </span>
                  <span>Last used: Not available</span>
                  <span>
                    Background access:{" "}
                    {connection.scopes.includes("offline_access")
                      ? "On until expiry"
                      : "Off"}
                  </span>
                </div>
                <Button
                  className={dialog.secondary}
                  aria-label={`Revoke ${connection.client_name} access`}
                  onClick={() => setRevoking(connection)}
                >
                  Revoke access
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No connected agents. Set up Claude above to connect.</p>
        )}
      </section>
      {revoking && (
        <RevokeDialog
          connection={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={() => {
            setConnections(
              (current) =>
                current?.filter((item) => item.id !== revoking.id) ?? null,
            );
            setRevoking(null);
          }}
        />
      )}
    </section>
  );
}
