// =============================================================================
// datasheet/images
// -----------------------------------------------------------------------------
// Klargøring af billeder til databladet: nedskalering (så databladet kan gemmes
// og PDF'en ikke bliver tung) og automatisk fjernelse af hvid baggrund på
// produktbilleder, så de står frit på den grønne baggrund.
// =============================================================================

import { loadImage } from "../image";
import type { DsImage, ImageSlot } from "./types";

export type SlotKind = "product" | "photo" | "lineart";

export function slotKind(slot: ImageSlot): SlotKind {
  if (slot === "hero" || slot === "detail1" || slot === "detail2") return "product";
  if (slot === "ambience1" || slot === "ambience2") return "photo";
  return "lineart";
}

function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const d = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) return true;
  return false;
}

/** Nedskalér og komprimér efter billedtype. */
export async function prepareImage(src: string, kind: SlotKind, opts: { png?: boolean } = {}): Promise<DsImage> {
  const img = await loadImage(src);
  const maxDim = kind === "photo" ? 2000 : 1500;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);

  if (kind === "photo") return { src: canvas.toDataURL("image/jpeg", 0.85), w, h, focusY: 0.5 };

  const alpha = hasAlpha(ctx, w, h);
  // PNG bevarer gennemsigtighed og giver rene kanter, når baggrunden skal fjernes bagefter.
  if (alpha || opts.png) return { src: canvas.toDataURL("image/png"), w, h };

  if (kind === "lineart") {
    const png = canvas.toDataURL("image/png");
    // Stregtegninger komprimerer godt som PNG; ellers JPEG i høj kvalitet.
    return png.length < 900_000 ? { src: png, w, h } : { src: canvas.toDataURL("image/jpeg", 0.92), w, h };
  }
  return { src: canvas.toDataURL("image/jpeg", 0.9), w, h };
}

type RGB = [number, number, number];

/** Kantens farve, hvis kanten er (næsten) ensfarvet – ellers null. Gennemsigtig kant → "transparent". */
function borderColor(d: Uint8ClampedArray, w: number, h: number): RGB | "transparent" | null {
  const px: number[] = [];
  const add = (x: number, y: number) => px.push((y * w + x) * 4);
  const stepX = Math.max(1, Math.floor(w / 200));
  const stepY = Math.max(1, Math.floor(h / 200));
  for (let x = 0; x < w; x += stepX) {
    add(x, 0);
    add(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    add(0, y);
    add(w - 1, y);
  }
  const clear = px.filter((i) => d[i + 3] < 16).length;
  if (clear / px.length > 0.6) return "transparent";
  const solid = px.filter((i) => d[i + 3] >= 16);
  const mean: RGB = [0, 0, 0];
  for (const i of solid) for (let c = 0; c < 3; c++) mean[c] += d[i + c] / solid.length;
  // Andel af kantpixels tæt på middelfarven
  const near = solid.filter((i) => Math.abs(d[i] - mean[0]) + Math.abs(d[i + 1] - mean[1]) + Math.abs(d[i + 2] - mean[2]) < 45).length;
  return near / solid.length > 0.85 ? mean : null;
}

/** Beskær til det synlige indhold (alfa), med lidt luft omkring. */
function trimCanvas(canvas: HTMLCanvasElement, pad = 0.02): HTMLCanvasElement {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 16) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return canvas;
  const p = Math.round(Math.max(x1 - x0, y1 - y0) * pad);
  x0 = Math.max(0, x0 - p);
  y0 = Math.max(0, y0 - p);
  x1 = Math.min(w - 1, x1 + p);
  y1 = Math.min(h - 1, y1 + p);
  if (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1) return canvas;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/**
 * Fjerner baggrunden omkring armaturet, så kun produktet står tilbage, og
 * beskærer til produktet. Baggrunden findes ved at "flood-fylde" fra
 * billedets kanter med kantens egen farve (hvid, grå eller farvet), så flader
 * INDE i produktet bevares. Har billedet allerede gennemsigtig baggrund,
 * beskæres det blot.
 */
export async function removeWhiteBackground(image: DsImage, tolerance = 26): Promise<DsImage> {
  const source = image.orig ?? image.src;
  const img = await loadImage(source);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const bc = borderColor(d, w, h);

  if (bc !== "transparent") {
    const bg: RGB = bc ?? [255, 255, 255];
    const isBg = (p: number) => {
      const i = p * 4;
      if (d[i + 3] < 10) return true;
      return Math.abs(d[i] - bg[0]) <= tolerance && Math.abs(d[i + 1] - bg[1]) <= tolerance && Math.abs(d[i + 2] - bg[2]) <= tolerance;
    };
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    const push = (p: number) => {
      if (!seen[p] && isBg(p)) {
        seen[p] = 1;
        stack.push(p);
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (y > 0) push(p - w);
      if (y < h - 1) push(p + w);
    }
    for (let p = 0; p < w * h; p++) if (seen[p]) d[p * 4 + 3] = 0;
    // Blød kant: pixels lige op ad baggrunden, der ligner baggrunden, gøres halvgennemsigtige
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (seen[p]) continue;
        const n = seen[p - 1] + seen[p + 1] + seen[p - w] + seen[p + w];
        if (!n) continue;
        const i = p * 4;
        const diff = (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2])) / 3;
        if (diff < 60) d[i + 3] = Math.round(d[i + 3] * Math.min(1, diff / 60 + 0.25));
      }
    }
    ctx.putImageData(id, 0, 0);
  }
  const out = trimCanvas(canvas);
  return { ...image, src: out.toDataURL("image/png"), orig: source, w: out.width, h: out.height, bgRemoved: true };
}

export function restoreBackground(image: DsImage): DsImage {
  if (!image.orig) return image;
  return { ...image, src: image.orig, orig: undefined, bgRemoved: false };
}

/** Har billedet en ensfarvet (eller gennemsigtig) kant? Så kan baggrunden fjernes automatisk. */
export async function hasWhiteBorder(image: DsImage): Promise<boolean> {
  const img = await loadImage(image.src);
  const w = Math.min(300, img.naturalWidth);
  const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return borderColor(ctx.getImageData(0, 0, w, h).data, w, h) !== null;
}

/** Lille JPEG-miniature af et lærred (til biblioteket). */
export function canvasThumb(canvas: HTMLCanvasElement, width = 260): string {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = Math.round((canvas.height / canvas.width) * width);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.75);
}
