"use client";
import { useEffect, useSyncExternalStore } from "react";
import { createClient } from "../supabase/client";
import { conciergeEnabled } from "./config";
import {
  ConciergeSession,
  conciergeStorageKey,
  initialConciergeState,
} from "./session";
let singleton: ConciergeSession | null = null;
function session() {
  if (!singleton && typeof window !== "undefined" && conciergeEnabled()) {
    singleton = new ConciergeSession({
      storage: {
        getItem: (key) => window.localStorage.getItem(key),
        setItem: (key, value) => window.localStorage.setItem(key, value),
      },
      createClient,
      fetch: window.fetch.bind(window),
      url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
      key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      lock: async (action) =>
        navigator.locks
          ? await navigator.locks.request("harbor-concierge-draft-send", action)
          : Promise.reject(
              Error(
                "This browser cannot safely coordinate sends between tabs. Use a supported current browser.",
              ),
            ),
    });
    window.addEventListener("storage", (event) => {
      if (event.key === conciergeStorageKey) singleton?.refreshLocal();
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
