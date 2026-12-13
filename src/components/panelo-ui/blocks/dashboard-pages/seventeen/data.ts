/* -------------------------------------------------------------------------- */
/*  A company record in Arcwell, a CRM: Panelo, a UI-blocks company that      */
/*  just signed. Its people, its facts, and everything logged against it,      */
/*  grouped from what's coming up (soonest first) back through the past        */
/*  (newest first). Tab badges and filter counts are counted from these rows.  */
/* -------------------------------------------------------------------------- */

export const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

/** The workspaces you can switch between; each is the Panelo UI star on its own tile. */
export const WORKSPACES = [
  {
    id: "panelo-hq",
    name: "Panelo HQ",
    members: "12 members",
    tile: "bg-foreground text-background",
  },
  {
    id: "panelo-eu",
    name: "Panelo EU",
    members: "5 members",
    tile: "bg-(--tone-violet-solid) text-white",
  },
  {
    id: "sandbox",
    name: "Sandbox",
    members: "Just you",
    tile: "bg-[oklch(0.55_0.01_260)] text-white",
  },
] as const;
export type WorkspaceId = (typeof WORKSPACES)[number]["id"];

export type PersonId =
  | "livia"
  | "john"
  | "aspen"
  | "ann"
  | "maria"
  | "oskar"
  | "jaydon"
  | "kianna"
  | "noor"
  | "theo";
/** No `avatar` draws initials on a neutral tint. */
export type Person = {
  name: string;
  avatar?: string;
  role: string;
  email: string;
};

export const PEOPLE: Record<PersonId, Person> = {
  livia: {
    name: "Livia Saris",
    avatar: "https://www.paneloui.com/avatars/livia-saris.webp",
    role: "Account Executive",
    email: "livia@arcwell.io",
  },
  john: {
    name: "John Clarkson",
    avatar: "https://www.paneloui.com/avatars/john-clarkson.webp",
    role: "Solutions Engineer",
    email: "john@arcwell.io",
  },
  aspen: {
    name: "Aspen Lubin",
    avatar: "https://www.paneloui.com/avatars/aspen-lubin.webp",
    role: "Customer Success",
    email: "aspen@arcwell.io",
  },
  ann: {
    name: "Ann Press",
    avatar: "https://www.paneloui.com/avatars/ann-press.webp",
    role: "Security Engineer",
    email: "ann@arcwell.io",
  },
  maria: {
    name: "Maria Lubin",
    avatar: "https://www.paneloui.com/avatars/maria-lubin.webp",
    role: "Co-founder & CEO",
    email: "maria@paneloui.com",
  },
  oskar: {
    name: "Oskar Brandt",
    role: "Head of Design Systems",
    email: "oskar@paneloui.com",
  },
  jaydon: {
    name: "Jaydon Aminoff",
    avatar: "https://www.paneloui.com/avatars/jaydon-aminoff.webp",
    role: "VP Finance",
    email: "jaydon@paneloui.com",
  },
  kianna: {
    name: "Kianna Vaccaro",
    avatar: "https://www.paneloui.com/avatars/kianna-vaccaro.webp",
    role: "Head of IT",
    email: "kianna@paneloui.com",
  },
  noor: {
    name: "Noor Haddad",
    role: "Engineering Manager",
    email: "noor@paneloui.com",
  },
  theo: {
    name: "Theo Lindqvist",
    role: "Developer Advocate",
    email: "theo@paneloui.com",
  },
};
export const ME: PersonId = "livia";

export const initials = (name: string) =>
  name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2);

export type Strength = "Very strong" | "Strong" | "Good" | "Weak";
export type Stage = "Proposal" | "Negotiation" | "Won";

