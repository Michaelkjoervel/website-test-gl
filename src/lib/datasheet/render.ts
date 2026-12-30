// =============================================================================
// datasheet/render
// -----------------------------------------------------------------------------
// Tegner et 2-siders green light-datablad (A4) med jsPDF. Alt layout er fast
// og regelstyret, så alle datablade bliver ens – brugeren udfylder kun indhold.
//
// Layoutet tilpasser sig selv:
//   • titlen skaleres ned, hvis produktnavnet er langt
//   • punktopstillingen skaleres ned, hvis der er mange punkter
//   • miljøbilledet på side 2 bliver lavere, hvis der er mange tekniske data
// Kan indholdet stadig ikke være der, returneres en advarsel, som vises i UI'et.
// =============================================================================

import jsPDF from "jspdf";
import { DS_BRAND } from "./brand";
import type { Datasheet, DsImage, DsIcons } from "./types";
import { drawIcon, iconList } from "./icons";
import { enhanceForPrint, nativeWidth, trimImage } from "./images";

const C = DS_BRAND.colors;
export const PAGE_W = 210;
export const PAGE_H = 297;
const M = 12; // sidemargen
const FOOTER_Y = 283;
const CONTENT_BOTTOM = 274; // under dette ligger rev.-linje og sidefod
export const PT = 0.3528; // 1 pt i mm

// ---------------------------------------------------------------------------
// Assets (skrifttyper, logo, baggrund) – hentes én gang og caches
// ---------------------------------------------------------------------------

export interface Assets {
  regular: string;
  semibold: string;
  bold: string;
  logo: string;
  /** Vandret logo med mørk tekst til hvid baggrund (det korte datablad). */
  logoDark: string;
  gradient: string;
  band: string;
}

let assetsPromise: Promise<Assets> | null = null;

function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

function bufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

async function fetchBase64(path: string): Promise<string> {
  const res = await fetch(assetUrl(path));
  if (!res.ok) throw new Error(`Kunne ikke hente ${path} (${res.status}).`);
  return bufferToBase64(await res.arrayBuffer());
}

function makeGradient(stops: [number, string][], height = 900): string {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, height);
  for (const [o, c] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, height);
  return canvas.toDataURL("image/jpeg", 0.92);
}

export function loadAssets(): Promise<Assets> {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      const [regular, semibold, bold, logo, logoDark] = await Promise.all([
        fetchBase64("fonts/OpenSans-Regular.ttf"),
        fetchBase64("fonts/OpenSans-SemiBold.ttf"),
        fetchBase64("fonts/OpenSans-Bold.ttf"),
        fetchBase64("datablad/logo-hvid.png"),
        fetchBase64("datablad/logo-vandret.jpg"),
      ]);
      return {
        regular,
        semibold,
        bold,
        logo: `data:image/png;base64,${logo}`,
        logoDark: `data:image/jpeg;base64,${logoDark}`,
        gradient: makeGradient([
          [0, "#9FC34A"],
          [0.3, "#B3D06C"],
          [0.68, "#E2EDCB"],
          [1, "#FFFFFF"],
        ]),
        band: makeGradient(
          [
            [0, "#9FC34A"],
            [1, "#B9D47A"],
          ],
          200,
        ),
      };
    })().catch((e) => {
      assetsPromise = null;
      throw e;
    });
  }
  return assetsPromise;
}

// ---------------------------------------------------------------------------
// Hjælpere
// ---------------------------------------------------------------------------

export type Weight = "regular" | "semibold" | "bold";

export function font(doc: jsPDF, weight: Weight, size: number, color: string = C.ink) {
  doc.setFont(weight === "regular" ? "OpenSans" : weight === "semibold" ? "OpenSansSemi" : "OpenSans", weight === "bold" ? "bold" : "normal");
  doc.setFontSize(size);
  doc.setTextColor(color);
}

export function lineH(size: number, factor = 1.28): number {
  return size * PT * factor;
}

function wrap(doc: jsPDF, text: string, width: number): string[] {
  if (!text.trim()) return [];
  return doc.splitTextToSize(text.trim(), width) as string[];
}

function imgFormat(src: string): string {
  return /^data:image\/png/i.test(src) ? "PNG" : "JPEG";
}

/** Billede klar til tryk: evt. blødt forstørret, med den oprindelige bredde i pixels. */
export type RImg = DsImage & { nativeW?: number };

