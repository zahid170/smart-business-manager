export type PlanId = "free" | "basic" | "pro";

export type Features = {
  udhaar: boolean;
  expenses: boolean;
  suppliers: boolean;
  purchases: boolean;
  employees: boolean;
  advancedReports: boolean;
  pdf: boolean;
};

export type PlanRow = {
  plan: PlanId;
  max_businesses: number;
  max_products: number;
  max_members: number;
  price_pkr: string;
  features: Features;
};

export type SubscriptionRow = {
  plan: PlanId;
  status: string;
  trial_ends_at: string | null;
  active_until: string | null;
};

export type Entitlement = {
  plan: PlanId;
  status: "trial" | "active" | "free";
  maxBusinesses: number;
  maxProducts: number;
  maxMembers: number;
  pricePkr: string;
  features: Features;
  trialEndsAt: string | null;
  activeUntil: string | null;
};

const FALLBACK: Features = {
  udhaar: true,
  expenses: true,
  suppliers: true,
  purchases: true,
  employees: true,
  advancedReports: true,
  pdf: true,
};

/** Used only if plan rows are missing. The database plan_config is authoritative. */
export const FALLBACK_PLANS: PlanRow[] = [
  { plan: "free", max_businesses: 1, max_products: 100, max_members: 3, price_pkr: "0", features: { ...FALLBACK } },
  { plan: "basic", max_businesses: 2, max_products: 2000, max_members: 8, price_pkr: "1500", features: { ...FALLBACK } },
  { plan: "pro", max_businesses: 8, max_products: 50000, max_members: 40, price_pkr: "4000", features: { ...FALLBACK } },
];

/** Stricter packaging an administrator can apply once a payment provider is connected. */
export const RECOMMENDED_PLANS: PlanRow[] = [
  {
    plan: "free",
    max_businesses: 1,
    max_products: 50,
    max_members: 1,
    price_pkr: "0",
    features: { udhaar: false, expenses: false, suppliers: false, purchases: false, employees: false, advancedReports: false, pdf: true },
  },
  {
    plan: "basic",
    max_businesses: 1,
    max_products: 500,
    max_members: 2,
    price_pkr: "1500",
    features: { udhaar: true, expenses: true, suppliers: true, purchases: true, employees: false, advancedReports: false, pdf: true },
  },
  {
    plan: "pro",
    max_businesses: 5,
    max_products: 20000,
    max_members: 25,
    price_pkr: "4000",
    features: { udhaar: true, expenses: true, suppliers: true, purchases: true, employees: true, advancedReports: true, pdf: true },
  },
];

function asPlan(value: string | undefined): PlanId {
  if (value === "basic" || value === "pro" || value === "free") return value;
  return "free";
}

export function resolveEntitlement(
  sub: SubscriptionRow | null,
  plans: PlanRow[],
  now: Date,
): Entitlement {
  const catalog = plans.length > 0 ? plans : FALLBACK_PLANS;
  const byId = new Map(catalog.map((row) => [row.plan, row]));
  const free = byId.get("free") ?? FALLBACK_PLANS[0];
  const pro = byId.get("pro") ?? FALLBACK_PLANS[2];

  const pack = (plan: PlanRow, status: Entitlement["status"], source: SubscriptionRow | null): Entitlement => ({
    plan: plan.plan,
    status,
    maxBusinesses: Number(plan.max_businesses),
    maxProducts: Number(plan.max_products),
    maxMembers: Number(plan.max_members),
    pricePkr: String(plan.price_pkr),
    features: plan.features,
    trialEndsAt: source?.trial_ends_at ?? null,
    activeUntil: source?.active_until ?? null,
  });

  if (!sub) return pack(pro, "trial", null);

  const trialLive =
    sub.status === "trial" && !!sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now.getTime();
  if (trialLive) return pack(pro, "trial", sub);

  const paidLive =
    sub.status === "active" && (!sub.active_until || new Date(sub.active_until).getTime() > now.getTime());
  if (paidLive) return pack(byId.get(asPlan(sub.plan)) ?? free, "active", sub);

  return pack(free, "free", sub);
}

export function featureAllows(entitlement: Entitlement, feature: keyof Features): boolean {
  return entitlement.features[feature] !== false;
}
