import { useState, type FormEvent } from "react";
import { call } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useT } from "../i18n/index.tsx";
import { LanguagePicker } from "../shell.tsx";
import { Button, Input, Problem } from "../ui/ui.tsx";

interface Credentials {
  business: string;
  email: string;
  password: string;
}

export function Login({ onEnter }: { onEnter: () => void }) {
  const { t } = useT();
  const [form, setForm] = useState<Credentials>({ business: "", email: "", password: "" });
  const demo = useApi("GET /v1/panel/demo");
  const enter = useChange((body: Credentials) => call("POST /v1/panel/login", { body }), onEnter);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    enter.mutate(form);
  };
  const set = (name: keyof Credentials) => (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value });
  const accounts = demo.data?.accounts ?? [];

  return (
    <main className="login">
      <div className="login-card">
        <div className="row between">
          <span className="logo" aria-hidden="true">
            A
          </span>
          <LanguagePicker />
        </div>
        <h1>{t.login.title}</h1>
        <p className="muted">{t.login.subtitle}</p>
        <form onSubmit={submit}>
          <Input label={t.login.business} value={form.business} onChange={set("business")} autoComplete="organization" required />
          <Input label={t.login.email} type="email" value={form.email} onChange={set("email")} autoComplete="username" required />
          <Input label={t.login.password} type="password" value={form.password} onChange={set("password")} autoComplete="current-password" required />
          <Problem error={enter.error} />
          <Button type="submit" variant="primary" busy={enter.isPending}>
            {t.login.submit}
          </Button>
        </form>
        {accounts.length > 0 && (
          <section className="demo-accounts" aria-label={t.login.demo}>
            <h2>{t.login.demo}</h2>
            <p className="muted">{t.login.demoNote}</p>
            {accounts.map((account) => (
              <Button key={`${account.business}:${account.email}`} onClick={() => enter.mutate({ business: account.business, email: account.email, password: account.password })}>
                {t.login.enterAs(account.businessName, t.roles[account.role])}
              </Button>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
