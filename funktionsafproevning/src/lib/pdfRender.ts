/**
 * Visning af plantegninger med PDF.js. Siden renderes én gang til et billede,
 * som både bruges i appen og i rapporten.
 */
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { getPlanFile } from "./planStore";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfInfo {
  pageCount: number;
  pages: { width: number; height: number }[];
}

/** Læser antal sider og sidestørrelser (i PDF-punkter) fra en fil. */
export async function readPdfInfo(file: Blob): Promise<PdfInfo> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const v = (await doc.getPage(i)).getViewport({ scale: 1 });
    pages.push({ width: v.width, height: v.height });
  }
  await doc.destroy();
  return { pageCount: doc.numPages, pages };
}

export interface RenderedPage {
  /** Billedet som canvas (til beskæring i rapporten). */
  canvas: HTMLCanvasElement;
  /** Objekt-URL til visning i appen. */
  url: string;
  /** Pixels pr. PDF-punkt. */
  pxPerUnit: number;
}

const cache = new Map<string, Promise<RenderedPage>>();

/** Renderer en side, så den længste side er ca. maxPx pixels. Resultatet caches. */
export function renderPlanPage(planId: string, pageIndex: number, maxPx = 2600): Promise<RenderedPage> {
  const key = `${planId}:${pageIndex}:${maxPx}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const file = await getPlanFile(planId);
      if (!file) throw new Error("Tegningsfilen findes ikke på denne enhed.");
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      const page = await doc.getPage(pageIndex + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = maxPx / Math.max(base.width, base.height);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      await doc.destroy();
      const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b!), "image/png"));
      return { canvas, url: URL.createObjectURL(blob), pxPerUnit: scale };
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

export function forgetPlan(planId: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(`${planId}:`)) cache.delete(k);
}

/** Beskærer et udsnit (i PDF-punkter) til et JPEG-billede til rapporten. */
export function cropToDataUrl(
  page: RenderedPage,
  x: number,
  y: number,
  w: number,
  h: number,
  quality = 0.85,
): string {
  const s = page.pxPerUnit;
  const sx = Math.max(0, Math.round(x * s));
  const sy = Math.max(0, Math.round(y * s));
  const sw = Math.min(page.canvas.width - sx, Math.round(w * s));
  const sh = Math.min(page.canvas.height - sy, Math.round(h * s));
  const c = document.createElement("canvas");
  c.width = Math.max(1, sw);
  c.height = Math.max(1, sh);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return c.toDataURL("image/jpeg", quality);
}
