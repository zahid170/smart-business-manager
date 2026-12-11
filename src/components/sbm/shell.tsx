import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  HandCoins,
  LayoutDashboard,
  Menu,
  Package,
  Receipt,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  Warehouse,
} from "lucide-react";
import { useState } from "react";
import { UserButton } from "@/lib/auth/gates";
import { createBusiness, listNotifications, markNotification } from "@/lib/sbm/api";
import { navAllowed } from "@/lib/sbm/permissions";
import { Banner, Button, Field, Modal, control } from "./kit";
import { useAction, useBiz } from "./provider";

const NAV = [
  { to: "/app", key: "dashboard", icon: LayoutDashboard },
  { to: "/app/sales", key: "sales", icon: ShoppingCart },
  { to: "/app/products", key: "products", icon: Package },
  { to: "/app/inventory", key: "inventory", icon: Warehouse },
  { to: "/app/customers", key: "customers", icon: Users },
  { to: "/app/udhaar", key: "udhaar", icon: HandCoins },
  { to: "/app/suppliers", key: "suppliers", icon: Truck },
  { to: "/app/purchases", key: "purchases", icon: Receipt },
  { to: "/app/expenses", key: "expenses", icon: Wallet },
  { to: "/app/reports", key: "reports", icon: BarChart3 },
  { to: "/app/settings", key: "settings", icon: Settings },
] as const;