/** Mindst så mange pixels pr. mm (≈ 120 dpi), før et produktbillede vises mindre for at forblive skarpt. */
export const MIN_PX_PER_MM = 120 / 25.4;
/** Tegninger og kurver tåler lidt mindre (≈ 100 dpi), før de bliver slørede. */
export const MIN_LINE_PX_PER_MM = 100 / 25.4;

/**
 * Tegn billedet så stort som muligt i kassen. Med minPxPerMm vises det aldrig
 * større, end opløsningen tillader. Returnerer, hvor stor en andel af den
 * mulige størrelse der blev brugt (1 = fuld størrelse).
 */
export function drawContain(
  doc: jsPDF,
  img: RImg,
  x: number,
  y: number,
  w: number,
  h: number,
  valign: "middle" | "top" = "middle",
  minPxPerMm?: number,
): number {
  if (!img.w || !img.h || w <= 0 || h <= 0) return 1;
  const fit = Math.min(w / img.w, h / img.h);
  let r = fit;
  if (minPxPerMm) r = Math.min(r, (img.nativeW ?? img.w) / minPxPerMm / img.w);
  const dw = img.w * r;
  const dh = img.h * r;
  const dy = valign === "top" ? y : y + (h - dh) / 2;
  doc.addImage(img.src, imgFormat(img.src), x + (w - dw) / 2, dy, dw, dh, undefined, "FAST");
  return r / fit;
}

function drawCover(doc: jsPDF, img: DsImage, x: number, y: number, w: number, h: number) {
  if (!img.w || !img.h) return;
  const r = Math.max(w / img.w, h / img.h);
  const dw = img.w * r;
  const dh = img.h * r;
  const fy = img.focusY ?? 0.5;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) * fy;
  doc.saveGraphicsState();
  doc.rect(x, y, w, h, null);
  doc.clip();
  doc.discardPath();
  doc.addImage(img.src, imgFormat(img.src), dx, dy, dw, dh, undefined, "FAST");
  doc.restoreGraphicsState();
}

/** Største skriftstørrelse (fra max ned til min), hvor teksten holder sig på én linje. */
export function fitSize(doc: jsPDF, text: string, weight: Weight, max: number, min: number, width: number): number {
  for (let s = max; s >= min; s -= 0.5) {
    font(doc, weight, s);
    if (doc.getTextWidth(text) <= width) return s;
  }
  return min;
}

function heading(doc: jsPDF, text: string, x: number, y: number): number {
  font(doc, "bold", 13, C.navy);
  doc.text(text, x, y, { baseline: "top" });
  return 8.2;
}

// ---------------------------------------------------------------------------
// Tabeller (tekniske data, varianter, tilbehør)
// ---------------------------------------------------------------------------

interface Col {
  title: string;
  align?: "left" | "right" | "center";
  bold?: boolean;
}

const CELL_PAD_X = 2.2;
const CELL_PAD_Y = 1.1;

function tableLayout(doc: jsPDF, cols: Col[], rows: string[][], width: number, size: number) {
  // Naturlig bredde pr. kolonne (længste tekst), skaleret ned/op til tabellens bredde.
  const natural = cols.map((c, ci) => {
    font(doc, "bold", size);
    let w = doc.getTextWidth(c.title);
    for (const r of rows) {
      font(doc, c.bold ? "semibold" : "regular", size);
      w = Math.max(w, doc.getTextWidth(r[ci] ?? ""));
    }
    return w + CELL_PAD_X * 2;
  });
  const sum = natural.reduce((a, b) => a + b, 0);
  let widths: number[];
  if (sum <= width) {
    const extra = (width - sum) / cols.length;
    widths = natural.map((w) => w + extra);
  } else {
    // Krymp de bredeste kolonner først (tekst ombrydes).
    const minW = 12;
    widths = natural.map((w) => Math.max(minW, (w / sum) * width));
    const s2 = widths.reduce((a, b) => a + b, 0);
    widths = widths.map((w) => (w / s2) * width);
  }
  const lh = lineH(size, 1.22);
  const cellLines = (text: string, ci: number, bold?: boolean) => {
    font(doc, bold ? "semibold" : "regular", size);
    return text ? (doc.splitTextToSize(text, widths[ci] - CELL_PAD_X * 2) as string[]) : [""];
  };
  const headLines = cols.map((c, ci) => {
    font(doc, "bold", size);
    return doc.splitTextToSize(c.title, widths[ci] - CELL_PAD_X * 2) as string[];
  });
  const headH = Math.max(...headLines.map((l) => l.length)) * lh + CELL_PAD_Y * 2;
  const bodyLines = rows.map((r) => cols.map((c, ci) => cellLines(r[ci] ?? "", ci, c.bold)));
  const rowH = bodyLines.map((cells) => Math.max(...cells.map((l) => l.length)) * lh + CELL_PAD_Y * 2);
  const height = headH + rowH.reduce((a, b) => a + b, 0);
  return { widths, headLines, headH, bodyLines, rowH, height, lh, natural: sum };
}

