import { useState, type FormEvent } from "react";
import { call, toBase64, type Answer, type Body } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, navigate, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { Badge, Button, Card, Confirm, Dialog, Empty, Field, Input, Loaded, PageHeader, Problem, Tabs, type Tone } from "../ui/ui.tsx";

type Source = Answer<"GET /v1/panel/knowledge">["items"][number];
type Topic = Answer<"GET /v1/panel/unanswered">["items"][number];
type Upload = Body<"POST /v1/panel/knowledge">;

const TABS = ["sources", "search", "unanswered"] as const;
const TONE: Record<Source["status"], Tone> = { queued: "info", processing: "info", ready: "good", failed: "critical" };
const TYPES: Record<string, Upload["type"]> = { pdf: "pdf", docx: "docx", md: "markdown", html: "html", htm: "html", txt: "text", csv: "csv" };

export function Knowledge() {
  const { t } = useT();
  const { query } = useLocation();
  const asked = query.get("tab") as (typeof TABS)[number];
  const tab = TABS.includes(asked) ? asked : "sources";
  const open = useApi("GET /v1/panel/unanswered", { every: 10_000 });
  return (
    <>
      <PageHeader title={t.knowledge.title} subtitle={t.knowledge.subtitle} />
      <Tabs
        label={t.knowledge.title}
        value={tab}
        onChange={(next) => navigate(`/knowledge?tab=${next}`, { replace: true })}
        choices={TABS.map((value) => ({ value, label: t.knowledge[value], ...(value === "unanswered" ? { count: open.data?.items.length ?? 0 } : {}) }))}
      />
      {tab === "sources" && <Sources />}
      {tab === "search" && <Search />}
      {tab === "unanswered" && <Unanswered />}
    </>
  );
}

