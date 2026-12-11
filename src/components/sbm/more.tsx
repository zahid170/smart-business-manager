import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";
import {
  acceptInvite,
  adminApplyPlans,
  adminCloseSupport,
  adminCreateCode,
  adminSetPlan,
  adminState,
  claimAdmin,
  createInvite,
  createSupport,
  deleteBusiness,
  exportBusiness,
  getBusiness,
  getReport,
  listAudit,
  listTeam,
  redeemCode,
  removeMember,
  updateBusiness,
  updateMember,
} from "@/lib/sbm/api";
import { downloadCsv, downloadJson, karachiToday, monthStart } from "@/lib/sbm/dates";
import { METHODOLOGY } from "@/lib/sbm/finance";
import { REPORTS } from "@/lib/sbm/i18n";
import { can } from "@/lib/sbm/permissions";
import { Banner, Button, Empty, Field, control } from "./kit";
import { useAction, useBiz } from "./provider";

export function ReportsPage() {
  const biz = useBiz();
  const today = karachiToday();
  const [kind, setKind] = useState("profit_loss");
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const financial = can(biz.shop?.role ?? "", "reportsFinancial");
  const options = REPORTS.filter((item) => financial || ["inventory", "low_stock", "purchases"].includes(item.id));
  const query = useQuery({
    queryKey: ["report", biz.businessId, kind, from, to],
    enabled: Boolean(biz.businessId),
    queryFn: () => getReport({ data: { businessId: biz.businessId as string, kind, from, to } }),
  });
  const rows = (query.data?.rows ?? []) as Record<string, unknown>[];
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("reports")}</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={biz.t("report")}>
          <select className={control} value={kind} onChange={(e) => setKind(e.target.value)}>
            {options.map((item) => <option key={item.id} value={item.id}>{biz.t(item.key)}</option>)}
          </select>
        </Field>
        <Field label={biz.t("from")}><input className={control} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={biz.t("to")}><input className={control} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <Button tone="quiet" onClick={() => downloadCsv(`${kind}.csv`, rows)}>{biz.t("export")}</Button>
      <Button tone="quiet" onClick={() => window.print()}>{biz.t("print")}</Button>
      {rows.length === 0 ? <Empty>{biz.t("empty")}</Empty> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-sm">
            <thead>
              <tr>{Object.keys(rows[0]).map((key) => <th key={key} className="px-3 py-2 text-start font-medium text-muted">{key}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className="border-t border-line">
                  {Object.keys(rows[0]).map((key) => <td key={key} className="px-3 py-2">{String(row[key] ?? "")}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section>
        <h2 className="font-semibold">{biz.t("methodology")}</h2>
        <p className="text-sm text-muted">{biz.lang === "ur" ? METHODOLOGY.ur : METHODOLOGY.en}</p>
      </section>
    </div>
  );
}

const EXPENSE_VALUES: Record<string, string> = {
  rent: "Rent", electricity: "Electricity", internet: "Internet", salaries: "Salaries",
  transport: "Transport", maintenance: "Maintenance", packaging: "Packaging", marketing: "Marketing", miscellaneous: "Miscellaneous",
};
void EXPENSE_VALUES;

export function SettingsPage() {
  const biz = useBiz();
  const action = useAction();
  const query = useQuery({
    queryKey: ["business", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => getBusiness({ data: { businessId: biz.businessId as string } }),
  });
  const business = query.data?.business as Record<string, unknown> | undefined;
  const [code, setCode] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [join, setJoin] = useState("");
  const [deleteName, setDeleteName] = useState("");
  const [password, setPassword] = useState({ current: "", next: "" });
  const [profile, setProfile] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const audit = useQuery({
    queryKey: ["audit", biz.businessId],
    enabled: Boolean(biz.businessId) && can(biz.shop?.role ?? "", "audit"),
    queryFn: () => listAudit({ data: { businessId: biz.businessId as string } }),
  });
  if (!business) return <p className="text-muted">{biz.t("loading")}</p>;
  const ent = query.data?.entitlement;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{biz.t("settings")}</h1>
      {can(biz.shop?.role ?? "", "settings") ? (
        <BusinessForm business={business} />
      ) : null}
      <section className="space-y-2 rounded-lg border border-line bg-surface p-4">
        <h2 className="font-semibold">{biz.t("plan")}</h2>
        <p className="text-sm">{ent?.status === "trial" ? biz.t("trialNote") : `${ent?.plan ?? ""} · ${ent?.status ?? ""}`}</p>
        <p className="text-sm text-muted">{biz.t("limits")}: {biz.t("productsLimit")} {ent?.maxProducts} · {biz.t("shopsLimit")} {ent?.maxBusinesses} · {biz.t("peopleLimit")} {ent?.maxMembers}</p>
        <p className="text-sm text-muted">{biz.t("planPrices")}: {biz.t("free")} Rs. 0 · {biz.t("basic")} Rs. 1,500 · {biz.t("pro")} Rs. 4,000</p>
        <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault();
          void action.run(() => redeemCode({ data: { code } }));
        }}>
          <input className={`${control} max-w-xs`} placeholder={biz.t("code")} value={code} onChange={(e) => setCode(e.target.value)} />
          <Button type="submit">{biz.t("redeem")}</Button>
        </form>
      </section>
      <section className="space-y-2 rounded-lg border border-line bg-surface p-4">
        <h2 className="font-semibold">{biz.t("account")}</h2>
        <p className="text-sm text-muted">{biz.t("emailNote")}</p>
        <Field label={biz.t("profile")}><input className={control} value={profile} onChange={(e) => setProfile(e.target.value)} /></Field>
        <Button tone="quiet" onClick={() => void authClient.updateUser({ name: profile }).then(() => setNote(biz.t("sent")))}>{biz.t("save")}</Button>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(event) => {
          event.preventDefault();
          void authClient.changePassword({ currentPassword: password.current, newPassword: password.next, revokeOtherSessions: true })
            .then(() => setNote(biz.t("passwordChanged")))
            .catch((error: unknown) => setNote(error instanceof Error ? error.message : biz.t("errGeneric")));
        }}>
          <Field label={biz.t("currentPassword")}><input className={control} type="password" value={password.current} onChange={(e) => setPassword({ ...password, current: e.target.value })} /></Field>
          <Field label={biz.t("newPassword")}><input className={control} type="password" value={password.next} onChange={(e) => setPassword({ ...password, next: e.target.value })} /></Field>
          <Button type="submit" tone="quiet">{biz.t("changePassword")}</Button>
        </form>
        <p className="text-sm text-muted">{biz.t("forgotNote")}</p>
      </section>
      <section className="space-y-2 rounded-lg border border-line bg-surface p-4">
        <h2 className="font-semibold">{biz.t("accept")}</h2>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void action.run(() => acceptInvite({ data: { code: join } })); }}>
          <input className={control} value={join} onChange={(e) => setJoin(e.target.value)} />
          <Button type="submit">{biz.t("join")}</Button>
        </form>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">{biz.t("helpTitle")}</h2>
        <p className="text-sm text-muted">{biz.t("helpBody")}</p>
        <p className="text-sm text-muted">{biz.t("paymentNote")}</p>
        <p className="text-sm text-muted">{biz.t("whatsappNote")}</p>
        <p className="text-sm text-muted">{biz.t("backupNote")}</p>
        {can(biz.shop?.role ?? "", "export") ? (
          <Button tone="quiet" onClick={() => void exportBusiness({ data: { businessId: biz.businessId as string } }).then((data) => downloadJson("shop-backup.json", data))}>{biz.t("backup")}</Button>
        ) : null}
      </section>
      <section className="space-y-2 rounded-lg border border-line bg-surface p-4">
        <h2 className="font-semibold">{biz.t("support")}</h2>
        <form className="grid gap-2" onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await createSupport({ data: { businessId: biz.businessId, subject, body: message } });
            setNote(biz.t("sent"));
          });
        }}>
          <Field label={biz.t("subject")}><input className={control} value={subject} onChange={(e) => setSubject(e.target.value)} required /></Field>
          <Field label={biz.t("message")}><textarea className={control} value={message} onChange={(e) => setMessage(e.target.value)} required /></Field>
          <Button type="submit">{biz.t("save")}</Button>
        </form>
      </section>
      {can(biz.shop?.role ?? "", "audit") ? (
        <section>
          <h2 className="mb-2 font-semibold">{biz.t("audit")}</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
            {(audit.data ?? []).map((row, index) => (
              <li key={index} className="px-3 py-2">{String(row.created_at)} · {String(row.action)} · {String(row.detail)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {can(biz.shop?.role ?? "", "billing") ? (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (!window.confirm(biz.t("confirmDeleteBiz"))) return;
          void action.run(() => deleteBusiness({ data: { businessId: biz.businessId as string, name: deleteName } }));
        }}>
          <h2 className="font-semibold">{biz.t("deleteShop")}</h2>
          <input className={control} placeholder={biz.t("typeName")} value={deleteName} onChange={(e) => setDeleteName(e.target.value)} />
          <Button tone="accent" type="submit">{biz.t("delete")}</Button>
        </form>
      ) : null}
      {note ? <Banner tone="primary">{note}</Banner> : null}
      {action.error ? <Banner>{action.error}</Banner> : null}
    </div>
  );
}

function BusinessForm({ business }: { business: Record<string, unknown> }) {
  const biz = useBiz();
  const action = useAction();
  const [form, setForm] = useState({
    name: String(business.name ?? ""),
    phone: String(business.phone ?? ""),
    address: String(business.address ?? ""),
    city: String(business.city ?? ""),
    ntn: String(business.ntn ?? ""),
    currency: String(business.currency ?? "PKR"),
    language: String(business.language ?? "en"),
    allowNegativeStock: Boolean(business.allow_negative_stock),
    invoicePrefix: String(business.invoice_prefix ?? "INV"),
    notifySales: business.notify_sales !== false,
    notifyLowStock: business.notify_low_stock !== false,
    logoData: typeof business.logo_data === "string" ? business.logo_data : null,
  });
  return (
    <form className="grid gap-3 rounded-lg border border-line bg-surface p-4" onSubmit={(event) => {
      event.preventDefault();
      void action.run(() => updateBusiness({
        data: {
          businessId: biz.businessId as string,
          ...form,
          language: form.language === "ur" ? "ur" : "en",
          paymentMethods: ["cash", "bank", "jazzcash", "easypaisa", "other"],
          logoData: form.logoData,
        },
      }));
    }}>
      <Field label={biz.t("businessName")}><input className={control} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
      <Field label={biz.t("phone")}><input className={control} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
      <Field label={biz.t("address")}><input className={control} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
      <Field label={biz.t("city")}><input className={control} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
      <Field label={biz.t("ntn")}><input className={control} value={form.ntn} onChange={(e) => setForm({ ...form, ntn: e.target.value })} /></Field>
      <Field label={biz.t("currency")}><input className={control} value={form.currency} maxLength={3} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} /></Field>
      <Field label={biz.t("prefix")}><input className={control} value={form.invoicePrefix} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.allowNegativeStock} onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })} />{biz.t("negativeStock")}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.notifySales} onChange={(e) => setForm({ ...form, notifySales: e.target.checked })} />{biz.t("notifySales")}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.notifyLowStock} onChange={(e) => setForm({ ...form, notifyLowStock: e.target.checked })} />{biz.t("notifyLow")}</label>
      <Field label={biz.t("logo")}>
        <input type="file" accept="image/*" onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void file.arrayBuffer().then(async () => {
            const bitmap = await createImageBitmap(file);
            const canvas = document.createElement("canvas");
            canvas.width = 256; canvas.height = 256;
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0, 256, 256);
            setForm({ ...form, logoData: canvas.toDataURL("image/jpeg", 0.8) });
          });
        }} />
      </Field>
      {action.error ? <Banner>{action.error}</Banner> : null}
      <Button type="submit" disabled={action.pending}>{biz.t("save")}</Button>
    </form>
  );
}