function drawTable(doc: jsPDF, cols: Col[], rows: string[][], x: number, y: number, width: number, size: number): number {
  const L = tableLayout(doc, cols, rows, width, size);
  // Header
  doc.setFillColor(C.greenLight);
  doc.rect(x, y, width, L.headH, "F");
  let cx = x;
  cols.forEach((c, ci) => {
    font(doc, "bold", size);
    const tx = c.align === "right" ? cx + L.widths[ci] - CELL_PAD_X : cx + CELL_PAD_X;
    doc.text(L.headLines[ci], tx, y + CELL_PAD_Y, { baseline: "top", align: c.align === "right" ? "right" : "left", lineHeightFactor: 1.22 });
    cx += L.widths[ci];
  });
  let cy = y + L.headH;
  rows.forEach((_, ri) => {
    if (ri % 2 === 1) {
      doc.setFillColor(C.tint);
      doc.rect(x, cy, width, L.rowH[ri], "F");
    }
    let cx2 = x;
    cols.forEach((c, ci) => {
      font(doc, c.bold ? "semibold" : "regular", size);
      const tx = c.align === "right" ? cx2 + L.widths[ci] - CELL_PAD_X : cx2 + CELL_PAD_X;
      doc.text(L.bodyLines[ri][ci], tx, cy + CELL_PAD_Y, { baseline: "top", align: c.align === "right" ? "right" : "left", lineHeightFactor: 1.22 });
      cx2 += L.widths[ci];
    });
    cy += L.rowH[ri];
  });
  doc.setDrawColor(C.line);
  doc.setLineWidth(0.2);
  doc.line(x, cy, x + width, cy);
  return L.height;
}

// ---------------------------------------------------------------------------
// Fælles elementer
// ---------------------------------------------------------------------------

function footer(doc: jsPDF, ds: Datasheet, page: number) {
  // Lille linje over sidefoden: forbehold + revision (så man kan se, om bladet er aktuelt).
  font(doc, "regular", 6.5, C.mute);
  doc.text(DS_BRAND.disclaimer, M, 278.2, { baseline: "top" });
  const rev = [ds.name.trim(), ds.revision ? `Rev. ${ds.revision}` : "", `Side ${page}/2`].filter(Boolean).join("  ·  ");
  doc.text(rev, PAGE_W - M, 278.2, { baseline: "top", align: "right" });

  doc.setFillColor(C.green);
  doc.rect(0, FOOTER_Y, PAGE_W, PAGE_H - FOOTER_Y, "F");
  const cy = FOOTER_Y + (PAGE_H - FOOTER_Y) / 2;
  font(doc, "regular", 8, C.ink);
  doc.text(`${DS_BRAND.email} – ${DS_BRAND.phone}`, M, cy, { baseline: "middle" });
  doc.text(DS_BRAND.address, PAGE_W - M, cy, { baseline: "middle", align: "right" });
  font(doc, "bold", 8, C.ink);
  doc.text(DS_BRAND.tagline, PAGE_W / 2, cy, { baseline: "middle", align: "center" });
}

// ---------------------------------------------------------------------------
// Side 1
// ---------------------------------------------------------------------------

