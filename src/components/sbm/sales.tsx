import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { getSale, listCustomers, listProducts, listSales, postSale, postSaleReturn, saveCustomer } from "@/lib/sbm/api";
import { whatsAppShareUrl } from "@/lib/sbm/channels";
import { karachiToday } from "@/lib/sbm/dates";
import { invoiceAfterReturns, quoteSale } from "@/lib/sbm/finance";
import { humanize } from "@/lib/sbm/i18n";
import { cacheGet, cacheSet, enqueue, shouldQueue } from "@/lib/sbm/offline";
import { can } from "@/lib/sbm/permissions";
import { Banner, Button, Empty, Field, Modal, control } from "./kit";
import { BarcodeScanButton } from "./scan";
import { useAction, useBiz } from "./context";

type Product = {
  id: string;
  name: string;
  barcode: string;
  unit: string;
  selling_price: string;
  stock_qty: string;
  avg_cost: string | null;
};

type Cart = { productId: string; name: string; unit: string; qty: number; unitPrice: number; stock: number };

export function SalesPage() {
  const biz = useBiz();
  const action = useAction();
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Cart[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [discount, setDiscount] = useState(0);
  const [paid, setPaid] = useState(0);
  const [method, setMethod] = useState("cash");
  const [override, setOverride] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [charging, setCharging] = useState(false);
  const [scanned, setScanned] = useState<string | null>(null);
  const [newCustomer, setNewCustomer] = useState(false);
  const products = useQuery({
    queryKey: ["products", biz.businessId, q],
    enabled: Boolean(biz.businessId),
    queryFn: async () => {
      try {
        const rows = (await listProducts({ data: { businessId: biz.businessId as string, q, includeArchived: false } })) as Product[];
        if (!q) cacheSet(biz.businessId as string, "products", rows);
        return rows;
      } catch (error) {
        if (!shouldQueue(error)) throw error;
        return cacheGet<Product[]>(biz.businessId as string, "products")?.data ?? [];
      }
    },
  });
  const customers = useQuery({
    queryKey: ["customers", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listCustomers({ data: { businessId: biz.businessId as string, q: "" } }),
  });
  const sales = useQuery({
    queryKey: ["sales", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listSales({ data: { businessId: biz.businessId as string, q: "" } }),
  });
  const quote = useMemo(() => {
    if (cart.length === 0) return null;
    try {
      return quoteSale(cart.map((line) => ({ qty: line.qty, unitPrice: line.unitPrice })), discount);
    } catch {
      return null;
    }
  }, [cart, discount]);
  const cached = products.isError;
  const allow = can(biz.shop?.role ?? "", "saleCreate");

  function addProduct(product: Product) {
    setCart((current) => {
      const found = current.find((line) => line.productId === product.id);
      if (found) return current.map((line) => (line.productId === product.id ? { ...line, qty: Math.round((line.qty + 1) * 1000) / 1000 } : line));
      return [...current, { productId: product.id, name: product.name, unit: product.unit, qty: 1, unitPrice: Number(product.selling_price), stock: Number(product.stock_qty) }];
    });
  }

  useEffect(() => {
    if (!scanned || !products.data) return;
    const hit = products.data.find((product) => product.barcode === scanned);
    if (!hit) return;
    setCart((current) => {
      const found = current.find((line) => line.productId === hit.id);
      if (found) return current.map((line) => (line.productId === hit.id ? { ...line, qty: Math.round((line.qty + 1) * 1000) / 1000 } : line));
      return [...current, { productId: hit.id, name: hit.name, unit: hit.unit, qty: 1, unitPrice: Number(hit.selling_price), stock: Number(hit.stock_qty) }];
    });
    setScanned(null);
    setQ("");
  }, [products.data, scanned]);

  async function charge() {
    if (!biz.businessId || !quote) return;
    const clientUuid = crypto.randomUUID();
    const payload = {
      businessId: biz.businessId,
      customerId: customerId || null,
      soldOn: karachiToday(),
      discount,
      paid: customerId ? paid : quote.total,
      paymentMethod: method,
      notes: "",
      clientUuid,
      overrideCredit: override,
      items: cart.map((line) => ({ productId: line.productId, qty: line.qty, unitPrice: line.unitPrice, lineDiscount: 0 })),
    };
    setNotice(null);
    setCharging(true);
    try {
      if (!navigator.onLine) throw new Error("Failed to fetch");
      await postSale({ data: payload });
      setCart([]);
      setDiscount(0);
      if (customerId) setPaid(0);
      await biz.refresh();
    } catch (error) {
      if (shouldQueue(error)) {
        enqueue({ id: clientUuid, businessId: biz.businessId, kind: "sale", payload, createdAt: new Date().toISOString(), status: "pending" });
        setCart([]);
        setNotice(biz.t("savedLocal"));
        await biz.refresh();
      } else setNotice(humanize(error, biz.lang));
    } finally {
      setCharging(false);
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("sales")}</h1>
      {cached ? <Banner>{biz.t("cached")}</Banner> : null}
      {notice ? <Banner tone="primary">{notice}</Banner> : null}
      {action.error ? <Banner>{action.error}</Banner> : null}
      {!allow ? <p className="text-sm text-muted">{biz.t("noFinancial")}</p> : null}
      <div className="grid gap-4 lg:grid-cols-[1.3fr_0.9fr]">
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${control} min-w-0 flex-1`} placeholder={biz.t("search")} value={q} onChange={(event) => setQ(event.target.value)} />
            <BarcodeScanButton
              label={biz.t("camera")}
              unsupported={biz.t("noCamera")}
              cancel={biz.t("cancel")}
              onCode={(code) => {
                setQ(code);
                setScanned(code);
              }}
            />
          </div>
          {(products.data ?? []).length === 0 ? (
            <Empty>
              {biz.t("needProducts")} <Link className="text-primary" to="/app/products">{biz.t("addProduct")}</Link>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(products.data ?? []).map((product) => (
                <button key={product.id} type="button" disabled={!allow} onClick={() => addProduct(product)} className="rounded-lg border border-line bg-surface p-3 text-start disabled:opacity-50">
                  <span className="block font-semibold">{product.name}</span>
                  <span className="text-sm text-muted">{biz.money(product.selling_price)} · {product.stock_qty} {product.unit}</span>
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="space-y-3 rounded-lg border border-line bg-surface p-4">
          <h2 className="font-semibold">{biz.t("cart")}</h2>
          {cart.length === 0 ? <p className="text-sm text-muted">{biz.t("empty")}</p> : null}
          {cart.map((line) => (
            <div key={line.productId} className="grid grid-cols-[1fr_5rem_6rem] gap-2 text-sm">
              <div>
                <p className="font-medium">{line.name}</p>
                <button type="button" className="text-accent" onClick={() => setCart((current) => current.filter((item) => item.productId !== line.productId))}>{biz.t("remove")}</button>
              </div>
              <input className={control} type="number" min="0.001" step="0.001" value={line.qty} onChange={(event) => setCart((current) => current.map((item) => item.productId === line.productId ? { ...item, qty: Number(event.target.value) } : item))} />
              <input className={control} type="number" min="0" step="0.01" value={line.unitPrice} onChange={(event) => setCart((current) => current.map((item) => item.productId === line.productId ? { ...item, unitPrice: Number(event.target.value) } : item))} />
            </div>
          ))}
          <Field label={biz.t("customer")}>
            <select className={control} value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
              <option value="">{biz.t("walkIn")}</option>
              {(customers.data ?? []).map((row) => (
                <option key={String(row.id)} value={String(row.id)}>{String(row.name)}</option>
              ))}
            </select>
          </Field>
          <button type="button" className="text-sm text-primary" onClick={() => setNewCustomer(true)}>{biz.t("addCustomer")}</button>
          <Field label={biz.t("discount")}>
            <input className={control} type="number" min="0" value={discount} onChange={(event) => setDiscount(Number(event.target.value))} />
          </Field>
          <Field label={biz.t("paid")}>
            <input className={control} type="number" min="0" value={customerId ? paid : quote?.total ?? 0} disabled={!customerId} onChange={(event) => setPaid(Number(event.target.value))} />
          </Field>
          <Field label={biz.t("method")}>
            <select className={control} value={method} onChange={(event) => setMethod(event.target.value)}>
              {["cash", "bank", "jazzcash", "easypaisa", "other"].map((item) => <option key={item} value={item}>{biz.t(item as "cash")}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} />
            {biz.t("override")}
          </label>
          <p className="text-lg font-semibold">{biz.t("total")} {biz.money(quote?.total ?? 0)}</p>
          <p className="text-xs text-muted">{biz.t("paymentNote")}</p>
          <Button disabled={!allow || !quote || charging} onClick={() => void charge()}>{charging ? biz.t("working") : biz.t("charge")}</Button>
        </section>
      </div>
      <section className="space-y-2">
        <h2 className="font-semibold">{biz.t("invoice")}</h2>
        {(sales.data ?? []).length === 0 ? <Empty>{biz.t("empty")}</Empty> : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {(sales.data ?? []).map((sale) => (
              <li key={String(sale.id)} className="flex items-center justify-between gap-3 px-3 py-3 text-sm">
                <div>
                  <p className="font-semibold">{String(sale.invoice_no)}</p>
                  <p className="text-muted">{String(sale.sold_on)} · {String(sale.customer ?? biz.t("walkIn"))}</p>
                </div>
                <div className="text-end">
                  <p>{biz.money(String(sale.total))}</p>
                  <Link className="text-primary" to="/app/sales/$saleId" params={{ saleId: String(sale.id) }}>{biz.t("view")}</Link>
                </div>
              </li>
            ))}
          </ul>
        )}
        {biz.queue.filter((item) => item.kind === "sale").map((item) => (
          <p key={item.id} className="text-sm text-accent">{biz.t("unsynced")} · {item.status === "error" ? item.error : biz.t("queued")}</p>
        ))}
      </section>
      {newCustomer ? (
        <QuickCustomer
          onClose={() => setNewCustomer(false)}
          onCreated={(id) => {
            setCustomerId(id);
            setNewCustomer(false);
          }}
        />
      ) : null}
    </div>
  );
}

function QuickCustomer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const biz = useBiz();
  const action = useAction();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  return (
    <Modal title={biz.t("addCustomer")} onClose={onClose}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          const created = await saveCustomer({ data: { businessId: biz.businessId as string, name, phone, address: "", customerType: "retail", opening: 0, creditLimit: null, notes: "", id: null } });
          if (created && typeof created === "object" && "id" in created) onCreated(String(created.id));
        });
      }}>
        <Field label={biz.t("name")}><input className={control} value={name} onChange={(event) => setName(event.target.value)} required /></Field>
        <Field label={biz.t("phone")}><input className={control} value={phone} onChange={(event) => setPhone(event.target.value)} /></Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
      </form>
    </Modal>
  );
}

export function InvoicePage({ saleId }: { saleId: string }) {
  const biz = useBiz();
  const action = useAction();
  const [refund, setRefund] = useState(0);
  const [qty, setQty] = useState<Record<string, number>>({});
  const query = useQuery({
    queryKey: ["sale", biz.businessId, saleId],
    enabled: Boolean(biz.businessId),
    queryFn: () => getSale({ data: { businessId: biz.businessId as string, id: saleId } }),
  });
  const data = query.data;
  if (!data) return <p className="text-muted">{biz.t("loading")}</p>;
  const sale = data.sale;
  const { returned, refunded, outstanding } = invoiceAfterReturns(Number(sale.total), Number(sale.paid), data.returns);
  const text = `${data.business?.name ?? ""}\n${sale.invoice_no}\n${biz.t("total")} ${biz.money(String(sale.total))}\n${biz.t("paid")} ${biz.money(String(sale.paid))}`;
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap gap-2">
        <Button tone="quiet" onClick={() => window.print()}>{biz.t("print")}</Button>
        <Button tone="quiet" onClick={() => window.open(whatsAppShareUrl(String(sale.customer_phone ?? ""), text), "_blank", "noopener,noreferrer")}>{biz.t("whatsapp")}</Button>
      </div>
      <p className="no-print text-xs text-muted">{biz.t("shareNote")}</p>
      <article className="print-sheet space-y-3 rounded-lg border border-line bg-surface p-5">
        {typeof data.business?.logo_data === "string" && data.business.logo_data ? <img src={data.business.logo_data} alt="" className="h-14 w-14 rounded object-cover" /> : null}
        <h1 className="text-2xl font-semibold">{String(data.business?.name ?? "")}</h1>
        <p className="text-sm text-muted">{[data.business?.address, data.business?.city, data.business?.phone].filter(Boolean).join(" · ")}</p>
        {data.business?.ntn ? <p className="text-sm">{biz.t("ntn")} {String(data.business.ntn)}</p> : null}
        <p className="font-semibold">{String(sale.invoice_no)} · {String(sale.sold_on)}</p>
        <p>{String(sale.customer ?? biz.t("walkIn"))}</p>
        <table className="w-full text-sm">
          <tbody>
            {data.items.map((item) => (
              <tr key={String(item.id)} className="border-t border-line">
                <td className="py-2">{String(item.name)}</td>
                <td>{String(item.qty)} {String(item.unit)}</td>
                <td className="text-end">{biz.money(String(item.line_total))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>{biz.t("subtotal")} {biz.money(String(sale.subtotal))}</p>
        <p>{biz.t("discount")} {biz.money(String(sale.discount))}</p>
        <p className="text-lg font-semibold">{biz.t("total")} {biz.money(String(sale.total))}</p>
        {returned > 0 ? <p>{biz.t("returns")} {biz.money(returned)} · {biz.t("refund")} {biz.money(refunded)}</p> : null}
        <p>{biz.t("paid")} {biz.money(String(sale.paid))} · {biz.t("outstanding")} {biz.money(outstanding)}</p>
        <p className="text-sm">{biz.t("thanks")}</p>
        <p className="text-xs text-muted">{biz.t("printed")}</p>
      </article>
      {can(biz.shop?.role ?? "", "saleReturn") ? (
        <form className="no-print space-y-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
          event.preventDefault();
          const items = data.items
            .map((item) => ({ saleItemId: String(item.id), qty: qty[String(item.id)] ?? 0 }))
            .filter((item) => item.qty > 0);
          void action.run(() => postSaleReturn({
            data: { businessId: biz.businessId as string, saleId, occurredOn: karachiToday(), refundAmount: refund, method: "cash", note: "", items },
          }));
        }}>
          <h2 className="font-semibold">{biz.t("returnGoods")}</h2>
          {data.items.map((item) => (
            <Field key={String(item.id)} label={`${String(item.name)} (${biz.t("qty")} ${String(item.qty)}, ${biz.t("returns")} ${String(item.returned_qty)})`}>
              <input className={control} type="number" min="0" step="0.001" value={qty[String(item.id)] ?? 0} onChange={(event) => setQty((current) => ({ ...current, [String(item.id)]: Number(event.target.value) }))} />
            </Field>
          ))}
          <Field label={biz.t("refund")}><input className={control} type="number" min="0" value={refund} onChange={(event) => setRefund(Number(event.target.value))} /></Field>
          {action.error ? <Banner>{action.error}</Banner> : null}
          <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
        </form>
      ) : null}
    </div>
  );
}
