// =============================================================================
// datasheet/autoImages
// -----------------------------------------------------------------------------
// Finder automatisk billederne i leverandørens PDF:
//
//   1. pdf.js fortæller præcis, hvor hvert indlejret billede (foto) står på
//      siden – og giver os selve billedet, ofte med gennemsigtig baggrund.
//   2. Tegninger og lysfordelingskurver er tit vektorgrafik og ikke billeder.
//      Dem finder vi ved at dele den renderede side op i sammenhængende
//      "blæk-områder".
//   3. Alle kandidater får en nummereret ramme, og AI afgør, hvad hvert
//      nummer er (produkt, miljø, kurve, tegning, logo, tekst …).
//   4. Vi klipper de rigtige områder ud i høj opløsning; produktbilleder får
//      fjernet baggrunden og beskæres til selve armaturet.
// =============================================================================

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { getAccessToken } from "../supabase";
import { getExtractEndpoint } from "../visualizationConfig";
import { prepareImage, prepareProduct } from "./images";
import { renderPage, renderRegion, type PDFDocumentProxy } from "./pdfjs";
import type { DsImage, ImageSlot } from "./types";

type Box = { x: number; y: number; w: number; h: number }; // brøkdele af siden (0-1)

interface Mark {
  id: number;
  page: number;
  box: Box;
  kind: "raster" | "region";
  objId?: string;
  /** Billedet er beskåret i PDF'en (clip) – brug det synlige udsnit. */
  clipped?: boolean;
  /** Hele billedets placering før beskæring (kun når det ikke er roteret). */
  full?: Box;
}

export type ImgLabel = "product" | "ambience" | "curve" | "drawing" | "logo" | "icon" | "text" | "table" | "other";

const MAX_PAGES = 4;
const SMALL_W = 1000; // til AI og segmentering
const BIG_W = 3000; // til udklip (≈ 360 dpi på A4 – skarpe tegninger)

type PDFPageProxy = Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;

// ---------------------------------------------------------------------------
// 1. Indlejrede billeder via pdf.js' operatorliste
// ---------------------------------------------------------------------------

type Matrix = [number, number, number, number, number, number];
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

type Px = [number, number, number, number]; // x0, y0, x1, y1 i viewport-pixels

async function rasterBoxes(page: PDFPageProxy): Promise<{ box: Box; objId?: string; clipped: boolean; full?: Box }[]> {
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  const pageRect: Px = [0, 0, vp.width, vp.height];
  // Grafiktilstand: transformation + beskæring (clip). Billeder i PDF'er er
  // ofte større end det synlige udsnit (fx "object-fit: cover"), så clip skal med.
  let ctm: Matrix = vp.transform as Matrix;
  let clip: Px = pageRect;
  let lastPath: Px | null = null;
  const stack: { ctm: Matrix; clip: Px }[] = [];
  const out: { box: Box; objId?: string; clipped: boolean; full?: Box }[] = [];
  const rectOf = (m: Matrix, x0: number, y0: number, x1: number, y1: number): Px => {
    const pts = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const inter = (a: Px, b: Px): Px => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  const pxArea = (r: Px) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  const toBox = (r: Px): Box => ({
    x: r[0] / vp.width,
    y: r[1] / vp.height,
    w: Math.max(0, r[2] - r[0]) / vp.width,
    h: Math.max(0, r[3] - r[1]) / vp.height,
  });
  const paint = (objId?: string) => {
    const whole = rectOf(ctm, 0, 0, 1, 1);
    const full = inter(whole, pageRect);
    const vis = inter(full, clip);
    if (pxArea(vis) <= 0) return;
    const upright = Math.abs(ctm[1]) < 1e-6 && Math.abs(ctm[2]) < 1e-6 && ctm[0] > 0 && ctm[3] < 0;
    out.push({ box: toBox(vis), objId, clipped: pxArea(vis) < 0.9 * pxArea(full), full: upright ? toBox(whole) : undefined });
  };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push({ ctm, clip });
    else if (fn === OPS.restore) ({ ctm, clip } = stack.pop() ?? { ctm, clip });
    else if (fn === OPS.transform) ctm = mul(ctm, args as Matrix);
    else if (fn === OPS.constructPath) {
      const mm = args?.[2] as number[] | undefined;
      lastPath = mm && mm.length === 4 && mm.every(Number.isFinite) ? rectOf(ctm, mm[0], mm[1], mm[2], mm[3]) : null;
    } else if (fn === OPS.clip || fn === OPS.eoClip) {
      if (lastPath) clip = inter(clip, lastPath);
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push({ ctm, clip });
      const m = args?.[0] as Matrix | null;
      if (Array.isArray(m) && m.length === 6) ctm = mul(ctm, m);
      const bb = args?.[1] as number[] | null;
      if (Array.isArray(bb) && bb.length === 4) clip = inter(clip, rectOf(ctm, bb[0], bb[1], bb[2], bb[3]));
    } else if (fn === OPS.paintFormXObjectEnd) ({ ctm, clip } = stack.pop() ?? { ctm, clip });
    else if (fn === OPS.paintImageXObject) paint(String(args[0]));
    else if (fn === OPS.paintInlineImageXObject) paint();
  }
  return out;
}

