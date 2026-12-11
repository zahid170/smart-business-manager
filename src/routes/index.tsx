import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SignedIn, SignedOut } from "@/lib/auth/gates";
import { translate, type CopyKey } from "@/lib/sbm/i18n";

export const Route = createFileRoute("/")({ component: Home });

const POINTS: CopyKey[] = ["sales", "inventory", "udhaar", "purchases", "expenses", "reports", "team"];

function Home() {
  const [lang, setLang] = useState<"en" | "ur">("en");
  useEffect(() => {
    const stored = window.localStorage.getItem("sbm.lang");
    if (stored === "ur" || stored === "en") setLang(stored);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
  }, [lang]);
  const t = (key: CopyKey) => translate(lang, key);
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-5 py-10">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-primary">{t("appName")}</p>
        <button
          type="button"
          className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold"
          onClick={() => {
            const next = lang === "en" ? "ur" : "en";
            window.localStorage.setItem("sbm.lang", next);
            setLang(next);
          }}
        >
          {lang === "en" ? "اردو" : "English"}
        </button>
      </div>
      <div className="space-y-3">
        <h1 className="text-4xl font-semibold leading-tight text-ink">{t("appName")}</h1>
        <p className="max-w-xl text-lg text-muted">{t("tagline")}</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {POINTS.map((key) => (
          <li key={key} className="rounded-lg border border-line bg-surface px-4 py-3 text-sm font-medium">
            {t(key)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <SignedIn>
          <Link to="/app" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">
            {t("start")}
          </Link>
        </SignedIn>
        <SignedOut>
          <Link to="/login" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">
            {t("signIn")}
          </Link>
        </SignedOut>
      </div>
      <p className="max-w-xl text-sm text-muted">{t("landingNote")}</p>
    </main>
  );
}
