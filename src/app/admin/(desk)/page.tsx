import { Inbox } from "lucide-react";

export default function AdminPage() {
  return (
    <section
      className="grid min-h-64 content-center justify-items-center gap-3 p-6 text-center text-sm text-muted-foreground"
      aria-label="Request workspace"
    >
      <Inbox size={32} strokeWidth={1.3} aria-hidden />
      <h2 className="text-lg font-semibold text-foreground">
        Select a request
      </h2>
      <p>
        Choose a request from the inbox to see its owner, next step and
        activity.
      </p>
    </section>
  );
}
