const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function asObject(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("ERR_INPUT");
  return input as Record<string, unknown>;
}

export function reqString(value: unknown, max: number, code = "ERR_INPUT"): string {
  if (typeof value !== "string") throw new Error(code);
  const text = value.trim();
  if (!text || text.length > max) throw new Error(code);
  return text;
}

export function optString(value: unknown, max: number): string {
  if (value == null) return "";
  if (typeof value !== "string") throw new Error("ERR_INPUT");
  const text = value.trim();
  if (text.length > max) throw new Error("ERR_INPUT");
  return text;
}

export function reqUuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error("ERR_INPUT");
  return value;
}

export function optUuid(value: unknown): string | null {
  if (value == null || value === "") return null;
  return reqUuid(value);
}

export function reqDate(value: unknown): string {
  if (typeof value !== "string" || !DATE.test(value)) throw new Error("ERR_DATE");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error("ERR_DATE");
  return value;
}

export function money(value: unknown, { min = 0, max = 1_000_000_000 } = {}): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new Error("ERR_INPUT");
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  if (rounded < min || rounded > max) throw new Error("ERR_INPUT");
  return rounded;
}

export function qty(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new Error("ERR_QTY");
  const rounded = Math.round((n + Number.EPSILON) * 1000) / 1000;
  if (rounded <= 0 || rounded > 1_000_000) throw new Error("ERR_QTY");
  return rounded;
}

export function assertImage(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new Error("ERR_IMAGE");
  if (value.length > 550_000) throw new Error("ERR_IMAGE");
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(value)) throw new Error("ERR_IMAGE");
  return value;
}

export function currencyCode(value: unknown): string {
  const code = reqString(value, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error("ERR_INPUT");
  return code;
}

export function cleanPgMessage(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  const match = msg.match(/ERR_[A-Z0-9_]+(?::[^\n]+)?/);
  return match ? match[0].trim() : "ERR_SERVER";
}