/** Hent det rå billede (med evt. gennemsigtighed) fra pdf.js – evt. kun det synlige udsnit. */
async function rawImage(page: PDFPageProxy, objId: string, part?: { vis: Box; full: Box }): Promise<string | null> {
  const store = objId.startsWith("g_") ? page.commonObjs : page.objs;
  const img = await new Promise<unknown>((resolve) => {
    const t = window.setTimeout(() => resolve(null), 4000);
    try {
      store.get(objId, (v: unknown) => {
        window.clearTimeout(t);
        resolve(v);
      });
    } catch {
      window.clearTimeout(t);
      resolve(null);
    }
  });
  const o = img as { width?: number; height?: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray; kind?: number } | null;
  if (!o?.width || !o?.height) return null;
  let c = document.createElement("canvas");
  c.width = o.width;
  c.height = o.height;
  const ctx = c.getContext("2d")!;
  if (o.bitmap) ctx.drawImage(o.bitmap, 0, 0);
  else if (o.data && (o.kind === 2 || o.kind === 3)) {
    const id = ctx.createImageData(o.width, o.height);
    if (o.kind === 3) id.data.set(o.data.subarray(0, id.data.length));
    else {
      for (let s = 0, d = 0; d < id.data.length; s += 3, d += 4) {
        id.data[d] = o.data[s];
        id.data[d + 1] = o.data[s + 1];
        id.data[d + 2] = o.data[s + 2];
        id.data[d + 3] = 255;
      }
    }
    ctx.putImageData(id, 0, 0);
  } else return null;
  if (part && part.full.w > 0 && part.full.h > 0) {
    // Kun den synlige del (fx et foto vist med "object-fit: cover")
    const fx = (part.vis.x - part.full.x) / part.full.w;
    const fy = (part.vis.y - part.full.y) / part.full.h;
    const sx = Math.max(0, Math.round(fx * o.width));
    const sy = Math.max(0, Math.round(fy * o.height));
    const sw = Math.min(o.width - sx, Math.round((part.vis.w / part.full.w) * o.width));
    const sh = Math.min(o.height - sy, Math.round((part.vis.h / part.full.h) * o.height));
    if (sw < 8 || sh < 8) return null;
    const cc = document.createElement("canvas");
    cc.width = sw;
    cc.height = sh;
    cc.getContext("2d")!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
    c = cc;
  }
  return c.toDataURL("image/png");
}

// ---------------------------------------------------------------------------
// 2. Grafik-områder ved segmentering af den renderede side
// ---------------------------------------------------------------------------

