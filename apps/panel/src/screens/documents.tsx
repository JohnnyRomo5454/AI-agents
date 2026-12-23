import { useEffect, useRef, useState, type KeyboardEvent, type ChangeEvent } from "react";
import { call, toBase64, type Answer } from "../api/client.ts";
import { useApi, useChange, useList } from "../api/hooks.ts";
import { useFormat, useT } from "../i18n/index.tsx";
import { Link, navigate, useLocation } from "../router.tsx";
import { useCan } from "../session.tsx";
import { Icon } from "../ui/icons.tsx";
import { Badge, Button, Confirm, Empty, ErrorState, Loaded, Loading, PageHeader, Problem, type Tone } from "../ui/ui.tsx";
import { LoadMore } from "./more.tsx";
import { FileViewer } from "./viewer.tsx";

type Document = Answer<"GET /v1/documents/{id}">;
type Status = Document["status"];
type Type = Answer<"GET /v1/documents/types">["items"][number];

const TONE: Record<Status, Tone> = { received: "info", processing: "info", needs_review: "warning", duplicate: "warning", approved: "good", exported: "good", rejected: "neutral", failed: "critical" };
const FILTERS = ["", "needs_review", "duplicate", "approved", "exported", "rejected", "failed"] as const;

const useTypeName = () => {
  const { t } = useT();
  return (type: string): string => (t.documents.types as Record<string, string>)[type] ?? type;
};

export function Documents() {
  const id = useLocation().parts[1];
  return id === undefined ? <DocumentList /> : <DocumentPage key={id} id={id} />;
}

