"use client";

import { useEffect, useState } from "react";
import { parseDraft, type Intake } from "./intake";
import { useAccount } from "./use-account";

const storageKey = "harbor.request.draft.v1";
const lifetime = 7 * 86_400_000;
const encoder = new TextEncoder();
type Owner = string | null;
type Pointer = { id: string; ownerHash: string | null; expires: number };
type Sealed = {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
type Saved = NonNullable<ReturnType<typeof parseDraft>>;

async function hash(owner: Owner) {
  if (!owner) return null;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(owner));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// One record holds the structured-cloned key and ciphertext. Resolve writes at commit,
// before a login redirect or a route change can tear down this document.
function transaction<T>(
  db: IDBDatabase,
  run: (store: IDBObjectStore) => IDBRequest<T>,
) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("draft", "readwrite");
    const request = run(tx.objectStore("draft"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

async function discard(db: IDBDatabase) {
  await transaction(db, (store) => store.clear());
  localStorage.removeItem(storageKey);
  window.clearTimeout(expiryTimer);
}

let expiryTimer: number | undefined;
function scheduleExpiry(expires: number) {
  window.clearTimeout(expiryTimer);
  expiryTimer = window.setTimeout(
    () => {
      // Recheck inside the lock in case another tab replaced the draft.
      void withDraft(async () => null);
    },
    Math.max(0, expires - Date.now()),
  );
}

// Serialize keystrokes, restores and sign-out across tabs, including the asynchronous crypto.
async function withDraft<T>(
  run: (db: IDBDatabase, pointer: Pointer | null) => Promise<T>,
) {
  try {
    return await navigator.locks.request(storageKey, async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(storageKey, 1);
        open.onupgradeneeded = () => open.result.createObjectStore("draft");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        const raw = localStorage.getItem(storageKey);
        let pointer: Pointer | null = null;
        if (raw) {
          try {
            pointer = JSON.parse(raw);
          } catch {
            /* Discard damaged storage below. */
          }
          if (
            !pointer ||
            typeof pointer.id !== "string" ||
            !(
              pointer.ownerHash === null ||
              typeof pointer.ownerHash === "string"
            ) ||
            !Number.isFinite(pointer.expires) ||
            pointer.expires <= Date.now()
          ) {
            await discard(db);
            pointer = null;
          } else scheduleExpiry(pointer.expires);
        }
        return await run(db, pointer);
      } finally {
        db.close();
      }
    });
  } catch {
    // Never fall back to plaintext if secure storage is unavailable.
    return null;
  }
}

async function seal(
  db: IDBDatabase,
  pointer: Pointer,
  saved: Saved,
  existingKey?: CryptoKey,
) {
  const key =
    existingKey ??
    (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = JSON.stringify(pointer);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(raw) },
    key,
    encoder.encode(JSON.stringify(saved)),
  );
  await transaction(db, (store) => {
    store.clear();
    return store.put({ key, iv, ciphertext }, pointer.id);
  });
  try {
    localStorage.setItem(storageKey, raw);
  } catch (error) {
    await discard(db);
    throw error;
  }
  scheduleExpiry(pointer.expires);
}

export function storeDraft(owner: Owner, draft: Intake, send = false) {
  return withDraft(async (db, pointer) => {
    const ownerHash = await hash(owner);
    if (pointer && pointer.ownerHash !== ownerHash && owner) return false;
    const current = pointer?.ownerHash === ownerHash ? pointer : null;
    const previous: Sealed | undefined = current
      ? await transaction(db, (store) => store.get(current.id))
      : undefined;
    await seal(
      db,
      current ?? {
        id: crypto.randomUUID(),
        ownerHash,
        expires: Date.now() + lifetime,
      },
      { draft, send },
      previous?.key,
    );
    return true;
  });
}

export function clearStoredDraft(owner?: string) {
  return withDraft(async (db, pointer) => {
    if (!owner || pointer?.ownerHash === (await hash(owner))) await discard(db);
  });
}

export async function bindDraftOwner(owner: string) {
  await restore(owner, true);
}

function restore(owner: Owner, bindOnly = false) {
  return withDraft(async (db, pointer) => {
    if (!pointer) {
      // A crash between the IndexedDB commit and the pointer write can leave an orphan.
      await discard(db);
      return null;
    }
    const ownerHash = await hash(owner);
    if (bindOnly && pointer.ownerHash === ownerHash) return null;
    if (pointer.ownerHash && pointer.ownerHash !== ownerHash) {
      // An expired session hides the draft. A different signed-in account discards it.
      if (owner) await discard(db);
      return null;
    }
    let saved: Saved | null = null;
    try {
      const { key, iv, ciphertext }: Sealed = await transaction(db, (store) =>
        store.get(pointer.id),
      );
      const plaintext = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: encoder.encode(JSON.stringify(pointer)),
        },
        key,
        ciphertext,
      );
      saved = parseDraft(new TextDecoder().decode(plaintext));
    } catch {
      /* Missing or unauthenticated records cannot be resumed. */
    }
    if (!saved) {
      await discard(db);
      return null;
    }
    if (!pointer.ownerHash && ownerHash) {
      // Replace the anonymous key and bind the entire draft, including send intent.
      await seal(db, { ...pointer, ownerHash }, saved);
    }
    return saved;
  });
}

export function useStoredDraft() {
  const { ready, owner } = useAccount();
  const [loaded, setLoaded] = useState<{ owner: Owner; saved: Saved | null }>();
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void restore(owner).then((saved) => {
      if (live) setLoaded({ owner, saved });
    });
    return () => {
      live = false;
    };
  }, [ready, owner]);
  return ready && loaded?.owner === owner ? loaded : undefined;
}
