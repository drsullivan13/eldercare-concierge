"use client";
import { useEffect, useSyncExternalStore } from "react";
import { createClient } from "../supabase/client";
import { conciergeMode } from "./config";
import {
  ConciergeSession,
  conciergeLocalStorageKey,
  conciergeStorageKey,
  initialConciergeState,
} from "./session";
let singleton: ConciergeSession | null = null;
function session() {
  if (!singleton && typeof window !== "undefined") {
    const mode = conciergeMode();
    if (mode === "off") return null;
    const storage = {
      getItem: (key: string) => window.localStorage.getItem(key),
      setItem: (key: string, value: string) =>
        window.localStorage.setItem(key, value),
    };
    const storageKey =
      mode === "local" ? conciergeLocalStorageKey : conciergeStorageKey;
    singleton =
      mode === "local"
        ? new ConciergeSession({ storage, storageKey })
        : new ConciergeSession({
            storage,
            storageKey,
            createClient,
            fetch: window.fetch.bind(window),
            url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
            key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
            lock: async (action) =>
              navigator.locks
                ? await navigator.locks.request(
                    "harbor-concierge-draft-send",
                    action,
                  )
                : Promise.reject(
                    Error(
                      "This browser cannot safely coordinate sends between tabs. Use a supported current browser.",
                    ),
                  ),
          });
    window.addEventListener("storage", (event) => {
      if (event.key === storageKey) singleton?.refreshLocal();
    });
    window.addEventListener("pageshow", () => singleton?.refreshLocal());
  }
  return singleton;
}
const subscribe = (fn: () => void) => session()?.subscribe(fn) || (() => {});
const snapshot = () => singleton?.getSnapshot() || initialConciergeState;
const initial = () => initialConciergeState;
const actions = {
  createDraft: (...args: Parameters<ConciergeSession["createDraft"]>) =>
    session()?.createDraft(...args) || "",
  updateDraft: (...args: Parameters<ConciergeSession["updateDraft"]>) =>
    session()?.updateDraft(...args) || false,
  updateOriginal: (...args: Parameters<ConciergeSession["updateOriginal"]>) =>
    session()?.updateOriginal(...args) || false,
  acceptInterpretation: (id: string) =>
    session()?.acceptInterpretation(id) || false,
  keepEdits: (id: string) => session()?.keepEdits(id) || false,
  removeDraft: (id: string) => session()?.removeDraft(id) || false,
  setResume: (id: string | null) => session()?.setResume(id) || false,
  submit: (id: string) => session()?.submit(id) || Promise.resolve(null),
  checkOrRetry: (id: string) =>
    session()?.checkOrRetry(id) || Promise.resolve(null),
  readReceipt: (id: string) =>
    session()?.readReceipt(id) || Promise.resolve(null),
  loadInbox: () => session()?.loadInbox() || Promise.resolve(null),
  loadMore: () => session()?.loadMore() || Promise.resolve(null),
  signOut: () => session()?.signOut() || Promise.resolve(),
};
export function useConcierge() {
  const state = useSyncExternalStore(subscribe, snapshot, initial);
  useEffect(() => {
    void session()?.start();
  }, []);
  return { ...state, ...actions };
}
