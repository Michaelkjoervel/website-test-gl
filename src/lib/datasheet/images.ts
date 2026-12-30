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
 * beskærer til produktet. Virker på hvid, grå og let farvet baggrund – også
 * med gradient og blød skygge.
 *
 * Fremgangsmåde (forsigtig, så intet af armaturet forsvinder):
 *   1. Baggrundens farve findes som den mest almindelige farve i billedets kant.
 *      Kant-pixels i den farve er startpunkter; resten af kanten (fx hvor
 *      armaturet går ud til kanten) røres ikke.
 *   2. Tydelige kanter i billedet bliver en "mur", lukket med et par pixels.
 *   3. Der fyldes fra startpunkterne i små, jævne skridt (så en gradient eller
 *      skygge kan følges), men aldrig gennem muren og aldrig langt fra
 *      baggrundsfarven.
 *   4. Langs armaturets kant beregnes, hvor meget af hver pixel der er armatur,
 *      og kanten får armaturets egen farve – ingen hvide glorier.
 * Har billedet allerede gennemsigtig baggrund, beskæres det blot.
 */
export async function removeBackground(image: DsImage): Promise<{ img: DsImage; ok: boolean }> {
  const source = image.orig ?? image.src;
  const img = await loadImage(source);
  // En tynd ensfarvet ramme (fx fra et skærmbillede) skæres væk først.
  const fr = frameInsets(img);
  const w = img.naturalWidth - fr.l - fr.r;
  const h = img.naturalHeight - fr.t - fr.b;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, -fr.l, -fr.t);
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const n = w * h;
  const done = (ok: boolean) => {
    const out = trimCanvas(canvas);
    return { img: { ...image, src: out.toDataURL("image/png"), orig: source, w: out.width, h: out.height, bgRemoved: true }, ok };
  };

  if (borderColor(d, w, h) === "transparent") return done(true);

  // Udglattede farver (3×3) mod JPEG-støj
  const blur = new Float32Array(n * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const i = (yy * w + xx) * 4;
          r += d[i];
          g += d[i + 1];
          b += d[i + 2];
          c++;
        }
      }
      const o = (y * w + x) * 3;
      blur[o] = r / c;
      blur[o + 1] = g / c;
      blur[o + 2] = b / c;
    }
  }
  const diff = (p: number, q: number) =>
    Math.max(Math.abs(blur[p * 3] - blur[q * 3]), Math.abs(blur[p * 3 + 1] - blur[q * 3 + 1]), Math.abs(blur[p * 3 + 2] - blur[q * 3 + 2]));
  const diffTo = (p: number, c: RGB) => Math.max(Math.abs(blur[p * 3] - c[0]), Math.abs(blur[p * 3 + 1] - c[1]), Math.abs(blur[p * 3 + 2] - c[2]));

  // 1. Baggrundsfarve = den mest almindelige farve i kanten
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const bins = new Map<number, { c: number; s: RGB }>();
  for (const p of border) {
    const key = ((blur[p * 3] >> 4) << 8) | ((blur[p * 3 + 1] >> 4) << 4) | (blur[p * 3 + 2] >> 4);
    const e = bins.get(key) ?? { c: 0, s: [0, 0, 0] };
    e.c++;
    e.s[0] += blur[p * 3];
    e.s[1] += blur[p * 3 + 1];
    e.s[2] += blur[p * 3 + 2];
    bins.set(key, e);
  }
  const top = [...bins.values()].sort((a, b) => b.c - a.c)[0];
  const bg: RGB = [top.s[0] / top.c, top.s[1] / top.c, top.s[2] / top.c];
  // 2. Mur ved tydelige kanter, lukket med 2 px
  const edge = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (diff(p - 1, p + 1) + diff(p - w, p + w) > 12) edge[p] = 1;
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

  // Startpunkter: kanten deles i stykker mellem murene (hvor et armatur går
  // ud over billedkanten, krydser dets omrids kanten). Kun stykker, der for
  // en god del har baggrundens farve, er baggrund – så et hvidt armatur, der
  // er skåret af ved kanten, ikke bliver taget for baggrund.
  const loop: number[] = [];
  for (let x = 0; x < w; x++) loop.push(x);
  for (let y = 1; y < h; y++) loop.push(y * w + w - 1);
  for (let x = w - 2; x >= 0; x--) loop.push((h - 1) * w + x);
  for (let y = h - 2; y >= 1; y--) loop.push(y * w);
  const segPx: number[] = [];
  let bgLike = 0;
  const start = loop.findIndex((p) => wall[p]);
  const order = start < 0 ? loop : [...loop.slice(start), ...loop.slice(0, start)];
  let seg: number[] = [];
  const flush = () => {
    if (seg.length) {
      const close = seg.filter((p) => diffTo(p, bg) <= 8).length;
      if (close >= seg.length * 0.3) segPx.push(...seg);
      bgLike += close;
    }
    seg = [];
  };
  for (const p of order) {
    if (wall[p]) flush();
    else seg.push(p);
  }
  flush();
  // Hvor meget varierer baggrunden langs kanten (gradient, skygge)? Det
  // bestemmer, hvor langt fra baggrundsfarven fyldet må gå: stramt ved en
  // ensfarvet bund, så et lyst armatur på grå bund ikke bliver spist.
  const spread = segPx.map((p) => diffTo(p, bg)).sort((a, b) => a - b)[Math.floor(segPx.length * 0.95)] ?? 0;
  const FAR = Math.min(60, Math.max(22, spread + 14));
  const seeds = segPx.filter((p) => diffTo(p, bg) <= FAR);
  // Har under en tredjedel af kanten baggrundens farve, er baggrunden for
  // urolig til at fjerne sikkert (fx et miljøfoto). Så røres billedet ikke.
  if (bgLike < loop.length * 0.33 || !seeds.length) return { img: image, ok: false };

  // 3. Fyld i små skridt fra startpunkterne
  const bgMask = new Uint8Array(n);
  const stack: number[] = [];
  for (const p of seeds) {
    if (!wall[p] && !bgMask[p]) {
      bgMask[p] = 1;
      stack.push(p);
    }
  }
  const STEP = 5;
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
    for (const q of nb) {
      if (q < 0 || q >= n || bgMask[q] || wall[q]) continue;
      if (diff(p, q) <= STEP && diffTo(q, bg) <= FAR) {
        bgMask[q] = 1;
        stack.push(q);
      }
    }
  }
  if (!seeds.some((p) => bgMask[p])) return { img: image, ok: false };

  // 3b. Små lommer af baggrund, som muren lukkede af (fx mellem køleribber):
  // et lille område i præcis baggrundens farve, der ligger op ad det fyldte.
  {
    const seen = new Uint8Array(n);
    const maxPocket = Math.max(30, Math.round(n * 0.003));
    for (let s0 = 0; s0 < n; s0++) {
      if (bgMask[s0] || seen[s0] || diffTo(s0, bg) > 8) continue;
      const comp: number[] = [s0];
      seen[s0] = 1;
      let touches = false;
      let big = false;
      for (let k = 0; k < comp.length; k++) {
        const p = comp[k];
        const x = p % w;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
        for (const q of nb) {
          if (q < 0 || q >= n) continue;
          if (bgMask[q]) touches = true;
          else if (!seen[q] && diffTo(q, bg) <= 8) {
            seen[q] = 1;
            comp.push(q);
          }
        }
        if (comp.length > maxPocket) {
          big = true;
          break;
        }
      }
      if (big) {
        // Resten af det store område markeres, så det ikke gennemløbes igen.
        for (let k = 0; k < comp.length; k++) {
          const p = comp[k];
          const x = p % w;
          for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
            if (q >= 0 && q < n && !seen[q] && !bgMask[q] && diffTo(q, bg) <= 8) {
              seen[q] = 1;
              comp.push(q);
            }
          }
        }
        continue;
      }
      if (!touches) {
        // Ligger lommen højst 3 px fra det fyldte område (på den anden side af muren)?
        touches = comp.some((p) => {
          const x = p % w;
          const y = (p - x) / w;
          for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && xx < w && yy >= 0 && yy < h && bgMask[yy * w + xx]) return true;
          }
          return false;
        });
      }
      if (touches) for (const p of comp) bgMask[p] = 1;
    }
  }

  // 4. Afstand (op til 6 px) fra det fyldte område, og blød kant langs armaturet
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
  const rawDiffTo = (q: number, c: RGB) =>
    Math.max(Math.abs(src[q * 4] - c[0]), Math.abs(src[q * 4 + 1] - c[1]), Math.abs(src[q * 4 + 2] - c[2]));
  const nearest = (p: number, ok: (q: number) => boolean): number => {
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
        const dd = dx * dx + dy * dy;
        if (dd < bestD && ok(q)) {
          bestD = dd;
          best = q;
        }
      }
    }
    return best;
  };
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (near[p] === 0) {
      d[i + 3] = 0;
      continue;
    }
    if (near[p] > BAND) continue;
    const b = nearest(p, (q) => near[q] === 0);
    // Armaturets farve tæt ved: en pixel, der tydeligt afviger fra baggrunden.
    // Den er målt på den rå farve (ikke den udglattede), så en baggrundspixel lige ved
    // en mørk kant ikke tages for armatur.
    const f = nearest(p, (q) => (near[q] === 255 && !wall[q]) || rawDiffTo(q, bg) > 60);
    if (b < 0) continue;
    const B: RGB = [blur[b * 3], blur[b * 3 + 1], blur[b * 3 + 2]];
    const cb = [blur[p * 3] - B[0], blur[p * 3 + 1] - B[1], blur[p * 3 + 2] - B[2]];
    if (f < 0) {
      if (Math.max(...cb.map(Math.abs)) <= 10) d[i + 3] = 0;
      continue;
    }
    const F = [src[f * 4], src[f * 4 + 1], src[f * 4 + 2]];
    const fb = [F[0] - B[0], F[1] - B[1], F[2] - B[2]];
    const fbLen2 = fb[0] * fb[0] + fb[1] * fb[1] + fb[2] * fb[2];
    if (fbLen2 < 30 * 30) {
      // Armaturet har næsten baggrundens farve (fx hvidt på hvidt): vær forsigtig.
      if (Math.max(...cb.map(Math.abs)) <= 8 && near[p] <= 2) d[i + 3] = 0;
      continue;
    }
    const alpha = Math.max(0, Math.min(1, (cb[0] * fb[0] + cb[1] * fb[1] + cb[2] * fb[2]) / fbLen2));
    d[i + 3] = Math.round(src[i + 3] * (alpha < 0.08 ? 0 : alpha));
    if (alpha < 1) {
      d[i] = F[0];
      d[i + 1] = F[1];
      d[i + 2] = F[2];
    }
  }
  ctx.putImageData(id, 0, 0);
  return done(true);
}

