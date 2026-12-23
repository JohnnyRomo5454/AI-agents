/** The file as it arrived, with the words that a value was read from marked on the page. */
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import { pathOf } from "../api/client.ts";
import { useT } from "../i18n/index.tsx";
import { Button, ErrorState, Loading } from "../ui/ui.tsx";
import { marksOf, type Mark } from "./marks.ts";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface Evidence {
  page: number;
  quote: string;
}

type Opened = { kind: "pdf"; pdf: PDFDocumentProxy } | { kind: "images"; urls: string[] };

async function read(id: string, signal: AbortSignal, part: number): Promise<Response> {
  const response = await fetch(pathOf("GET /v1/documents/{id}/file", { id }, { part }), { credentials: "same-origin", signal });
  if (!response.ok) throw new Error(`${response.status}`);
  return response;
}

async function open(id: string, signal: AbortSignal): Promise<Opened> {
  const first = await read(id, signal, 1);
  if (first.headers.get("content-type") === "application/pdf") {
    return { kind: "pdf", pdf: await pdfjs.getDocument({ data: new Uint8Array(await first.arrayBuffer()) }).promise };
  }
  const others = Array.from({ length: Number(first.headers.get("x-document-parts") ?? 1) - 1 }, async (_, index) => (await read(id, signal, index + 2)).blob());
  const blobs = [await first.blob(), ...(await Promise.all(others))];
  return { kind: "images", urls: blobs.map((blob) => URL.createObjectURL(blob)) };
}

export function FileViewer({ id, pages, evidence }: { id: string; pages: { from: number; to: number } | undefined; evidence: Evidence | undefined }) {
  const { t } = useT();
  const [file, setFile] = useState<Opened | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(pages?.from ?? 1);

  useEffect(() => {
    const controller = new AbortController();
    let urls: string[] = [];
    open(id, controller.signal).then(
      (opened) => {
        if (opened.kind === "images") urls = opened.urls;
        if (!controller.signal.aborted) setFile(opened);
      },
      () => !controller.signal.aborted && setFailed(true),
    );
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [id]);

  // The page of the evidence, counted inside this document: a file can hold several.
  const wanted = evidence === undefined ? undefined : (pages?.from ?? 1) + evidence.page - 1;
  useEffect(() => {
    if (wanted !== undefined) setPage(wanted);
  }, [wanted]);

  if (failed) return <ErrorState error={new Error("")} />;
  if (file === null) return <Loading rows={10} />;
  const first = pages?.from ?? 1;
  const last = pages?.to ?? (file.kind === "pdf" ? file.pdf.numPages : file.urls.length);
  const shown = Math.min(Math.max(page, first), last);
  return (
    <>
      {last > first && (
        <div className="row pager">
          <Button variant="ghost" disabled={shown <= first} onClick={() => setPage(shown - 1)} aria-label={t.documents.previous}>
            ‹
          </Button>
          <span>{t.documents.page(shown - first + 1, last - first + 1)}</span>
          <Button variant="ghost" disabled={shown >= last} onClick={() => setPage(shown + 1)} aria-label={t.documents.next}>
            ›
          </Button>
        </div>
      )}
      {file.kind === "pdf" ? (
        <PdfPage pdf={file.pdf} page={shown} quote={shown === wanted ? evidence?.quote : undefined} />
      ) : (
        <img className="page-image" src={file.urls[shown - 1]} alt={t.documents.original} />
      )}
    </>
  );
}

function PdfPage({ pdf, page, quote }: { pdf: PDFDocumentProxy; page: number; quote: string | undefined }) {
  const { t } = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<{ page: number; marks: Mark[]; width: number; height: number } | null>(null);
  const highlighted = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let task: { cancel: () => void; promise: Promise<unknown> } | undefined;
    let gone = false;
    void (async () => {
      const loaded = await pdf.getPage(page);
      const target = canvas.current;
      if (gone || target === null) return;
      // Sharp on a dense screen, and never more than twice the pixels.
      const viewport = loaded.getViewport({ scale: 2 });
      target.width = viewport.width;
      target.height = viewport.height;
      const rendering = loaded.render({ canvas: target, viewport });
      task = rendering;
      await rendering.promise.catch(() => undefined);
      const content = await loaded.getTextContent();
      if (!gone) setDrawn({ page, marks: marksOf(content.items, quote ?? "", (a) => pdfjs.Util.transform(viewport.transform, a) as number[], viewport.scale), width: viewport.width, height: viewport.height });
    })();
    return () => {
      gone = true;
      task?.cancel();
    };
  }, [pdf, page, quote]);

  // In braces: Chromium gives a promise back, and React would take it for a way to clean up.
  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [drawn]);

  return (
    <div className="pdf-page">
      <canvas ref={canvas} role="img" aria-label={t.documents.page(page, pdf.numPages)} />
      {drawn?.page === page &&
        drawn.marks.map((mark, index) => (
          <span
            key={index}
            ref={index === 0 ? highlighted : undefined}
            className="mark"
            data-testid="evidence-mark"
            style={{
              left: `${(mark.x / drawn.width) * 100}%`,
              top: `${(mark.y / drawn.height) * 100}%`,
              width: `${(mark.width / drawn.width) * 100}%`,
              height: `${(mark.height / drawn.height) * 100}%`,
            }}
          />
        ))}
    </div>
  );
}
