// =============================================================================
// datasheet/renderShort
// -----------------------------------------------------------------------------
// Det korte 1-sidede datablad i stil med PowerPoint-skabelonen
// "Datablad kort 1-sidet": hvid side, grønt navneskilt øverst til venstre,
// produktbillede, tegning og lysfordelingskurve i venstre kolonne og
// lysdata, ikoner, tekniske data og noter i højre kolonne.
// Bygger på samme data som det 2-sidede datablad.
// =============================================================================

import { DS_BRAND } from "./brand";
import { drawIcon, iconList } from "./icons";
import {
  MIN_LINE_PX_PER_MM,
  MIN_PX_PER_MM,
  PAGE_W,
  createDoc,
  drawContain,
  drawImagePair,
  fitSize,
  font,
  lineH,
  loadAssets,
  printReady,
  type RImg,
  type RenderResult,
} from "./render";
import { SHORT_FIELDS, effectiveShortData } from "./shortData";
import type { Datasheet, DsIcons, DsImage } from "./types";

const C = DS_BRAND.colors;
const BOTTOM = 286; // ingen sidefod i skabelonen – plads til nederste kant

// Venstre kolonne (billeder)
const LX = 8;
const LW = 82;
// Højre kolonne (tekst)
const RX = 97;
const RW = 106;

