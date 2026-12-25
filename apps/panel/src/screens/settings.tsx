import { useState, type FormEvent } from "react";
import { call, type Answer } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { navigate, useLocation } from "../router.tsx";
import { Accounts } from "./accounts.tsx";
import { useCan, useMe } from "../session.tsx";
import { Badge, Button, Card, Confirm, Dialog, Empty, Field, Input, Loaded, NoPermission, PageHeader, Problem, Secret, Tabs } from "../ui/ui.tsx";

type Data = Answer<"GET /v1/panel/settings">;
type Role = Data["team"][number]["role"];

const TABS = ["business", "team", "keys", "channels", "accounts"] as const;
const ROLES: Role[] = ["owner", "agent", "viewer"];

export function Settings() {
  const { t } = useT();
  const isOwner = useCan("admin");
  const { query } = useLocation();
  const asked = query.get("tab") as (typeof TABS)[number];
  const tab = TABS.includes(asked) ? asked : "business";
  const settings = useApi("GET /v1/panel/settings", { enabled: isOwner });
  if (!isOwner)
    return (
      <>
        <PageHeader title={t.settings.title} />
        <NoPermission />
      </>
    );
  return (
    <>
      <PageHeader title={t.settings.title} />
      <Tabs label={t.settings.title} value={tab} onChange={(next) => navigate(`/settings?tab=${next}`, { replace: true })} choices={TABS.map((value) => ({ value, label: t.settings[value] }))} />
      <Loaded query={settings}>
        {(data) => (
          <>
            {tab === "business" && <Business data={data} />}
            {tab === "team" && <Team data={data} />}
            {tab === "keys" && <Keys data={data} />}
            {tab === "channels" && <Channels data={data} />}
            {tab === "accounts" && <Accounts />}
          </>
        )}
      </Loaded>
    </>
  );
}

function Business({ data }: { data: Data }) {
  const { t } = useT();
  const [name, setName] = useState(data.business.name);
  const [days, setDays] = useState(data.business.retentionDays === null ? "" : String(data.business.retentionDays));
  const save = useChange(() => call("POST /v1/panel/settings", { body: { name, retentionDays: days === "" ? null : Number(days) } }));
  return (
    <Card>
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          save.mutate(undefined);
        }}
      >
        <Input label={t.settings.businessName} value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} />
        <Input label={t.settings.retention} hint={t.settings.retentionHint} type="number" min={1} value={days} onChange={(event) => setDays(event.target.value)} />
        <Problem error={save.error} />
        <div className="row">
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t.common.save}
          </Button>
          {save.isSuccess && (
            <span className="muted" role="status">
              {t.common.saved}
            </span>
          )}
        </div>
      </form>
    </Card>
  );
}

type Member = Data["team"][number];

