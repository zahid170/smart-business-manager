import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { GROK_PROVIDERS, authClient, authEnabled, signIn } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { translate, type CopyKey } from "@/lib/sbm/i18n";
import { Button, Field, control } from "@/components/sbm/kit";

export const Route = createFileRoute("/login")({ component: LoginPage });

function LoginPage() {
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const [lang, setLang] = useState<"en" | "ur">("en");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("sbm.lang");
    if (stored === "ur" || stored === "en") setLang(stored);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
  }, [lang]);
  useEffect(() => {
    if (!isPending && user) void navigate({ to: "/app" });
  }, [isPending, user, navigate]);

  const t = (key: CopyKey) => translate(lang, key);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result =
      mode === "up"
        ? await authClient.signUp.email({ email, password, name, callbackURL: "/app" })
        : await authClient.signIn.email({ email, password, callbackURL: "/app" });
    setBusy(false);
    if (result.error) {
      setError(result.error.message || t("errGeneric"));
      return;
    }
    window.location.assign("/app");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-5 py-10">
      <div className="flex items-center justify-between">
        <Link to="/" className="text-sm font-semibold text-primary">{t("appName")}</Link>
        <button
          type="button"
          className="min-h-11 rounded-lg px-2 text-sm font-semibold"
          onClick={() => {
            const next = lang === "en" ? "ur" : "en";
            window.localStorage.setItem("sbm.lang", next);
            setLang(next);
          }}
        >
          {lang === "en" ? "اردو" : "EN"}
        </button>
      </div>
      <h1 className="text-2xl font-semibold">{mode === "up" ? t("signUp") : t("signIn")}</h1>
      {!authEnabled ? <p className="text-sm text-muted">{t("errGeneric")}</p> : null}
      <form className="space-y-3" onSubmit={(event) => void submit(event)}>
        {mode === "up" ? (
          <Field label={t("name")}>
            <input className={control} value={name} onChange={(event) => setName(event.target.value)} required autoComplete="name" />
          </Field>
        ) : null}
        <Field label={t("email")}>
          <input className={control} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
        </Field>
        <Field label={t("password")}>
          <input className={control} type="password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete={mode === "up" ? "new-password" : "current-password"} />
        </Field>
        {error ? <p className="text-sm text-accent">{error}</p> : null}
        <Button type="submit" disabled={busy || !authEnabled} className="w-full">
          {busy ? t("working") : mode === "up" ? t("signUp") : t("signIn")}
        </Button>
      </form>
      <button type="button" className="text-start text-sm text-primary" onClick={() => setMode(mode === "up" ? "in" : "up")}>
        {mode === "up" ? t("haveAccount") : t("noAccount")}
      </button>
      <button type="button" className="text-start text-sm text-muted" onClick={() => setForgot((value) => !value)}>
        {t("forgot")}
      </button>
      {forgot ? <p className="text-sm text-muted">{t("forgotNote")}</p> : null}
      <div className="grid gap-2">
        {GROK_PROVIDERS.map((provider) => (
          <button
            key={provider.providerId}
            type="button"
            className="min-h-11 rounded-lg border border-line bg-surface px-4 text-sm font-semibold"
            onClick={() => signIn(provider.providerId, { callbackURL: "/app" })}
          >
            {provider.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">{t("emailNote")}</p>
    </main>
  );
}