function page1(doc: jsPDF, ds: Datasheet, a: Assets, warn: string[]) {
  doc.addImage(a.gradient, "JPEG", 0, 0, PAGE_W, 170, undefined, "FAST");

  // Logo øverst til højre
  const lw = 40;
  const lh = (lw * 163) / 266;
  doc.addImage(a.logo, "PNG", PAGE_W - M - lw + 2, 7, lw, lh, undefined, "FAST");

  // Titel
  const title = ds.name.trim() || "Produktnavn";
  const titleW = PAGE_W - M * 2 - lw - 6;
  const ts = fitSize(doc, title, "bold", 30, 18, titleW);
  font(doc, "bold", ts, "#FFFFFF");
  doc.text(title, M, 12 + (30 - ts) * PT * 0.5, { baseline: "top" });
  if (doc.getTextWidth(title) > titleW) warn.push("Side 1: Produktnavnet er for langt til overskriften – forkort det.");

  // Hero + nøgletals-badge
  const hv = ds.highlightValue.trim();
  const hu = ds.highlightUnit.trim();
  const hasBadge = Boolean(hv);
  const heroTop = 38;
  const heroH = 80;
  const heroW = hasBadge ? 132 : PAGE_W - M * 2;
  const hero = ds.images.hero as RImg | undefined;
  if (hero) {
    const used = drawContain(doc, hero, M, heroTop, heroW, heroH, "middle", MIN_PX_PER_MM);
    if (used < 0.85) {
      warn.push(
        `Side 1: Produktbilledet har lav opløsning (${hero.nativeW ?? hero.w} px bredt), så det vises mindre for at forblive skarpt. Brug gerne et større billede, fx fra leverandørens hjemmeside.`,
      );
    }
  } else warn.push("Side 1: Der mangler et produktbillede.");

  if (hasBadge) {
    // Samme formsprog som nøgletallene: afrundet felt, grøn farve og
    // etiket/tal-typografi – men hvidt, så det står klart på den grønne baggrund.
    const bw = 46;
    const bh = 36;
    const bx = PAGE_W - M - bw;
    const by = heroTop + (heroH - bh) / 2;
    const bar = 3.2;
    doc.setFillColor(C.green);
    doc.roundedRect(bx, by, bw, bh, 1.4, 1.4, "F");
    doc.setFillColor("#FFFFFF");
    doc.roundedRect(bx, by + bar, bw, bh - bar, 1.4, 1.4, "F");
    doc.rect(bx, by + bar, bw, 2, "F"); // skarp overgang under den grønne kant

    const inner = bw - 6;
    const vs = fitSize(doc, hv, "bold", 30, 14, inner);
    font(doc, "regular", 10);
    const unitLines = hu ? (doc.splitTextToSize(hu, inner) as string[]).slice(0, 2) : [];
    const vH = vs * PT * 1.0;
    const uH = unitLines.length * lineH(10, 1.15);
    const gapVU = unitLines.length ? 1.6 : 0;
    let y = by + bar + (bh - bar - vH - gapVU - uH) / 2;
    font(doc, "bold", vs, C.ink);
    doc.text(hv, bx + bw / 2, y, { baseline: "top", align: "center" });
    y += vH + gapVU;
    if (unitLines.length) {
      font(doc, "regular", 10, C.ink);
      doc.text(unitLines, bx + bw / 2, y, { baseline: "top", align: "center", lineHeightFactor: 1.15 });
    }
  }

  // Nederste del: punkter (venstre) og nøgletal/ikoner/billeder (højre)
  const y0 = 126;
  const leftW = 58;
  const rightX = 78;
  const rightW = PAGE_W - M - rightX;

  // --- Punktopstilling (skaleres ned ved behov)
  const bullets = ds.bullets.filter((b) => b.title.trim() || b.detail.trim());
  const layoutBullets = (ts: number) => {
    const ds2 = ts - 1;
    const items = bullets.map((b) => {
      font(doc, "semibold", ts);
      const t = wrap(doc, b.title, leftW - 5);
      font(doc, "regular", ds2);
      const d = wrap(doc, b.detail, leftW - 5);
      return { t, d, h: t.length * lineH(ts) + d.length * lineH(ds2) };
    });
    const gap = ts * 0.3;
    const h = items.reduce((s, it) => s + it.h, 0) + Math.max(0, items.length - 1) * gap;
    return { items, gap, h, ts, ds2 };
  };
  let BL = layoutBullets(10);
  for (const s of [9.5, 9, 8.5]) {
    if (y0 + BL.h <= CONTENT_BOTTOM) break;
    BL = layoutBullets(s);
  }
  if (y0 + BL.h > CONTENT_BOTTOM) warn.push("Side 1: Punktopstillingen er for lang – fjern eller forkort et par punkter.");
  if (!bullets.length) warn.push("Side 1: Der er ingen salgspunkter.");
  let by = y0;
  for (const it of BL.items) {
    doc.setFillColor(C.green);
    doc.circle(M + 1.2, by + lineH(BL.ts) * 0.36, 0.95, "F");
    font(doc, "semibold", BL.ts, C.ink);
    if (it.t.length) doc.text(it.t, M + 5, by, { baseline: "top", lineHeightFactor: 1.28 });
    let yy = by + it.t.length * lineH(BL.ts);
    font(doc, "regular", BL.ds2, C.mute);
    if (it.d.length) doc.text(it.d, M + 5, yy, { baseline: "top", lineHeightFactor: 1.28 });
    yy += it.d.length * lineH(BL.ds2);
    by = yy + BL.gap;
  }

  // --- Nøgletal (3 × 2)
  const tiles = ds.tiles.filter((t) => t.label.trim() || t.value.trim());
  const gap = 4;
  const tw = (rightW - gap * 2) / 3;
  const th = 24;
  tiles.slice(0, 6).forEach((t, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = rightX + col * (tw + gap);
    const y = y0 + row * (th + gap);
    doc.setFillColor(row === 0 ? C.green : C.greenLight);
    doc.roundedRect(x, y, tw, th, 1.4, 1.4, "F");
    const inner = tw - 4;
    font(doc, "regular", 9);
    const lLines = wrap(doc, t.label, inner).slice(0, 2);
    const vSize = fitSize(doc, t.value.trim() || " ", "bold", 11.5, 8.5, inner);
    font(doc, "bold", vSize);
    const vLines = wrap(doc, t.value, inner).slice(0, 2);
    const hL = lLines.length * lineH(9, 1.18);
    const hV = vLines.length * lineH(vSize, 1.18);
    let ty = y + (th - hL - hV - (lLines.length && vLines.length ? 0.6 : 0)) / 2;
    if (lLines.length) {
      font(doc, "regular", 9, C.ink);
      doc.text(lLines, x + tw / 2, ty, { baseline: "top", align: "center", lineHeightFactor: 1.18 });
      ty += hL + 0.6;
    }
    if (vLines.length) {
      font(doc, "bold", vSize, C.ink);
      doc.text(vLines, x + tw / 2, ty, { baseline: "top", align: "center", lineHeightFactor: 1.18 });
    }
  });
  if (tiles.length > 0 && tiles.length !== 3 && tiles.length !== 6) {
    warn.push(`Side 1: Der er ${tiles.length} nøgletal – brug 3 eller 6, så gitteret står pænt.`);
  }
  const tileRows = tiles.length ? Math.ceil(Math.min(tiles.length, 6) / 3) : 0;

  // --- Ikoner
  let iy = y0 + tileRows * (th + gap) + (tileRows ? 1 : 0);
  const icons = iconList(ds.icons as DsIcons);
  const is = 13;
  icons.forEach((ic, i) => drawIcon(doc, ic, rightX + i * (is + 3.2), iy, is));
  if (icons.length) iy += is + 6;

  // --- Ekstra produktbilleder
  const details = [ds.images.detail1, ds.images.detail2].filter(Boolean) as DsImage[];
  const dTop = Math.max(iy, 196);
  const dH = CONTENT_BOTTOM - dTop;
  if (details.length === 1) drawContain(doc, details[0], rightX, dTop, rightW, dH, "middle", MIN_PX_PER_MM);
  if (details.length === 2) {
    const w = (rightW - 6) / 2;
    drawContain(doc, details[0], rightX, dTop, w, dH, "middle", MIN_PX_PER_MM);
    drawContain(doc, details[1], rightX + w + 6, dTop, w, dH, "middle", MIN_PX_PER_MM);
  }

  footer(doc, ds, 1);
}

