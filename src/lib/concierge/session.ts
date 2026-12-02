import type { SupabaseClient } from "@supabase/supabase-js";
import {
  carePurposeWithoutSchedule,
  cleanText,
  interpretRequest,
  interpretTiming,
} from "./interpret";
import {
  exactJSON,
  intactAttempt,
  isUUID,
  parseReceipt,
  validateRequest,
  type ConciergeDraft,
  type ConciergeRequest,
  type FrozenAttempt,
  type Receipt,
  type ReceiptSummary,
} from "./model";

type AuthClient = Pick<SupabaseClient, "auth">;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
export const conciergeStorageKey = "harbor.concierge.drafts.v1";
export const conciergeLocalStorageKey = "harbor.concierge.drafts.local.v1";
type Disk = { version: 1; drafts: ConciergeDraft[]; resumeId: string | null };
export type ConciergeState = {
  drafts: ConciergeDraft[];
  owner: string | null;
  ready: boolean;
  busy: boolean;
  error: string;
  receipts: ReceiptSummary[];
  selectedReceipt: Receipt | null;
  hasMore: boolean;
  resumeId: string | null;
};
export const initialConciergeState: ConciergeState = {
  drafts: [],
  owner: null,
  ready: false,
  busy: false,
  error: "",
  receipts: [],
  selectedReceipt: null,
  hasMore: false,
  resumeId: null,
};
type LocalDependencies = {
  storage: Storage;
  storageKey?: string;
  uuid?: () => string;
};
type InboxDependencies = LocalDependencies & {
  createClient: () => Promise<AuthClient>;
  fetch: typeof fetch;
  url: string;
  key: string;
  lock?: <T>(action: () => Promise<T>) => Promise<T>;
};
type Dependencies = LocalDependencies | InboxDependencies;
class RPCError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export class ConciergeSession {
  private state: ConciergeState = initialConciergeState;
  private disk: Disk = { version: 1, drafts: [], resumeId: null };
  private listeners = new Set<() => void>();
  private client: AuthClient | null = null;
  private stopAuth?: () => void;
  private generation = 0;
  private active: AbortController | null = null;
  private started = false;
  private storageFailed = false;
  constructor(private deps: Dependencies) {}
  private storageKey() {
    return this.deps.storageKey || conciergeStorageKey;
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(patch: Partial<ConciergeState> = {}) {
    this.state = {
      ...this.state,
      ...patch,
      drafts: this.disk.drafts.filter(
        (d) =>
          d.owner === null ||
          d.owner ===
            (patch.owner === undefined ? this.state.owner : patch.owner),
      ),
      resumeId: this.disk.resumeId,
    };
    if (!this.state.drafts.some((d) => d.id === this.state.resumeId))
      this.state.resumeId = null;
    this.listeners.forEach((f) => f());
  }
  private error(message: string) {
    this.publish({ error: message });
  }
  private readDisk() {
    const raw = this.deps.storage.getItem(this.storageKey());
    if (!raw) return { version: 1, drafts: [], resumeId: null } as Disk;
    const v = JSON.parse(raw) as Disk;
    if (
      v.version !== 1 ||
      !Array.isArray(v.drafts) ||
      (v.resumeId !== null && !isUUID(v.resumeId)) ||
      v.drafts.some(
        (d) =>
          !isUUID(d.id) ||
          (d.owner !== null && !isUUID(d.owner)) ||
          typeof d.originalWords !== "string" ||
          !Number.isSafeInteger(d.revision) ||
          d.revision < 1 ||
          !Number.isSafeInteger(d.wordsRevision) ||
          d.wordsRevision < 1 ||
          !d.request ||
          d.request.version !== 1 ||
          (d.attempt &&
            (!intactAttempt(d.attempt) || d.attempt.accountId !== d.owner)),
      )
    )
      throw Error(
        "Saved drafts could not be read. Your stored data has been preserved; sending is disabled.",
      );
    return v;
  }
  refreshLocal = () => {
    try {
      this.disk = this.readDisk();
      this.storageFailed = false;
      this.publish();
    } catch (e) {
      this.storageFailed = true;
      this.error(
        e instanceof Error ? e.message : "Draft storage is unavailable.",
      );
    }
  };
  private save(next: Disk) {
    if (this.storageFailed)
      throw Error(
        "Draft storage is unavailable. Sending is disabled until your drafts can be safely saved.",
      );
    this.deps.storage.setItem(this.storageKey(), JSON.stringify(next));
    this.disk = next;
    this.publish({ error: "" });
  }
  private mutate(fn: (disk: Disk) => Disk): boolean {
    try {
      const disk = this.readDisk();
      const next = fn(disk);
      if (next !== disk) this.save(next);
      return true;
    } catch (e) {
      this.error(
        e instanceof Error
          ? e.message
          : "Could not save this draft on this browser.",
      );
      return false;
    }
  }
  private identity(owner: string | null) {
    if (owner === this.state.owner && this.state.ready) return;
    this.generation++;
    this.active?.abort();
    this.active = null;
    this.publish({
      owner,
      ready: true,
      busy: false,
      error: "",
      receipts: [],
      selectedReceipt: null,
      hasMore: false,
    });
  }
  async start() {
    if (this.started) return;
    this.started = true;
    this.refreshLocal();
    const deps = this.deps;
    if (!("createClient" in deps)) {
      // Local mode: no account and no network; drafts are usable at once.
      this.publish({ ready: true });
      return;
    }
    try {
      this.client = await deps.createClient();
      const {
        data: { subscription },
      } = this.client.auth.onAuthStateChange((_event, session) => {
        this.identity(
          session?.user && !session.user.is_anonymous ? session.user.id : null,
        );
      });
      this.stopAuth = () => subscription.unsubscribe();
      const generation = this.generation;
      const { data, error } = await this.client.auth.getUser();
      if (generation !== this.generation) return;
      if (error && error.name === "AuthRetryableFetchError") {
        this.publish({
          ready: true,
          error:
            "Account verification is unavailable. Your drafts remain on this browser.",
        });
        return;
      }
      this.identity(
        !error && data.user && !data.user.is_anonymous ? data.user.id : null,
      );
    } catch {
      this.publish({
        ready: true,
        error:
          "Account access is unavailable. Your drafts remain on this browser.",
      });
    }
  }
  createDraft = (
    words: string,
    context: Parameters<typeof interpretRequest>[1] = {},
  ): string => {
    const originalWords = cleanText(words);
    if (!originalWords) {
      this.error("Describe what you need before reviewing.");
      return "";
    }
    const id = (this.deps.uuid || (() => crypto.randomUUID()))();
    const r = interpretRequest(originalWords, context);
    const draft: ConciergeDraft = {
      id,
      owner: this.state.owner,
      originalWords,
      request: r.request,
      revision: 1,
      wordsRevision: 1,
      updatedAt: new Date().toISOString(),
      edited: false,
      needsDateReview: r.needsDateReview,
    };
    return this.mutate((d) => ({
      ...d,
      drafts: [...d.drafts, draft],
      resumeId: id,
    }))
      ? id
      : "";
  };
  private edit(
    id: string,
    fn: (draft: ConciergeDraft) => ConciergeDraft | undefined,
  ): boolean {
    if (this.state.busy) return false;
    return this.mutate((disk) => {
      const draft = disk.drafts.find(
        (d) =>
          d.id === id && (d.owner === null || d.owner === this.state.owner),
      );
      if (!draft) throw Error("This draft is not available for this account.");
      if (draft.attempt)
        throw Error(
          "Check or retry the earlier send before editing this request.",
        );
      if (draft.receiptId)
        throw Error(
          "Sent requests are read-only. Start another request to make a new one.",
        );
      const changed = fn(structuredClone(draft));
      if (!changed) return disk;
      return {
        ...disk,
        drafts: disk.drafts.map((d) =>
          d.id === id
            ? {
                ...changed,
                revision: d.revision + 1,
                updatedAt: new Date().toISOString(),
              }
            : d,
        ),
      };
    });
  }
  updateDraft = (
    id: string,
    request: ConciergeRequest,
    timingReviewed = false,
  ): boolean =>
    this.edit(id, (d) => {
      const timingChanged =
        exactJSON(d.request.timing) !== exactJSON(request.timing);
      let what = request.what;
      if (
        timingReviewed &&
        timingChanged &&
        !d.edited &&
        request.what === d.request.what &&
        request.what === d.originalWords &&
        d.request.originalWords === d.originalWords &&
        request.originalWords === d.originalWords
      ) {
        // Repair the untouched purpose of an older draft only during a timing edit.
        let inferredTiming = d.request.timing;
        if (
          inferredTiming.kind === "unspecified" &&
          d.needsDateReview &&
          request.timing.kind === "recurring"
        ) {
          const clarified = interpretTiming(d.originalWords, {
            serviceTimeZone: request.timing.timeZone,
          });
          if (!clarified.questions.length) inferredTiming = clarified.timing;
        }
        what =
          carePurposeWithoutSchedule(d.originalWords, inferredTiming) ?? what;
      }
      return {
        ...d,
        request: what === request.what ? request : { ...request, what },
        originalWords: request.originalWords,
        wordsRevision:
          d.wordsRevision + (request.originalWords === d.originalWords ? 0 : 1),
        edited: true,
        needsDateReview:
          timingReviewed || timingChanged ? false : d.needsDateReview,
      };
    });
  updateOriginal = (
    id: string,
    words: string,
    context: Parameters<typeof interpretRequest>[1] = {},
  ): boolean =>
    this.edit(id, (d) => {
      const originalWords = cleanText(words);
      if (originalWords === d.originalWords) return;
      const r = interpretRequest(originalWords, context);
      return {
        ...d,
        originalWords,
        wordsRevision: d.wordsRevision + 1,
        request: d.edited
          ? { ...d.request, originalWords }
          : { ...r.request, providerPreference: d.request.providerPreference },
        interpretationConflict: d.edited ? r.request : undefined,
        needsDateReview: r.needsDateReview,
      };
    });
  acceptInterpretation = (id: string): boolean =>
    this.edit(id, (d) => ({
      ...d,
      request: d.interpretationConflict
        ? {
            ...d.interpretationConflict,
            providerPreference: d.request.providerPreference,
          }
        : d.request,
      interpretationConflict: undefined,
      edited: false,
    }));
  keepEdits = (id: string): boolean =>
    this.edit(id, (d) => ({ ...d, interpretationConflict: undefined }));
  removeDraft = (id: string): boolean => {
    if (this.state.busy) return false;
    return this.mutate((disk) => {
      const draft = disk.drafts.find(
        (d) =>
          d.id === id && (d.owner === null || d.owner === this.state.owner),
      );
      if (!draft) throw Error("This draft is not available.");
      if (draft.attempt)
        throw Error(
          "Check or retry the earlier send before removing its local draft.",
        );
      return {
        ...disk,
        drafts: disk.drafts.filter((d) => d.id !== id),
        resumeId: disk.resumeId === id ? null : disk.resumeId,
      };
    });
  };
  setResume = (id: string | null): boolean =>
    this.mutate((disk) => {
      if (id && !this.state.drafts.some((d) => d.id === id))
        throw Error("This draft is not available.");
      return { ...disk, resumeId: id };
    });
  private async rpc(
    name: string,
    body: string,
    signal: AbortSignal,
    owner: string,
  ) {
    const deps = this.deps;
    if (!("createClient" in deps))
      throw Error("The shared inbox is not available in local mode.");
    if (!this.client) throw Error("Sign in before using your inbox.");
    const { data, error } = await this.client.auth.getSession();
    if (
      error ||
      !data.session ||
      data.session.user.id !== owner ||
      owner !== this.state.owner
    ) {
      if (owner === this.state.owner) {
        this.identity(null);
        this.error(
          "Sign in again to the same account. Your unsent request is preserved.",
        );
      }
      throw new RPCError(
        401,
        "PT401",
        "Sign in again to this account. Your unsent request is preserved.",
      );
    }
    const response = await deps.fetch(`${deps.url}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: deps.key,
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Profile": "harbor_inbox_api",
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body,
      cache: "no-store",
      signal,
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && owner === this.state.owner) {
        this.identity(null);
        this.error(
          "Sign in again to the same account. Your unsent request is preserved.",
        );
      }
      throw new RPCError(
        response.status,
        typeof value?.code === "string" ? value.code : "",
        response.status === 401
          ? "Sign in again to the same account. Your unsent request is preserved."
          : response.status === 409
            ? "This send conflicts with a saved request. Check the original receipt before continuing."
            : response.status === 422
              ? `Review this request before sending: ${value?.details || ""} ${value?.hint || "unsupported request"}`
              : "Harbor could not confirm this request. Check or retry when you are ready.",
      );
    }
    return value as unknown;
  }
  private async interaction<T>(
    fn: (
      owner: string,
      signal: AbortSignal,
      current: () => boolean,
    ) => Promise<T>,
  ): Promise<T | null> {
    if (this.state.busy || !this.state.owner || !this.state.ready) return null;
    const owner = this.state.owner;
    const generation = this.generation;
    const controller = new AbortController();
    this.active = controller;
    const timeout = setTimeout(() => controller.abort(), 30_000);
    this.publish({ busy: true, error: "" });
    const current = () =>
      generation === this.generation &&
      this.state.owner === owner &&
      this.active === controller;
    try {
      return await fn(owner, controller.signal, current);
    } catch (e) {
      if (current())
        this.error(
          controller.signal.aborted
            ? "Harbor could not confirm this request. Your reviewed copy is preserved. Check or retry when you are ready."
            : e instanceof Error
              ? e.message
              : "Harbor could not confirm this request. Check or retry.",
        );
      return null;
    } finally {
      clearTimeout(timeout);
      if (current()) {
        this.active = null;
        this.publish({ busy: false });
      }
    }
  }
  private async submitFrozen(
    attempt: FrozenAttempt,
    draftId: string,
    owner: string,
    signal: AbortSignal,
    current: () => boolean,
  ) {
    try {
      return await this.rpc("submit_request", attempt.bodyJSON, signal, owner);
    } catch (e) {
      // These transaction-rejecting inbox errors cannot have stored a row.
      // Timeouts, conflicts and all unknown results keep the frozen attempt.
      if (
        current() &&
        e instanceof RPCError &&
        [
          [400, "PT400"],
          [413, "PT413"],
          [422, "PT422"],
        ].some(([status, code]) => e.status === status && e.code === code)
      ) {
        this.mutate((disk) => ({
          ...disk,
          drafts: disk.drafts.map((d) =>
            d.id === draftId && d.attempt?.submissionId === attempt.submissionId
              ? { ...d, attempt: undefined }
              : d,
          ),
        }));
      }
      throw e;
    }
  }
  private async accept(
    value: unknown,
    attempt: FrozenAttempt,
    draftId: string,
    current: () => boolean,
  ): Promise<Receipt | null> {
    if (!current()) return null;
    const receipt = parseReceipt(value);
    if (
      receipt.submissionId !== attempt.submissionId ||
      exactJSON(receipt.request) !== attempt.requestJSON
    )
      throw Error(
        "The returned receipt does not match the reviewed request. The send remains unresolved.",
      );
    const saved = this.mutate((disk) => ({
      ...disk,
      drafts: disk.drafts.map((d) =>
        d.id === draftId && d.attempt?.submissionId === attempt.submissionId
          ? { ...d, attempt: undefined, receiptId: receipt.receiptId }
          : d,
      ),
    }));
    if (!saved) return null;
    this.publish({
      selectedReceipt: receipt,
      receipts: [
        {
          receiptId: receipt.receiptId,
          submissionId: receipt.submissionId,
          receivedAt: receipt.receivedAt,
          contractVersion: 1,
          title: receipt.request.title,
        },
        ...this.state.receipts.filter((r) => r.receiptId !== receipt.receiptId),
      ],
    });
    return receipt;
  }
  private async withLock<T>(fn: () => Promise<T>): Promise<T | null> {
    const lock = "lock" in this.deps ? this.deps.lock : undefined;
    try {
      return await (lock ? lock(fn) : fn());
    } catch (e) {
      this.error(
        e instanceof Error
          ? e.message
          : "This browser could not safely start the send.",
      );
      return null;
    }
  }
  submit = async (id: string): Promise<Receipt | null> => {
    const reviewed = this.state.drafts.find((d) => d.id === id);
    return this.withLock(() =>
      this.interaction(async (owner, signal, current) => {
        const disk = this.readDisk();
        const draft = disk.drafts.find(
          (d) => d.id === id && (d.owner === null || d.owner === owner),
        );
        if (!draft) throw Error("This draft is not available.");
        if (
          !reviewed ||
          reviewed.revision !== draft.revision ||
          reviewed.wordsRevision !== draft.wordsRevision ||
          exactJSON(reviewed.request) !== exactJSON(draft.request)
        ) {
          this.disk = disk;
          this.publish();
          throw Error(
            "This draft changed in another tab. Review its latest details before sending.",
          );
        }
        if (draft.attempt)
          throw Error("Check or retry the earlier send to avoid a duplicate.");
        if (draft.receiptId)
          throw Error("This request was already saved. Open its receipt.");
        if (draft.interpretationConflict)
          throw Error("Review the changed interpretation before sending.");
        if (draft.needsDateReview)
          throw Error(
            "Review the service time zone and requested date before sending.",
          );
        const validation = validateRequest(draft.request);
        if (!validation.ok) throw Error(validation.error);
        const requestJSON = exactJSON(draft.request);
        const submissionId = (
          this.deps.uuid || (() => crypto.randomUUID())
        )().toLowerCase();
        const attempt: FrozenAttempt = {
          accountId: owner,
          submissionId,
          revision: draft.revision,
          wordsRevision: draft.wordsRevision,
          serializerVersion: 1,
          requestJSON,
          bodyJSON: exactJSON({
            submission_id: submissionId,
            request: draft.request,
          }),
        };
        this.save({
          ...disk,
          drafts: disk.drafts.map((d) =>
            d.id === id ? { ...d, owner, attempt } : d,
          ),
        });
        if (!current()) return null;
        const response = await this.submitFrozen(
          attempt,
          id,
          owner,
          signal,
          current,
        );
        return this.accept(response, attempt, id, current);
      }),
    );
  };
  checkOrRetry = async (id: string): Promise<Receipt | null> =>
    this.withLock(() =>
      this.interaction(async (owner, signal, current) => {
        const draft = this.readDisk().drafts.find(
          (d) => d.id === id && d.owner === owner,
        );
        const attempt = draft?.attempt;
        if (!draft || !attempt || !intactAttempt(attempt))
          throw Error("No intact pending send is available for this account.");
        let response: unknown;
        try {
          response = await this.rpc(
            "read_request_by_submission",
            exactJSON({ submission_id: attempt.submissionId }),
            signal,
            owner,
          );
        } catch (e) {
          if (
            !(
              e instanceof RPCError &&
              e.status === 404 &&
              e.code === "PT404"
            ) ||
            !current()
          )
            throw e;
          response = await this.submitFrozen(
            attempt,
            id,
            owner,
            signal,
            current,
          );
        }
        return this.accept(response, attempt, id, current);
      }),
    );
  readReceipt = async (id: string): Promise<Receipt | null> =>
    this.interaction(async (owner, signal, current) => {
      if (!isUUID(id)) throw Error("Invalid receipt.");
      const receipt = parseReceipt(
        await this.rpc(
          "read_request",
          exactJSON({ receipt_id: id }),
          signal,
          owner,
        ),
      );
      if (receipt.receiptId.toLowerCase() !== id.toLowerCase())
        throw Error("The returned receipt does not match this request.");
      if (!current()) return null;
      this.publish({ selectedReceipt: receipt });
      return receipt;
    });
  private async page(append: boolean) {
    return this.interaction(async (owner, signal, current) => {
      const last = this.state.receipts.at(-1);
      if (append && (!last || !this.state.hasMore)) return false;
      const value = (await this.rpc(
        append ? "list_requests_page" : "list_requests",
        exactJSON(
          append
            ? {
                before_received_at: last!.receivedAt,
                before_receipt_id: last!.receiptId,
              }
            : {},
        ),
        signal,
        owner,
      )) as { items: ReceiptSummary[]; hasMore: boolean };
      if (
        !value ||
        !Array.isArray(value.items) ||
        typeof value.hasMore !== "boolean" ||
        value.items.some(
          (v) =>
            !isUUID(v.receiptId) ||
            !isUUID(v.submissionId) ||
            v.contractVersion !== 1 ||
            typeof v.title !== "string" ||
            !Number.isFinite(Date.parse(v.receivedAt)),
        )
      )
        throw Error("Harbor returned an invalid inbox. Try loading it again.");
      if (!current()) return false;
      const items = append
        ? [...this.state.receipts, ...value.items]
        : value.items;
      this.publish({
        receipts: items.filter(
          (r, i) => items.findIndex((v) => v.receiptId === r.receiptId) === i,
        ),
        hasMore: value.hasMore,
      });
      return true;
    });
  }
  loadInbox = async () => this.page(false);
  loadMore = async () => this.page(true);
  signOut = async () => {
    const client = this.client;
    this.identity(null);
    if (client) {
      const { error } = await client.auth.signOut();
      if (error)
        this.error(
          "Sign-out could not be confirmed. Try again from your account.",
        );
    }
  };
  dispose() {
    this.generation++;
    this.active?.abort();
    this.stopAuth?.();
    this.listeners.clear();
  }
}
