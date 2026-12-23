/** Stacked bars per day, drawn by hand: a few series, one axis, a tooltip, a legend and the same data as a table. */
import { useState } from "react";
import { useFormat, useT } from "../i18n/index.tsx";
import { ceiling } from "./scale.ts";

export interface Series {
  key: string;
  label: string;
  /** A color of the palette: `series-1`… The color follows the thing, not its position. */
  color: string;
}

export interface Bar {
  day: string;
  values: Record<string, number>;
}

const HEIGHT = 180;
const GAP = 2;

export function StackedBars({ series, bars, title, format }: { series: readonly Series[]; bars: readonly Bar[]; title: string; format: (value: number) => string }) {
  const { t } = useT();
  const { day } = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const total = (bar: Bar): number => series.reduce((sum, { key }) => sum + (bar.values[key] ?? 0), 0);
  const top = ceiling(Math.max(0, ...bars.map(total)));
  const shown = active === null ? undefined : bars[active];
  // A date under every bar would be unreadable: the first, the middle and the last.
  const marks = new Set([0, Math.floor((bars.length - 1) / 2), bars.length - 1]);

  return (
    <figure className="chart">
      <figcaption className="card-head">
        <h2>{title}</h2>
        <button type="button" className="link-button" onClick={() => setAsTable(!asTable)}>
          {asTable ? t.chart.showChart : t.chart.showTable}
        </button>
      </figcaption>
      {series.length > 1 && (
        <ul className="legend">
          {series.map(({ key, label, color }) => (
            <li key={key}>
              <span className="swatch" style={{ background: `var(--${color})` }} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      )}
      {asTable ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
          <table>
            <thead>
              <tr>
                <th>{t.chart.day}</th>
                {series.map(({ key, label }) => (
                  <th key={key} className="number">
                    {label}
                  </th>
                ))}
                {series.length > 1 && <th className="number">{t.chart.total}</th>}
              </tr>
            </thead>
            <tbody>
              {[...bars].reverse().map((bar) => (
                <tr key={bar.day}>
                  <td>{day(bar.day)}</td>
                  {series.map(({ key }) => (
                    <td key={key} className="number">
                      {format(bar.values[key] ?? 0)}
                    </td>
                  ))}
                  {series.length > 1 && <td className="number">{format(total(bar))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="plot" onPointerLeave={() => setActive(null)}>
          <div className="axis" aria-hidden="true">
            <span>{format(top)}</span>
            <span>{format(top / 2)}</span>
            <span>{format(0)}</span>
          </div>
          <div className="bars" role="group" aria-label={title} style={{ height: HEIGHT }}>
            {bars.map((bar, index) => (
              <button
                key={bar.day}
                type="button"
                className={active === index ? "bar active" : "bar"}
                // One stop for the keyboard, and the arrows move between the days.
                tabIndex={index === (active ?? bars.length - 1) ? 0 : -1}
                aria-label={`${day(bar.day)}: ${series.map(({ key, label }) => `${label} ${format(bar.values[key] ?? 0)}`).join(", ")}`}
                onPointerEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                onKeyDown={(event) => {
                  const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : -1;
                  if (next < 0 || next >= bars.length) return;
                  event.preventDefault();
                  (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
                }}
              >
                {series.map(({ key, color }) => {
                  const value = bar.values[key] ?? 0;
                  return value > 0 ? <span key={key} style={{ height: Math.max(2, (value / top) * HEIGHT - GAP), background: `var(--${color})` }} /> : null;
                })}
              </button>
            ))}
          </div>
          <div className="days" aria-hidden="true">
            {bars.map((bar, index) => (
              <span key={bar.day}>{marks.has(index) ? <b>{day(bar.day)}</b> : null}</span>
            ))}
          </div>
          {shown !== undefined && (
            <div className="tooltip" style={{ left: `${(((active ?? 0) + 0.5) / bars.length) * 100}%` }} role="status">
              <strong>{day(shown.day)}</strong>
              {series.map(({ key, label, color }) => (
                <span key={key}>
                  <i className="swatch" style={{ background: `var(--${color})` }} />
                  {label}
                  <b>{format(shown.values[key] ?? 0)}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
