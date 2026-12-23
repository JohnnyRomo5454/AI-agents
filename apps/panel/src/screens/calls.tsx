import { useApi, useList } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, useLocation } from "../router.tsx";
import { Icon } from "../ui/icons.tsx";
import { Badge, Empty, ErrorState, Loaded, Loading, PageHeader, type Tone } from "../ui/ui.tsx";
import { toolName } from "./inbox.tsx";
import { LoadMore } from "./more.tsx";

const OUTCOME_TONE: Record<string, Tone> = { done: "good", not_done: "warning", waiting: "info", handed_off: "info", running: "neutral" };

const useResultName = () => {
  const { t } = useT();
  return (result: string | undefined): string => (result === undefined ? "" : ((t.calls.results as Record<string, string>)[result] ?? result));
};

export function Calls() {
  const { t } = useT();
  const id = useLocation().parts[1];
  const format = useFormat();
  const resultName = useResultName();
  const list = useList("GET /v1/panel/calls", { limit: 50 }, 5000);
  return (
    <>
      <PageHeader title={t.calls.title} />
      <div className={id === undefined ? "split" : "split chosen"}>
        <section className="split-list" aria-label={t.calls.title}>
          {list.error !== null && list.items.length === 0 ? (
            <ErrorState error={list.error} retry={list.retry} />
          ) : list.isLoading ? (
            <Loading rows={8} />
          ) : list.items.length === 0 ? (
            <Empty icon="calls">{t.calls.empty}</Empty>
          ) : (
            <div className="scroll">
              <ul className="list">
                {list.items.map((call) => (
                  <li key={call.callId}>
                    <Link to={`/calls/${call.callId}`} className="item" aria-current={call.callId === id ? "true" : undefined}>
                      <span className="item-head">
                        <strong>{call.from}</strong>
                        <time dateTime={call.startedAt}>{format.dateTime(call.startedAt)}</time>
                      </span>
                      <span className="item-preview">{call.summary}</span>
                      <span className="item-tags">
                        {call.result !== undefined && <Badge tone={call.result === "emergency" ? "critical" : "neutral"}>{resultName(call.result)}</Badge>}
                        {call.durationSeconds !== undefined && <Badge>{format.seconds(call.durationSeconds)}</Badge>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {list.hasMore && <LoadMore onMore={list.loadMore} />}
            </div>
          )}
        </section>
        <section className="split-detail">
          {id === undefined ? (
            list.items.length > 0 && <Empty icon="calls">{t.calls.pick}</Empty>
          ) : (
            <>
              <Link to="/calls" className="back-link">
                <Icon name="back" size={16} /> {t.common.back}
              </Link>
              <Call key={id} id={id} />
            </>
          )}
        </section>
      </div>
    </>
  );
}

function Call({ id }: { id: string }) {
  const { t } = useT();
  const format = useFormat();
  const resultName = useResultName();
  const query = useApi("GET /v1/panel/calls/{id}", { params: { id } });
  return (
    <Loaded query={query} rows={8}>
      {(call) => (
        <div className="call">
          <header className="thread-head">
            <div>
              <h2>{call.from}</h2>
              <p className="muted">
                {format.dateTime(call.startedAt)}
                {call.durationSeconds === null ? "" : ` · ${format.seconds(call.durationSeconds)}`}
              </p>
            </div>
            <Link to={`/inbox/${call.conversationId}`} className="button secondary">
              {t.calls.openConversation}
            </Link>
          </header>
          {call.report !== null && (
            <section className="report">
              <Badge tone={call.report.result === "emergency" ? "critical" : "info"}>{resultName(call.report.result)}</Badge>
              <p>{call.report.summary}</p>
              {call.report.nextSteps.length > 0 && (
                <>
                  <h3>{t.calls.nextSteps}</h3>
                  <ul>
                    {call.report.nextSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                </>
              )}
              {call.report.warnings.length > 0 && (
                <div className="problems">
                  <strong>{t.calls.warnings}</strong>
                  <ul>
                    {call.report.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
          <h3>{t.calls.timeline}</h3>
          <ol className="timeline">
            {call.timeline.map((event, index) => (
              <li key={index} className={event.kind === "said" ? event.speaker : "action"}>
                <span className="at">{format.seconds(event.atSeconds)}</span>
                {event.kind === "said" ? (
                  <p>
                    <strong>{event.speaker === "caller" ? t.calls.caller : t.calls.assistant}</strong> {event.text}
                  </p>
                ) : (
                  <p>
                    <Icon name="tool" size={14} /> <strong>{toolName(t, event.tool)}</strong> <Badge tone={OUTCOME_TONE[event.outcome] ?? "neutral"}>{t.calls.outcomes[event.outcome]}</Badge>
                    <span className="muted"> {event.detail}</span>
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Loaded>
  );
}
