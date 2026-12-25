/** The pieces that every screen uses, so they look and behave the same everywhere. */
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { ApiError } from "../api/client.ts";
import { useT } from "../i18n/index.tsx";
import { problemText } from "../i18n/problems.ts";
import { Icon, type IconName } from "./icons.tsx";

type Variant = "primary" | "secondary" | "danger" | "ghost";

export function Button({ variant = "secondary", busy = false, icon, children, disabled, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: IconName }) {
  return (
    <button {...rest} type={type} className={`button ${variant} ${rest.className ?? ""}`} disabled={disabled === true || busy} aria-busy={busy}>
      {busy ? <span className="spinner" aria-hidden="true" /> : icon !== undefined && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle !== undefined && <p className="muted">{subtitle}</p>}
      </div>
      {actions !== undefined && <div className="row">{actions}</div>}
    </header>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title !== undefined || actions !== undefined) && (
        <div className="card-head">
          {title !== undefined && <h2>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export type Tone = "neutral" | "info" | "good" | "warning" | "critical";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`badge ${tone}`}>
      {tone === "good" && <Icon name="check" size={12} />}
      {(tone === "warning" || tone === "critical") && <Icon name="alert" size={12} />}
      {children}
    </span>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  const { t } = useT();
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">{t.common.loading}</span>
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="skeleton-line" style={{ width: `${92 - ((index * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function Empty({ icon = "inbox", children }: { icon?: IconName; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <p>{children}</p>
    </div>
  );
}

/** Why something is not there: no permission, gone, or a failure that can be tried again. */
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t, lang } = useT();
  const status = error instanceof ApiError ? error.status : -1;
  if (status === 403) return <NoPermission />;
  const isGone = status === 404;
  return (
    <div className="empty error-state" role="alert">
      <Icon name="alert" size={28} />
      <h2>{isGone ? t.errors.notFoundTitle : t.errors.title}</h2>
      <p>{isGone ? t.errors.notFound : status === 0 ? t.errors.offline : error instanceof Error ? problemText(error.message, lang) : ""}</p>
      {retry !== undefined && !isGone && <Button onClick={retry}>{t.common.retry}</Button>}
    </div>
  );
}

export function NoPermission() {
  const { t } = useT();
  return (
    <div className="empty" role="alert">
      <Icon name="lock" size={28} />
      <h2>{t.errors.noPermissionTitle}</h2>
      <p>{t.errors.noPermission}</p>
    </div>
  );
}

interface Loadable<T> {
  data: T | undefined;
  isPending: boolean;
  error: Error | null;
  refetch: () => unknown;
}

/** The four states of anything that comes from the server, written once. */
export function Loaded<T>({ query, rows, children }: { query: Loadable<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error !== null) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  return <Loading {...(rows === undefined ? {} : { rows })} />;
}

/** What went wrong with a change, next to the button that asked for it. */
export function Problem({ error }: { error: Error | null }) {
  const { t, lang } = useT();
  if (error === null) return null;
  return (
    <p className="problem" role="alert">
      <Icon name="alert" size={14} /> {error instanceof ApiError && error.status === 0 ? t.errors.offline : problemText(error.message, lang)}
    </p>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (props: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(hint === undefined ? { id } : { id, "aria-describedby": `${id}-hint` })}
      {hint !== undefined && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function Input({ label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return <Field label={label} {...(hint === undefined ? {} : { hint })}>{(props) => <input {...rest} {...props} />}</Field>;
}

/** A dialog of the browser: it keeps the focus inside, and Escape closes it. */
export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useT();
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "dialog wide" : "dialog"} aria-labelledby={id} onCancel={(event) => (event.preventDefault(), onClose())}>
      <div className="card-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-button" aria-label={t.common.close} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Confirm({ title, body, action, danger = false, busy = false, error = null, onConfirm, onClose }: {
  title: string;
  body: string;
  action: string;
  danger?: boolean;
  busy?: boolean;
  error?: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{body}</p>
      <Problem error={error} />
      <div className="row end">
        <Button onClick={onClose}>{t.common.cancel}</Button>
        <Button variant={danger ? "danger" : "primary"} busy={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

export interface Choice<Value extends string> {
  value: Value;
  label: string;
  count?: number;
}

/** Views of one screen. Left and right arrows move between them. */
export function Tabs<Value extends string>({ choices, value, onChange, label }: { choices: readonly Choice<Value>[]; value: Value; onChange: (value: Value) => void; label: string }) {
  const move = (step: number): void => {
    const index = choices.findIndex((choice) => choice.value === value);
    const next = choices[(index + step + choices.length) % choices.length];
    if (next !== undefined) onChange(next.value);
  };
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          role="tab"
          aria-selected={choice.value === value}
          tabIndex={choice.value === value ? 0 : -1}
          onClick={() => onChange(choice.value)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            move(event.key === "ArrowRight" ? 1 : -1);
            const list = event.currentTarget.parentElement;
            requestAnimationFrame(() => list?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
          }}
        >
          {choice.label}
          {choice.count !== undefined && choice.count > 0 && <span className="count">{choice.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Text that is shown once, such as a new key, with a button to copy it. */
export function Secret({ label, value }: { label: string; value: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="secret">
      <p>{label}</p>
      <code>{value}</code>
      <Button
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => setCopied(true));
        }}
      >
        {copied ? t.common.copied : t.common.copy}
      </Button>
    </div>
  );
}