export function Shell() {
  const biz = useBiz();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [more, setMore] = useState(false);
  const [alerts, setAlerts] = useState(false);
  if (!biz.ready) return <p className="p-8 text-muted">{biz.t("loading")}</p>;
  if (!biz.workspace) return <p className="p-8">{biz.t("errGeneric")}</p>;
  if (biz.shops.length === 0) return <Onboarding />;

  const role = biz.shop?.role ?? "cashier";
  const items = NAV.filter((item) => navAllowed(role, item.key));
  const active = (to: string) => (to === "/app" ? path === "/app" || path === "/app/" : path.startsWith(to));
  const bottom = [items[0], items.find((item) => item.key === "sales"), items.find((item) => item.key === "udhaar") ?? items.find((item) => item.key === "products"), items[2]].filter(Boolean);

  return (
    <div className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <aside className="no-print hidden bg-ink text-primary-fg md:flex md:flex-col md:gap-1 md:p-3">
        <p className="px-2 py-3 text-sm font-semibold leading-tight">{biz.t("appName")}</p>
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm ${active(item.to) ? "bg-primary text-primary-fg" : "text-primary-fg/80"}`}
          >
            <item.icon className="size-4" />
            {biz.t(item.key)}
          </Link>
        ))}
        {navAllowed(role, "team") ? (
          <Link to="/app/team" className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-primary-fg/80">
            {biz.t("team")}
          </Link>
        ) : null}
        {biz.workspace.isAdmin || biz.workspace.canClaimAdmin ? (
          <Link to="/admin" className="mt-auto flex min-h-11 items-center rounded-lg px-3 text-sm text-primary-fg/80">
            {biz.t("admin")}
          </Link>
        ) : null}
      </aside>
      <div className="min-w-0">
        <header className="no-print sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-bg/95 px-3 py-2 backdrop-blur">
          <select
            className={`${control} max-w-48`}
            value={biz.businessId ?? ""}
            onChange={(event) => biz.setBusinessId(event.target.value)}
            aria-label={biz.t("businesses")}
          >
            {biz.shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
          <button type="button" className="min-h-11 rounded-lg px-2 text-sm font-semibold" onClick={() => biz.setLang(biz.lang === "en" ? "ur" : "en")}>
            {biz.lang === "en" ? "اردو" : "EN"}
          </button>
          <button type="button" className="relative min-h-11 min-w-11" onClick={() => setAlerts(true)} aria-label={biz.t("notifications")}>
            <Bell className="size-5" />
          </button>
          <span className={`text-xs ${biz.online ? "text-primary" : "text-accent"}`}>
            {biz.online ? biz.t("online") : biz.t("offline")}
            {biz.queue.length ? ` · ${biz.queue.length} ${biz.t("queued")}` : ""}
          </span>
          <div className="ms-auto">
            <UserButton />
          </div>
        </header>
        {biz.queue.some((item) => item.status === "error") ? <div className="px-3 pt-3"><Banner>{biz.t("syncError")}</Banner></div> : null}
        <main className="px-3 py-4 pb-24 md:px-6 md:pb-8">
          <Outlet />
        </main>
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-surface md:hidden">
          {bottom.slice(0, 4).map((item) =>
            item ? (
              <Link key={item.to} to={item.to} className={`flex min-h-14 flex-col items-center justify-center text-[11px] ${active(item.to) ? "text-primary" : "text-muted"}`}>
                <item.icon className="size-5" />
                {biz.t(item.key)}
              </Link>
            ) : null,
          )}
          <button type="button" className="flex min-h-14 flex-col items-center justify-center text-[11px] text-muted" onClick={() => setMore(true)}>
            <Menu className="size-5" />
            {biz.t("more")}
          </button>
        </nav>
      </div>
      {more ? (
        <Modal title={biz.t("more")} onClose={() => setMore(false)}>
          <div className="grid gap-2">
            {items.map((item) => (
              <Link key={item.to} to={item.to} onClick={() => setMore(false)} className="min-h-11 rounded-lg border border-line px-3 py-2">
                {biz.t(item.key)}
              </Link>
            ))}
            {navAllowed(role, "team") ? (
              <Link to="/app/team" onClick={() => setMore(false)} className="min-h-11 rounded-lg border border-line px-3 py-2">
                {biz.t("team")}
              </Link>
            ) : null}
            {biz.workspace.isAdmin || biz.workspace.canClaimAdmin ? (
              <Link to="/admin" onClick={() => setMore(false)} className="min-h-11 rounded-lg border border-line px-3 py-2">
                {biz.t("admin")}
              </Link>
            ) : null}
          </div>
        </Modal>
      ) : null}
      {alerts ? <Alerts onClose={() => setAlerts(false)} /> : null}
    </div>
  );
}

function Alerts({ onClose }: { onClose: () => void }) {
  const biz = useBiz();
  const notes = useNotes();
  return (
    <Modal title={biz.t("notifications")} onClose={onClose}>
      {notes.length === 0 ? <p className="text-muted">{biz.t("noAlerts")}</p> : null}
      <ul className="space-y-2">
        {notes.map((note) => (
          <li key={note.id} className="rounded-lg border border-line p-3 text-sm">
            <p className="font-semibold">{note.title}</p>
            <p className="text-muted">{note.body}</p>
            {!note.read_at ? (
              <button type="button" className="mt-1 text-primary" onClick={() => void note.read()}>
                {biz.t("markRead")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function useNotes() {
  const biz = useBiz();
  const { data } = useQuery({
    queryKey: ["notes", biz.businessId],
    enabled: Boolean(biz.businessId),
    queryFn: () => listNotifications({ data: { businessId: biz.businessId as string } }),
  });
  return (data ?? []).map((note) => ({
    id: String(note.id),
    title: String(note.title ?? ""),
    body: String(note.body ?? ""),
    read_at: note.read_at ? String(note.read_at) : "",
    read: async () => {
      if (!biz.businessId) return;
      await markNotification({ data: { businessId: biz.businessId, id: String(note.id) } });
      await biz.refresh();
    },
  }));
}

function Onboarding() {
  const biz = useBiz();
  const action = useAction();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [phone, setPhone] = useState("");
  const [currency, setCurrency] = useState("PKR");
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">{biz.t("createBusiness")}</h1>
      <p className="text-muted">{biz.t("noBusiness")}</p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const created = await createBusiness({
              data: { name, city, phone, currency, language: biz.lang, address: "" },
            });
            if (created && typeof created === "object" && "id" in created) biz.setBusinessId(String(created.id));
          });
        }}
      >
        <Field label={biz.t("businessName")}>
          <input className={control} value={name} onChange={(event) => setName(event.target.value)} required />
        </Field>
        <Field label={biz.t("city")}>
          <input className={control} value={city} onChange={(event) => setCity(event.target.value)} />
        </Field>
        <Field label={biz.t("phone")}>
          <input className={control} value={phone} onChange={(event) => setPhone(event.target.value)} />
        </Field>
        <Field label={biz.t("currency")}>
          <input className={control} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} />
        </Field>
        {action.error ? <Banner>{action.error}</Banner> : null}
        <Button type="submit" disabled={action.pending}>
          {action.pending ? biz.t("working") : biz.t("openShop")}
        </Button>
      </form>
    </main>
  );
}
