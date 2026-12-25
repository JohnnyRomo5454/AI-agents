import type { ReactNode } from "react";
import { useT } from "../i18n/index.tsx";

const PERIODS = [7, 30, 90];

export const periodOf = (query: URLSearchParams): number => {
  const days = Number(query.get("days"));
  return PERIODS.includes(days) ? days : 30;
};

export function PeriodPicker({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  const { t } = useT();
  return (
    <label className="select">
      <span className="sr-only">{t.common.period}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {PERIODS.map((days) => (
          <option key={days} value={days}>
            {t.common.days(days)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Meter({ value, max, warnAt, label, children }: { value: number; max: number; warnAt: number; label: string; children: ReactNode }) {
  const share = max === 0 ? 1 : Math.min(1, value / max);
  return (
    <div>
      <div className={share >= warnAt ? "meter warning" : "meter"} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(Math.min(value, max) * 100) / 100}>
        <span style={{ width: `${share * 100}%` }} />
      </div>
      <p className="muted">{children}</p>
    </div>
  );
}
