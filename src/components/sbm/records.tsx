import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  adjustBalance,
  adjustStock,
  archiveProduct,
  deleteExpense,
  getPurchase,
  getStatement,
  listCustomers,
  listExpenses,
  listMovements,
  listProducts,
  listPurchases,
  listSuppliers,
  postExpense,
  postPayment,
  postPurchase,
  postPurchaseReturn,
  saveCustomer,
  saveProduct,
  saveSupplier,
} from "@/lib/sbm/api";
import { whatsAppShareUrl } from "@/lib/sbm/channels";
import { karachiToday } from "@/lib/sbm/dates";
import { EXPENSE_KEYS, UNIT_KEYS, humanize } from "@/lib/sbm/i18n";
import { enqueue, shouldQueue } from "@/lib/sbm/offline";
import { can } from "@/lib/sbm/permissions";
import { Banner, Button, Empty, Field, Modal, control } from "./kit";
import { BarcodeScanButton } from "./scan";
import { useAction, useBiz } from "./provider";

const CATEGORY_NAME: Record<string, string> = {
  rent: "Rent",
  electricity: "Electricity",
  internet: "Internet",
  salaries: "Salaries",
  transport: "Transport",
  maintenance: "Maintenance",
  packaging: "Packaging",
  marketing: "Marketing",
  miscellaneous: "Miscellaneous",
};

async function readImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("ERR_IMAGE");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.72);
  if (url.length > 500_000) throw new Error("ERR_IMAGE");
  return url;
}

