import { useState, type FormEvent } from "react";
import { call, type Answer } from "../api/client.ts";
import { useApi, useChange } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { navigate, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { StackedBars, type Series } from "../ui/chart.tsx";
import { daysBetween, LEAST_COST } from "../ui/scale.ts";
import { Button, Card, Empty, Input, Loaded, PageHeader, Problem } from "../ui/ui.tsx";
import { Meter, PeriodPicker, periodOf } from "./shared.tsx";

type Costs = Answer<"GET /v1/panel/costs">;
type Source = Costs["lines"][number]["source"];

/** Each source keeps its color whatever else is shown. */
const COLORS: Record<Source, string> = { web: "series-1", whatsapp: "series-2", telegram: "series-3", voice: "series-4", documents: "series-5", email: "series-6", knowledge: "series-7", other: "series-8" };
const ORDER = Object.keys(COLORS) as Source[];

export function Costs() {
  const { t } = useT();
  const format = useFormat();
  const days = periodOf(useLocation().query);
  const costs = useApi("GET /v1/panel/costs", { query: { days }, every: 15_000 });
  const agents = useApi("GET /v1/panel/agents");
  const nameOf = (id: string): string => agents.data?.items.find(({ blueprint }) => blueprint.id === id)?.blueprint.name ?? id;

  return (
    <>
      <PageHeader title={t.costs.title} subtitle={t.costs.subtitle} actions={<PeriodPicker value={days} onChange={(value) => navigate(`/costs?days=${value}`, { replace: true })} />} />
      <Loaded query={costs} rows={8}>
        {({ since, totalUsd, lines, budget }) => {
          const used = ORDER.filter((source) => lines.some((line) => line.source === source));
          const series: Series[] = used.map((source) => ({ key: source, label: t.channels[source], color: COLORS[source] }));
          const last = lines.reduce((latest, line) => (line.day > latest ? line.day : latest), since.slice(0, 10));
          const bars = daysBetween(since, last).map((day) => ({
            day,
            values: Object.fromEntries(used.map((source) => [source, lines.filter((line) => line.day === day && line.source === source).reduce((sum, line) => sum + line.costUsd, 0)])),
          }));
          const totalsBy = (keyOf: (line: Costs["lines"][number]) => string): [string, number][] => {
            const totals = new Map<string, number>();
            for (const line of lines) totals.set(keyOf(line), (totals.get(keyOf(line)) ?? 0) + line.costUsd);
            return [...totals].sort(([, a], [, b]) => b - a);
          };
          const table = (title: string, rows: [string, number][]) => (
            <Card title={title}>
              <table>
                <tbody>
                  {rows.map(([name, value]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td className="number">{format.usd(value)}</td>
                      <td className="number muted">{totalUsd === 0 ? 0 : Math.round((value / totalUsd) * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          );
          return (
            <>
              <div className="grid two">
                <Card title={t.costs.total}>
                  <p className="big" data-testid="costs-total">
                    {format.usd(totalUsd)}
                  </p>
                </Card>
                <Card title={t.costs.today}>
                  <Meter value={budget.spentTodayUsd} max={budget.dailyBudgetUsd} warnAt={budget.alertShare} label={t.costs.today}>
                    <strong>{format.usd(budget.spentTodayUsd)}</strong> {t.home.ofCap(format.usd(budget.dailyBudgetUsd))}
                  </Meter>
                </Card>
              </div>
              {totalUsd < LEAST_COST ? (
                <Card>
                  <Empty icon="costs">{t.costs.empty}</Empty>
                </Card>
              ) : (
                <>
                  <Card>
                    <StackedBars title={t.costs.perDay} series={series} bars={bars} format={format.usd} />
                  </Card>
                  <div className="grid two">
                    {table(t.costs.byAgent, totalsBy((line) => (line.agentId === undefined ? t.costs.noAgent : nameOf(line.agentId))))}
                    {table(t.costs.byChannel, totalsBy((line) => t.channels[line.source]))}
                  </div>
                </>
              )}
              <Cap key={`${budget.dailyBudgetUsd}-${budget.alertShare}`} budget={budget} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Cap({ budget }: { budget: Costs["budget"] }) {
  const { t } = useT();
  const canEdit = useCan("admin");
  const [cap, setCap] = useState(String(budget.dailyBudgetUsd));
  const [alert, setAlert] = useState(String(Math.round(budget.alertShare * 100)));
  const save = useChange(() => call("POST /v1/panel/budget", { body: { dailyBudgetUsd: Number(cap), alertShare: Number(alert) / 100 } }));
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    save.mutate(undefined);
  };
  return (
    <Card>
      <form className="row end-aligned" onSubmit={submit}>
        <Input label={t.costs.cap} type="number" min={0} step="0.01" value={cap} readOnly={!canEdit} onChange={(event) => setCap(event.target.value)} required />
        <Input label={t.costs.alertAt} type="number" min={1} max={100} value={alert} readOnly={!canEdit} onChange={(event) => setAlert(event.target.value)} required />
        {canEdit && (
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t.common.save}
          </Button>
        )}
        {save.isSuccess && (
          <span className="muted" role="status">
            {t.common.saved}
          </span>
        )}
      </form>
      <p className="hint">{t.costs.capHelp}</p>
      <Problem error={save.error} />
    </Card>
  );
}
