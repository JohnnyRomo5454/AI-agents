import { useEffect, useRef, useState, type FormEvent } from "react";
import { call, newKey, type Answer } from "../api/client.ts";
import { useApi, useChange, useList } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, navigate, useLocation } from "../router.tsx";
import { useCan, useMe } from "../session.tsx";
import { Icon } from "../ui/icons.tsx";
import { Badge, Button, Confirm, Empty, ErrorState, Loaded, Loading, PageHeader, Problem, type Tone } from "../ui/ui.tsx";
import { labelOf } from "./documents.tsx";
import { LoadMore } from "./more.tsx";
import { withoutMarks } from "./preview.ts";

type Row = Answer<"GET /v1/panel/conversations">["items"][number];
type Detail = Answer<"GET /v1/panel/conversations/{id}">;

const VIEWS = {
  all: {},
  waiting: { status: "waiting_human" },
  people: { status: "human" },
  approvals: {},
  ai: { outcome: "ai" },
  team: { outcome: "team" },
  open: { outcome: "open" },
} as const;
type View = keyof typeof VIEWS;

const STATUS_TONE: Record<Row["status"], Tone> = { ai: "info", waiting_human: "warning", human: "neutral", closed: "neutral" };

export function useCustomerName(): (customer: Row["customer"], channel: Row["channel"]) => string {
  const { t } = useT();
  return (customer, channel) => customer.name ?? customer.phone ?? customer.email ?? (channel === "voice" ? t.inbox.phoneCaller : channel === "web" ? t.inbox.anonymous : customer.channelUserId);
}