// ---------------------------------------------------------------------------
// Side 2
// ---------------------------------------------------------------------------

/** Placér 0-2 billeder i en kasse – side om side eller over hinanden, alt efter hvad der giver størst billeder. */
export function drawImagePair(doc: jsPDF, imgs: DsImage[], x: number, y: number, w: number, h: number, minPx = MIN_LINE_PX_PER_MM) {
  if (!imgs.length) return;
  if (imgs.length === 1) {
    drawContain(doc, imgs[0], x, y, w, h, "top", minPx);
    return;
  }
  const g = 4;
  const area = (img: DsImage, bw: number, bh: number) => {
    const r = Math.min(bw / img.w, bh / img.h);
    return img.w * r * img.h * r;
  };
  const side = imgs.reduce((s, im) => s + area(im, (w - g) / 2, h), 0);
  const stack = imgs.reduce((s, im) => s + area(im, w, (h - g) / 2), 0);
  if (side >= stack) {
    const bw = (w - g) / 2;
    drawContain(doc, imgs[0], x, y, bw, h, "top", minPx);
    drawContain(doc, imgs[1], x + bw + g, y, bw, h, "top", minPx);
  } else {
    const bh = (h - g) / 2;
    drawContain(doc, imgs[0], x, y, w, bh, "top", minPx);
    drawContain(doc, imgs[1], x, y + bh + g, w, bh, "top", minPx);
  }
}

