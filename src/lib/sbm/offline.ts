export type QueueKind = "sale" | "payment";

export type QueueItem = {
  id: string;
  businessId: string;
  kind: QueueKind;
  payload: Record<string, unknown>;
  createdAt: string;
  status: "pending" | "error";
  error?: string;
};

const QUEUE_KEY = "sbm.queue.v1";

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadQueue(): QueueItem[] {
  const store = storage();
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(QUEUE_KEY) ?? "[]") as QueueItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQueue(items: QueueItem[]): void {
  const store = storage();
  if (!store) return;
  store.setItem(QUEUE_KEY, JSON.stringify(items));
}

export function enqueue(item: QueueItem): QueueItem[] {
  const items = loadQueue().filter((row) => row.id !== item.id);
  items.push(item);
  saveQueue(items);
  return items;
}

export function patchQueue(id: string, patch: Partial<QueueItem>): QueueItem[] {
  const items = loadQueue().map((row) => (row.id === id ? { ...row, ...patch } : row));
  saveQueue(items);
  return items;
}

export function removeQueued(id: string): QueueItem[] {
  const items = loadQueue().filter((row) => row.id !== id);
  saveQueue(items);
  return items;
}

export function cacheKey(businessId: string, name: string): string {
  return `sbm.cache.${businessId}.${name}`;
}

export function cacheSet(businessId: string, name: string, data: unknown): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(cacheKey(businessId, name), JSON.stringify({ at: new Date().toISOString(), data }));
  } catch {
    /* quota — ignore, the live database is the source of truth */
  }
}

export function cacheGet<T>(businessId: string, name: string): { at: string; data: T } | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(cacheKey(businessId, name));
    if (!raw) return null;
    return JSON.parse(raw) as { at: string; data: T };
  } catch {
    return null;
  }
}

export function shouldQueue(error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /fetch|network|Failed to fetch|Load failed|ECONN/i.test(message);
}