function Sources() {
  const { t } = useT();
  const format = useFormat();
  const canEdit = useCan("admin");
  const query = useApi("GET /v1/panel/knowledge", { every: 3000 });
  const [adding, setAdding] = useState<"file" | "text" | null>(null);
  const [removing, setRemoving] = useState<Source | null>(null);
  const remove = useChange((id: string) => call("DELETE /v1/panel/knowledge/{id}", { params: { id } }), () => setRemoving(null));
  return (
    <>
      {canEdit && (
        <div className="row toolbar">
          <Button variant="primary" icon="upload" onClick={() => setAdding("file")}>
            {t.knowledge.upload}
          </Button>
          <Button onClick={() => setAdding("text")}>{t.knowledge.write}</Button>
        </div>
      )}
      <section className="card flush">
        <Loaded query={query}>
          {({ items }) =>
            items.length === 0 ? (
              <Empty icon="knowledge">{t.knowledge.empty}</Empty>
            ) : (
              <table className="responsive">
                <thead>
                  <tr>
                    <th>{t.knowledge.docTitle}</th>
                    <th>{t.knowledge.collection}</th>
                    <th>{t.documents.state}</th>
                    <th>{t.knowledge.updated}</th>
                    {canEdit && <th>
                      <span className="sr-only">{t.common.remove}</span>
                    </th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((source) => (
                    <tr key={source.id}>
                      <td data-label={t.knowledge.docTitle}>
                        {source.title}
                        {source.error !== undefined && <p className="problem">{source.error}</p>}
                        {source.warnings?.map((warning) => (
                          <p key={warning} className="hint">
                            {warning}
                          </p>
                        ))}
                      </td>
                      <td data-label={t.knowledge.collection}>{source.collection}</td>
                      <td data-label={t.documents.state}>
                        {source.expired ? <Badge tone="warning">{t.knowledge.expired}</Badge> : <Badge tone={TONE[source.status]}>{t.knowledge.states[source.status]}</Badge>}
                      </td>
                      <td data-label={t.knowledge.updated}>{format.dateTime(source.updatedAt)}</td>
                      {canEdit && (
                        <td>
                          <Button variant="ghost" onClick={() => setRemoving(source)} aria-label={`${t.common.remove} ${source.title}`}>
                            {t.common.remove}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </Loaded>
      </section>
      {adding !== null && <Add kind={adding} collections={query.data?.collections ?? []} onClose={() => setAdding(null)} />}
      {removing !== null && (
        <Confirm title={t.common.remove} body={t.knowledge.removeBody(removing.title)} action={t.common.remove} danger busy={remove.isPending} error={remove.error} onConfirm={() => remove.mutate(removing.id)} onClose={() => setRemoving(null)} />
      )}
    </>
  );
}

/**
 * What is added is for the assistants to answer from, so by default it goes where one of them reads. Another
 * collection can be chosen, and then the form says that no assistant reads it.
 */
function useCollection(existing: readonly string[]) {
  const { t } = useT();
  const agents = useApi("GET /v1/panel/agents");
  const read = agents.data?.items.flatMap(({ blueprint }) => blueprint.collections) ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const collection = picked ?? read[0] ?? existing[0] ?? "public";
  const warning = read.length > 0 && !read.includes(collection) ? <p className="hint">{t.knowledge.notRead}</p> : null;
  return { collection, setCollection: setPicked, warning, isKnown: agents.data !== undefined };
}

function Add({ kind, collections, onClose }: { kind: "file" | "text"; collections: string[]; onClose: () => void }) {
  const { t } = useT();
  const [title, setTitle] = useState("");
  const { collection, setCollection, warning, isKnown } = useCollection(collections);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [until, setUntil] = useState("");
  const add = useChange(async () => {
    const type = kind === "text" ? "markdown" : (TYPES[file?.name.split(".").pop()?.toLowerCase() ?? ""] ?? "text");
    const content = await toBase64(kind === "text" ? new Blob([text]) : (file ?? new Blob([])));
    return call("POST /v1/panel/knowledge", { body: { title, collection, type, content, ...(until === "" ? {} : { validUntil: `${until}T23:59:59Z` }) } });
  }, onClose);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    add.mutate(undefined);
  };
  return (
    <Dialog title={kind === "file" ? t.knowledge.upload : t.knowledge.write} onClose={onClose}>
      <form onSubmit={submit}>
        {kind === "file" && (
          <Input
            label={t.documents.file}
            type="file"
            accept=".pdf,.docx,.md,.html,.htm,.txt,.csv"
            required
            onChange={(event) => {
              const chosen = event.target.files?.[0] ?? null;
              setFile(chosen);
              if (chosen !== null && title === "") setTitle(chosen.name.replace(/\.[^.]+$/, ""));
            }}
          />
        )}
        <Input label={t.knowledge.docTitle} value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
        <Input label={t.knowledge.collection} value={collection} onChange={(event) => setCollection(event.target.value)} required pattern="[a-z0-9][a-z0-9_\-]{0,63}" list="collections" />
        <datalist id="collections">
          {collections.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {warning}
        {kind === "text" && <Field label={t.knowledge.content}>{(props) => <textarea {...props} rows={8} value={text} onChange={(event) => setText(event.target.value)} required />}</Field>}
        <Input label={t.knowledge.validUntil} type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
        <Problem error={add.error} />
        <div className="row end">
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button type="submit" variant="primary" busy={add.isPending} disabled={!isKnown}>
            {t.common.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Search() {
  const { t } = useT();
  const canWrite = useCan("write");
  const [query, setQuery] = useState("");
  const search = useChange(() => call("POST /v1/panel/knowledge/search", { body: { query } }));
  return (
    <Card>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          search.mutate(undefined);
        }}
      >
        <input className="grow" type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t.knowledge.queryLabel} placeholder={t.knowledge.queryLabel} required disabled={!canWrite} />
        <Button type="submit" variant="primary" busy={search.isPending} disabled={!canWrite}>
          {t.common.search}
        </Button>
      </form>
      <Problem error={search.error} />
      {search.data !== undefined && (
        <div aria-live="polite">
          <p className={search.data.answerable ? "banner info" : "banner warning"}>{search.data.answerable ? t.knowledge.found : t.knowledge.notFound}</p>
          <ol className="hits">
            {search.data.hits.map((hit, index) => (
              <li key={index}>
                <div className="row between">
                  <strong>
                    {hit.title} · {hit.locator}
                  </strong>
                  <span className="muted">
                    {t.knowledge.relevance} {Math.round(hit.score * 100)}%
                  </span>
                </div>
                {hit.outdated && <Badge tone="warning">{t.knowledge.outdated}</Badge>}
                <blockquote>{hit.quote}</blockquote>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  );
}

function Unanswered() {
  const { t } = useT();
  const format = useFormat();
  const canAnswer = useCan("admin");
  const canDismiss = useCan("write");
  const days = Number(useLocation().query.get("days")) || undefined;
  const query = useApi("GET /v1/panel/unanswered", { ...(days === undefined ? {} : { query: { days } }), every: 10_000 });
  const [answering, setAnswering] = useState<Topic | null>(null);
  const dismiss = useChange((topic: string) => call("POST /v1/panel/unanswered/dismiss", { body: { topic } }));
  return (
    <section className="card flush">
      <Problem error={dismiss.error} />
      <Loaded query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty icon="check">{t.knowledge.noUnanswered}</Empty>
          ) : (
            <ul className="topics">
              {items.map((topic) => (
                <li key={topic.topic}>
                  <div>
                    <p className="topic-question">{topic.question}</p>
                    <p className="muted">
                      {t.knowledge.times(topic.times)} · {t.knowledge.lastAsked}: {format.dateTime(topic.lastAskedAt)}
                    </p>
                    <p className="topic-links">
                      {topic.conversationIds.slice(0, 3).map((id, index) => (
                        <Link key={`${id}-${index}`} to={`/inbox/${id}`}>
                          {t.knowledge.seeConversation(index + 1)}
                        </Link>
                      ))}
                    </p>
                  </div>
                  <div className="row">
                    {canAnswer && (
                      <Button variant="primary" onClick={() => setAnswering(topic)}>
                        {t.knowledge.addAnswer}
                      </Button>
                    )}
                    {canDismiss && (
                      <Button variant="ghost" onClick={() => dismiss.mutate(topic.topic)}>
                        {t.knowledge.dismiss}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {answering !== null && <AnswerDialog topic={answering} onClose={() => setAnswering(null)} />}
    </section>
  );
}

function AnswerDialog({ topic, onClose }: { topic: Topic; onClose: () => void }) {
  const { t } = useT();
  const sources = useApi("GET /v1/panel/knowledge");
  const [question, setQuestion] = useState(topic.question);
  const [answer, setAnswer] = useState("");
  const { collection, setCollection, warning, isKnown } = useCollection(sources.data?.collections ?? []);
  const add = useChange(() => call("POST /v1/panel/unanswered/answer", { body: { topic: topic.topic, question, answer, collection } }), onClose);
  return (
    <Dialog title={t.knowledge.addAnswer} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate(undefined);
        }}
      >
        <Input label={t.knowledge.question} value={question} onChange={(event) => setQuestion(event.target.value)} required minLength={3} />
        <Field label={t.knowledge.answer}>{(props) => <textarea {...props} rows={5} value={answer} onChange={(event) => setAnswer(event.target.value)} required minLength={3} autoFocus />}</Field>
        <Field label={t.knowledge.collection}>
          {(props) => (
            <select {...props} value={collection} onChange={(event) => setCollection(event.target.value)}>
              {[...new Set([collection, ...(sources.data?.collections ?? [])])].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
        </Field>
        {warning}
        <Problem error={add.error} />
        <div className="row end">
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button type="submit" variant="primary" busy={add.isPending} disabled={!isKnown}>
            {t.common.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