function page2(doc: jsPDF, ds: Datasheet, a: Assets, warn: string[]) {
  const colGap = 8;
  const colW = (PAGE_W - M * 2 - colGap) / 2; // 89 mm
  const rightX = M + colW + colGap;
  const fullW = PAGE_W - M * 2;

  // --- Mål indholdet først
  const specs = ds.specs.filter((s) => s.label.trim() && s.value.trim());
  const specRows = specs.map((s) => [`${s.label.trim()}:`, s.value.trim()]);
  const specCols: Col[] = [{ title: "", bold: true }, { title: "" }];
  const specSize = 8;
  const specLH = lineH(specSize, 1.22);
  const labelW = (() => {
    font(doc, "semibold", specSize);
    return Math.min(36, Math.max(24, ...specRows.map((r) => doc.getTextWidth(r[0]) + 3)));
  })();
  const specLines = specRows.map((r) => {
    font(doc, "regular", specSize);
    return doc.splitTextToSize(r[1], colW - labelW - 2) as string[];
  });
  const specRowH = specLines.map((l) => l.length * specLH + 1.5);
  const note = ds.specNote.trim();
  font(doc, "regular", 7.5);
  const noteLines = note ? (doc.splitTextToSize(`OBS: ${note}`, colW - 2) as string[]) : [];
  const noteH = noteLines.length ? noteLines.length * lineH(7.5, 1.25) + 2.5 : 0;
  const specsH = specRows.length || noteH ? 8.2 + specRowH.reduce((s, h) => s + h, 0) + noteH : 0;
  void specCols;

  const acc = ds.accessories.filter((x) => x.sku.trim() || x.description.trim());
  const accCols: Col[] = [{ title: "Varenr.", bold: true }, { title: "Beskrivelse" }];
  const accRows = acc.map((x) => [x.sku.trim(), x.description.trim()]);
  const accH = acc.length ? 8.2 + tableLayout(doc, accCols, accRows, colW, 8).height : 0;

  const vKeys: { key: keyof Datasheet["variants"][number]; title: string; align?: "right"; bold?: boolean }[] = [
    { key: "sku", title: "Varenr.", bold: true },
    { key: "size", title: "Størrelse" },
    { key: "watt", title: "Watt", align: "right" },
    { key: "lumen", title: "Lumen", align: "right" },
    { key: "efficacy", title: "lm/W", align: "right" },
    { key: "kelvin", title: "Kelvin" },
    { key: "cri", title: "Ra" },
  ];
  const variants = ds.variants.filter((v) => Object.values(v).some((x) => String(x).trim()));
  const usedKeys = vKeys.filter((k) => variants.some((v) => String(v[k.key] ?? "").trim()));
  const vCols: Col[] = usedKeys.map((k) => ({ title: k.title, align: k.align, bold: k.bold }));
  const vRows = variants.map((v) => usedKeys.map((k) => String(v[k.key] ?? "").trim()));
  // Varianter i højre kolonne, hvis der ikke er tilbehør, og tabellen kan være der.
  const vNatural = variants.length ? tableLayout(doc, vCols, vRows, colW, 7.5).natural : 0;
  const variantsRight = variants.length > 0 && acc.length === 0 && vNatural <= colW;
  const vWidth = variantsRight ? colW : fullW;
  const vH = variants.length ? 8.2 + tableLayout(doc, vCols, vRows, vWidth, 7.5).height : 0;

  const rightH = variantsRight ? vH : accH;
  const rowA = Math.max(specsH, rightH);
  const rowB = variants.length && !variantsRight ? vH + 6 : 0;

  const curves = [ds.images.curve1, ds.images.curve2].filter(Boolean) as DsImage[];
  const drawings = [ds.images.drawing1, ds.images.drawing2].filter(Boolean) as DsImage[];
  const hasRowC = curves.length > 0 || drawings.length > 0;
  // Tegninger og kurver skal kunne læses: de får mindst 72 mm i højden, og
  // miljøbilledet giver plads først.
  const rowCMin = hasRowC ? 8.2 + 72 : 0;

  // --- Miljøbillede: så højt som pladsen tillader (50-112 mm)
  const amb = [ds.images.ambience1, ds.images.ambience2].filter(Boolean) as DsImage[];
  let top: number;
  const gapAfterImg = 8;
  const needed = rowA + (rowA ? 7 : 0) + rowB + rowCMin;
  if (amb.length) {
    const avail = CONTENT_BOTTOM - needed - gapAfterImg;
    const ah = Math.max(50, Math.min(112, avail));
    if (amb.length === 1) drawCover(doc, amb[0], 0, 0, PAGE_W, ah);
    else {
      drawCover(doc, amb[0], 0, 0, PAGE_W / 2 - 0.6, ah);
      drawCover(doc, amb[1], PAGE_W / 2 + 0.6, 0, PAGE_W / 2 - 0.6, ah);
    }
    top = ah + gapAfterImg;
  } else {
    // Intet miljøbillede: smalt grønt bånd med navn og logo.
    doc.addImage(a.band, "JPEG", 0, 0, PAGE_W, 26, undefined, "FAST");
    const lw = 30;
    doc.addImage(a.logo, "PNG", PAGE_W - M - lw + 1.5, 4.5, lw, (lw * 163) / 266, undefined, "FAST");
    const t = ds.name.trim() || "Produktnavn";
    const s = fitSize(doc, t, "bold", 20, 13, PAGE_W - M * 2 - lw - 6);
    font(doc, "bold", s, "#FFFFFF");
    doc.text(t, M, 13, { baseline: "middle" });
    top = 34;
    warn.push("Side 2: Der er intet miljøbillede – et billede af armaturet i brug gør databladet langt stærkere.");
  }

  if (top + needed > CONTENT_BOTTOM + 0.5) {
    warn.push("Side 2: Der er for meget indhold – forkort de tekniske data, varianterne eller tilbehøret.");
  }

  // --- Række A: tekniske data | tilbehør/varianter
  let y = top;
  if (specsH) {
    let sy = y + heading(doc, "Tekniske data", M, y);
    specRows.forEach((r, i) => {
      if (i % 2 === 0) {
        doc.setFillColor(C.tint);
        doc.rect(M, sy, colW, specRowH[i], "F");
      }
      font(doc, "semibold", specSize, C.ink);
      doc.text(r[0], M + 1.4, sy + 0.75, { baseline: "top" });
      font(doc, "regular", specSize, C.ink);
      doc.text(specLines[i], M + labelW, sy + 0.75, { baseline: "top", lineHeightFactor: 1.22 });
      sy += specRowH[i];
    });
    if (noteLines.length) {
      sy += 2.5;
      const first = noteLines[0];
      font(doc, "bold", 7.5, C.mute);
      doc.text("OBS:", M + 1.4, sy, { baseline: "top" });
      const ow = doc.getTextWidth("OBS: ");
      font(doc, "regular", 7.5, C.mute);
      doc.text(first.replace(/^OBS:\s*/, ""), M + 1.4 + ow, sy, { baseline: "top" });
      if (noteLines.length > 1) doc.text(noteLines.slice(1), M + 1.4, sy + lineH(7.5, 1.25), { baseline: "top", lineHeightFactor: 1.25 });
    }
  }
  if (variantsRight) {
    const hy = y + heading(doc, "Varianter", rightX, y);
    drawTable(doc, vCols, vRows, rightX, hy, colW, 7.5);
  } else if (acc.length) {
    const hy = y + heading(doc, "Tilbehør", rightX, y);
    drawTable(doc, accCols, accRows, rightX, hy, colW, 8);
  }
  y += rowA + (rowA ? 7 : 0);

  // --- Række B: varianter i fuld bredde
  if (rowB) {
    const hy = y + heading(doc, "Varianter", M, y);
    drawTable(doc, vCols, vRows, M, hy, fullW, 7.5);
    y += rowB;
  }

  // --- Række C: lysfordelingskurve | tekniske mål og tegninger
  if (hasRowC) {
    const h = Math.max(30, CONTENT_BOTTOM - y - 8.2);
    if (curves.length && drawings.length) {
      // Fordel bredden efter billedernes form, så begge bliver så store som
      // muligt (kurver er tit kvadratiske, tegninger brede).
      const need = (imgs: DsImage[]) => imgs.reduce((s2, im) => s2 + im.w / im.h, 0) * h + (imgs.length - 1) * 4;
      const nc = need(curves);
      const nd = need(drawings);
      const avail = fullW - colGap;
      let cw = nc + nd <= avail ? nc + (avail - nc - nd) * (nc / (nc + nd)) : avail * (nc / (nc + nd));
      cw = Math.max(avail * 0.3, Math.min(avail * 0.55, cw));
      const dx = M + cw + colGap;
      heading(doc, "Lysfordelingskurve", M, y);
      heading(doc, "Tekniske mål og tegninger", dx, y);
      drawImagePair(doc, curves, M, y + 8.2, cw, h);
      drawImagePair(doc, drawings, dx, y + 8.2, avail - cw, h);
    } else if (curves.length) {
      heading(doc, "Lysfordelingskurve", M, y);
      drawImagePair(doc, curves, M, y + 8.2, curves.length === 2 ? fullW : colW, h);
    } else {
      heading(doc, "Tekniske mål og tegninger", M, y);
      drawImagePair(doc, drawings, M, y + 8.2, drawings.length === 2 ? fullW : colW, h);
    }
  }
  if (!curves.length) warn.push("Side 2: Der mangler en lysfordelingskurve.");
  if (!drawings.length) warn.push("Side 2: Der mangler en teknisk tegning med mål.");

  footer(doc, ds, 2);
}

