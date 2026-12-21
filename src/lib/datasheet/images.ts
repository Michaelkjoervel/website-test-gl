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
export async function prepareImage(src: string, kind: SlotKind): Promise<DsImage> {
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
  if (alpha) return { src: canvas.toDataURL("image/png"), w, h };

  if (kind === "lineart") {
    const png = canvas.toDataURL("image/png");
    // Stregtegninger komprimerer godt som PNG; ellers JPEG i høj kvalitet.
    return png.length < 900_000 ? { src: png, w, h } : { src: canvas.toDataURL("image/jpeg", 0.92), w, h };
  }
  return { src: canvas.toDataURL("image/jpeg", 0.9), w, h };
}

/**
 * Gør den hvide baggrund gennemsigtig ved at "flood-fylde" fra billedets kanter.
 * Hvide flader INDE i produktet bevares, fordi de ikke hænger sammen med kanten.
 */
export async function removeWhiteBackground(image: DsImage, tolerance = 22): Promise<DsImage> {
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
  const limit = 255 - tolerance;
  const isBg = (p: number) => {
    const i = p * 4;
    return d[i + 3] < 10 || (d[i] >= limit && d[i + 1] >= limit && d[i + 2] >= limit);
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
  for (let p = 0; p < w * h; p++) {
    if (seen[p]) d[p * 4 + 3] = 0;
  }
  // Blød kant: halvgennemsigtige pixels lige op ad baggrunden
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (seen[p]) continue;
      const n = seen[p - 1] + seen[p + 1] + seen[p - w] + seen[p + w];
      if (n) {
        const i = p * 4;
        const lightness = (d[i] + d[i + 1] + d[i + 2]) / 3;
        if (lightness > 200) d[i + 3] = Math.round(d[i + 3] * (1 - n * 0.18));
      }
    }
  }
  ctx.putImageData(id, 0, 0);
  return { ...image, src: canvas.toDataURL("image/png"), orig: source, w, h, bgRemoved: true };
}

export function restoreBackground(image: DsImage): DsImage {
  if (!image.orig) return image;
  return { ...image, src: image.orig, orig: undefined, bgRemoved: false };
}

/** Har billedet en (næsten) hvid kant? Så foreslår vi at fjerne baggrunden. */
export async function hasWhiteBorder(image: DsImage): Promise<boolean> {
  const img = await loadImage(image.src);
  const w = Math.min(300, img.naturalWidth);
  const h = Math.round((img.naturalHeight / img.naturalWidth) * w);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let white = 0;
  let total = 0;
  const check = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    total++;
    if (d[i + 3] > 200 && d[i] > 238 && d[i + 1] > 238 && d[i + 2] > 238) white++;
  };
  for (let x = 0; x < w; x += 3) {
    check(x, 0);
    check(x, h - 1);
  }
  for (let y = 0; y < h; y += 3) {
    check(0, y);
    check(w - 1, y);
  }
  return white / total > 0.85;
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
