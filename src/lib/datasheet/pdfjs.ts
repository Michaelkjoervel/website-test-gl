// =============================================================================
// datasheet/pdfjs
// -----------------------------------------------------------------------------
// pdf.js bruges to steder: til den levende forhåndsvisning af databladet og
// til at vise leverandørens PDF, så man kan klippe billeder (lysfordelings-
// kurve, tegninger, produktfotos) direkte ud af den.
// =============================================================================

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy };

export async function openPdf(data: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
}

export async function renderPage(pdf: PDFDocumentProxy, pageNo: number, width: number, canvas?: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const c = canvas ?? document.createElement("canvas");
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return c;
}
