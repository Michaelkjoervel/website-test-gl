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
  const maxDim = kind === "photo" ? 2000 : kind === "lineart" ? 2400 : 1800;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);

  if (kind === "lineart") {
    // Fjern hvid luft omkring tegninger og kurver, så de kan vises større.
    const t = trimToContent(canvas);
    if (t !== canvas) return prepareLineart(t);
  }
  if (kind === "photo") return { src: canvas.toDataURL("image/jpeg", 0.85), w, h, focusY: 0.5 };

  const alpha = hasAlpha(ctx, w, h);
  // PNG bevarer gennemsigtighed og giver rene kanter, når baggrunden skal fjernes bagefter.
  if (alpha || opts.png) return { src: canvas.toDataURL("image/png"), w, h };

  if (kind === "lineart") return prepareLineart(canvas);
  return { src: canvas.toDataURL("image/jpeg", 0.9), w, h };
}

function prepareLineart(canvas: HTMLCanvasElement): DsImage {
  const { width: w, height: h } = canvas;
  const png = canvas.toDataURL("image/png");
  // Stregtegninger komprimerer godt som PNG; ellers JPEG i høj kvalitet.
  return png.length < 1_200_000 ? { src: png, w, h } : { src: canvas.toDataURL("image/jpeg", 0.92), w, h };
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
 * beskærer til produktet.
 *
 * Fremgangsmåde (forsigtig, så intet af armaturet forsvinder):
 *   1. Baggrundsfarven aflæses i billedets kant (hvid, grå eller farvet).
 *   2. Kanter i billedet (skift i lysstyrke) bliver til en "mur", som lukkes
 *      med et par pixels, så små huller i omridset ikke lækker.
 *   3. Der flood-fyldes fra billedkanten – kun gennem pixels, der næsten er
 *      præcis baggrundsfarven, og aldrig gennem muren.
 *   4. Kun en smal bræmme (2-3 px) langs det fyldte område gøres blødt
 *      gennemsigtig, så kanten ikke bliver takket.
 * Har billedet allerede gennemsigtig baggrund, beskæres det blot.
 */
export async function removeWhiteBackground(image: DsImage, tolerance = 12): Promise<DsImage> {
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
    const n = w * h;
    // Afstand til baggrundsfarven (største kanal), let udglattet mod JPEG-støj
    const raw = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      raw[p] = d[i + 3] < 10 ? 0 : Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
    }
    const dist = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            s += raw[yy * w + xx];
            c++;
          }
        }
        dist[y * w + x] = s / c;
      }
    }
    // Mur: tydelige kanter, lukket med 2 px
    const edge = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const g = Math.abs(dist[p + 1] - dist[p - 1]) + Math.abs(dist[p + w] - dist[p - w]);
        if (g > 7) edge[p] = 1;
      }
    }
    const wall = new Uint8Array(n);
    const R = 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!edge[y * w + x]) continue;
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < w) wall[yy * w + xx] = 1;
          }
        }
      }
    }
    // Flood-fyld fra kanten
    const bgMask = new Uint8Array(n);
    const stack: number[] = [];
    const push = (p: number) => {
      if (!bgMask[p] && !wall[p] && dist[p] <= tolerance) {
        bgMask[p] = 1;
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
    // Afstand (i px, op til 4) fra det fyldte område – til en smal, blød bræmme
    const BAND = 6;
    const near = new Uint8Array(n).fill(255);
    let front: number[] = [];
    for (let p = 0; p < n; p++) if (bgMask[p]) {
      near[p] = 0;
      front.push(p);
    }
    for (let k = 1; k <= BAND && front.length; k++) {
      const next: number[] = [];
      for (const p of front) {
        const x = p % w;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
        for (const q of nb) if (q >= 0 && q < n && near[q] === 255) {
          near[q] = k;
          next.push(q);
        }
      }
      front = next;
    }
    const src = new Uint8ClampedArray(d);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      if (near[p] === 0) {
        d[i + 3] = 0;
        continue;
      }
      if (near[p] > BAND) continue;
      // Bræmmen langs kanten. Find armaturets egen farve lige indenfor
      // (nærmeste pixel uden for bræmmen) og beregn, hvor meget af pixlen der
      // er armatur, og hvor meget der er baggrund. Det fjerner lyse glorier
      // ved mørke kanter uden at æde af lyse/hvide armaturer.
      const x = p % w;
      const y = (p - x) / w;
      let best = -1;
      let bestD = 1e9;
      for (let dy = -8; dy <= 8; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -8; dx <= 8; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          // Kun pixels, der med sikkerhed er armatur
          if (!(raw[q] > 60 || (near[q] === 255 && !wall[q]))) continue;
          const dd = dx * dx + dy * dy;
          if (dd < bestD) {
            bestD = dd;
            best = q;
          }
        }
      }
      const r = raw[p];
      if (best < 0) {
        if (r <= tolerance) d[i + 3] = 0;
        continue;
      }
      const j = best * 4;
      const F = [src[j], src[j + 1], src[j + 2]];
      const fb = [F[0] - bg[0], F[1] - bg[1], F[2] - bg[2]];
      const fbLen2 = fb[0] * fb[0] + fb[1] * fb[1] + fb[2] * fb[2];
      if (fbLen2 < 30 * 30) {
        // Armaturet har næsten baggrundens farve (fx hvidt på hvidt): vær forsigtig.
        if (r <= tolerance && near[p] <= 2) d[i + 3] = 0;
        continue;
      }
      // Andel armatur ud fra den udglattede afstand til baggrunden (mindre støj)
      const alpha = Math.max(0, Math.min(1, dist[p] / Math.max(1, raw[best])));
      d[i + 3] = Math.round(src[i + 3] * (alpha < 0.08 ? 0 : alpha));
      if (alpha < 1) {
        // Farven gøres til armaturets egen, så der ikke er en hvid rand tilbage
        d[i] = F[0];
        d[i + 1] = F[1];
        d[i + 2] = F[2];
      }
    }
    ctx.putImageData(id, 0, 0);
  }
  const out = trimCanvas(canvas);
  return { ...image, src: out.toDataURL("image/png"), orig: source, w: out.width, h: out.height, bgRemoved: true };
}

