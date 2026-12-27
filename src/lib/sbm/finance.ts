/** Money math for Smart Business Manager.
 * Source of truth for posted stock and ledgers is the SQL in
 * migrations/0002_sbm.sql. These helpers must stay aligned with that file:
 * they power the point-of-sale preview and the automated tests.
 *
 * Costing: weighted average cost (WAC).
 * - A purchase blends (on-hand qty × average cost) with the net line cost
 *   (after that bill's discount). If on-hand is zero or negative, the new
 *   average becomes this receipt's net unit cost.
 * - A sale removes stock at the current average. The average does not change.
 *   Cost of goods sold is round(qty × average, 2) per line.
 * - A sale return puts goods back at the cost stored on the original line.
 * - A purchase return removes goods at the cost stored on the purchase line
 *   and rebuilds the average from the remaining value.
 *
 * Profit:
 * - Net sales = invoice totals − sale-return values. This is revenue, not profit.
 * - Gross profit = net sales − (sale COGS − return COGS).
 * - Net profit = gross profit − operating expenses.
 * - Purchases are inventory, not expenses. They change stock, supplier
 *   balances and cash — they are not deducted again in net profit.
 *
 * Customer balance = ledger debits − credits (they owe us).
 * Supplier balance = ledger credits − debits (we owe them).
 * Cash in and cash out are recorded separately from profit.
 */

