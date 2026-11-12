"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { MeliAppKey } from "@/lib/meli/config";

type AccountContextValue = { appKey: MeliAppKey; selectAccount: (appKey: MeliAppKey) => void };
const AccountContext = createContext<AccountContextValue | null>(null);
const STORAGE_KEY = "meli-returns-account";

function valid(value: string | null): value is MeliAppKey {
  return value === "tl-puma" || value === "latin-brands";
}

export function MeliAccountProvider({ children }: { children: React.ReactNode }) {
  const [appKey, setAppKey] = useState<MeliAppKey>("tl-puma");

  useEffect(() => {
    const queryValue = new URL(window.location.href).searchParams.get("account");
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const initial = valid(queryValue) ? queryValue : valid(stored) ? stored : "tl-puma";
    window.localStorage.setItem(STORAGE_KEY, initial);
    if (!valid(queryValue)) {
      const url = new URL(window.location.href);
      url.searchParams.set("account", initial);
      window.history.replaceState(window.history.state, "", url);
    }
    const timer = window.setTimeout(() => setAppKey(initial), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const value = useMemo(() => ({
    appKey,
    selectAccount(next: MeliAppKey) {
      setAppKey(next);
      window.localStorage.setItem(STORAGE_KEY, next);
      const url = new URL(window.location.href);
      url.searchParams.set("account", next);
      window.history.replaceState(window.history.state, "", url);
    },
  }), [appKey]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useMeliAccount() {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useMeliAccount debe usarse dentro de MeliAccountProvider.");
  return value;
}
