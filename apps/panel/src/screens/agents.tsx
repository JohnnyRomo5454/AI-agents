import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { call, type Answer, type Body } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { Icon } from "../ui/icons.tsx";
import { Badge, Button, Card, Confirm, Dialog, Empty, Field, Input, Loaded, Loading, PageHeader, Problem, Tabs } from "../ui/ui.tsx";
import { diffLines } from "./diff.ts";
import { toolName } from "./inbox.tsx";

type Version = Answer<"GET /v1/panel/agents/{id}/versions">["items"][number];
type Draft = Body<"POST /v1/panel/agents/{id}/publish">["draft"];
type Catalog = Answer<"GET /v1/panel/agents">;

export function Agents() {
  const id = useLocation().parts[1];
  return id === undefined ? <AgentList /> : <AgentPage key={id} id={id} />;
}

function AgentList() {
  const { t } = useT();
  const format = useFormat();
  const query = useApi("GET /v1/panel/agents");
  return (
    <>
      <PageHeader title={t.agents.title} subtitle={t.agents.subtitle} />
      <Loaded query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty icon="agents">{t.common.none}</Empty>
          ) : (
            <ul className="grid cards">
              {items.map(({ blueprint, version, createdAt }) => (
                <li key={blueprint.id}>
                  <Link to={`/agents/${blueprint.id}`} className="card agent-card">
                    <h2>{blueprint.name}</h2>
                    <p>{blueprint.purpose}</p>
                    <p className="muted">
                      {t.agents.version(version)} · {format.dateTime(createdAt)}
                    </p>
                    <span className="item-tags">
                      {blueprint.tools.map((tool) => (
                        <Badge key={tool}>{toolName(t, tool)}</Badge>
                      ))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </>
  );
}

function AgentPage({ id }: { id: string }) {
  const { t } = useT();
  const versions = useApi("GET /v1/panel/agents/{id}/versions", { params: { id } });
  const catalog = useApi("GET /v1/panel/agents");
  return (
    <>
      <Link to="/agents" className="back-link">
        <Icon name="back" size={16} /> {t.agents.title}
      </Link>
      <Loaded query={versions} rows={8}>
        {({ items, canEvaluate }) => (
          <Loaded query={catalog}>
            {(known) => {
              const live = items[0];
              // A new published version starts the form again from it.
              return live === undefined ? <Loading /> : <Editor key={live.version} id={id} live={live} versions={items} canEvaluate={canEvaluate} catalog={known} />;
            }}
          </Loaded>
        )}
      </Loaded>
    </>
  );
}

const draftOf = ({ blueprint: { id: _, version: _v, ...draft } }: Version): Draft => draft;

type Tab = "instructions" | "toolsTab" | "versions";

function Editor({ id, live, versions, canEvaluate, catalog }: { id: string; live: Version; versions: Version[]; canEvaluate: boolean; catalog: Catalog }) {
  const { t } = useT();
  const canEdit = useCan("admin");
  const [draft, setDraft] = useState<Draft>(() => draftOf(live));
  const [topics, setTopics] = useState(() => live.blueprint.handoff.sensitiveTopics.join("\n"));
  const [tab, setTab] = useState<Tab>("instructions");
  const [publishing, setPublishing] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(live));
  const set = (change: Partial<Draft>): void => setDraft((current) => ({ ...current, ...change }));
  const discard = (): void => {
    setDraft(draftOf(live));
    setTopics(live.blueprint.handoff.sensitiveTopics.join("\n"));
  };
  const toggle = (list: string[], name: string): string[] => (list.includes(name) ? list.filter((one) => one !== name) : [...list, name]);
  const area = (label: string, value: string, onChange: (value: string) => void, rows = 3) => (
    <Field label={label}>{(props) => <textarea {...props} rows={rows} value={value} readOnly={!canEdit} onChange={(event) => onChange(event.target.value)} />}</Field>
  );
  const number = (label: string, value: number, onChange: (value: number) => void, step = 1) => (
    <Input label={label} type="number" min={0} step={step} value={value} readOnly={!canEdit} onChange={(event) => onChange(Number(event.target.value))} />
  );

  return (
    <>
      <PageHeader
        title={draft.name}
        subtitle={`${t.agents.published}: ${t.agents.version(live.version)}`}
        actions={
          canEdit ? (
            <>
              {changed && <Badge tone="warning">{t.agents.unsaved}</Badge>}
              <Button onClick={discard} disabled={!changed}>
                {t.agents.discard}
              </Button>
              <Button variant="primary" onClick={() => setPublishing(true)} disabled={!changed}>
                {t.agents.publish}
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="studio">
        <div>
          <Tabs label={draft.name} value={tab} onChange={setTab} choices={(["instructions", "toolsTab", "versions"] as const).map((value) => ({ value, label: t.agents[value] }))} />
          {tab === "instructions" && (
            <Card>
              <Input label={t.agents.name} value={draft.name} readOnly={!canEdit} onChange={(event) => set({ name: event.target.value })} />
              {area(t.agents.purpose, draft.purpose, (purpose) => set({ purpose }), 2)}
              {area(t.agents.rules, draft.instructions, (instructions) => set({ instructions }), 10)}
              {area(t.agents.tone, draft.tone, (tone) => set({ tone }), 2)}
              {draft.languages.map((language) => (
                <div key={language} className="language-block">
                  <h3>{language === "en" ? "English" : "Español"}</h3>
                  {area(`${t.agents.greeting} (${language})`, draft.greeting[language], (value) => set({ greeting: { ...draft.greeting, [language]: value } }), 3)}
                  {area(`${t.agents.handoffMessage} (${language})`, draft.handoff.message[language], (value) => set({ handoff: { ...draft.handoff, message: { ...draft.handoff.message, [language]: value } } }), 2)}
                </div>
              ))}
              <Field label={t.agents.sensitive} hint={t.agents.sensitiveHint}>
                {(props) => (
                  <textarea
                    {...props}
                    rows={4}
                    value={topics}
                    readOnly={!canEdit}
                    onChange={(event) => {
                      setTopics(event.target.value);
                      set({ handoff: { ...draft.handoff, sensitiveTopics: event.target.value.split("\n").map((line) => line.trim()).filter(Boolean) } });
                    }}
                  />
                )}
              </Field>
            </Card>
          )}
          {tab === "toolsTab" && (
            <Card>
              <fieldset disabled={!canEdit}>
                <legend>{t.agents.tools}</legend>
                {catalog.tools.map((tool) => (
                  <label key={tool.name} className="check tool">
                    <input type="checkbox" checked={draft.tools.includes(tool.name)} onChange={() => set({ tools: toggle(draft.tools, tool.name) })} />
                    <span>
                      <strong>{toolName(t, tool.name)}</strong>
                      <small>{tool.description}</small>
                      <span className="item-tags">
                        <Badge tone={tool.effect === "read" ? "neutral" : "info"}>{t.agents.effects[tool.effect]}</Badge>
                        <Badge>{t.agents.approvals[tool.approval]}</Badge>
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <fieldset disabled={!canEdit}>
                <legend>{t.agents.collections}</legend>
                {[...new Set([...catalog.collections, ...draft.collections])].map((name) => (
                  <label key={name} className="check">
                    <input type="checkbox" checked={draft.collections.includes(name)} onChange={() => set({ collections: toggle(draft.collections, name) })} />
                    {name}
                  </label>
                ))}
              </fieldset>
              <h3>{t.agents.limits}</h3>
              <div className="grid two">
                {number(t.agents.maxSteps, draft.limits.maxSteps, (maxSteps) => set({ limits: { ...draft.limits, maxSteps } }))}
                {number(t.agents.maxToolCalls, draft.limits.maxToolCalls, (maxToolCalls) => set({ limits: { ...draft.limits, maxToolCalls } }))}
                {number(t.agents.maxCost, draft.limits.maxCostUsd, (maxCostUsd) => set({ limits: { ...draft.limits, maxCostUsd } }), 0.01)}
                {number(t.agents.maxUnanswered, draft.handoff.maxUnanswered, (maxUnanswered) => set({ handoff: { ...draft.handoff, maxUnanswered } }))}
              </div>
            </Card>
          )}
          {tab === "versions" && <Versions id={id} live={live} versions={versions} />}
        </div>
        <TryChat id={id} draft={draft} />
      </div>
      {publishing && <Publish id={id} draft={draft} expectedVersion={live.version} canEvaluate={canEvaluate} onClose={() => setPublishing(false)} />}
    </>
  );
}

function Versions({ id, live, versions }: { id: string; live: Version; versions: Version[] }) {
  const { t } = useT();
  const format = useFormat();
  const canEdit = useCan("admin");
  const [compared, setCompared] = useState<Version | null>(null);
  const [restoring, setRestoring] = useState<Version | null>(null);
  const rollback = useChange((version: number) => call("POST /v1/panel/agents/{id}/rollback", { params: { id }, body: { version, expectedVersion: live.version } }), () => setRestoring(null));
  return (
    <Card>
      <ul className="versions">
        {versions.map((one) => (
          <li key={one.version}>
            <div>
              <strong>{t.agents.version(one.version)}</strong>
              {one.version === live.version && <Badge tone="good">{t.agents.published}</Badge>}
              <p className="muted">{format.dateTime(one.createdAt)}</p>
            </div>
            {one.version !== live.version && (
              <div className="row">
                <Button onClick={() => setCompared(one)}>{t.agents.compare}</Button>
                {canEdit && (
                  <Button variant="ghost" onClick={() => setRestoring(one)}>
                    {t.agents.rollback}
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {compared !== null && (
        <Dialog title={`${t.agents.version(compared.version)} → ${t.agents.version(live.version)}`} onClose={() => setCompared(null)} wide>
          <Differences before={draftOf(compared)} after={draftOf(live)} />
        </Dialog>
      )}
      {restoring !== null && (
        <Confirm
          title={t.agents.rollback}
          body={t.agents.rollbackBody(restoring.version)}
          action={t.agents.publish}
          busy={rollback.isPending}
          error={rollback.error}
          onConfirm={() => rollback.mutate(restoring.version)}
          onClose={() => setRestoring(null)}
        />
      )}
    </Card>
  );
}

/** Each setting as text, under the name that the form gives it, so two versions can be compared line by line. */
function settingsOf(t: ReturnType<typeof useT>["t"], { name, purpose, instructions, tone, greeting, handoff, limits, tools, collections, languages }: Draft): [string, string][] {
  const labels = t.agents;
  return [
    [labels.name, name],
    [labels.purpose, purpose],
    [labels.rules, instructions],
    [labels.tone, tone],
    [labels.languages, languages.join("\n")],
    [labels.tools, tools.map((tool) => toolName(t, tool)).sort().join("\n")],
    [labels.collections, [...collections].sort().join("\n")],
    [labels.greeting, `${greeting.en}\n${greeting.es}`],
    [labels.handoffMessage, `${handoff.message.en}\n${handoff.message.es}`],
    [labels.sensitive, handoff.sensitiveTopics.join("\n")],
    [labels.maxUnanswered, String(handoff.maxUnanswered)],
    [labels.limits, [`${labels.maxSteps}: ${limits.maxSteps}`, `${labels.maxToolCalls}: ${limits.maxToolCalls}`, `${labels.maxCost}: ${limits.maxCostUsd}`, `ms: ${limits.timeoutMs}`].join("\n")],
  ];
}

function Differences({ before, after }: { before: Draft; after: Draft }) {
  const { t } = useT();
  const newer = new Map(settingsOf(t, after));
  const changes = settingsOf(t, before).filter(([name, value]) => newer.get(name) !== value);
  if (changes.length === 0) return <p>{t.agents.same}</p>;
  return (
    <>
      {changes.map(([name, value]) => (
        <section key={name}>
          <h3>{name}</h3>
          <pre className="diff">
            {diffLines(value, newer.get(name) ?? "").map((line, index) => (
              <span key={index} className={line.kind}>
                {line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}
                {line.text}
                {"\n"}
              </span>
            ))}
          </pre>
        </section>
      ))}
    </>
  );
}

/** Before publishing, the test cases run on both, and what gets worse is named. */
function Publish({ id, draft, expectedVersion, canEvaluate, onClose }: { id: string; draft: Draft; expectedVersion: number; canEvaluate: boolean; onClose: () => void }) {
  const { t } = useT();
  const evaluation = useEvaluation(id, draft, canEvaluate);
  const publish = useChange(() => call("POST /v1/panel/agents/{id}/publish", { params: { id }, body: { draft, expectedVersion } }), onClose);
  const result = evaluation.data;
  const isWorse = result !== undefined && result.worse.length > 0;
  return (
    <Dialog title={t.agents.publishTitle} onClose={onClose}>
      <p>{t.agents.publishBody}</p>
      {!canEvaluate && <p className="banner warning">{t.agents.noCases}</p>}
      {canEvaluate && evaluation.isFetching && (
        <div role="status">
          <p className="muted">{t.agents.evaluating}…</p>
          <Loading rows={3} />
        </div>
      )}
      <Problem error={evaluation.error} />
      {result !== undefined && (
        <section aria-live="polite">
          <h3>{t.agents.evaluation}</h3>
          <dl className="exact">
            <dt>{t.agents.before}</dt>
            <dd>{t.agents.passed(result.before.passed, result.cases)}</dd>
            <dt>{t.agents.after}</dt>
            <dd>{t.agents.passed(result.after.passed, result.cases)}</dd>
          </dl>
          {isWorse ? (
            <div className="problems" role="alert">
              <strong>{t.agents.worse(result.worse.length)}</strong>
              <ul>
                {result.worse.slice(0, 8).map((one) => (
                  <li key={one.id}>
                    <code>{one.id}</code>
                    {one.problems[0] === undefined ? "" : ` — ${one.problems[0]}`}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="banner good">{t.agents.notWorse}</p>
          )}
          <p className="hint">{t.agents.modelNote}</p>
        </section>
      )}
      <Problem error={publish.error} />
      <div className="row end">
        <Button onClick={onClose}>{t.common.cancel}</Button>
        <Button variant={isWorse ? "danger" : "primary"} busy={publish.isPending} disabled={canEvaluate && evaluation.isFetching} onClick={() => publish.mutate(undefined)}>
          {isWorse || !canEvaluate || evaluation.error !== null ? t.agents.publishAnyway : t.agents.publish}
        </Button>
      </div>
    </Dialog>
  );
}

/** It is a POST, but it changes nothing: it runs once for each draft that is about to be published. */
function useEvaluation(id: string, draft: Draft, enabled: boolean) {
  return useQuery({
    queryKey: ["evaluation", id, draft],
    queryFn: ({ signal }) => call("POST /v1/panel/agents/{id}/evaluate", { params: { id }, body: { draft }, signal }),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

type Said = { role: "customer" | "agent"; text: string; note?: string[] };

function TryChat({ id, draft }: { id: string; draft: Draft }) {
  const { t, lang } = useT();
  const canTry = useCan("write");
  const [said, setSaid] = useState<Said[]>([]);
  const [text, setText] = useState("");
  const language = draft.languages.includes(lang) ? lang : (draft.languages[0] ?? "en");
  // An answer that arrives after starting over belongs to the conversation that was left.
  const round = useRef(0);
  const ask = useChange(
    async (messages: Said[]) => {
      const mine = round.current;
      const answer = await call("POST /v1/panel/agents/{id}/try", { params: { id }, body: { draft, language, messages: messages.map(({ role, text: words }) => ({ role, text: words })) } });
      return { answer, mine };
    },
    ({ answer, mine }) => {
      if (mine !== round.current) return;
      const note = [
        ...answer.tools.map((tool) => `${t.agents.used}: ${toolName(t, tool.name)}${tool.simulated ? ` (${t.agents.simulated})` : ""}`),
        ...(answer.approval === null ? [] : [t.agents.wouldAsk]),
        ...(answer.handoff === null ? [] : [`${t.agents.wouldHandOff}: ${t.reasons[answer.handoff]}`]),
      ];
      setSaid((current) => [...current, { role: "agent", text: answer.text === "" ? "…" : answer.text, note }]);
    },
  );
  const send = (event: FormEvent): void => {
    event.preventDefault();
    if (text.trim() === "" || ask.isPending) return;
    const next: Said[] = [...said, { role: "customer", text }];
    setSaid(next);
    setText("");
    ask.mutate(next);
  };
  return (
    <aside className="card try" aria-label={t.agents.tryTitle}>
      <div className="card-head">
        <h2>{t.agents.tryTitle}</h2>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            round.current++;
            setSaid([]);
          }}
        >
          {t.agents.startOver}
        </button>
      </div>
      <p className="hint">{t.agents.tryNote}</p>
      <div className="messages" role="log" aria-label={t.agents.tryTitle} tabIndex={0}>
        {said.map((message, index) => (
          <div key={index} className={`message ${message.role === "customer" ? "customer" : "agent"}`}>
            <p className="bubble">{message.text}</p>
            {message.note?.map((note) => (
              <p key={note} className="message-meta">
                {note}
              </p>
            ))}
          </div>
        ))}
        {ask.isPending && <Loading rows={1} />}
      </div>
      <Problem error={ask.error} />
      <form className="row" onSubmit={send}>
        <input className="grow" value={text} onChange={(event) => setText(event.target.value)} aria-label={t.agents.tryLabel} placeholder={t.agents.tryLabel} disabled={!canTry} />
        <Button type="submit" variant="primary" disabled={!canTry || text.trim() === ""} busy={ask.isPending}>
          {t.inbox.send}
        </Button>
      </form>
    </aside>
  );
}