function DocumentList() {
  const { t } = useT();
  const format = useFormat();
  const typeName = useTypeName();
  const canWrite = useCan("write");
  const status = useLocation().query.get("status") ?? "";
  const list = useList("GET /v1/documents", { ...(status === "" ? {} : { status }), limit: 50 }, 4000);
  const upload = useChange(async (files: File[]) => {
    const body = { files: await Promise.all(files.map(async (file) => ({ name: file.name, content: await toBase64(file) }))) };
    return call("POST /v1/documents", { body });
  });
  const picker = useRef<HTMLInputElement>(null);
  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length > 0) upload.mutate(files);
  };

  return (
    <>
      <PageHeader
        title={t.documents.title}
        subtitle={t.documents.uploadHint}
        actions={
          <>
            <a className="button secondary" href="/v1/documents/export?format=csv" download>
              {t.documents.exportCsv}
            </a>
            {canWrite && (
              <>
                <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={choose} data-testid="upload" />
                <Button variant="primary" icon="upload" busy={upload.isPending} onClick={() => picker.current?.click()}>
                  {upload.isPending ? t.documents.uploading : t.documents.upload}
                </Button>
              </>
            )}
          </>
        }
      />
      <Problem error={upload.error} />
      <div className="chips" role="group" aria-label={t.documents.state}>
        {FILTERS.map((name) => (
          <button key={name} type="button" className="chip" aria-pressed={status === name} onClick={() => navigate(name === "" ? "/documents" : `/documents?status=${name}`)}>
            {name === "" ? t.documents.all : t.documents.statuses[name]}
          </button>
        ))}
      </div>
      <section className="card flush">
        {list.error !== null && list.items.length === 0 ? (
          <ErrorState error={list.error} retry={list.retry} />
        ) : list.isLoading ? (
          <Loading rows={6} />
        ) : list.items.length === 0 ? (
          <Empty icon="documents">{t.documents.empty}</Empty>
        ) : (
          <table className="responsive">
            <thead>
              <tr>
                <th>{t.documents.file}</th>
                <th>{t.documents.type}</th>
                <th>{t.documents.state}</th>
                <th>{t.documents.received}</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((document) => (
                <tr key={document.id}>
                  <td data-label={t.documents.file}>
                    <Link to={`/documents/${document.id}`}>{document.fileName}</Link>
                  </td>
                  <td data-label={t.documents.type}>{typeName(document.type)}</td>
                  <td data-label={t.documents.state}>
                    <Badge tone={TONE[document.status]}>{t.documents.statuses[document.status]}</Badge>
                  </td>
                  <td data-label={t.documents.received}>{format.dateTime(document.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.hasMore && <LoadMore onMore={list.loadMore} />}
      </section>
    </>
  );
}

function DocumentPage({ id }: { id: string }) {
  const { t } = useT();
  const document = useApi("GET /v1/documents/{id}", { params: { id }, every: 3000 });
  const types = useApi("GET /v1/documents/types");
  return (
    <>
      <Link to="/documents" className="back-link">
        <Icon name="back" size={16} /> {t.documents.title}
      </Link>
      <Loaded query={document} rows={8}>
        {(data) => (
          <Loaded query={types}>{({ items }) => <Review document={data} types={items} />}</Loaded>
        )}
      </Loaded>
    </>
  );
}

/** The names of the fields that a type has, with one row per line of its tables, in the order of the definition. */
export function fieldNames(type: Type | undefined, document: Document): string[] {
  if (type === undefined) return Object.keys(document.fields);
  return type.fields.flatMap((field) => {
    if (field.columns === undefined) return [field.name];
    const rows = [...new Set(Object.keys(document.fields).flatMap((key) => (key.startsWith(`${field.name}.`) ? [key.split(".")[1] ?? ""] : [])))].sort((a, b) => Number(a) - Number(b));
    return rows.flatMap((row) => (field.columns ?? []).map((column) => `${field.name}.${row}.${column.name}`));
  });
}

export const labelOf = (name: string): string => {
  const [field = "", row, column] = name.split(".");
  const words = (text: string): string => text.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase();
  const label = row === undefined ? words(field) : `${words(field)} ${Number(row) + 1} · ${words(column ?? "")}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/** The fields that can only be yes or no, so they are chosen and not typed. */
function isYesNo(type: Type | undefined, name: string): boolean {
  const [field, , column] = name.split(".");
  const spec = type?.fields.find((one) => one.name === field);
  const kind = column === undefined ? spec?.kind : spec?.columns?.find((one) => one.name === column)?.kind;
  return kind === "yesNo" || kind === "checkbox";
}

const asText = (value: unknown): string => (value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value));

function Review({ document, types }: { document: Document; types: Type[] }) {
  const { t } = useT();
  const format = useFormat();
  const typeName = useTypeName();
  const canWrite = useCan("write");
  const canApprove = useCan("approve");
  const type = types.find((one) => one.type === document.type);
  const names = fieldNames(type, document);
  const [selected, setSelected] = useState<string | null>(() => names.find((name) => document.fields[name]?.confidence === "review") ?? names[0] ?? null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  /** The revision that the person started to edit: a change of somebody else in between is noticed. */
  const [editing, setEditing] = useState<number | null>(null);
  const [anyway, setAnyway] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const isWaiting = document.status === "needs_review" || document.status === "duplicate";
  const canEdit = canWrite && isWaiting;
  const revision = document.revision ?? 0;
    const problems = [...document.failedRules.map(({ message }) => message), ...(document.warnings ?? []), ...(document.duplicateOf === undefined ? [] : [t.documents.duplicateOf])];
  const dirty = Object.keys(edits).length > 0;

  const done = (): void => {
    setEdits({});
    setEditing(null);
  };
  const save = useChange(
    () =>
      call("POST /v1/documents/{id}/fields", {
        params: { id: document.id },
        body: {
          revision: editing ?? revision,
          corrections: Object.entries(edits).map(([field, value]) => ({ field, value: value.trim() === "" ? null : isYesNo(type, field) ? value === "true" : value })),
        },
      }),
    done,
  );
  const approve = useChange(() => call("POST /v1/documents/{id}/approve", { params: { id: document.id }, body: { revision, anyway } }));
  const reject = useChange(() => call("POST /v1/documents/{id}/reject", { params: { id: document.id }, body: {} }), () => setRejecting(false));
  const retry = useChange(() => call("POST /v1/documents/{id}/retry", { params: { id: document.id } }));
  const setType = useChange((next: string) => call("POST /v1/documents/{id}/type", { params: { id: document.id }, body: { type: next } }));
  // Our own save also moves the revision, and that is nothing to warn about.
  const changedMeanwhile = editing !== null && editing !== revision && !save.isPending;
  const mayApprove = canApprove && isWaiting && !dirty && (problems.length === 0 || anyway);

  // The first field with something to check has the focus when the page opens.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[data-review]")?.focus({ preventScroll: true });
  }, []);

  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Enter") return;
    const isCommand = event.ctrlKey || event.metaKey;
    if (isCommand && event.shiftKey) {
      if (mayApprove && !approve.isPending) approve.mutate(undefined);
    } else if (isCommand) {
      if (dirty && !save.isPending) save.mutate(undefined);
    } else if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      const inputs = [...(form.current?.querySelectorAll<HTMLElement>(".value") ?? [])];
      inputs[inputs.indexOf(event.target) + 1]?.focus();
    } else return;
    event.preventDefault();
  };

  const field = selected === null ? undefined : document.fields[selected];

  return (
    <>
      <PageHeader
        title={document.fileName}
        subtitle={`${typeName(document.type)} · ${format.dateTime(document.createdAt)}`}
        actions={<Badge tone={TONE[document.status]}>{t.documents.statuses[document.status]}</Badge>}
      />
      {document.decision !== undefined && (
        <p className="banner info">
          {t.documents.decidedBy(document.decision.action)} · {format.dateTime(document.decision.at)}
          {document.decision.note === undefined ? "" : ` · ${document.decision.note}`}
        </p>
      )}
      {changedMeanwhile && (
        <p className="banner warning" role="alert">
          {t.documents.changed}{" "}
          <button type="button" className="link-button" onClick={done}>
            {t.agents.discard}
          </button>
        </p>
      )}
      <div className="review">
        {/* It scrolls, so the keyboard must be able to reach it. */}
        <section className="card viewer" aria-label={t.documents.original} tabIndex={0}>
          <FileViewer id={document.id} pages={document.pages} evidence={field?.evidence} />
          {selected !== null && (
            <p className="evidence" role="status">
              <strong>{labelOf(selected)}</strong>
              {field?.evidence === undefined ? ` · ${t.documents.noEvidence}` : ` · ${t.documents.evidence}: “${field.evidence.quote}”`}
            </p>
          )}
        </section>
        {/* The keys of the whole form: Enter, Ctrl+Enter and Ctrl+Shift+Enter. */}
        <div className="card fields" ref={form} onKeyDown={keys}>
          {problems.length > 0 && (
            <div className="problems" role="alert">
              <h2>{t.documents.problems}</h2>
              <ul>
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
              {document.duplicateOf !== undefined && <Link to={`/documents/${document.duplicateOf}`}>{t.documents.duplicateOf}</Link>}
            </div>
          )}
          {(document.type === "unknown" || (canEdit && names.length === 0)) && canWrite && (
            <label className="field">
              <span>{t.documents.chooseType}</span>
              <select value="" onChange={(event) => setType.mutate(event.target.value)}>
                <option value="" disabled>
                  {t.documents.type}
                </option>
                {types.map((one) => (
                  <option key={one.type} value={one.type}>
                    {typeName(one.type)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <h2>{t.documents.fields}</h2>
          {canEdit && <p className="hint">{t.documents.keyboardHint}</p>}
          <ul className="field-list">
            {names.map((name) => {
              const one = document.fields[name];
              const value = edits[name] ?? asText(one?.value);
              const inputId = `field-${name}`;
              return (
                <li key={name} className={selected === name ? "selected" : ""}>
                  <div className="field-head">
                    <label htmlFor={inputId}>{labelOf(name)}</label>
                    {one !== undefined && <Badge tone={one.confidence === "high" ? "good" : "warning"}>{one.confidence === "high" ? t.documents.sure : t.documents.checkThis}</Badge>}
                  </div>
                  {(() => {
                    const shared = {
                      id: inputId,
                      className: "value",
                      value,
                      "data-review": one?.confidence === "review" ? "" : undefined,
                      "aria-describedby": one?.issue === undefined ? undefined : `${inputId}-issue`,
                      onFocus: () => setSelected(name),
                      onChange: (event: { target: { value: string } }) => {
                        const next = event.target.value;
                        setEditing((current) => current ?? revision);
                        setEdits((current) => {
                          const changed = { ...current, [name]: next };
                          if (next === asText(one?.value)) delete changed[name];
                          return changed;
                        });
                      },
                    };
                    return isYesNo(type, name) ? (
                      <select {...shared} disabled={!canEdit}>
                        <option value="">{t.documents.empty_value}</option>
                        <option value="true">{t.common.yes}</option>
                        <option value="false">{t.common.no}</option>
                      </select>
                    ) : (
                      // A field in doubt says why below it, so it does not also claim that there is nothing.
                      <input {...shared} readOnly={!canEdit} placeholder={one?.confidence === "review" ? "" : t.documents.empty_value} />
                    );
                  })()}
                  {one?.issue !== undefined && (
                    <p className="hint" id={`${inputId}-issue`}>
                      {one.issue}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {document.derived !== undefined && Object.keys(document.derived).length > 0 && (
            <>
              <h3>{t.documents.derived}</h3>
              <dl className="exact">
                {Object.entries(document.derived).map(([name, value]) => (
                  <div key={name} className="contents">
                    <dt>{labelOf(name)}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          <Problem error={save.error ?? approve.error ?? retry.error ?? setType.error} />
          {isWaiting && (
            <div className="actions">
              {canEdit && (
                <Button busy={save.isPending} disabled={!dirty} onClick={() => save.mutate(undefined)}>
                  {t.documents.saveChanges}
                </Button>
              )}
              {canApprove && (
                <>
                  {problems.length > 0 && (
                    <label className="check">
                      <input type="checkbox" checked={anyway} onChange={(event) => setAnyway(event.target.checked)} />
                      {t.documents.approveAnyway}
                    </label>
                  )}
                  <Button variant="primary" busy={approve.isPending} disabled={!mayApprove} onClick={() => approve.mutate(undefined)}>
                    {t.documents.approve}
                  </Button>
                  <Button variant="ghost" onClick={() => setRejecting(true)}>
                    {t.documents.reject}
                  </Button>
                </>
              )}
            </div>
          )}
          {document.status === "failed" && canWrite && (
            <Button busy={retry.isPending} onClick={() => retry.mutate(undefined)}>
              {t.documents.retry}
            </Button>
          )}
          {document.corrections.length > 0 && (
            <details className="sources">
              <summary>
                {t.documents.history} ({document.corrections.length})
              </summary>
              <ul>
                {document.corrections.map((correction, index) => (
                  <li key={index}>
                    {labelOf(correction.field)}: {asText(correction.from) || "—"} → {asText(correction.to) || "—"} · {format.dateTime(correction.at)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
      {rejecting && (
        <Confirm title={t.documents.reject} body={t.documents.rejectBody} action={t.documents.reject} danger busy={reject.isPending} error={reject.error} onConfirm={() => reject.mutate(undefined)} onClose={() => setRejecting(false)} />
      )}
    </>
  );
}