/**
 * Ensfarvede kanter rundt om billedet, som har en anden farve end baggrunden
 * indenfor, fx hvid luft omkring et skærmbillede af et billede på grå bund.
 * Mindst halvdelen af linjen lige indenfor skal have den anden farve.
 * Måles for hver side for sig, højst 8 % af billedets mål.
 */
function frameInsets(img: HTMLImageElement): { t: number; b: number; l: number; r: number } {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const none = { t: 0, b: 0, l: 0, r: 0 };
  if (w < 40 || h < 40) return none;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  // Middelfarve og andel tæt på den for en række (vandret) eller kolonne (lodret)
  const line = (horiz: boolean, k: number) => {
    const len = horiz ? w : h;
    const idx = (t: number) => (horiz ? k * w + t : t * w + k) * 4;
    // Medianfarven (den farve, der fylder mest), ikke gennemsnittet
    const ch: number[][] = [[], [], []];
    for (let t = 0; t < len; t += 2) {
      const i = idx(t);
      ch[0].push(d[i]);
      ch[1].push(d[i + 1]);
      ch[2].push(d[i + 2]);
    }
    const cnt = ch[0].length;
    const m = ch.map((v) => v.sort((x, y) => x - y)[cnt >> 1]);
    let near = 0;
    for (let t = 0; t < len; t += 2) {
      const i = idx(t);
      if (Math.abs(d[i] - m[0]) + Math.abs(d[i + 1] - m[1]) + Math.abs(d[i + 2] - m[2]) < 24) near++;
    }
    return { m, even: near / cnt };
  };
  const side = (horiz: boolean, from: (k: number) => number, max: number) => {
    const outer = line(horiz, from(0));
    if (outer.even < 0.97) return 0;
    for (let k = 1; k <= max; k++) {
      const l = line(horiz, from(k));
      const dist = Math.abs(l.m[0] - outer.m[0]) + Math.abs(l.m[1] - outer.m[1]) + Math.abs(l.m[2] - outer.m[2]);
      if (dist <= 30 && l.even >= 0.97) continue; // stadig kanten
      // Kanten slutter: kun en "ramme", hvis det indenfor er en anden, ensfarvet bund.
      const inner = line(horiz, from(Math.min(max + 2, k + 2)));
      const dIn = Math.abs(inner.m[0] - outer.m[0]) + Math.abs(inner.m[1] - outer.m[1]) + Math.abs(inner.m[2] - outer.m[2]);
      return dist > 30 && l.even >= 0.5 && dIn > 30 ? k : 0;
    }
    return 0;
  };
  const mh = Math.round(h * 0.08);
  const mw = Math.round(w * 0.08);
  return {
    t: side(true, (k) => k, mh),
    b: side(true, (k) => h - 1 - k, mh),
    l: side(false, (k) => k, mw),
    r: side(false, (k) => w - 1 - k, mw),
  };
}

