/* The accounts of other systems that a business connects: connecting them, and saying when one stops working. */
import { useEffect, useRef } from "react";
import { call } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useT } from "../i18n/index.tsx";
import { Link, navigate, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { Badge, Button, Card, Loaded, PageHeader, Problem } from "../ui/ui.tsx";
import { Icon } from "../ui/icons.tsx";

const TONES = { active: "good", expired: "warning", disconnected: "neutral" } as const;
const ACCOUNTS = "/settings?tab=accounts";

function useAccounts() {
  return useApi("GET /v1/panel/connections", { every: 60_000 });
}

/** On every screen: an expired account means that something stopped being done. */
export function ExpiredAccounts() {
  const { t } = useT();
  const isOwner = useCan("admin");
  const accounts = useAccounts();
  const expired = accounts.data?.connections.filter(({ status }) => status === "expired") ?? [];
  if (expired.length === 0) return null;
  return (
    <p className="banner warning" role="alert">
      <Icon name="lock" size={14} />
      <span>{t.accounts.expiredBanner(expired.map(({ provider }) => t.accounts.providers[provider] ?? provider).join(", "))}</span>
      {isOwner && <Link to={ACCOUNTS}>{t.accounts.fix}</Link>}
    </p>
  );
}

export function Accounts() {
  const { t } = useT();
  const accounts = useAccounts();
  const start = useChange(
    (provider: string) => call("POST /v1/panel/connections/start", { body: { provider } }),
    ({ url }) => location.assign(url),
  );
  const disconnect = useChange((provider: string) => call("DELETE /v1/panel/connections/{provider}", { params: { provider } }));
  return (
    <Card title={t.accounts.title}>
      <Loaded query={accounts}>
        {({ connections }) =>
          connections.length === 0 ? (
            <p className="muted">{t.accounts.none}</p>
          ) : (
            <ul className="versions">
              {connections.map(({ provider, status }) => {
                const name = t.accounts.providers[provider] ?? provider;
                return (
                  <li key={provider}>
                    <div>
                      <strong>{name}</strong> <Badge tone={TONES[status]}>{t.accounts.status[status]}</Badge>
                    </div>
                    <div className="row">
                      {status !== "active" && (
                        <Button onClick={() => start.mutate(provider)} busy={start.isPending && start.variables === provider} aria-label={`${t.settings.connect} ${name}`}>
                          {t.settings.connect}
                        </Button>
                      )}
                      {status !== "disconnected" && (
                        <Button variant="ghost" onClick={() => disconnect.mutate(provider)} aria-label={`${t.settings.disconnect} ${name}`}>
                          {t.settings.disconnect}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        }
      </Loaded>
      <Problem error={start.error ?? disconnect.error} />
      <p className="hint">{t.settings.secretNote}</p>
    </Card>
  );
}

/** Where the provider brings the person back. What it sent is handed to the server with the session of the panel. */
export function Connected() {
  const { t } = useT();
  const { query } = useLocation();
  const [state, code, account] = [query.get("state"), query.get("code"), query.get("realmId")];
  const finish = useChange(
    (input: { state: string; code: string; account: string | null }) =>
      call("POST /v1/panel/connections/finish", { body: { state: input.state, code: input.code, ...(input.account === null ? {} : { account: input.account }) } }),
    () => navigate(ACCOUNTS, { replace: true }),
  );
  // A code works once: a second send would fail and hide that the first one worked.
  const sent = useRef(false);
  const { mutate } = finish;
  useEffect(() => {
    if (sent.current || state === null || code === null) return;
    sent.current = true;
    mutate({ state, code, account });
  }, [state, code, account, mutate]);
  const wasRefused = state === null || code === null;
  return (
    <>
      <PageHeader title={t.accounts.title} />
      <Card>
        {wasRefused ? <p role="alert">{t.accounts.refused}</p> : finish.error === null && <p role="status">{t.accounts.finishing}</p>}
        <Problem error={finish.error} />
        <Link to={ACCOUNTS}>{t.accounts.back}</Link>
      </Card>
    </>
  );
}