export const company = {
  name: "Panelo",
  domain: "paneloui.com",
  about:
    "Panelo ships production-ready React blocks, full-page templates and a design system to product teams, in a UI SDK and a Base UI edition from one source. On the Enterprise plan since December.",
  categories: ["Developer tools", "B2B", "SaaS"],
  location: "Copenhagen, Denmark",
  employees: "201–500",
  arr: "$10M–$50M",
  founded: "2019",
  owner: "livia" as PersonId,
  /** Who on your side knows them best, and the evidence behind it. */
  strength: {
    level: "Very strong" as Strength,
    with: "livia" as PersonId,
    basis: "52 emails and 7 meetings in the last 90 days",
  },
  lastEmail: { from: "maria" as PersonId, when: "2 days ago" },
  deal: {
    name: "Enterprise plan",
    seats: 180,
    value: 186000,
    stage: "Won" as Stage,
    closed: "Dec 2",
  },
  lists: [
    { name: "Onboarding", status: "Kickoff" },
    { name: "Enterprise customers", status: "Active" },
  ],
  /** People at the company (the Team tab), closest first. */
  team: [
    { id: "maria", strength: "Very strong" },
    { id: "oskar", strength: "Strong" },
    { id: "kianna", strength: "Strong" },
    { id: "jaydon", strength: "Good" },
    { id: "noor", strength: "Weak" },
    { id: "theo", strength: "Weak" },
  ] satisfies { id: PersonId; strength: Strength }[],
};

/* -------------------------------- Activity -------------------------------- */

export type Rsvp = "yes" | "maybe" | "pending";

/** `at` is local time (no zone) so the server and the browser agree; `when` is how the row says it. */
type Base = { id: string; at: string; when: string };
export type Item = Base &
  (
    | {
        kind: "event";
        title: string;
        time: string;
        status: "Scheduled" | "Completed";
        guests: { id: PersonId; rsvp: Rsvp }[];
      }
    | { kind: "task"; actor: PersonId; title: string; done: boolean }
    | { kind: "file"; actor: PersonId; file: string }
    | { kind: "list"; actor: PersonId; list: string }
    | { kind: "comment"; actor: PersonId; text: string }
    | { kind: "note"; actor: PersonId; title: string; text: string }
    | {
        kind: "email";
        actor: PersonId;
        subject: string;
        snippet: string;
        replies?: number;
      }
    | { kind: "stage"; actor: PersonId; deal: string; from: Stage; to: Stage }
  );
export type Kind = Item["kind"];

export type Group = {
  id: string;
  label: string;
  upcoming?: boolean;
  year?: number;
  items: Item[];
};