/** Som removeBackground, men returnerer blot billedet (uændret, hvis baggrunden ikke kunne fjernes). */
export async function removeWhiteBackground(image: DsImage): Promise<DsImage> {
  return (await removeBackground(image)).img;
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

/** Billedets egen opløsning i pixels (før generatoren evt. forstørrede det). */
export function nativeWidth(image: DsImage): number {
  return Math.round(image.w / (image.upscale ?? 1));
}

/**
 * Gør et lille eller stærkt komprimeret produktbillede klar til tryk:
 *   1. Fjerner JPEG-støj (de små firkanter) med en kantbevarende udglatning,
 *      så flader bliver rene, men kanter forbliver skarpe.
 *   2. Forstørrer blødt i trin på højst 2×.
 *   3. Opskarper KUN tydelige kanter – svag støj forstærkes ikke.
 * Det tilføjer ikke nye detaljer, men fjerner det grynede og pixelerede.
 */
export async function enhanceForPrint(image: DsImage, targetW = 1400): Promise<DsImage> {
  if (image.upscale || image.w >= 1100) return image;
  const img = await loadImage(image.src);
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  const factor = Math.min(3, targetW / w0);
  if (factor < 1.15) return image;

  // 1. Kantbevarende udglatning (bilateralt filter, 5×5) i den oprindelige størrelse
  const base = document.createElement("canvas");
  base.width = w0;
  base.height = h0;
  const bctx = base.getContext("2d", { willReadFrequently: true })!;
  bctx.drawImage(img, 0, 0);
  const bd = bctx.getImageData(0, 0, w0, h0);
  const s0 = new Uint8ClampedArray(bd.data);
  const out0 = bd.data;
  const sc2 = 2 * 14 * 14; // farvetolerance
  const ss2 = 2 * 1.4 * 1.4; // afstand
  for (let y = 0; y < h0; y++) {
    for (let x = 0; x < w0; x++) {
      const i = (y * w0 + x) * 4;
      let wr = 0, r = 0, g = 0, b = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h0) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w0) continue;
          const j = (yy * w0 + xx) * 4;
          const dc = (s0[j] - s0[i]) ** 2 + (s0[j + 1] - s0[i + 1]) ** 2 + (s0[j + 2] - s0[i + 2]) ** 2;
          // Gennemsigtige pixels (fjernet baggrund) må ikke farve kanten.
          const wt = Math.exp(-(dx * dx + dy * dy) / ss2 - dc / 3 / sc2) * (s0[j + 3] / 255 + 1e-4);
          wr += wt;
          r += wt * s0[j];
          g += wt * s0[j + 1];
          b += wt * s0[j + 2];
        }
      }
      out0[i] = r / wr;
      out0[i + 1] = g / wr;
      out0[i + 2] = b / wr;
    }
  }
  bctx.putImageData(bd, 0, 0);

  // 2. Blød forstørrelse i trin
  const W = Math.round(w0 * factor);
  let cur: HTMLCanvasElement = base;
  while (cur.width < W) {
    const nw = Math.min(W, cur.width * 2);
    const nh = Math.round((nw / w0) * h0);
    const c = document.createElement("canvas");
    c.width = nw;
    c.height = nh;
    const x = c.getContext("2d")!;
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = "high";
    x.drawImage(cur, 0, 0, nw, nh);
    cur = c;
  }

  // 3. Opskarpning af tydelige kanter (unsharp mask med tærskel)
  const cw = cur.width;
  const ch = cur.height;
  const ctx = cur.getContext("2d", { willReadFrequently: true })!;
  const id = ctx.getImageData(0, 0, cw, ch);
  const d = id.data;
  const src = new Uint8ClampedArray(d);
  for (let y = 2; y < ch - 2; y++) {
    for (let x = 2; x < cw - 2; x++) {
      const i = (y * cw + x) * 4;
      // Kun helt uigennemsigtige pixels, og kun med uigennemsigtige naboer –
      // ellers giver den fjernede baggrund en lys kant om armaturet.
      if (src[i + 3] < 255) continue;
      let opaque = true;
      const sum = [0, 0, 0];
      for (let dy = -2; dy <= 2 && opaque; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = i + (dy * cw + dx) * 4;
          if (src[j + 3] < 255) {
            opaque = false;
            break;
          }
          sum[0] += src[j];
          sum[1] += src[j + 1];
          sum[2] += src[j + 2];
        }
      }
      if (!opaque) continue;
      for (let k = 0; k < 3; k++) {
        const detail = src[i + k] - sum[k] / 25;
        if (Math.abs(detail) > 6) d[i + k] = src[i + k] + 0.45 * detail;
      }
    }
  }
  ctx.putImageData(id, 0, 0);
  const alpha = /^data:image\/png/i.test(image.src) && hasAlpha(ctx, cw, ch);
  return {
    ...image,
    src: alpha ? cur.toDataURL("image/png") : cur.toDataURL("image/jpeg", 0.93),
    w: cw,
    h: ch,
    upscale: factor,
  };
}