export function round2(n: number): number {
  if (!Number.isFinite(n)) throw new Error("ERR_INPUT");
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round3(n: number): number {
  if (!Number.isFinite(n)) throw new Error("ERR_INPUT");
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

export function round4(n: number): number {
  if (!Number.isFinite(n)) throw new Error("ERR_INPUT");
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export type Stock = { qty: number; avg: number };

export function receiveStock(stock: Stock, qty: number, lineNet: number): Stock {
  const q = round3(qty);
  const net = round2(lineNet);
  if (q <= 0 || net < 0) throw new Error("ERR_QTY");
  if (stock.qty <= 0) {
    return { qty: round3(stock.qty + q), avg: round4(net / q) };
  }
  const avg = round4((stock.qty * stock.avg + net) / (stock.qty + q));
  return { qty: round3(stock.qty + q), avg };
}

export function issueStock(
  stock: Stock,
  qty: number,
  allowNegative: boolean,
): { stock: Stock; cogs: number } {
  const q = round3(qty);
  if (q <= 0) throw new Error("ERR_QTY");
  const next = round3(stock.qty - q);
  if (!allowNegative && next < 0) throw new Error("ERR_STOCK");
  return { stock: { qty: next, avg: stock.avg }, cogs: round2(q * stock.avg) };
}

export function restockAtCost(stock: Stock, qty: number, cogs: number): Stock {
  const q = round3(qty);
  const net = round2(cogs);
  if (q <= 0) throw new Error("ERR_QTY");
  if (stock.qty <= 0) return { qty: round3(stock.qty + q), avg: round4(net / q) };
  return {
    qty: round3(stock.qty + q),
    avg: round4((stock.qty * stock.avg + net) / (stock.qty + q)),
  };
}

export function removeAtCost(stock: Stock, qty: number, value: number, allowNegative: boolean): Stock {
  const q = round3(qty);
  const net = round2(value);
  const next = round3(stock.qty - q);
  if (q <= 0) throw new Error("ERR_QTY");
  if (!allowNegative && next < 0) throw new Error("ERR_STOCK");
  if (next <= 0) return { qty: next, avg: stock.avg };
  const avg = round4((stock.qty * stock.avg - net) / next);
  return { qty: next, avg: avg < 0 ? 0 : avg };
}

export type SaleLineInput = {
  qty: number;
  unitPrice: number;
  lineDiscount?: number;
};

export function quoteSale(items: SaleLineInput[], invoiceDiscount: number) {
  if (items.length === 0) throw new Error("ERR_ITEMS");
  const lines = items.map((item) => {
    const qty = round3(item.qty);
    const unitPrice = round2(item.unitPrice);
    const lineDiscount = round2(item.lineDiscount ?? 0);
    if (qty <= 0) throw new Error("ERR_QTY");
    if (unitPrice < 0 || lineDiscount < 0) throw new Error("ERR_INPUT");
    const lineTotal = round2(round2(qty * unitPrice) - lineDiscount);
    if (lineTotal < 0) throw new Error("ERR_DISCOUNT");
    return { qty, unitPrice, lineDiscount, lineTotal };
  });
  const subtotal = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
  const discount = round2(invoiceDiscount);
  if (discount < 0 || discount > subtotal) throw new Error("ERR_DISCOUNT");
  const total = round2(subtotal - discount);
  return { lines, subtotal, discount, total };
}

/** Share an invoice-level discount across lines. The last line absorbs rounding. */
export function allocateDiscount(lineTotals: number[], discount: number): number[] {
  const subtotal = round2(lineTotals.reduce((s, n) => s + n, 0));
  const off = round2(discount);
  if (off <= 0 || lineTotals.length === 0) return lineTotals.map(() => 0);
  if (off > subtotal) throw new Error("ERR_DISCOUNT");
  let used = 0;
  return lineTotals.map((line, index) => {
    if (index === lineTotals.length - 1) return round2(off - used);
    const share = subtotal === 0 ? 0 : round2((line / subtotal) * off);
    used = round2(used + share);
    return share;
  });
}

export function netSales(invoiceTotals: number, returnValues: number): number {
  return round2(invoiceTotals - returnValues);
}

export function profitAndLoss(input: {
  invoiceTotals: number;
  returnValues: number;
  cogs: number;
  returnCogs: number;
  expenses: number;
}) {
  const sales = netSales(input.invoiceTotals, input.returnValues);
  const cogs = round2(input.cogs - input.returnCogs);
  const grossProfit = round2(sales - cogs);
  const netProfit = round2(grossProfit - input.expenses);
  return { netSales: sales, cogs, grossProfit, netProfit };
}

export function partyBalance(
  entries: { debit: number; credit: number }[],
  kind: "customer" | "supplier",
): number {
  const debit = entries.reduce((s, e) => s + e.debit, 0);
  const credit = entries.reduce((s, e) => s + e.credit, 0);
  return kind === "customer" ? round2(debit - credit) : round2(credit - debit);
}

export function formatMoney(amount: number | string, currency = "PKR", lang: "en" | "ur" = "en"): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return lang === "ur" ? "—" : "—";
  const formatted = new Intl.NumberFormat(lang === "ur" ? "ur-PK" : "en-PK", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n);
  if (currency === "PKR") return lang === "ur" ? `روپے ${formatted}` : `Rs. ${formatted}`;
  return `${currency} ${formatted}`;
}

export function formatQty(amount: number | string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("en-PK", { maximumFractionDigits: 3 }).format(n);
}

export const METHODOLOGY = {
  en: "Net sales are invoice totals minus returns. Gross profit is net sales minus weighted-average cost of the goods sold. Net profit subtracts operating expenses (rent, salaries, and so on). Buying stock is not an expense — it becomes inventory until it is sold. Customer outstanding is what they still owe. Cash flow is money in and out, which is not the same as profit.",
  ur: "خالص فروخت بل کی رقم میں سے واپسی منہا کرنے کے بعد ہے۔ مجموعی منافع خالص فروخت میں سے فروخت شدہ مال کی اوسط لاگت نکال کر ہے۔ خالص منافع اس میں سے دکان کے اخراجات نکال کر ہے۔ مال خریدنا خرچ نہیں — وہ اس وقت تک اسٹاک ہے جب تک بک نہ جائے۔ گاہک کا بقایا وہ رقم ہے جو وہ اب بھی دے چکے نہیں۔ نقد آمد و رفت منافع نہیں ہے۔",
} as const;

// Only the portion credited to the account offsets unpaid invoice value.
export function invoiceAfterReturns(
  total: number,
  paid: number,
  returns: readonly { return_value?: unknown; refund_amount?: unknown }[],
) {
  const returned = round2(returns.reduce((sum, row) => sum + Number(row.return_value), 0));
  const refunded = round2(returns.reduce((sum, row) => sum + Number(row.refund_amount), 0));
  return { returned, refunded, outstanding: Math.max(0, round2(total - paid - returned + refunded)) };
}
