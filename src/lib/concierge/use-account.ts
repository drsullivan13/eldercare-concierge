"use client";

import { useEffect, useState } from "react";
import { ACCOUNTS_ENABLED } from "../features";
import { createClient } from "../supabase/client";

export function useAccount() {
  const [account, setAccount] = useState<{
    owner: string | null;
    ready: boolean;
  }>({ owner: null, ready: !ACCOUNTS_ENABLED });

  useEffect(() => {
    if (!ACCOUNTS_ENABLED) return;
    let live = true;
    let stop = () => {};
    createClient()
      .then((client) => {
        const { data } = client.auth.onAuthStateChange((_event, session) => {
          if (live)
            setAccount({ owner: session?.user.id ?? null, ready: true });
        });
        stop = () => data.subscription.unsubscribe();
        if (!live) stop();
      })
      .catch(() => {
        if (live) setAccount({ owner: null, ready: true });
      });
    return () => {
      live = false;
      stop();
    };
  }, []);

  return account;
}