/**
 * Beskær en stregtegning/kurve til selve indholdet (fjerner hvid luft omkring),
 * så den kan vises så stor som muligt i databladet.
 */
export function trimToContent(canvas: HTMLCanvasElement, pad = 0.025): HTMLCanvasElement {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  const bc = borderColor(d, w, h);
  if (bc === null) return canvas;
  const bg: RGB = bc === "transparent" ? [255, 255, 255] : bc;
  const isInk = (i: number) =>
    d[i + 3] > 16 && (bc === "transparent" || Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 48);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (isInk((y * w + x) * 4)) {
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
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 0.97 * w * h) return canvas;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  const octx = out.getContext("2d")!;
  if (bc !== "transparent") {
    octx.fillStyle = `rgb(${bg.map(Math.round).join(",")})`;
    octx.fillRect(0, 0, out.width, out.height);
  }
  octx.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** Fjern hvid luft omkring en gemt tegning/kurve (også dem, der blev gemt før beskæringen fandtes). */
export async function trimImage(image: DsImage): Promise<DsImage> {
  const img = await loadImage(image.src);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext("2d")!.drawImage(img, 0, 0);
  const t = trimToContent(c);
  if (t === c) return image;
  return { ...image, ...prepareLineart(t) };
}

/**
 * Forstør et lille billede blødt (i stedet for grove pixels i PDF'en) og gør
 * det let skarpere. Det tilføjer ikke detaljer, men fjerner det "pixelerede".
 */
export async function upscaleForPrint(image: DsImage, targetW: number): Promise<DsImage> {
  if (image.w >= targetW * 0.95) return image;
  const img = await loadImage(image.src);
  const factor = Math.min(3, targetW / image.w);
  let cur: CanvasImageSource = img;
  let cw = image.w;
  let ch = image.h;
  const W = Math.round(image.w * factor);
  const H = Math.round(image.h * factor);
  // Forstør i trin på højst 2× – giver blødere resultat end ét stort spring
  let c = document.createElement("canvas");
  while (cw < W) {
    const nw = Math.min(W, cw * 2);
    const nh = Math.round((nw / cw) * ch);
    c = document.createElement("canvas");
    c.width = nw;
    c.height = nh;
    const x = c.getContext("2d")!;
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = "high";
    x.drawImage(cur, 0, 0, nw, nh);
    cur = c;
    cw = nw;
    ch = nh;
  }
  // Let opskarpning (unsharp mask, radius 1, styrke 0,5) – kun farver, ikke alfa
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const id = ctx.getImageData(0, 0, cw, ch);
  const d = id.data;
  const src = new Uint8ClampedArray(d);
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const i = (y * cw + x) * 4;
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[i + (dy * cw + dx) * 4 + k];
        d[i + k] = src[i + k] + 0.5 * (src[i + k] - s / 9);
      }
    }
  }
  ctx.putImageData(id, 0, 0);
  const png = /^data:image\/png/i.test(image.src);
  return { ...image, src: png ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.92), w: cw, h: ch };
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