function segment(canvas: HTMLCanvasElement): { boxes: Box[]; tiny: Box[] } {
  const f = 4; // celle = 4×4 px
  const W = canvas.width;
  const H = canvas.height;
  const gw = Math.ceil(W / f);
  const gh = Math.ceil(H / f);
  const d = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  const ink = new Uint8Array(gw * gh);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (255 - Math.min(d[i], d[i + 1], d[i + 2]) > 30) ink[Math.floor(y / f) * gw + Math.floor(x / f)] = 1;
    }
  }
  // Udvid (dilate), så streger og tal i samme tegning hænger sammen
  const r = 2;
  const dil = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (!ink[y * gw + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= gh) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < gw) dil[yy * gw + xx] = 1;
        }
      }
    }
  }
  const seen = new Uint8Array(gw * gh);
  const boxes: Box[] = [];
  const tiny: Box[] = [];
  for (let start = 0; start < gw * gh; start++) {
    if (!dil[start] || seen[start]) continue;
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % gw;
      const y = (p - x) / gw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? p - 1 : -1, x < gw - 1 ? p + 1 : -1, y > 0 ? p - gw : -1, y < gh - 1 ? p + gw : -1];
      for (const q of nb) if (q >= 0 && dil[q] && !seen[q]) {
        seen[q] = 1;
        stack.push(q);
      }
    }
    // Træk udvidelsen fra igen
    x0 = Math.min(x1, x0 + r);
    y0 = Math.min(y1, y0 + r);
    x1 = Math.max(x0, x1 - r);
    y1 = Math.max(y0, y1 - r);
    const b = { x: x0 / gw, y: y0 / gh, w: (x1 - x0 + 1) / gw, h: (y1 - y0 + 1) / gh };
    if (b.w > 0.92 && b.h > 0.92) continue;
    if (b.w * b.h < 0.004 || b.w < 0.03 || b.h < 0.02) tiny.push(b);
    else boxes.push(b);
  }
  return { boxes, tiny };
}

const area = (b: Box) => b.w * b.h;
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function gap(a: Box, b: Box): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.max(dx, dy);
}

// ---------------------------------------------------------------------------
// 3. Markér kandidater og lad AI klassificere dem
// ---------------------------------------------------------------------------

const COLORS = ["#E6194B", "#3CB44B", "#4363D8", "#F58231", "#911EB4", "#008080", "#9A6324", "#800000"];

function drawMarks(src: HTMLCanvasElement, marks: Mark[]): string {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(src, 0, 0);
  marks.forEach((m, i) => {
    const col = COLORS[i % COLORS.length];
    const x = m.box.x * c.width;
    const y = m.box.y * c.height;
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, m.box.w * c.width, m.box.h * c.height);
    const label = String(m.id);
    ctx.font = "bold 22px sans-serif";
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = col;
    ctx.fillRect(x, Math.max(0, y - 2), tw, 28);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, x + 5, Math.max(0, y - 2) + 21);
  });
  return c.toDataURL("image/jpeg", 0.72);
}

async function classify(pages: { page: number; image: string }[], marks: Mark[]): Promise<Map<number, ImgLabel>> {
  const endpoint = getExtractEndpoint();
  if (!endpoint) throw new Error("AI-serveren er ikke konfigureret.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = await getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "images", pages, marks: marks.map((m) => ({ id: m.id, page: m.page })) }),
    });
  } catch {
    throw new Error("Kunne ikke nå AI-serveren.");
  }
  const data = (await res.json().catch(() => ({}))) as { labels?: { id: number; label: ImgLabel }[]; error?: string };
  if (!res.ok) throw new Error(data?.error || `Serveren svarede ${res.status}.`);
  if (!data.labels) throw new Error("AI-serveren kører en ældre version uden billedgenkendelse.");
  return new Map(data.labels.map((l) => [l.id, l.label]));
}

// ---------------------------------------------------------------------------
// 4. Udklip
// ---------------------------------------------------------------------------