export function TeamPage() {
  const biz = useBiz();
  const action = useAction();
  const [role, setRole] = useState("cashier");
  const [code, setCode] = useState("");
  const query = useQuery({
    queryKey: ["team", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listTeam({ data: { businessId: biz.businessId as string } }),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{biz.t("team")}</h1>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          const created = await createInvite({ data: { businessId: biz.businessId as string, role } });
          if (created && typeof created === "object" && "code" in created) setCode(String(created.code));
        });
      }}>
        <select className={control} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="cashier">{biz.t("cashier")}</option>
          <option value="inventory">{biz.t("inventoryRole")}</option>
          <option value="manager">{biz.t("manager")}</option>
        </select>
        <Button type="submit">{biz.t("invite")}</Button>
      </form>
      {code ? <Banner tone="primary">{code}</Banner> : null}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {(query.data?.members ?? []).map((member) => (
          <li key={String(member.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-sm">
            <span>{String(member.name || member.email || member.user_id)} · {biz.t(member.role === "inventory" ? "inventoryRole" : member.role as "owner")}</span>
            {member.role !== "owner" ? (
              <span className="flex gap-2">
                <select className={control} defaultValue={String(member.role)} onChange={(e) => void action.run(() => updateMember({ data: { businessId: biz.businessId as string, memberId: String(member.id), role: e.target.value } }))}>
                  <option value="cashier">{biz.t("cashier")}</option>
                  <option value="inventory">{biz.t("inventoryRole")}</option>
                  <option value="manager">{biz.t("manager")}</option>
                </select>
                <button type="button" className="text-accent" onClick={() => void action.run(() => removeMember({ data: { businessId: biz.businessId as string, memberId: String(member.id) } }))}>{biz.t("remove")}</button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {action.error ? <Banner>{action.error}</Banner> : null}
    </div>
  );
}

export function AdminPage() {
  const biz = useBiz();
  const action = useAction();
  const query = useQuery({ queryKey: ["admin"], queryFn: () => adminState() });
  const [days, setDays] = useState(30);
  const [made, setMade] = useState("");
  if (!query.data) return <p className="text-muted">{biz.t("loading")}</p>;
  if (!query.data.isAdmin) {
    return (
      <main className="mx-auto max-w-lg space-y-4 p-6">
        <h1 className="text-2xl font-semibold">{biz.t("admin")}</h1>
        {query.data.canClaim ? <Button onClick={() => void action.run(() => claimAdmin())}>{biz.t("claim")}</Button> : <p>{biz.t("errForbidden")}</p>}
        {action.error ? <Banner>{action.error}</Banner> : null}
      </main>
    );
  }
  const health = query.data.health;
  return (
    <main className="space-y-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold">{biz.t("admin")}</h1>
      <section className="rounded-lg border border-line bg-surface p-4 text-sm">
        <h2 className="font-semibold">{biz.t("health")}</h2>
        <p>{String(health?.db)} · {biz.t("users")} {String(health?.users)} · {biz.t("businesses")} {String(health?.businesses)} · {biz.t("sales")} {String(health?.sales)}</p>
      </section>
      <p className="text-sm text-muted">{biz.t("manualPay")}</p>
      <div className="flex flex-wrap gap-2">
        <Button tone="quiet" onClick={() => void action.run(() => adminApplyPlans({ data: { mode: "recommended" } }))}>{biz.t("applyRecommended")}</Button>
        <Button tone="quiet" onClick={() => void action.run(() => adminApplyPlans({ data: { mode: "open" } }))}>{biz.t("applyOpen")}</Button>
        <Button onClick={() => void action.run(async () => {
          const created = await adminCreateCode({ data: { plan: "pro", days } });
          if (created && typeof created === "object" && "code" in created) setMade(String(created.code));
        })}>{biz.t("generateCode")}</Button>
        <input className={`${control} max-w-28`} type="number" value={days} onChange={(e) => setDays(Number(e.target.value))} />
      </div>
      {made ? <Banner tone="primary">{made}</Banner> : null}
      <section>
        <h2 className="mb-2 font-semibold">{biz.t("users")}</h2>
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
          {query.data.users.map((user) => (
            <li key={String(user.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
              <span>{String(user.name)} · {String(user.email)} · {String(user.plan ?? biz.t("free"))}</span>
              <span className="flex gap-2">
                {(["free", "basic", "pro"] as const).map((plan) => (
                  <button key={plan} type="button" className="text-primary" onClick={() => void action.run(() => adminSetPlan({ data: { userId: String(user.id), plan, days: 30 } }))}>{biz.t(plan)}</button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">{biz.t("businesses")}</h2>
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
          {query.data.businesses.map((shop) => (
            <li key={String(shop.id)} className="px-3 py-2">{String(shop.name)} · {String(shop.city)} · {String(shop.products)} · {String(shop.sales)}</li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">{biz.t("support")}</h2>
        {query.data.support.length === 0 ? <Empty>{biz.t("empty")}</Empty> : query.data.support.map((ticket) => (
          <article key={String(ticket.id)} className="mb-2 rounded-lg border border-line bg-surface p-3 text-sm">
            <p className="font-semibold">{String(ticket.subject)} · {String(ticket.status)}</p>
            <p>{String(ticket.body)}</p>
            {ticket.status === "open" ? <button type="button" className="text-primary" onClick={() => void action.run(() => adminCloseSupport({ data: { id: String(ticket.id) } }))}>{biz.t("closeTicket")}</button> : null}
          </article>
        ))}
      </section>
      {action.error ? <Banner>{action.error}</Banner> : null}
    </main>
  );
}