export function Inbox() {
  const { t } = useT();
  const { parts, query } = useLocation();
  const id = parts[1];
  const asked = query.get("view") ?? "all";
  const view: View = asked in VIEWS ? (asked as View) : "all";
  const days = query.get("days");
  const channel = query.get("channel") ?? "";
  const [search, setSearch] = useState("");

  /** The filters stay in the address: going back returns to the same list. */
  const address = (changes: Record<string, string>, conversation = id): string => {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) {
      if (value === "") next.delete(key);
      else next.set(key, value);
    }
    const text = next.toString();
    return `/inbox${conversation === undefined ? "" : `/${conversation}`}${text === "" ? "" : `?${text}`}`;
  };

  return (
    <>
      <PageHeader title={t.inbox.title} />
      <div className={id === undefined ? "split" : "split chosen"}>
        <section className="split-list" aria-label={t.inbox.title}>
          <div className="filters">
            <div className="chips" role="group" aria-label={t.common.search}>
              {(Object.keys(VIEWS) as View[]).map((name) => (
                <button key={name} type="button" className="chip" aria-pressed={view === name} onClick={() => navigate(address({ view: name === "all" ? "" : name }, undefined))}>
                  {t.inbox[name]}
                </button>
              ))}
            </div>
            <div className="row">
              <input type="search" className="grow" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t.inbox.searchLabel} aria-label={t.inbox.searchLabel} />
              <select value={channel} onChange={(event) => navigate(address({ channel: event.target.value }, undefined))} aria-label={t.inbox.allChannels}>
                <option value="">{t.inbox.allChannels}</option>
                {(["web", "whatsapp", "telegram", "voice"] as const).map((name) => (
                  <option key={name} value={name}>
                    {t.channels[name]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {view === "approvals" ? (
            <Approvals selected={id} link={(conversation) => address({}, conversation)} />
          ) : (
            <ConversationList
              selected={id}
              link={(conversation) => address({}, conversation)}
              filter={{ ...VIEWS[view], ...(days === null ? {} : { days }), ...(channel === "" ? {} : { channel }), ...(search === "" ? {} : { search }) }}
            />
          )}
        </section>
        <section className="split-detail">
          {id === undefined ? (
            <Empty>{t.inbox.pick}</Empty>
          ) : (
            <>
              <Link to={address({}, "")} className="back-link">
                <Icon name="back" size={16} /> {t.common.back}
              </Link>
              <Conversation key={id} id={id} />
            </>
          )}
        </section>
      </div>
    </>
  );
}

function ConversationList({ filter, selected, link }: { filter: Record<string, string>; selected: string | undefined; link: (id: string) => string }) {
  const { t } = useT();
  const format = useFormat();
  const nameOf = useCustomerName();
  const list = useList("GET /v1/panel/conversations", { ...filter, limit: 50 }, 4000);
  if (list.error !== null && list.items.length === 0) return <ErrorState error={list.error} retry={list.retry} />;
  if (list.isLoading) return <Loading rows={8} />;
  if (list.items.length === 0) return <Empty>{t.inbox.empty}</Empty>;
  return (
    <div className="scroll" data-testid="conversation-scroll">
      <ul className="list">
        {list.items.map((row) => (
          <li key={row.id}>
            <Link to={link(row.id)} className="item" aria-current={row.id === selected ? "true" : undefined}>
              <span className="item-head">
                <strong>{nameOf(row.customer, row.channel)}</strong>
                <time dateTime={row.lastMessageAt}>{format.dateTime(row.lastMessageAt)}</time>
              </span>
              <span className="item-preview">{withoutMarks(row.preview)}</span>
              <span className="item-tags">
                <Badge>{t.channels[row.channel]}</Badge>
                {row.status === "closed" || row.status === "ai" ? (
                  <Badge tone={row.outcome === "ai" ? "good" : row.outcome === "team" ? "warning" : "neutral"}>{t.outcomes[row.outcome]}</Badge>
                ) : (
                  <Badge tone={STATUS_TONE[row.status]}>{row.takenByName === undefined ? t.status[row.status] : t.inbox.attending(row.takenByName)}</Badge>
                )}
                {row.pendingApproval?.by === "staff" && <Badge tone="warning">{t.inbox.needsApproval}</Badge>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.hasMore && <LoadMore onMore={list.loadMore} />}
    </div>
  );
}

function Approvals({ selected, link }: { selected: string | undefined; link: (id: string) => string }) {
  const { t } = useT();
  const nameOf = useCustomerName();
  const query = useApi("GET /v1/panel/approvals", { every: 4000 });
  return (
    <Loaded query={query}>
      {({ items }) =>
        items.length === 0 ? (
          <Empty icon="check">{t.home.nothingWaiting}</Empty>
        ) : (
          <ul className="list scroll">
            {items.map((item) => (
              <li key={item.conversationId}>
                <Link to={link(item.conversationId)} className="item" aria-current={item.conversationId === selected ? "true" : undefined}>
                  <span className="item-head">
                    <strong>{nameOf(item.customer, item.channel)}</strong>
                  </span>
                  <span className="item-preview">{item.approval.description}</span>
                </Link>
              </li>
            ))}
          </ul>
        )
      }
    </Loaded>
  );
}

function Conversation({ id }: { id: string }) {
  const query = useApi("GET /v1/panel/conversations/{id}", { params: { id }, every: 3000 });
  return (
    <Loaded query={query} rows={8}>
      {(detail) => <Thread detail={detail} />}
    </Loaded>
  );
}

function Thread({ detail }: { detail: Detail }) {
  const { t } = useT();
  const format = useFormat();
  const me = useMe();
  const nameOf = useCustomerName();
  const canWrite = useCan("write");
  const { conversation, messages, takenBy, takenByName, summary } = detail;
  const { id, status } = conversation;
  const [asking, setAsking] = useState<"take" | "close" | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const mine = status === "human" && (takenBy === null || takenBy === me.actor);
  const theirs = status === "human" && !mine;

  // The newest message is what a person opens a conversation for.
  // Only the list of messages moves: the name and the buttons stay where they are.
  useEffect(() => {
    if (log.current !== null) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length]);

  const take = useChange((force: boolean) => call("POST /v1/conversations/{id}/take", { params: { id }, body: { force } }), () => setAsking(null));
  const release = useChange(() => call("POST /v1/conversations/{id}/release", { params: { id } }));
  const close = useChange(() => call("POST /v1/conversations/{id}/close", { params: { id } }), () => setAsking(null));

  return (
    <div className={showSummary ? "thread with-summary" : "thread"}>
      <header className="thread-head">
        <div>
          <h2>{nameOf(conversation.customer, conversation.channel)}</h2>
          <p className="muted">
            {t.channels[conversation.channel]} · {t.status[status]}
            {theirs && takenByName !== null ? ` · ${t.inbox.attending(takenByName)}` : ""}
          </p>
        </div>
        <div className="row">
          <Button className="summary-toggle" variant="ghost" aria-pressed={showSummary} onClick={() => setShowSummary(!showSummary)}>
            {t.inbox.showSummary}
          </Button>
          {canWrite && status !== "closed" && (
            <>
              {(status === "ai" || status === "waiting_human") && (
                <Button variant="primary" busy={take.isPending} onClick={() => take.mutate(false)}>
                  {t.inbox.take}
                </Button>
              )}
              {theirs && <Button onClick={() => setAsking("take")}>{t.inbox.takeFrom(takenByName ?? "")}</Button>}
              {(mine || status === "waiting_human") && (
                <Button busy={release.isPending} onClick={() => release.mutate(undefined)}>
                  {t.inbox.release}
                </Button>
              )}
              <Button variant="ghost" onClick={() => setAsking("close")}>
                {t.inbox.closeConversation}
              </Button>
            </>
          )}
        </div>
      </header>
      <Problem error={take.error ?? release.error} />
      {conversation.pendingApproval !== undefined && <Approval id={id} approval={conversation.pendingApproval} />}
      {detail.unsent.length > 0 && <p className="banner warning">{t.inbox.unsent}</p>}
      <div className="thread-body">
        <div ref={log} className="messages" role="log" aria-label={t.inbox.title} tabIndex={0}>
          {messages.map((message) => (
            <div key={message.id} className={`message ${message.author}`}>
              <p className="message-meta">
                <strong>{t.authors[message.author]}</strong> <time dateTime={message.createdAt}>{format.dateTime(message.createdAt)}</time>
              </p>
              <p className="bubble">{message.text}</p>
              {message.citations.length > 0 && (
                <details className="sources">
                  <summary>
                    {t.inbox.sources} ({message.citations.length})
                  </summary>
                  <ul>
                    {message.citations.map((citation) => (
                      <li key={citation.number}>
                        [{citation.number}] <strong>{citation.title}</strong>, {citation.locator}
                        <blockquote>{citation.quote}</blockquote>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ))}
        </div>
        <aside className="summary" aria-label={t.inbox.summary}>
          <h3>{t.inbox.summary}</h3>
          <dl>
            {summary.asked !== null && (
              <>
                <dt>{t.inbox.asked}</dt>
                <dd>{summary.asked}</dd>
              </>
            )}
            {conversation.handoffReason !== undefined && (
              <>
                <dt>{t.inbox.why}</dt>
                <dd>{t.reasons[conversation.handoffReason]}</dd>
              </>
            )}
            <dt>{t.inbox.done}</dt>
            <dd>
              {summary.actions.length === 0 ? (
                t.inbox.nothingDone
              ) : (
                <ul>
                  {summary.actions.map((action, index) => (
                    <li key={index}>
                      {toolName(t, action.tool)}
                      {action.ok ? "" : ` (${t.inbox.failed})`}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            {summary.unanswered.length > 0 && (
              <>
                <dt>{t.inbox.leftOpen}</dt>
                <dd>
                  <ul>
                    {summary.unanswered.map((question) => (
                      <li key={question}>
                        <Link to="/knowledge?tab=unanswered">{question}</Link>
                      </li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
            {detail.documents.length > 0 && (
              <>
                <dt>{t.inbox.documents}</dt>
                <dd>
                  <ul>
                    {detail.documents.map((document) => (
                      <li key={document.id}>
                        <Link to={`/documents/${document.id}`}>{document.fileName}</Link>
                      </li>
                    ))}
                  </ul>
                </dd>
              </>
            )}
          </dl>
        </aside>
      </div>
      {canWrite && <ReplyBox id={id} enabled={mine} attendedBy={theirs ? takenByName : null} closed={status === "closed"} />}
      {asking === "take" && (
        <Confirm
          title={t.inbox.takeFrom(takenByName ?? "")}
          body={t.inbox.takeFromBody(takenByName ?? "")}
          action={t.inbox.take}
          busy={take.isPending}
          error={take.error}
          onConfirm={() => take.mutate(true)}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === "close" && (
        <Confirm title={t.inbox.closeConversation} body={t.inbox.closeBody} action={t.inbox.closeConversation} busy={close.isPending} error={close.error} onConfirm={() => close.mutate(undefined)} onClose={() => setAsking(null)} />
      )}
    </div>
  );
}

/** `amountUsd` reads "Amount (USD)". */
const detailLabel = (name: string): string => labelOf(name).replace(/ usd$/i, " (USD)");

export function toolName(t: ReturnType<typeof useT>["t"], name: string): string {
  const known = t.tools as Record<string, unknown>;
  const text = known[name];
  return typeof text === "string" ? text : t.tools.other(name);
}

function ReplyBox({ id, enabled, attendedBy, closed }: { id: string; enabled: boolean; attendedBy: string | null; closed: boolean }) {
  const { t } = useT();
  const [text, setText] = useState("");
  // The same key until it arrives: pressing again after a failure never sends it twice.
  const key = useRef(newKey());
  const reply = useChange(
    (body: { text: string }) => call("POST /v1/conversations/{id}/reply", { params: { id }, body, headers: { "idempotency-key": key.current } }),
    () => {
      setText("");
      key.current = newKey();
    },
  );
  if (closed) return null;
  const send = (event?: FormEvent): void => {
    event?.preventDefault();
    if (enabled && text.trim() !== "" && !reply.isPending) reply.mutate({ text });
  };
  return (
    <form className="reply" onSubmit={send}>
      <p className="muted">{enabled ? t.inbox.youAttend : attendedBy === null ? t.inbox.takeToReply : t.inbox.attending(attendedBy)}</p>
      <div className="row">
        <textarea
          className="grow"
          rows={2}
          value={text}
          disabled={!enabled}
          aria-label={t.inbox.replyLabel}
          placeholder={enabled ? t.inbox.replyHint : ""}
          onChange={(event) => {
            setText(event.target.value);
            key.current = newKey();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) send();
          }}
        />
        <Button type="submit" variant="primary" busy={reply.isPending} disabled={!enabled || text.trim() === ""}>
          {t.inbox.send}
        </Button>
      </div>
      <Problem error={reply.error} />
    </form>
  );
}

function Approval({ id, approval }: { id: string; approval: NonNullable<Detail["conversation"]["pendingApproval"]> }) {
  const { t } = useT();
  const format = useFormat();
  const canApprove = useCan("approve");
  const decide = useChange((approved: boolean) => call("POST /v1/conversations/{id}/approvals/{approvalId}", { params: { id, approvalId: approval.id }, body: { approved } }));
  const input = typeof approval.input === "object" && approval.input !== null ? Object.entries(approval.input) : [];
  return (
    <section className="approval" aria-label={t.inbox.approvalTitle}>
      <h3>
        <Icon name="alert" size={16} /> {approval.by === "staff" ? t.inbox.approvalTitle : t.inbox.approvalCustomer}
      </h3>
      <p>
        <strong>{approval.description}</strong>
      </p>
      <dl className="exact">
        <dt>{t.inbox.action}</dt>
        <dd>{toolName(t, approval.tool)}</dd>
        {input.map(([name, value]) => (
          <div key={name} className="contents">
            <dt>{detailLabel(name)}</dt>
            <dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd>
          </div>
        ))}
        <dt>{t.inbox.expires}</dt>
        <dd>{format.dateTime(approval.expiresAt)}</dd>
      </dl>
      {approval.by === "staff" && canApprove && (
        <div className="row">
          <Button variant="primary" busy={decide.isPending && decide.variables === true} disabled={decide.isSuccess} onClick={() => decide.mutate(true)}>
            {t.inbox.approve}
          </Button>
          <Button busy={decide.isPending && decide.variables === false} disabled={decide.isSuccess} onClick={() => decide.mutate(false)}>
            {t.inbox.reject}
          </Button>
          {decide.isSuccess && (
            <span className="muted" role="status">
              {t.inbox.decided}
            </span>
          )}
        </div>
      )}
      <Problem error={decide.error} />
    </section>
  );
}