function cropCanvas(src: HTMLCanvasElement, b: Box, pad: number): string {
  const x0 = Math.max(0, Math.floor((b.x - pad) * src.width));
  const y0 = Math.max(0, Math.floor((b.y - pad) * src.height));
  const x1 = Math.min(src.width, Math.ceil((b.x + b.w + pad) * src.width));
  const y1 = Math.min(src.height, Math.ceil((b.y + b.h + pad) * src.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, x1 - x0);
  c.height = Math.max(1, y1 - y0);
  c.getContext("2d")!.drawImage(src, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}

export interface AutoImagesResult {
  images: Partial<Record<ImageSlot, DsImage>>;
  found: string[];
  missing: string[];
}

export async function autoExtractImages(pdf: PDFDocumentProxy, onProgress?: (t: string) => void): Promise<AutoImagesResult> {
  const nPages = Math.min(pdf.numPages, MAX_PAGES);
  const marks: Mark[] = [];
  const pageImages: { page: number; image: string }[] = [];
  const tinyByPage = new Map<number, Box[]>();
  let nextId = 1;

  onProgress?.("Finder billeder og tegninger i PDF'en …");
  for (let p = 1; p <= nPages; p++) {
    const page = await pdf.getPage(p);
    const small = await renderPage(pdf, p, SMALL_W);
    const rasters = (await rasterBoxes(page).catch(() => [])).filter((r) => area(r.box) > 0.002 && area(r.box) < 0.7);
    // Samme billede kan være tegnet flere gange – behold ét pr. position
    const uniq: typeof rasters = [];
    for (const r of rasters) if (!uniq.some((u) => overlap(u.box, r.box) > 0.8 * Math.min(area(u.box), area(r.box)))) uniq.push(r);
    const seg = segment(small);
    tinyByPage.set(p, seg.tiny);
    const regions = seg.boxes.filter((b) => {
      const covered = uniq.reduce((s, r) => s + overlap(b, r.box), 0);
      return covered < 0.6 * area(b);
    });
    const pageMarks: Mark[] = [
      ...uniq.map((r) => ({ id: 0, page: p, box: r.box, kind: "raster" as const, objId: r.objId, clipped: r.clipped, full: r.full })),
      ...regions.map((b) => ({ id: 0, page: p, box: b, kind: "region" as const })),
    ]
      .sort((a, b) => area(b.box) - area(a.box))
      .slice(0, 28);
    pageMarks.forEach((m) => (m.id = nextId++));
    marks.push(...pageMarks);
    if (pageMarks.length) pageImages.push({ page: p, image: drawMarks(small, pageMarks) });
  }
  if (!marks.length) return { images: {}, found: [], missing: ["Ingen billeder fundet i PDF'en"] };

  onProgress?.("AI genkender produktbillede, kurver og tegninger …");
  let labels: Map<number, ImgLabel>;
  try {
    labels = await classify(pageImages, marks);
  } catch (e) {
    // Uden AI: brug det største foto på side 1 som produktbillede – men ikke
    // baggrundsflader eller helsides fotos (over ca. en tredjedel af siden).
    const first = marks
      .filter((m) => m.kind === "raster" && m.page === 1 && area(m.box) < 0.35 && m.box.w / m.box.h < 4 && m.box.h / m.box.w < 4)
      .sort((a, b) => area(b.box) - area(a.box))[0];
    labels = new Map(first ? [[first.id, "product" as ImgLabel]] : []);
    if (!first) throw e;
  }

  const byLabel = (l: ImgLabel) => marks.filter((m) => labels.get(m.id) === l).sort((a, b) => area(b.box) - area(a.box));

  // Kurver og tegninger kan være splittet i flere stykker – saml dem pr. side.
  const merged = (l: ImgLabel): Mark[] => {
    const list = byLabel(l).map((m) => ({ ...m }));
    let changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (list[i].page === list[j].page && gap(list[i].box, list[j].box) < 0.035) {
            list[i] = { ...list[i], kind: "region", objId: undefined, box: union(list[i].box, list[j].box) };
            list.splice(j, 1);
            changed = true;
            break outer;
          }
        }
      }
    }
    // Tag små løse stykker med (målpile, tal som "65"), der står tæt på,
    // men ikke inde i andre markerede områder.
    for (const m of list) {
      const others = marks.filter((o) => o.page === m.page && labels.get(o.id) !== l);
      const pieces = (tinyByPage.get(m.page) ?? []).filter((t) => !others.some((o) => overlap(o.box, t) > 0));
      let grew = true;
      while (grew) {
        grew = false;
        for (let k = pieces.length - 1; k >= 0; k--) {
          if (gap(m.box, pieces[k]) < 0.03) {
            m.box = union(m.box, pieces[k]);
            pieces.splice(k, 1);
            grew = true;
          }
        }
      }
    }
    return list.sort((a, b) => area(b.box) - area(a.box));
  };

  const bigCache = new Map<number, HTMLCanvasElement>();
  const big = async (p: number) => {
    if (!bigCache.has(p)) bigCache.set(p, await renderPage(pdf, p, BIG_W));
    return bigCache.get(p)!;
  };

  const take = async (m: Mark, kind: "product" | "photo" | "lineart"): Promise<DsImage | null> => {
    try {
      let src: string | null = null;
      if (m.kind === "raster" && m.objId && (!m.clipped || m.full)) {
        src = await rawImage(await pdf.getPage(m.page), m.objId, m.clipped && m.full ? { vis: m.box, full: m.full } : undefined);
      }
      // Produktbilleder uden eget rasterbillede gengives i høj opløsning for sig.
      if (!src && kind === "product") src = (await renderRegion(pdf, m.page, m.box, 2000)).toDataURL("image/png");
      if (!src) src = cropCanvas(await big(m.page), m.box, kind === "lineart" ? 0.006 : 0);
      if (kind === "product") return (await prepareProduct(src)).img;
      return await prepareImage(src, kind);
    } catch {
      return null;
    }
  };

  onProgress?.("Klipper billederne ud og fjerner baggrunden …");
  const images: Partial<Record<ImageSlot, DsImage>> = {};
  const found: string[] = [];
  const missing: string[] = [];

  // Produktbilleder: det største billede på siden bliver hovedbillede – men
  // findes der et næsten lige så stort billede i højere opløsning, vælges det,
  // så hovedbilledet bliver skarpt.
  const products = byLabel("product").slice(0, 4);
  const got: { m: Mark; img: DsImage }[] = [];
  for (const m of products) {
    const img = await take(m, "product");
    if (img) got.push({ m, img });
  }
  if (got.length > 1) {
    const maxA = area(got[0].m.box);
    let best = 0;
    // Sammenlign billedernes egen opløsning (før generatoren forstørrede dem).
    const px = (img: DsImage) => (img.w * img.h) / (img.upscale ?? 1) ** 2;
    got.forEach((g, i) => {
      if (area(g.m.box) >= 0.5 * maxA && px(g.img) > px(got[best].img)) best = i;
    });
    if (best) got.unshift(...got.splice(best, 1));
  }
  const prodSlots: ImageSlot[] = ["hero", "detail1", "detail2"];
  let pi = 0;
  for (const g of got.slice(0, 3)) images[prodSlots[pi++]] = g.img;
  if (pi) found.push(pi === 1 ? "produktbillede" : `produktbillede + ${pi - 1} detaljebillede${pi > 2 ? "r" : ""}`);
  else missing.push("produktbillede");

  const amb = byLabel("ambience").slice(0, 2);
  for (let i = 0; i < amb.length; i++) {
    const img = await take(amb[i], "photo");
    if (img) images[i === 0 ? "ambience1" : "ambience2"] = img;
  }
  if (images.ambience1) found.push(amb.length > 1 ? "2 miljøbilleder" : "miljøbillede");
  else missing.push("miljøbillede");

  const curves = merged("curve").slice(0, 2);
  for (let i = 0; i < curves.length; i++) {
    const img = await take(curves[i], "lineart");
    if (img) images[i === 0 ? "curve1" : "curve2"] = img;
  }
  if (images.curve1) found.push("lysfordelingskurve");
  else missing.push("lysfordelingskurve");

  const drawings = merged("drawing").slice(0, 2);
  for (let i = 0; i < drawings.length; i++) {
    const img = await take(drawings[i], "lineart");
    if (img) images[i === 0 ? "drawing1" : "drawing2"] = img;
  }
  if (images.drawing1) found.push("teknisk tegning");
  else missing.push("teknisk tegning");

  return { images, found, missing };
}
