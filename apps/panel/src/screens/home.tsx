import { useApi } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, navigate, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { StackedBars } from "../ui/chart.tsx";
import { LEAST_COST } from "../ui/scale.ts";
import { Card, Empty, Loaded, PageHeader } from "../ui/ui.tsx";
import { Meter, PeriodPicker, periodOf } from "./shared.tsx";

/** Where a new business starts. Once somebody wrote, an empty period is only that. */
function NothingYet() {
  const { t } = useT();
  const isOwner = useCan("admin");
  const ever = useApi("GET /v1/panel/conversations", { query: { limit: 1 } });
  if (!isOwner || ever.data === undefined || ever.data.items.length > 0) return <Empty>{t.home.empty}</Empty>;
  return (
    <>
      <h2>{t.home.firstTitle}</h2>
      <ol className="first-steps">
        {t.home.firstSteps.map(({ to, title, why }) => (
          <li key={to}>
            <Link to={to}>{title}</Link>
            <p className="muted">{why}</p>
          </li>
        ))}
      </ol>
    </>
  );
}

export function Home() {
  const { t } = useT();
  const format = useFormat();
  const days = periodOf(useLocation().query);
  const overview = useApi("GET /v1/panel/overview", { query: { days }, every: 10_000 });

  return (
    <>
      <PageHeader title={t.home.title} subtitle={t.home.subtitle} actions={<PeriodPicker value={days} onChange={(value) => navigate(`/?days=${value}`, { replace: true })} />} />
      <Loaded query={overview} rows={8}>
        {({ totals, days: perDay, waiting, budget }) => {
          const share = (count: number): string => t.home.share(totals.conversations === 0 ? 0 : Math.round((count / totals.conversations) * 100));
          const isClose = budget.spentTodayUsd >= budget.dailyBudgetUsd * budget.alertShare;
          const stats = [
            { key: "conversations", label: t.home.conversations, value: format.number(totals.conversations), note: t.home.stillOpen(totals.stillOpen), to: `/inbox?days=${days}` },
            { key: "resolved", label: t.home.resolved, value: format.number(totals.resolvedByAi), note: share(totals.resolvedByAi), to: `/inbox?view=ai&days=${days}` },
            { key: "passed", label: t.home.passed, value: format.number(totals.passedToPeople), note: share(totals.passedToPeople), to: `/inbox?view=team&days=${days}` },
            { key: "unanswered", label: t.home.unanswered, value: format.number(totals.unansweredQuestions), note: "", to: `/knowledge?tab=unanswered&days=${days}` },
            { key: "cost", label: t.home.cost, value: format.usd(totals.costUsd), note: "", to: `/costs?days=${days}` },
          ];
          return (
            <>
              {isClose && (
                <p className="banner warning" role="alert">
                  {t.home.capWarning}
                </p>
              )}
              <ul className="stats">
                {stats.map((stat) => (
                  <li key={stat.key}>
                    <Link to={stat.to} className="stat">
                      <span className="stat-label">{stat.label}</span>
                      <span className="stat-value" data-testid={`stat-${stat.key}`}>
                        {stat.value}
                      </span>
                      <span className="stat-note">{stat.note}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="definition">
                <strong>{t.home.definitionTitle}:</strong> {t.home.definition}
              </p>
              <div className="grid home-grid">
                <Card className="span-2">
                  {totals.conversations === 0 ? (
                    <NothingYet />
                  ) : (
                    <StackedBars
                      title={t.home.perDay}
                      format={format.number}
                      series={[
                        { key: "ai", label: t.outcomes.ai, color: "series-1" },
                        { key: "team", label: t.outcomes.team, color: "series-2" },
                        { key: "open", label: t.outcomes.open, color: "series-3" },
                      ]}
                      bars={perDay.map((one) => ({ day: one.day, values: { ai: one.resolvedByAi, team: one.passedToPeople, open: one.stillOpen } }))}
                    />
                  )}
                </Card>
                <Card title={t.home.waitingTitle}>
                  <ul className="waiting">
                    {waiting.conversations > 0 && (
                      <li>
                        <Link to="/inbox?view=waiting">{t.home.waitingPeople(waiting.conversations)}</Link>
                      </li>
                    )}
                    {waiting.approvals > 0 && (
                      <li>
                        <Link to="/inbox?view=approvals">{t.home.waitingApprovals(waiting.approvals)}</Link>
                      </li>
                    )}
                    {waiting.documents > 0 && (
                      <li>
                        <Link to="/documents?status=needs_review">{t.home.waitingDocuments(waiting.documents)}</Link>
                      </li>
                    )}
                    {waiting.conversations + waiting.approvals + waiting.documents === 0 && <li className="muted">{t.home.nothingWaiting}</li>}
                  </ul>
                  <h2 className="spaced">{t.home.capTitle}</h2>
                  <Meter value={budget.spentTodayUsd} max={budget.dailyBudgetUsd} warnAt={budget.alertShare} label={t.home.capTitle}>
                    <strong>{format.usd(budget.spentTodayUsd)}</strong> {t.home.ofCap(format.usd(budget.dailyBudgetUsd))}
                  </Meter>
                </Card>
                {totals.costUsd >= LEAST_COST && (
                  <Card className="span-3">
                    <StackedBars title={t.home.costPerDay} format={format.usd} series={[{ key: "cost", label: t.home.cost, color: "series-1" }]} bars={perDay.map((one) => ({ day: one.day, values: { cost: one.costUsd } }))} />
                  </Card>
                )}
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