export async function renderShortDatasheet(input: Datasheet): Promise<RenderResult> {
  const a = await loadAssets();
  const ds = await printReady(input);
  const doc = createDoc(ds, a, "Datablad (kort)");
  const warn: string[] = [];

  // --- Logo øverst til højre (vandret, mørk tekst)
  const logoW = 39;
  doc.addImage(a.logoDark, "JPEG", PAGE_W - 4 - logoW, 3, logoW, (logoW * 79) / 338, undefined, "FAST");

  // --- Grønt navneskilt fra venstre kant
  const name = ds.name.trim() || "Produktnavn";
  const maxTextW = LW - 4;
  let ns = fitSize(doc, name, "semibold", 18, 13, maxTextW);
  font(doc, "semibold", ns, "#FFFFFF");
  let nameLines = [name];
  if (doc.getTextWidth(name) > maxTextW) {
    ns = 14;
    font(doc, "semibold", ns, "#FFFFFF");
    nameLines = (doc.splitTextToSize(name, maxTextW) as string[]).slice(0, 2);
    if ((doc.splitTextToSize(name, maxTextW) as string[]).length > 2) warn.push("Kort datablad: Produktnavnet er for langt til navneskiltet – forkort det.");
  }
  const nlh = lineH(ns, 1.15);
  const textW = Math.max(...nameLines.map((l) => doc.getTextWidth(l)));
  const boxW = Math.max(37, textW + 9);
  const boxH = Math.max(14, nameLines.length * nlh + 6);
  doc.setFillColor(C.green);
  doc.rect(0, 10, boxW, boxH, "F");
  doc.text(nameLines, 5, 10 + (boxH - nameLines.length * nlh) / 2 + nlh * 0.78, { lineHeightFactor: 1.15 });

  // --- Venstre kolonne: produktbillede, tegning(er), lysfordelingskurve(r)
  const prodTop = Math.max(30, 10 + boxH + 6);
  const prodH = 72;
  const hero = ds.images.hero as RImg | undefined;
  if (hero) {
    const used = drawContain(doc, hero, LX, prodTop, LW, prodH, "middle", MIN_PX_PER_MM);
    if (used < 0.85) {
      warn.push(
        `Kort datablad: Produktbilledet har lav opløsning (${hero.nativeW ?? hero.w} px bredt), så det vises mindre for at forblive skarpt.`,
      );
    }
  } else warn.push("Kort datablad: Der mangler et produktbillede.");

  const drawings = [ds.images.drawing1, ds.images.drawing2].filter(Boolean) as DsImage[];
  const curves = [ds.images.curve1, ds.images.curve2].filter(Boolean) as DsImage[];
  const blocks = [drawings, curves].filter((b) => b.length);
  let ly = prodTop + prodH + 8;
  const gap = 8;
  const bh = blocks.length ? Math.min(100, (BOTTOM - ly - gap * (blocks.length - 1)) / blocks.length) : 0;
  for (const imgs of blocks) {
    // Én tegning/kurve centreres; to placeres som på det 2-sidede datablad.
    if (imgs.length === 1) drawContain(doc, imgs[0], LX, ly, LW, bh, "middle", MIN_LINE_PX_PER_MM);
    else drawImagePair(doc, imgs, LX, ly, LW, bh);
    ly += bh + gap;
  }
  if (!drawings.length) warn.push("Kort datablad: Der mangler en teknisk tegning med mål.");
  if (!curves.length) warn.push("Kort datablad: Der mangler en lysfordelingskurve.");

  // --- Højre kolonne
  font(doc, "bold", 11.5, C.navy);
  doc.text("Yderligere information", RX + 2, 17.2);

  // Lysdata: 5 felter med etiket øverst og værdi nederst
  const data = effectiveShortData(ds);
  const tw = 17.5;
  const tg = (RW - 5 * tw) / 4 - 0.6;
  const th = 13;
  const rowLabel = 20.5;
  const rowValue = 36.5;
  const missing: string[] = [];
  SHORT_FIELDS.forEach((f, i) => {
    const x = RX + 1 + i * (tw + tg);
    doc.setFillColor(C.green);
    doc.roundedRect(x, rowLabel, tw, th, 0.6, 0.6, "F");
    doc.roundedRect(x, rowValue, tw, th, 0.6, 0.6, "F");
    const cx = x + tw / 2;

    font(doc, "bold", 8, C.ink);
    const llh = lineH(8, 1.1);
    const ly0 = rowLabel + th / 2 - ((f.tile.length - 1) * llh) / 2;
    f.tile.forEach((t, k) => doc.text(t, cx, ly0 + k * llh, { align: "center", baseline: "middle" }));

    const raw = data[f.key].trim();
    if (!raw) missing.push(f.label.toLowerCase());
    const value = raw || "–";
    const inner = tw - 2;
    // Alle værdier i samme størrelse. Er en værdi for lang til én linje,
    // deles den efter tankestregen (spænd) eller ved et mellemrum.
    const vs = 8;
    font(doc, "regular", vs, C.ink);
    let lines = [value];
    if (doc.getTextWidth(value) > inner) {
      const i2 = value.indexOf("–");
      lines = i2 > 0 ? [value.slice(0, i2 + 1), value.slice(i2 + 1).trim()] : (doc.splitTextToSize(value, inner) as string[]).slice(0, 2);
    }
    const vlh = lineH(vs, 1.15);
    const vy0 = rowValue + th / 2 - ((lines.length - 1) * vlh) / 2;
    lines.forEach((t, k) => {
      // Sjældent: en enkelt linje er stadig for bred – så gøres netop den mindre.
      const ls = fitSize(doc, t, "regular", vs, 6, inner);
      font(doc, "regular", ls, C.ink);
      doc.text(t, cx, vy0 + k * vlh, { align: "center", baseline: "middle" });
      if (doc.getTextWidth(t) > inner + 0.5) warn.push(`Kort datablad: Værdien "${value}" er for lang til feltet "${f.label}".`);
    });
  });
  if (missing.length) {
    warn.push(`Kort datablad: Der mangler lysdata (${missing.join(", ")}). Udfyld varianterne eller felterne under "Kort datablad".`);
  }

  // Ikoner
  const icons = iconList(ds.icons as DsIcons);
  const is = 11;
  const iconY = 52.5;
  icons.forEach((ic, i) => drawIcon(doc, ic, RX + i * (is + 1.5), iconY, is));
  let y = iconY + (icons.length ? is + 6 : 0);

  // Tekniske data: etiket | værdi
  const specs = ds.specs.filter((p) => p.label.trim() && p.value.trim());
  const size = 8;
  const slh = lineH(size, 1.22);
  const valueX = RX + 45;
  const valueW = RX + RW - valueX;
  for (const p of specs) {
    font(doc, "regular", size, C.navy);
    const vl = doc.splitTextToSize(p.value.trim(), valueW) as string[];
    font(doc, "bold", size, C.navy);
    doc.text(`${p.label.trim()}:`, RX, y, { baseline: "top" });
    font(doc, "regular", size, C.navy);
    doc.text(vl, valueX, y, { baseline: "top", lineHeightFactor: 1.22 });
    y += vl.length * slh + 0.55;
  }

  // Ekstra noter + OBS nederst i højre kolonne
  const extra = ds.extraNote.trim();
  const note = ds.specNote.trim();
  if (extra || note) {
    const nw = RW - 4;
    const nlh2 = lineH(8, 1.35);
    font(doc, "regular", 8, C.navy);
    const extraLines = extra ? (doc.splitTextToSize(extra, nw) as string[]) : [];
    const obsW = (() => {
      font(doc, "bold", 8, C.navy);
      return doc.getTextWidth("OBS: ");
    })();
    font(doc, "regular", 8, C.navy);
    const noteLines = note ? (doc.splitTextToSize(`OBS: ${note}`, nw) as string[]) : [];
    const blockH = (extra ? nlh2 * 1.3 : 0) + (extraLines.length + noteLines.length) * nlh2;
    let ny = Math.max(y + 10, 244);
    if (ny + blockH > BOTTOM) {
      ny = Math.max(y + 6, BOTTOM - blockH);
      if (ny + blockH > BOTTOM + 0.5) warn.push("Kort datablad: Der er for mange tekniske data – forkort listen eller noterne.");
    }
    if (extra) {
      font(doc, "bold", 8, C.navy);
      doc.text("Ekstra noter:", RX, ny, { baseline: "top" });
      ny += nlh2 * 1.3;
      font(doc, "regular", 8, C.navy);
      doc.text(extraLines, RX, ny, { baseline: "top", lineHeightFactor: 1.35 });
      ny += extraLines.length * nlh2;
    }
    if (noteLines.length) {
      font(doc, "bold", 8, C.navy);
      doc.text("OBS:", RX, ny, { baseline: "top" });
      font(doc, "regular", 8, C.navy);
      doc.text(noteLines[0].replace(/^OBS:\s*/, ""), RX + obsW, ny, { baseline: "top" });
      if (noteLines.length > 1) doc.text(noteLines.slice(1), RX, ny + nlh2, { baseline: "top", lineHeightFactor: 1.35 });
    }
  } else if (y > BOTTOM) {
    warn.push("Kort datablad: Der er for mange tekniske data – forkort listen.");
  }

  return { doc, warnings: warn };
}

export function shortDatasheetFileName(ds: Datasheet): string {
  const base = (ds.name || "datablad")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, "_");
  return `${base}_Datablad_kort.pdf`;
}