function Team({ data }: { data: Data }) {
  const { t } = useT();
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [forgot, setForgot] = useState<Member | null>(null);
  const changeRole = useChange(({ id, role }: { id: string; role: Role }) => call("POST /v1/panel/team/{id}/role", { params: { id }, body: { role } }));
  const remove = useChange((id: string) => call("DELETE /v1/panel/team/{id}", { params: { id } }), () => setRemoving(null));
  return (
    <>
      <div className="row toolbar">
        <Button variant="primary" onClick={() => setAdding(true)}>
          {t.settings.invite}
        </Button>
      </div>
      <Problem error={changeRole.error} />
      <section className="card flush">
        <table className="responsive">
          <thead>
            <tr>
              <th>{t.settings.member}</th>
              <th>{t.settings.role}</th>
              <th>
                <span className="sr-only">{t.common.remove}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.team.map((person) => (
              <tr key={person.id}>
                <td data-label={t.settings.member}>
                  <strong>{person.name}</strong> {person.isMe && <Badge>{t.settings.you}</Badge>}
                  <p className="muted">{person.email}</p>
                </td>
                <td data-label={t.settings.role}>
                  <select aria-label={`${t.settings.role}: ${person.name}`} value={person.role} disabled={person.email === me.email} onChange={(event) => changeRole.mutate({ id: person.id, role: event.target.value as Role })}>
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {t.roles[role]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {!person.isMe && (
                    <div className="row">
                      <Button variant="ghost" onClick={() => setForgot(person)} aria-label={`${t.settings.newPassword}: ${person.name}`}>
                        {t.settings.newPassword}
                      </Button>
                      <Button variant="ghost" onClick={() => setRemoving(person)} aria-label={`${t.common.remove} ${person.name}`}>
                        {t.common.remove}
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {adding && <Invite onClose={() => setAdding(false)} />}
      {forgot !== null && <NewPassword person={forgot} onClose={() => setForgot(null)} />}
      {removing !== null && (
        <Confirm title={t.common.remove} body={t.settings.removeMember(removing.name)} action={t.common.remove} danger busy={remove.isPending} error={remove.error} onConfirm={() => remove.mutate(removing.id)} onClose={() => setRemoving(null)} />
      )}
    </>
  );
}

/** The only moment when a password can be read. */
function PasswordOnce({ value, onClose }: { value: string; onClose: () => void }) {
  const { t } = useT();
  return (
    <>
      <Secret label={t.settings.passwordOnce} value={value} />
      <div className="row end">
        <Button onClick={onClose}>{t.common.close}</Button>
      </div>
    </>
  );
}

/** For somebody who forgot theirs: nobody can read the one they had. */
function NewPassword({ person, onClose }: { person: Member; onClose: () => void }) {
  const { t } = useT();
  const give = useChange(() => call("POST /v1/panel/team/{id}/password", { params: { id: person.id } }));
  const title = `${t.settings.newPassword}: ${person.name}`;
  if (give.data === undefined) {
    return <Confirm title={title} body={t.settings.newPasswordBody(person.name)} action={t.settings.newPassword} busy={give.isPending} error={give.error} onConfirm={() => give.mutate(undefined)} onClose={onClose} />;
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <PasswordOnce value={give.data.password} onClose={onClose} />
    </Dialog>
  );
}

function Invite({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("agent");
  const invite = useChange(() => call("POST /v1/panel/team", { body: { name, email, role } }));
  return (
    <Dialog title={t.settings.invite} onClose={onClose}>
      {invite.data !== undefined ? (
        <PasswordOnce value={invite.data.password} onClose={onClose} />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            invite.mutate(undefined);
          }}
        >
          <Input label={t.settings.memberName} value={name} onChange={(event) => setName(event.target.value)} required />
          <Input label={t.login.email} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          <Field label={t.settings.role}>
            {(props) => (
              <select {...props} value={role} onChange={(event) => setRole(event.target.value as Role)}>
                {ROLES.map((one) => (
                  <option key={one} value={one}>
                    {t.roles[one]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Problem error={invite.error} />
          <div className="row end">
            <Button onClick={onClose}>{t.common.cancel}</Button>
            <Button type="submit" variant="primary" busy={invite.isPending}>
              {t.common.add}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function Keys({ data }: { data: Data }) {
  const { t } = useT();
  const format = useFormat();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<("read" | "write" | "approve")[]>(["read"]);
  const create = useChange(() => call("POST /v1/panel/api-keys", { body: { name, scopes } }), () => setName(""));
  const revoke = useChange((id: string) => call("DELETE /v1/panel/api-keys/{id}", { params: { id } }));
  return (
    <>
      <Card>
        <form
          className="row end-aligned"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(undefined);
          }}
        >
          <Input label={t.settings.keyName} value={name} onChange={(event) => setName(event.target.value)} required />
          <fieldset className="inline">
            <legend>{t.settings.scopes}</legend>
            {(["read", "write", "approve"] as const).map((scope) => (
              <label key={scope} className="check">
                <input type="checkbox" checked={scopes.includes(scope)} onChange={() => setScopes(scopes.includes(scope) ? scopes.filter((one) => one !== scope) : [...scopes, scope])} />
                {t.settings.scopeNames[scope]}
              </label>
            ))}
          </fieldset>
          <Button type="submit" variant="primary" busy={create.isPending} disabled={scopes.length === 0}>
            {t.settings.createKey}
          </Button>
        </form>
        <Problem error={create.error ?? revoke.error} />
        {create.data !== undefined && <Secret label={t.settings.keyOnce} value={create.data.key} />}
      </Card>
      <section className="card flush">
        {data.keys.length === 0 ? (
          <Empty icon="lock">{t.settings.noKeys}</Empty>
        ) : (
          <table className="responsive">
            <thead>
              <tr>
                <th>{t.settings.keyName}</th>
                <th>{t.settings.scopes}</th>
                <th>{t.documents.received}</th>
                <th>
                  <span className="sr-only">{t.settings.revoke}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.keys.map((key) => (
                <tr key={key.id}>
                  <td data-label={t.settings.keyName}>{key.name}</td>
                  <td data-label={t.settings.scopes}>{key.scopes.map((scope) => (t.settings.scopeNames as Record<string, string>)[scope] ?? scope).join(", ")}</td>
                  <td data-label={t.documents.received}>{format.dateTime(key.createdAt)}</td>
                  <td>
                    {key.revokedAt === null ? (
                      <Button variant="ghost" onClick={() => revoke.mutate(key.id)} aria-label={`${t.settings.revoke} ${key.name}`}>
                        {t.settings.revoke}
                      </Button>
                    ) : (
                      <Badge>{t.settings.revoked}</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

const snippet = (key: string): string => `<script src="${location.origin}/widget.js" data-key="${key}" defer></script>`;

function Channels({ data }: { data: Data }) {
  const { t } = useT();
  const agentName = (id: string): string => data.agents.find((agent) => agent.id === id)?.name ?? id;
  const [origins, setOrigins] = useState("");
  const [agent, setAgent] = useState(data.agents[0]?.id ?? "");
  const [connecting, setConnecting] = useState(false);
  const addWidget = useChange(
    () => call("POST /v1/panel/widgets", { body: { agentId: agent, allowedOrigins: origins.split(/[\s,]+/).filter(Boolean) } }),
    () => setOrigins(""),
  );
  const removeWidget = useChange((id: string) => call("DELETE /v1/panel/widgets/{id}", { params: { id } }));
  const disconnect = useChange((id: string) => call("DELETE /v1/panel/channels/{id}", { params: { id } }));
  return (
    <>
      <Card title={t.settings.widget}>
        {data.widgets.map((widget) => (
          <div key={widget.id} className="widget-row">
            <p>
              <strong>{agentName(widget.agentId)}</strong> <span className="muted">{t.settings.origins}: {widget.allowedOrigins.join(", ")}</span>
            </p>
            <Secret label={t.settings.widgetHelp} value={snippet(widget.key)} />
            <Button variant="ghost" onClick={() => removeWidget.mutate(widget.id)}>
              {t.common.remove}
            </Button>
          </div>
        ))}
        <form
          className="row end-aligned"
          onSubmit={(event) => {
            event.preventDefault();
            addWidget.mutate(undefined);
          }}
        >
          <AgentSelect agents={data.agents} value={agent} onChange={setAgent} />
          <Input label={t.settings.origins} value={origins} onChange={(event) => setOrigins(event.target.value)} placeholder="https://www.example.test" required />
          <Button type="submit" busy={addWidget.isPending}>
            {t.settings.newWidget}
          </Button>
        </form>
        <Problem error={addWidget.error ?? removeWidget.error} />
      </Card>
      <Card
        title={t.settings.connections}
        actions={
          <Button variant="primary" onClick={() => setConnecting(true)}>
            {t.settings.connect}
          </Button>
        }
      >
        {data.channels.length === 0 ? (
          <p className="muted">{t.settings.noConnections}</p>
        ) : (
          <ul className="versions">
            {data.channels.map((channel) => (
              <li key={channel.id}>
                <div>
                  <strong>{t.channels[channel.channel]}</strong> · {agentName(channel.agentId)}
                  <p className="muted">
                    {t.settings.webhook}: <code>{`${location.origin}${channel.path}`}</code>
                  </p>
                </div>
                <Button variant="ghost" onClick={() => disconnect.mutate(channel.id)} aria-label={`${t.settings.disconnect} ${t.channels[channel.channel]}`}>
                  {t.settings.disconnect}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Problem error={disconnect.error} />
        <p className="hint">{t.settings.secretNote}</p>
      </Card>
      {connecting && <Connect agents={data.agents} onClose={() => setConnecting(false)} />}
    </>
  );
}

function AgentSelect({ agents, value, onChange }: { agents: Data["agents"]; value: string; onChange: (id: string) => void }) {
  const { t } = useT();
  return (
    <Field label={t.settings.assistant}>
      {(props) => (
        <select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

const CONNECTION_FIELDS = { whatsapp: ["phoneNumberId", "appSecret", "verifyToken", "accessToken"], telegram: ["botToken", "secretToken"] } as const;

function Connect({ agents, onClose }: { agents: Data["agents"]; onClose: () => void }) {
  const { t } = useT();
  const [channel, setChannel] = useState<keyof typeof CONNECTION_FIELDS>("whatsapp");
  const [agent, setAgent] = useState(agents[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const connect = useChange(
    () => call("POST /v1/panel/channels", { body: { connection: { channel, agentId: agent, ...Object.fromEntries(CONNECTION_FIELDS[channel].map((name) => [name, values[name] ?? ""])) } } }),
    onClose,
  );
  return (
    <Dialog title={t.settings.connect} onClose={onClose}>
      <form
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          connect.mutate(undefined);
        }}
      >
        <Field label={t.settings.channels}>
          {(props) => (
            <select {...props} value={channel} onChange={(event) => setChannel(event.target.value as keyof typeof CONNECTION_FIELDS)}>
              <option value="whatsapp">WhatsApp</option>
              <option value="telegram">Telegram</option>
            </select>
          )}
        </Field>
        <AgentSelect agents={agents} value={agent} onChange={setAgent} />
        {CONNECTION_FIELDS[channel].map((name) => (
          <Input key={name} label={t.settings[name]} type={name === "phoneNumberId" ? "text" : "password"} autoComplete="off" value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })} required />
        ))}
        <p className="hint">{t.settings.secretNote}</p>
        <Problem error={connect.error} />
        <div className="row end">
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button type="submit" variant="primary" busy={connect.isPending}>
            {t.settings.connect}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
