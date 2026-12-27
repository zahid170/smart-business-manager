import { createContext, useContext, useState } from "react";
import type { Entitlement } from "@/lib/sbm/entitlement";
import { humanize, type CopyKey } from "@/lib/sbm/i18n";
import type { QueueItem } from "@/lib/sbm/offline";

export type Shop = {
  id: string;
  name: string;
  city: string;
  currency: string;
  language: string;
  phone: string;
  role: string;
};

export type Workspace = {
  language: "en" | "ur";
  businesses: Shop[];
  entitlement: Entitlement;
  isAdmin: boolean;
  canClaimAdmin: boolean;
};

export type BizValue = {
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

export const BizContext = createContext<BizValue | null>(null);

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