export const groups: Group[] = [
  {
    id: "upcoming",
    label: "Upcoming",
    upcoming: true,
    items: [
      {
        id: "e1",
        kind: "event",
        at: "2026-12-04T15:00",
        when: "Tomorrow",
        title: "Panelo × Arcwell: rollout planning",
        time: "3:00 PM – 3:45 PM",
        status: "Scheduled",
        guests: [
          { id: "maria", rsvp: "yes" },
          { id: "oskar", rsvp: "yes" },
          { id: "livia", rsvp: "yes" },
          { id: "aspen", rsvp: "yes" },
          { id: "john", rsvp: "maybe" },
          { id: "kianna", rsvp: "pending" },
          { id: "jaydon", rsvp: "pending" },
        ],
      },
      {
        id: "t1",
        kind: "task",
        at: "2026-12-07T12:00",
        when: "Due Mon",
        actor: "ann",
        title: "Send the SSO setup guide to Kianna",
        done: false,
      },
      {
        id: "e2",
        kind: "event",
        at: "2026-12-10T10:00",
        when: "Dec 10",
        title: "Admin training: SSO and roles",
        time: "10:00 AM – 11:00 AM",
        status: "Scheduled",
        guests: [
          { id: "aspen", rsvp: "yes" },
          { id: "kianna", rsvp: "yes" },
          { id: "oskar", rsvp: "maybe" },
          { id: "ann", rsvp: "pending" },
        ],
      },
      {
        id: "t2",
        kind: "task",
        at: "2027-01-06T12:00",
        when: "Due Jan 6",
        actor: "aspen",
        title: "Run the 30-day health check",
        done: false,
      },
    ],
  },
  {
    id: "this-week",
    label: "This week",
    year: 2026,
    items: [
      {
        id: "f1",
        kind: "file",
        at: "2026-12-03T12:04",
        when: "2 hours ago",
        actor: "aspen",
        file: "panelo-msa-countersigned.pdf",
      },
      {
        id: "l1",
        kind: "list",
        at: "2026-12-03T11:40",
        when: "2 hours ago",
        actor: "aspen",
        list: "Onboarding",
      },
      {
        id: "c1",
        kind: "comment",
        at: "2026-12-02T17:20",
        when: "1 day ago",
        actor: "john",
        text: "Contract is countersigned. Aspen owns onboarding from here: SSO goes live first, then the design team joins in week two.",
      },
      {
        id: "s1",
        kind: "stage",
        at: "2026-12-02T16:55",
        when: "1 day ago",
        actor: "livia",
        deal: "Enterprise plan",
        from: "Negotiation",
        to: "Won",
      },
      {
        id: "m1",
        kind: "email",
        at: "2026-12-01T09:12",
        when: "2 days ago",
        actor: "maria",
        subject: "Re: Countersigned MSA",
        snippet:
          "Signed copy attached. The team is keen to start. Could admin training land before our holiday freeze on the 18th?",
        replies: 4,
      },
    ],
  },
  {
    id: "last-week",
    label: "Last week",
    year: 2026,
    items: [
      {
        id: "m2",
        kind: "email",
        at: "2026-11-26T15:30",
        when: "Nov 26",
        actor: "livia",
        subject: "Proposal: Enterprise plan for 180 seats",
        snippet:
          "Pricing for 180 seats with the SSO add-on, a 12-month term and today’s price locked through Q3.",
      },
      {
        id: "n1",
        kind: "note",
        at: "2026-11-25T11:05",
        when: "Nov 25",
        actor: "ann",
        title: "Security review",
        text: "Kianna needs SAML SSO and audit-log export on day one. SCIM can follow in Q1; our SOC 2 Type II report covers the rest.",
      },
      {
        id: "e3",
        kind: "event",
        at: "2026-11-24T14:00",
        when: "Nov 24",
        title: "Pricing walkthrough",
        time: "2:00 PM – 2:45 PM",
        status: "Completed",
        guests: [
          { id: "livia", rsvp: "yes" },
          { id: "maria", rsvp: "yes" },
          { id: "jaydon", rsvp: "yes" },
        ],
      },
    ],
  },
  {
    id: "november",
    label: "Earlier in November",
    year: 2026,
    items: [
      {
        id: "t3",
        kind: "task",
        at: "2026-11-12T10:00",
        when: "Nov 12",
        actor: "livia",
        title: "Send the security questionnaire",
        done: true,
      },
      {
        id: "m3",
        kind: "email",
        at: "2026-11-04T08:45",
        when: "Nov 4",
        actor: "maria",
        subject: "Intro: who owns the rollout",
        snippet:
          "Looping in Jaydon for budget and Kianna for IT. Oskar will lead the migration of our component library.",
      },
    ],
  },
  {
    id: "december-2025",
    label: "December",
    year: 2025,
    items: [
      {
        id: "l2",
        kind: "list",
        at: "2025-12-10T09:30",
        when: "Dec 10, 2025",
        actor: "livia",
        list: "Prospects",
      },
    ],
  },
];

/* --------------------------------- Filters -------------------------------- */

/** What the Filters menu and the tabs sort rows by. A filter can cover several kinds of row. */
export type Filter =
  "events" | "emails" | "notes" | "files" | "tasks" | "changes";
export const FILTERS: { id: Filter; label: string; kinds: Kind[] }[] = [
  { id: "events", label: "Meetings", kinds: ["event"] },
  { id: "emails", label: "Emails", kinds: ["email"] },
  { id: "notes", label: "Notes and comments", kinds: ["note", "comment"] },
  { id: "files", label: "Files", kinds: ["file"] },
  { id: "tasks", label: "Tasks", kinds: ["task"] },
  { id: "changes", label: "Record changes", kinds: ["list", "stage"] },
];

export const kindsOf = (ids: Filter[]) =>
  FILTERS.filter((f) => ids.includes(f.id)).flatMap((f) => f.kinds);
export const allItems = groups.flatMap((g) => g.items);
export const countOf = (kinds: Kind[]) =>
  allItems.filter((i) => kinds.includes(i.kind)).length;
/** Keeps the rows of `kinds`, dropping groups left empty. */
export const cut = (kinds: Kind[]) =>
  groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => kinds.includes(i.kind)),
    }))
    .filter((g) => g.items.length > 0);

export const usd = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