/**
 * Hele behandlingen af et produktbillede, når det sættes ind (upload, Ctrl+V,
 * træk-og-slip, "Klip fra PDF" eller automatisk fra leverandørens PDF):
 * klargøring → baggrundsfjernelse i billedets egen opløsning (hvor kanterne er
 * skarpest) → rensning og forstørrelse af det udklippede armatur.
 * Originalen (med baggrund) gemmes også renset, så "Gendan baggrund" virker.
 */
export async function prepareProduct(src: string): Promise<{ img: DsImage; bgRemoved: boolean }> {
  const pre = await prepareImage(src, "product", { png: true });
  return cutOut({ ...pre, native: pre.src });
}

/** Fjern baggrunden på et produktbillede (fra dets oprindelige opløsning) og gør det klar til tryk. */
export async function cutOut(image: DsImage): Promise<{ img: DsImage; bgRemoved: boolean }> {
  const native: DsImage = image.native
    ? await (async () => {
        const im = await loadImage(image.native!);
        return { ...image, src: image.native!, orig: undefined, upscale: undefined, bgRemoved: false, w: im.naturalWidth, h: im.naturalHeight };
      })()
    : image;
  const r = await removeBackground(native);
  const withBg = await enhanceForPrint({ ...native, orig: undefined, bgRemoved: false });
  if (!r.ok) return { img: { ...withBg, native: native.src }, bgRemoved: false };
  const cut = await enhanceForPrint({ ...r.img, orig: undefined });
  return { img: { ...cut, orig: withBg.src, native: native.src, bgRemoved: true }, bgRemoved: true };
}

export async function restoreBackground(image: DsImage): Promise<DsImage> {
  if (!image.orig) return image;
  const im = await loadImage(image.orig);
  // Billedet med baggrund er ikke beskåret, så målene skal følge med.
  const up = image.upscale && image.native ? im.naturalWidth / (await loadImage(image.native)).naturalWidth : image.upscale;
  return { ...image, src: image.orig, orig: undefined, bgRemoved: false, w: im.naturalWidth, h: im.naturalHeight, upscale: up };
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
