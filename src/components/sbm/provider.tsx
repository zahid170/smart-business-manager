import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { getWorkspace, postPayment, postSale, setLanguage } from "@/lib/sbm/api";
import { formatMoney } from "@/lib/sbm/finance";
import { humanize, translate } from "@/lib/sbm/i18n";
import { loadQueue, patchQueue, removeQueued, shouldQueue, type QueueItem } from "@/lib/sbm/offline";
import { BizContext, type BizValue, type Workspace } from "./context";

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
      const pending = loadQueue().filter((item) =>
        item.status === "pending" && workspace.data?.businesses.some((shop) => shop.id === item.businessId),
      );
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
  }, [mounted, client, lang, workspace.data]);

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
      queue: queue.filter((item) => item.businessId === shop?.id),
      entitlement: workspace.data?.entitlement,
    }),
    [mounted, workspace.isLoading, workspace.data, shop, businessId, lang, refresh, online, queue],
  );

  return <BizContext.Provider value={value}>{children}</BizContext.Provider>;
}