// ---------------------------------------------------------------------------
// Offentligt API
// ---------------------------------------------------------------------------

// Små produktbilleder forstørres blødt og opskarpes, og tegninger/kurver
// beskæres til indholdet. Det sker én gang pr. billede (gemmes i hukommelsen).
const upCache = new Map<string, RImg>();
export async function printReady(ds: Datasheet): Promise<Datasheet> {
  const images = { ...ds.images };
  for (const slot of ["hero", "detail1", "detail2"] as const) {
    const img = images[slot];
    if (!img) continue;
    // Billeder sat ind efter denne version er allerede renset og forstørret.
    if (img.upscale) {
      const ready: RImg = { ...img, nativeW: nativeWidth(img) };
      images[slot] = ready;
      continue;
    }
    if (img.w >= 1100) continue;
    let up = upCache.get(img.src);
    if (!up) {
      try {
        up = { ...(await enhanceForPrint(img)), nativeW: img.w };
      } catch {
        up = { ...img, nativeW: img.w };
      }
      if (upCache.size > 24) upCache.delete(upCache.keys().next().value as string);
      upCache.set(img.src, up);
    }
    images[slot] = up;
  }
  for (const slot of ["curve1", "curve2", "drawing1", "drawing2"] as const) {
    const img = images[slot];
    if (!img) continue;
    let t = upCache.get(img.src);
    if (!t) {
      t = await trimImage(img).catch(() => img);
      if (upCache.size > 24) upCache.delete(upCache.keys().next().value as string);
      upCache.set(img.src, t);
    }
    images[slot] = t;
  }
  return { ...ds, images };
}

