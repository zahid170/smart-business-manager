export const ROLES = ["owner", "manager", "cashier", "inventory"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "saleCreate",
  "saleReturn",
  "customerPayment",
  "supplierPayment",
  "customerWrite",
  "supplierWrite",
  "productWrite",
  "stockAdjust",
  "purchase",
  "expense",
  "reportsFinancial",
  "reportsInventory",
  "settings",
  "team",
  "billing",
  "audit",
  "export",
  "balanceAdjust",
  "udhaar",
] as const;

export type Action = (typeof ACTIONS)[number];

const MATRIX: Record<Action, readonly Role[]> = {
  saleCreate: ["owner", "manager", "cashier"],
  saleReturn: ["owner", "manager", "cashier"],
  customerPayment: ["owner", "manager", "cashier"],
  supplierPayment: ["owner", "manager", "inventory"],
  customerWrite: ["owner", "manager", "cashier"],
  supplierWrite: ["owner", "manager", "inventory"],
  productWrite: ["owner", "manager", "inventory"],
  stockAdjust: ["owner", "manager", "inventory"],
  purchase: ["owner", "manager", "inventory"],
  expense: ["owner", "manager"],
  reportsFinancial: ["owner", "manager"],
  reportsInventory: ["owner", "manager", "inventory"],
  settings: ["owner", "manager"],
  team: ["owner"],
  billing: ["owner"],
  audit: ["owner", "manager"],
  export: ["owner", "manager"],
  balanceAdjust: ["owner", "manager"],
  udhaar: ["owner", "manager", "cashier"],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function can(role: string, action: Action): boolean {
  if (!isRole(role)) return false;
  return MATRIX[action].includes(role);
}

export function assertCan(role: string, action: Action): void {
  if (!can(role, action)) throw new Error("ERR_FORBIDDEN");
}

export function navAllowed(role: string, key: string): boolean {
  if (key === "expenses") return can(role, "expense");
  if (key === "reports") return can(role, "reportsFinancial") || can(role, "reportsInventory");
  if (key === "team") return can(role, "team");
  if (key === "purchases" || key === "suppliers") return can(role, "purchase");
  if (key === "udhaar" || key === "customers") return can(role, "udhaar") || can(role, "customerWrite");
  if (key === "inventory") return can(role, "stockAdjust") || can(role, "reportsInventory");
  return true;
}

export function isBootstrapOperator(userId: string, configuredId: string | undefined): boolean {
  return userId.length > 0 && userId === configuredId?.trim();
}
