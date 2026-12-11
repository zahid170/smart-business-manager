import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getWorkspace, postPayment, postSale, setLanguage } from "@/lib/sbm/api";
import type { Entitlement } from "@/lib/sbm/entitlement";
import { formatMoney } from "@/lib/sbm/finance";
import { humanize, translate, type CopyKey } from "@/lib/sbm/i18n";
import { loadQueue, patchQueue, removeQueued, shouldQueue, type QueueItem } from "@/lib/sbm/offline";

export type Shop = {
  id: string;
  name: string;
  city: string;
  currency: string;
  language: string;
  phone: string;
  role: string;
};

type Workspace = {
  language: "en" | "ur";
  businesses: Shop[];
  entitlement: Entitlement;
  isAdmin: boolean;
  canClaimAdmin: boolean;
};

type BizValue = {
  ready: boolean;
  workspace?: Workspace;
  shop?: Shop;
  shops: Shop[];
  businessId: string | null;
  setBusinessId: (id: string) => void;
  lang: "en" | "ur";
  setLang: (lang: "en" | "ur") => void;
  t: (key: CopyKey) => string;
  money: (value: number | string | null | undefined) => string;
  refresh: () => Promise<void>;
  online: boolean;
  queue: QueueItem[];
  entitlement?: Entitlement;
};

const BizContext = createContext<BizValue | null>(null);

export function useBiz(): BizValue {
  const value = useContext(BizContext);
  if (!value) throw new Error("missing shop");
  return value;
}

export function useAction() {
  const { lang, refresh } = useBiz();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setPending(true);
    setError(null);
    try {
      const result = await fn();
      await refresh();
      return result;
    } catch (caught) {
      setError(humanize(caught, lang));
      return null;
    } finally {
      setPending(false);
    }
  }
  return { error, pending, setError, run };
}

export function BizProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [businessId, setBusinessIdState] = useState<string | null>(null);
  const [lang, setLangState] = useState<"en" | "ur">("en");
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const client = useQueryClient();
  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: () => getWorkspace() as Promise<Workspace>,
    enabled: mounted,
  });

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const stored = window.localStorage.getItem("sbm.lang");
    if (stored === "en" || stored === "ur") setLangState(stored);
    else if (workspace.data?.language) setLangState(workspace.data.language);
  }, [workspace.data?.language]);

  useEffect(() => {
    if (!workspace.data) return;
    const stored = window.localStorage.getItem("sbm.biz");
    const found = workspace.data.businesses.find((shop) => shop.id === stored);
    setBusinessIdState(found?.id ?? workspace.data.businesses[0]?.id ?? null);
  }, [workspace.data]);

  useEffect(() => {
    document.documentElement.lang = lang === "ur" ? "ur" : "en";
    document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
  }, [lang]);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const refresh = useCallback(async () => {
    await client.invalidateQueries();
    setQueue(loadQueue());
  }, [client]);

  useEffect(() => {
    if (!mounted) return;
    let stop = false;
    const flush = async () => {
      const pending = loadQueue().filter((item) => item.status === "pending");
      setQueue(loadQueue());
      if (pending.length === 0) return;
      let synced = false;
      for (const item of pending) {
        if (stop) return;
        try {
          if (item.kind === "sale") await postSale({ data: item.payload as never });
          else await postPayment({ data: item.payload as never });
          removeQueued(item.id);
          synced = true;
        } catch (error) {
          if (shouldQueue(error)) return;
          patchQueue(item.id, { status: "error", error: humanize(error, lang) });
        }
      }
      if (stop) return;
      setQueue(loadQueue());
      if (synced) await client.invalidateQueries();
    };
    void flush();
    const timer = window.setInterval(() => void flush(), 20000);
    window.addEventListener("online", flush);
    return () => {
      stop = true;
      window.clearInterval(timer);
      window.removeEventListener("online", flush);
    };
  }, [mounted, client, lang]);

  const setBusinessId = (id: string) => {
    window.localStorage.setItem("sbm.biz", id);
    setBusinessIdState(id);
  };

  const setLang = (next: "en" | "ur") => {
    window.localStorage.setItem("sbm.lang", next);
    setLangState(next);
    void setLanguage({ data: { language: next } });
  };

  const shop = workspace.data?.businesses.find((item) => item.id === businessId);
  const value = useMemo<BizValue>(
    () => ({
      ready: mounted && !workspace.isLoading,
      workspace: workspace.data,
      shop,
      shops: workspace.data?.businesses ?? [],
      businessId,
      setBusinessId,
      lang,
      setLang,
      t: (key) => translate(lang, key),
      money: (amount) => formatMoney(amount ?? 0, shop?.currency ?? "PKR", lang),
      refresh,
      online,
      queue: queue.filter((item) => !businessId || item.businessId === businessId),
      entitlement: workspace.data?.entitlement,
    }),
    [mounted, workspace.isLoading, workspace.data, shop, businessId, lang, refresh, online, queue],
  );

  return <BizContext.Provider value={value}>{children}</BizContext.Provider>;
}
