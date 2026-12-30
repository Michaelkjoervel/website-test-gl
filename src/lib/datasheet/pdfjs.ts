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

/**
 * Gengiv kun et udsnit af siden (x, y, w, h som brøkdele af siden) i høj
 * opløsning, så udsnittet bliver ca. `targetW` pixels bredt. Bruges, når man
 * klipper et produktbillede ud, så det bliver skarpt – selv om det kun fylder
 * lidt på leverandørens side. Siden gengives højst i ca. 600 dpi.
 */
export async function renderRegion(
  pdf: PDFDocumentProxy,
  pageNo: number,
  r: { x: number; y: number; w: number; h: number },
  targetW = 2000,
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const maxScale = 600 / 72;
  const scale = Math.min(maxScale, Math.max(2, targetW / (r.w * base.width)));
  const viewport = page.getViewport({ scale });
  const sx = Math.round(r.x * viewport.width);
  const sy = Math.round(r.y * viewport.height);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(r.w * viewport.width));
  c.height = Math.max(1, Math.round(r.h * viewport.height));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -sx, -sy] }).promise;
  return c;
}
