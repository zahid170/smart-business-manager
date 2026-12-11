import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getDashboard } from "@/lib/sbm/api";
import { karachiToday, monthStart, shiftDays, yearStart } from "@/lib/sbm/dates";
import { METHODOLOGY } from "@/lib/sbm/finance";
import { Link } from "@tanstack/react-router";
import { useBiz } from "./provider";

export function DashboardPage() {
  const biz = useBiz();
  const today = karachiToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const query = useQuery({
    queryKey: ["dash", biz.businessId, from, to],
    enabled: Boolean(biz.businessId),
    queryFn: () => getDashboard({ data: { businessId: biz.businessId as string, from, to } }),
  });
  const data = query.data;
  if (!data) return <p className="text-muted">{biz.t("loading")}</p>;
  const cards = [
    [biz.t("todaySales"), data.todaySales],
    [biz.t("todayPurchases"), data.todayPurchases],
    [biz.t("todayExpenses"), data.todayExpenses],
    [biz.t("grossProfit"), data.todayGrossProfit],
    [biz.t("netProfit"), data.todayNetProfit],
    [biz.t("inventoryValue"), data.inventoryValue],
    [biz.t("customerDue"), data.customerOutstanding],
    [biz.t("supplierDue"), data.supplierOutstanding],
  ].filter((card) => card[1] != null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{biz.t("dashboard")}</h1>
          <p className="text-sm text-muted">{biz.t("revenueNote")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            [biz.t("today"), today, today],
            [biz.t("days7"), shiftDays(today, -6), today],
            [biz.t("thisMonth"), monthStart(today), today],
            [biz.t("thisYear"), yearStart(today), today],
          ].map(([label, start, end]) => (
            <button key={label} type="button" className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm" onClick={() => { setFrom(start); setTo(end); }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <article key={String(label)} className="rounded-lg border border-line bg-surface p-4">
            <p className="text-sm text-muted">{label}</p>
            <p className="mt-1 text-2xl font-semibold">{biz.money(String(value))}</p>
          </article>
        ))}
        <article className="rounded-lg border border-line bg-surface p-4">
          <p className="text-sm text-muted">{biz.t("customerCount")}</p>
          <p className="mt-1 text-2xl font-semibold">{data.customerCount}</p>
        </article>
      </div>
      {!data.financial ? <p className="text-sm text-muted">{biz.t("noFinancial")}</p> : null}
      <section className="rounded-lg border border-line bg-surface p-4">
        <h2 className="mb-3 font-semibold">{biz.t("period")} · {biz.t("salesTrend")}</h2>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.daily.map((row) => ({ ...row, total: Number(row.total) }))}>
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis width={48} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="total" fill="var(--color-primary)" radius={4} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-sm text-muted">
          {biz.t("netSales")} {biz.money(data.periodSales)}
          {data.periodNetProfit != null ? ` · ${biz.t("netProfit")} ${biz.money(data.periodNetProfit)}` : ""}
        </p>
      </section>
      {data.financial && data.months.length > 0 ? (
        <section className="rounded-lg border border-line bg-surface p-4">
          <h2 className="mb-3 font-semibold">{biz.t("profitTrend")}</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.months.map((row) => ({ month: row.month, net: Number(row.net), expenses: Number(row.expenses) }))}>
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis width={48} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="net" fill="var(--color-primary)" radius={4} />
                <Bar dataKey="expenses" fill="var(--color-accent)" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-lg border border-line bg-surface p-4">
          <h2 className="mb-2 font-semibold">{biz.t("lowStock")}</h2>
          {data.lowStock.length === 0 ? <p className="text-sm text-muted">{biz.t("empty")}</p> : (
            <ul className="divide-y divide-line">
              {data.lowStock.map((row) => (
                <li key={String(row.id)} className="flex items-center justify-between py-2 text-sm">
                  <span>{String(row.name)}</span>
                  <span className="text-accent">{String(row.stock)} / {String(row.min)} {String(row.unit)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-lg border border-line bg-surface p-4">
          <h2 className="mb-2 font-semibold">{biz.t("bestSellers")}</h2>
          {data.best.length === 0 ? <p className="text-sm text-muted">{biz.t("empty")}</p> : (
            <ul className="divide-y divide-line">
              {data.best.map((row) => (
                <li key={String(row.name)} className="flex items-center justify-between py-2 text-sm">
                  <span>{String(row.name)}</span>
                  <span>{biz.money(String(row.revenue))}</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/app/sales" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-primary">{biz.t("sales")}</Link>
        </section>
      </div>
      <p className="text-sm text-muted">{biz.lang === "ur" ? METHODOLOGY.ur : METHODOLOGY.en}</p>
    </div>
  );
}