export interface RenderResult {
  doc: jsPDF;
  warnings: string[];
}

/** Nyt A4-dokument med green lights skrifttyper indlejret. */
export function createDoc(ds: Datasheet, a: Assets, subject = "Datablad"): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("OpenSans-Regular.ttf", a.regular);
  doc.addFont("OpenSans-Regular.ttf", "OpenSans", "normal");
  doc.addFileToVFS("OpenSans-Bold.ttf", a.bold);
  doc.addFont("OpenSans-Bold.ttf", "OpenSans", "bold");
  doc.addFileToVFS("OpenSans-SemiBold.ttf", a.semibold);
  doc.addFont("OpenSans-SemiBold.ttf", "OpenSansSemi", "normal");
  doc.setProperties({
    title: `${ds.name || "Datablad"} – datablad`,
    author: "green light a/s",
    subject,
    creator: "green light databladsgenerator",
  });
  return doc;
}

export async function renderDatasheet(ds: Datasheet): Promise<RenderResult> {
  const a = await loadAssets();
  const doc = createDoc(ds, a);
  const warnings: string[] = [];
  ds = await printReady(ds);
  page1(doc, ds, a, warnings);
  doc.addPage();
  page2(doc, ds, a, warnings);
  return { doc, warnings };
}

export function datasheetFileName(ds: Datasheet): string {
  const base = (ds.name || "datablad")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, "_");
  return `${base}_Datablad.pdf`;
}