export function ProductsPage() {
  const biz = useBiz();
  const action = useAction();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const query = useQuery({
    queryKey: ["products", biz.businessId, q, "all"],
    enabled: Boolean(biz.businessId),
    queryFn: () => listProducts({ data: { businessId: biz.businessId as string, q, includeArchived: false } }),
  });
  const write = can(biz.shop?.role ?? "", "productWrite");
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{biz.t("products")}</h1>
        {write ? <Button onClick={() => { setEditing(null); setOpen(true); }}>{biz.t("addProduct")}</Button> : null}
      </div>
      {!write ? <p className="text-sm text-muted">{biz.t("costHidden")}</p> : null}
      <input className={control} placeholder={biz.t("search")} value={q} onChange={(event) => setQ(event.target.value)} />
      {(query.data ?? []).length === 0 ? <Empty>{biz.t("empty")}</Empty> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {(query.data ?? []).map((row) => (
            <li key={String(row.id)} className="flex items-center justify-between gap-3 px-3 py-3 text-sm">
              <div>
                <p className="font-semibold">{String(row.name)}</p>
                <p className="text-muted">{biz.money(String(row.selling_price))} · {String(row.stock_qty)} {String(row.unit)}</p>
              </div>
              {write ? (
                <div className="flex gap-2">
                  <button type="button" className="text-primary" onClick={() => { setEditing(row); setOpen(true); }}>{biz.t("edit")}</button>
                  <button type="button" className="text-accent" onClick={() => {
                    if (!window.confirm(biz.t("confirmArchive"))) return;
                    void action.run(() => archiveProduct({ data: { businessId: biz.businessId as string, id: String(row.id) } }));
                  }}>{biz.t("archive")}</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {action.error ? <Banner>{action.error}</Banner> : null}
      {open ? <ProductForm initial={editing} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function ProductForm({ initial, onClose }: { initial: Record<string, unknown> | null; onClose: () => void }) {
  const biz = useBiz();
  const action = useAction();
  const [name, setName] = useState(String(initial?.name ?? ""));
  const [nameUr, setNameUr] = useState(String(initial?.name_ur ?? ""));
  const [unit, setUnit] = useState(String(initial?.unit ?? "pcs"));
  const [custom, setCustom] = useState("");
  const [category, setCategory] = useState(String(initial?.category ?? ""));
  const [sku, setSku] = useState(String(initial?.sku ?? ""));
  const [barcode, setBarcode] = useState(String(initial?.barcode ?? ""));
  const [purchasePrice, setPurchasePrice] = useState(Number(initial?.purchase_price ?? 0));
  const [sellingPrice, setSellingPrice] = useState(Number(initial?.selling_price ?? 0));
  const [openingQty, setOpeningQty] = useState(0);
  const [minStock, setMinStock] = useState(Number(initial?.min_stock ?? 0));
  const [imageData, setImageData] = useState<string | null>(typeof initial?.image_data === "string" ? initial.image_data : null);
  const [description, setDescription] = useState(String(initial?.description ?? ""));
  return (
    <Modal title={initial ? biz.t("edit") : biz.t("addProduct")} onClose={onClose}>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          await saveProduct({
            data: {
              businessId: biz.businessId as string,
              id: initial ? String(initial.id) : null,
              name, nameUr, sku, barcode, description,
              unit: unit === "custom" ? custom || "pcs" : unit,
              category, purchasePrice, sellingPrice, openingQty, minStock, imageData,
            },
          });
          onClose();
        });
      }}>
        <Field label={biz.t("name")}><input className={control} value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        <Field label={biz.t("urdu")}><input className={control} value={nameUr} onChange={(e) => setNameUr(e.target.value)} /></Field>
        <Field label={biz.t("unit")}>
          <select className={control} value={UNIT_KEYS.includes(unit as "pcs") ? unit : "custom"} onChange={(e) => setUnit(e.target.value)}>
            {UNIT_KEYS.map((key) => <option key={key} value={key}>{biz.t(key)}</option>)}
            <option value="custom">{biz.t("customUnit")}</option>
          </select>
        </Field>
        {unit === "custom" || !UNIT_KEYS.includes(unit as "pcs") ? <Field label={biz.t("customUnit")}><input className={control} value={custom || unit} onChange={(e) => { setCustom(e.target.value); setUnit("custom"); }} /></Field> : null}
        <Field label={biz.t("category")}><input className={control} value={category} onChange={(e) => setCategory(e.target.value)} /></Field>
        <Field label={biz.t("sku")}><input className={control} value={sku} onChange={(e) => setSku(e.target.value)} /></Field>
        <Field label={biz.t("barcode")}>
          <input className={control} value={barcode} onChange={(e) => setBarcode(e.target.value)} />
        </Field>
        <BarcodeScanButton label={biz.t("camera")} unsupported={biz.t("noCamera")} cancel={biz.t("cancel")} onCode={setBarcode} />
        <Field label={biz.t("cost")}><input className={control} type="number" min="0" step="0.01" value={purchasePrice} onChange={(e) => setPurchasePrice(Number(e.target.value))} /></Field>
        <Field label={biz.t("sellPrice")}><input className={control} type="number" min="0" step="0.01" value={sellingPrice} onChange={(e) => setSellingPrice(Number(e.target.value))} /></Field>
        {!initial ? <Field label={biz.t("opening")}><input className={control} type="number" min="0" step="0.001" value={openingQty} onChange={(e) => setOpeningQty(Number(e.target.value))} /></Field> : null}
        <Field label={biz.t("minStock")}><input className={control} type="number" min="0" step="0.001" value={minStock} onChange={(e) => setMinStock(Number(e.target.value))} /></Field>
        <Field label={biz.t("description")}><textarea className={control} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label={biz.t("logo")}>
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void readImage(file).then(setImageData).catch(() => action.setError(biz.t("errImage")));
          }} />
        </Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
      </form>
    </Modal>
  );
}

export function InventoryPage() {
  const biz = useBiz();
  const action = useAction();
  const [productId, setProductId] = useState("");
  const [qtyDelta, setQtyDelta] = useState(0);
  const [unitCost, setUnitCost] = useState(0);
  const [note, setNote] = useState("");
  const products = useQuery({
    queryKey: ["products", biz.businessId, "inv"],
    enabled: Boolean(biz.businessId),
    queryFn: () => listProducts({ data: { businessId: biz.businessId as string, q: "", includeArchived: false } }),
  });
  const moves = useQuery({
    queryKey: ["moves", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listMovements({ data: { businessId: biz.businessId as string } }),
  });
  const write = can(biz.shop?.role ?? "", "stockAdjust");
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("inventory")}</h1>
      {write ? (
        <form className="grid gap-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
          event.preventDefault();
          void action.run(() => adjustStock({ data: { businessId: biz.businessId as string, productId, qtyDelta, unitCost, note } }));
        }}>
          <h2 className="font-semibold">{biz.t("adjustment")}</h2>
          <Field label={biz.t("products")}>
            <select className={control} value={productId} onChange={(e) => setProductId(e.target.value)} required>
              <option value="">{biz.t("none")}</option>
              {(products.data ?? []).map((row) => <option key={String(row.id)} value={String(row.id)}>{String(row.name)}</option>)}
            </select>
          </Field>
          <Field label={biz.t("qty")}><input className={control} type="number" step="0.001" value={qtyDelta} onChange={(e) => setQtyDelta(Number(e.target.value))} /></Field>
          <Field label={biz.t("cost")}><input className={control} type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(Number(e.target.value))} /></Field>
          <Field label={biz.t("reason")}><input className={control} value={note} onChange={(e) => setNote(e.target.value)} required /></Field>
          {action.error ? <Banner>{action.error}</Banner> : null}
          <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
        </form>
      ) : null}
      <h2 className="font-semibold">{biz.t("movement")}</h2>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {(moves.data ?? []).map((row) => (
          <li key={String(row.id)} className="px-3 py-2 text-sm">
            <span className="font-medium">{String(row.product)}</span> {String(row.qty_delta)} · {String(row.movement_type)}
            <span className="block text-muted">{String(row.note || row.created_at)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CustomersPage() {
  return <PartyList kind="customer" />;
}
export function SuppliersPage() {
  return <PartyList kind="supplier" />;
}

function PartyList({ kind }: { kind: "customer" | "supplier" }) {
  const biz = useBiz();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: [kind, biz.businessId, q],
    enabled: Boolean(biz.businessId),
    queryFn: () => kind === "customer"
      ? listCustomers({ data: { businessId: biz.businessId as string, q } })
      : listSuppliers({ data: { businessId: biz.businessId as string, q } }),
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{biz.t(kind === "customer" ? "customers" : "suppliers")}</h1>
        <Button onClick={() => setOpen(true)}>{biz.t(kind === "customer" ? "addCustomer" : "addSupplier")}</Button>
      </div>
      <input className={control} placeholder={biz.t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
      {(query.data ?? []).length === 0 ? <Empty>{biz.t("empty")}</Empty> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {(query.data ?? []).map((row) => (
            <li key={String(row.id)} className="flex items-center justify-between px-3 py-3 text-sm">
              <div>
                <p className="font-semibold">{String(row.name)}</p>
                <p className="text-muted">{String(row.phone || "")}</p>
              </div>
              <div className="text-end">
                <p>{biz.money(String(row.balance))}</p>
                <Link className="text-primary" to={kind === "customer" ? "/app/customers/$customerId" : "/app/suppliers/$supplierId"} params={kind === "customer" ? { customerId: String(row.id) } : { supplierId: String(row.id) }}>{biz.t("statement")}</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {open ? <PartyForm kind={kind} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function PartyForm({ kind, onClose }: { kind: "customer" | "supplier"; onClose: () => void }) {
  const biz = useBiz();
  const action = useAction();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [opening, setOpening] = useState(0);
  const [creditLimit, setCreditLimit] = useState("");
  const [customerType, setCustomerType] = useState("retail");
  const [notes, setNotes] = useState("");
  return (
    <Modal title={biz.t(kind === "customer" ? "addCustomer" : "addSupplier")} onClose={onClose}>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          const common = { businessId: biz.businessId as string, id: null, name, phone, address, opening, notes };
          if (kind === "customer") {
            await saveCustomer({ data: { ...common, customerType, creditLimit: creditLimit === "" ? null : Number(creditLimit) } });
          } else {
            await saveSupplier({ data: common });
          }
          onClose();
        });
      }}>
        <Field label={biz.t("name")}><input className={control} value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        <Field label={biz.t("phone")}><input className={control} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label={biz.t("address")}><input className={control} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        {kind === "customer" ? (
          <Field label={biz.t("customerType")}>
            <select className={control} value={customerType} onChange={(e) => setCustomerType(e.target.value)}>
              <option value="retail">{biz.t("retail")}</option>
              <option value="wholesale">{biz.t("wholesale")}</option>
            </select>
          </Field>
        ) : null}
        <Field label={biz.t("openingBalance")}><input className={control} type="number" step="0.01" value={opening} onChange={(e) => setOpening(Number(e.target.value))} /></Field>
        {kind === "customer" ? <Field label={biz.t("limit")}><input className={control} value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} /></Field> : null}
        <Field label={biz.t("notes")}><textarea className={control} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
      </form>
    </Modal>
  );
}

export function StatementPage({ kind, id }: { kind: "customer" | "supplier"; id: string }) {
  const biz = useBiz();
  const action = useAction();
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState("cash");
  const [adjust, setAdjust] = useState(0);
  const [note, setNote] = useState("");
  const [paying, setPaying] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["statement", kind, id, biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => getStatement({ data: { businessId: biz.businessId as string, id, kind } }),
  });
  if (!query.data) return <p className="text-muted">{biz.t("loading")}</p>;
  const party = query.data.party;
  const phone = String(party.phone ?? "");
  const reminder = biz.lang === "ur"
    ? `السلام علیکم ${String(party.name)}، آپ کا بقایا ${biz.money(query.data.balance)} ہے۔ براہ کرم ادائیگی کر دیں۔`
    : `Assalam o Alaikum ${String(party.name)}, your outstanding balance is ${biz.money(query.data.balance)}. Please pay when you can.`;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{String(party.name)}</h1>
      <p className="text-muted">{phone} · {String(party.address ?? "")}</p>
      <p className="text-xl font-semibold">{biz.t("balance")} {biz.money(query.data.balance)}</p>
      {kind === "customer" ? (
        <Button tone="quiet" onClick={() => window.open(whatsAppShareUrl(phone, reminder), "_blank", "noopener,noreferrer")}>{biz.t("reminder")}</Button>
      ) : null}
      <p className="text-xs text-muted">{biz.t("reminderNote")}</p>
      {saved ? <Banner tone="primary">{saved}</Banner> : null}
      {biz.queue.some((item) => item.kind === "payment" && String(item.payload.partyId) === id) ? (
        <Banner>{biz.t("unsynced")}</Banner>
      ) : null}
      <form className="grid gap-3 rounded-lg border border-line bg-surface p-4 sm:grid-cols-3" onSubmit={(event) => {
        event.preventDefault();
        const clientUuid = crypto.randomUUID();
        const payload = {
          businessId: biz.businessId as string,
          partyType: kind,
          partyId: id,
          amount,
          method,
          paidOn: karachiToday(),
          note: "",
          clientUuid,
          saleId: null,
          purchaseId: null,
        };
        void (async () => {
          setPaying(true);
          setSaved(null);
          try {
            if (kind === "customer" && !navigator.onLine) throw new Error("Failed to fetch");
            await postPayment({ data: payload });
            setAmount(0);
            await biz.refresh();
          } catch (error) {
            if (kind === "customer" && shouldQueue(error) && biz.businessId) {
              enqueue({
                id: clientUuid,
                businessId: biz.businessId,
                kind: "payment",
                payload,
                createdAt: new Date().toISOString(),
                status: "pending",
              });
              setAmount(0);
              setSaved(biz.t("savedLocal"));
              await biz.refresh();
            } else setSaved(humanize(error, biz.lang));
          } finally {
            setPaying(false);
          }
        })();
      }}>
        <Field label={biz.t("amount")}><input className={control} type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label={biz.t("method")}>
          <select className={control} value={method} onChange={(e) => setMethod(e.target.value)}>
            {["cash", "bank", "jazzcash", "easypaisa", "other"].map((item) => <option key={item} value={item}>{biz.t(item as "cash")}</option>)}
          </select>
        </Field>
        <div className="flex items-end"><Button type="submit" disabled={paying}>{kind === "customer" ? biz.t("pay") : biz.t("paySupplier")}</Button></div>
      </form>
      {can(biz.shop?.role ?? "", "balanceAdjust") ? (
        <form className="grid gap-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
          event.preventDefault();
          void action.run(() => adjustBalance({ data: { businessId: biz.businessId as string, partyType: kind, partyId: id, amount: adjust, occurredOn: karachiToday(), note } }));
        }}>
          <h2 className="font-semibold">{biz.t("adjustBalance")}</h2>
          <p className="text-sm text-muted">{kind === "customer" ? biz.t("positiveIncrease") : biz.t("supplierAdjust")}</p>
          <Field label={biz.t("amount")}><input className={control} type="number" step="0.01" value={adjust} onChange={(e) => setAdjust(Number(e.target.value))} /></Field>
          <Field label={biz.t("reason")}><input className={control} value={note} onChange={(e) => setNote(e.target.value)} required /></Field>
          <Button type="submit" tone="quiet">{biz.t("save")}</Button>
        </form>
      ) : null}
      {action.error ? <Banner>{action.error}</Banner> : null}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {query.data.entries.map((row) => (
          <li key={String(row.id)} className="flex justify-between px-3 py-2 text-sm">
            <span>{String(row.occurred_on)} · {String(row.entry_type)} {String(row.note || "")}</span>
            <span>{biz.money(String(row.debit))} / {biz.money(String(row.credit))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UdhaarPage() {
  const biz = useBiz();
  const query = useQuery({
    queryKey: ["customers", biz.businessId, "due"],
    enabled: Boolean(biz.businessId),
    queryFn: () => listCustomers({ data: { businessId: biz.businessId as string, q: "" } }),
  });
  const due = (query.data ?? []).filter((row) => Number(row.balance) > 0);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("udhaar")}</h1>
      <p className="text-sm text-muted">{biz.t("udhaarBlurb")}</p>
      {due.length === 0 ? <Empty>{biz.t("empty")}</Empty> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {due.map((row) => (
            <li key={String(row.id)} className="flex items-center justify-between px-3 py-3">
              <div>
                <p className="font-semibold">{String(row.name)}</p>
                <p className="text-sm text-muted">{String(row.phone || "")}</p>
              </div>
              <div className="text-end">
                <p className="font-semibold text-accent">{biz.money(String(row.balance))}</p>
                <Link className="text-sm text-primary" to="/app/customers/$customerId" params={{ customerId: String(row.id) }}>{biz.t("pay")}</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PurchasesPage() {
  const biz = useBiz();
  const action = useAction();
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState(1);
  const [unitCost, setUnitCost] = useState(0);
  const [paid, setPaid] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [dueOn, setDueOn] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const suppliers = useQuery({ queryKey: ["suppliers", biz.businessId], enabled: Boolean(biz.businessId), queryFn: () => listSuppliers({ data: { businessId: biz.businessId as string, q: "" } }) });
  const products = useQuery({ queryKey: ["products", biz.businessId, "buy"], enabled: Boolean(biz.businessId), queryFn: () => listProducts({ data: { businessId: biz.businessId as string, q: "", includeArchived: false } }) });
  const purchases = useQuery({ queryKey: ["purchases", biz.businessId], enabled: Boolean(biz.businessId), queryFn: () => listPurchases({ data: { businessId: biz.businessId as string } }) });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("purchases")}</h1>
      <form className="grid gap-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
        event.preventDefault();
        void action.run(() => postPurchase({
          data: {
            businessId: biz.businessId as string,
            supplierId: supplierId || null,
            purchasedOn: karachiToday(),
            dueOn: dueOn || null,
            discount, paid, paymentMethod: "cash", notes: "", clientUuid: null,
            items: [{ productId, qty, unitCost }],
          },
        }));
      }}>
        <Field label={biz.t("supplier")}>
          <select className={control} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">{biz.t("none")}</option>
            {(suppliers.data ?? []).map((row) => <option key={String(row.id)} value={String(row.id)}>{String(row.name)}</option>)}
          </select>
        </Field>
        <Field label={biz.t("products")}>
          <select className={control} value={productId} required onChange={(e) => setProductId(e.target.value)}>
            <option value="">{biz.t("none")}</option>
            {(products.data ?? []).map((row) => <option key={String(row.id)} value={String(row.id)}>{String(row.name)}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={biz.t("qty")}><input className={control} type="number" min="0.001" step="0.001" value={qty} onChange={(e) => setQty(Number(e.target.value))} /></Field>
          <Field label={biz.t("cost")}><input className={control} type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(Number(e.target.value))} /></Field>
          <Field label={biz.t("paid")}><input className={control} type="number" min="0" step="0.01" value={paid} onChange={(e) => setPaid(Number(e.target.value))} /></Field>
        </div>
        <Field label={biz.t("discount")}><input className={control} type="number" min="0" value={discount} onChange={(e) => setDiscount(Number(e.target.value))} /></Field>
        <Field label={biz.t("due")}><input className={control} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
      </form>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {(purchases.data ?? []).map((row) => (
          <li key={String(row.id)} className="flex items-center justify-between px-3 py-3 text-sm">
            <div>
              <p className="font-semibold">{String(row.doc_no)}</p>
              <p className="text-muted">{String(row.purchased_on)} · {String(row.supplier ?? "")}</p>
            </div>
            <button type="button" className="text-primary" onClick={() => setOpenId(String(row.id))}>{biz.money(String(row.total))}</button>
          </li>
        ))}
      </ul>
      {openId ? <PurchaseReturn id={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function PurchaseReturn({ id, onClose }: { id: string; onClose: () => void }) {
  const biz = useBiz();
  const action = useAction();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [refund, setRefund] = useState(0);
  const query = useQuery({
    queryKey: ["purchase", id],
    queryFn: () => getPurchase({ data: { businessId: biz.businessId as string, id } }),
  });
  if (!query.data) return null;
  return (
    <Modal title={String(query.data.purchase.doc_no)} onClose={onClose}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        const items = query.data.items.map((item) => ({ purchaseItemId: String(item.id), qty: qty[String(item.id)] ?? 0 })).filter((item) => item.qty > 0);
        void action.run(async () => {
          await postPurchaseReturn({ data: { businessId: biz.businessId as string, purchaseId: id, occurredOn: karachiToday(), refundAmount: refund, method: "cash", note: "", items } });
          onClose();
        });
      }}>
        {query.data.items.map((item) => (
          <Field key={String(item.id)} label={String(item.name)}>
            <input className={control} type="number" min="0" step="0.001" value={qty[String(item.id)] ?? 0} onChange={(e) => setQty((c) => ({ ...c, [String(item.id)]: Number(e.target.value) }))} />
          </Field>
        ))}
        <Field label={biz.t("refund")}><input className={control} type="number" min="0" value={refund} onChange={(e) => setRefund(Number(e.target.value))} /></Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit">{biz.t("returnGoods")}</Button>
      </form>
    </Modal>
  );
}

export function ExpensesPage() {
  const biz = useBiz();
  const action = useAction();
  const [category, setCategory] = useState("Rent");
  const [amount, setAmount] = useState(0);
  const [description, setDescription] = useState("");
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [receiptData, setReceiptData] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["expenses", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listExpenses({ data: { businessId: biz.businessId as string } }),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("expenses")}</h1>
      <form className="grid gap-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
        event.preventDefault();
        void action.run(() => postExpense({
          data: { businessId: biz.businessId as string, category, amount, spentOn: karachiToday(), description, method: "cash", receiptData, confirmDuplicate },
        }));
      }}>
        <Field label={biz.t("category")}>
          <select className={control} value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXPENSE_KEYS.map((key) => <option key={key} value={CATEGORY_NAME[key]}>{biz.t(key)}</option>)}
          </select>
        </Field>
        <Field label={biz.t("amount")}><input className={control} type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label={biz.t("description")}><input className={control} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label={biz.t("receipt")}>
          <input type="file" accept="image/*" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void readImage(file).then(setReceiptData).catch(() => action.setError(biz.t("errImage")));
          }} />
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmDuplicate} onChange={(e) => setConfirmDuplicate(e.target.checked)} />{biz.t("duplicateConfirm")}</label>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
      </form>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {(query.data ?? []).map((row) => (
          <li key={String(row.id)} className="flex items-center justify-between px-3 py-3 text-sm">
            <div>
              <p className="font-semibold">{String(row.category)} · {biz.money(String(row.amount))}</p>
              <p className="text-muted">{String(row.spent_on)} {String(row.description || "")}</p>
            </div>
            <button type="button" className="text-accent" onClick={() => {
              if (!window.confirm(biz.t("confirmDelete"))) return;
              void action.run(() => deleteExpense({ data: { businessId: biz.businessId as string, id: String(row.id) } }));
            }}>{biz.t("delete")}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
