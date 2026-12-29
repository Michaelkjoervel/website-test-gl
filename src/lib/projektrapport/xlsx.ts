// =============================================================================
// projektrapport/xlsx
// -----------------------------------------------------------------------------
// Udfylder green lights egen skabelon "Projektrapport V3" (public/projektrapport/)
// direkte i regnearkets XML. Alt andet – layout, rammer, skrivebeskyttelse og
// Ja/Nej-rullelister – bevares præcis, som det er i skabelonen.
// =============================================================================

import JSZip from "jszip";
import { withDeferredPlaceholders } from "./check";
import {
  MATERIALS,
  MAX_INSTALLERS,
  MAX_ROWS,
  TEMPLATE_LINES,
  TEMPLATE_LINE_WIDTH,
  formatDkDate,
  reportFileBase,
  wrapLines,
  type ProjectReport,
} from "./types";

const TEMPLATE_URL = `${import.meta.env.BASE_URL}projektrapport/Projektrapport_V3.xlsx`;
const SHEET_PATH = "xl/worksheets/sheet1.xml";
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

type CellValue = { kind: "text"; text: string } | { kind: "number"; value: number };

const text = (s: string): CellValue | null => (s.trim() ? { kind: "text", text: s.trim() } : null);
const number = (n: number): CellValue => ({ kind: "number", value: n });

/** "1,20" / "2.500" / "2500 timer" → tal, ellers null. */
function parseDkNumber(s: string): number | null {
  const t = s.trim().replace(/\s/g, "");
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(",", "."));
  return null;
}

function numberOrText(s: string): CellValue | null {
  const n = parseDkNumber(s);
  return n == null ? text(s) : number(n);
}

function percent(s: string): CellValue | null {
  const t = s.trim().replace(/\s*%$/, "");
  return t ? { kind: "text", text: `${t} %` } : null;
}

function excelDate(isoDate: string): CellValue | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const serial = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000 + 25_569;
  return number(serial);
}

const joinInfo = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(", ");

/** Alle celler, der skal udfyldes, med skabelonens cellereferencer. */
export function reportCells(r: ProjectReport): Record<string, CellValue | null> {
  const c: Record<string, CellValue | null> = {
    D3: text(r.customerName),
    P3: text(r.seller),
    D4: text(r.projectName),
    P4: excelDate(r.deadline),
    D5: text(r.projectPath),
    P5: percent(r.desiredDg),
    D7: text(r.address),
    P7: text(r.newCustomer),
    D8: text(r.zipCity),
    P8: text(r.proffChecked),
    D9: /^\d{8}$/.test(r.cvr.trim()) ? number(Number(r.cvr.trim())) : text(r.cvr),
    P9: text(r.crmCreated),
    D10: text(joinInfo(r.contactPerson, r.contactInfo)),
    P10: text(r.crmContact),

    D19: text(r.surveyWanted),
    D20: text(r.surveyLocation),
    D21: text(r.surveyAddress),
    D22: text(r.surveyZip),
    D23: text(r.surveyCity),
    D24: text(r.surveyContact),
    P21: text(r.deliveredDwg),
    P22: text(r.deliveredSketches),
    P23: text(r.deliveredPdf),
    P24: text(r.deliveredPhotos),

    H33: text(r.wishPayback),
    H34: text(r.wishBudget),
    H35: text(r.wishIp),
    H36: text(r.wishReplacement),

    AB9: text(r.control),
    AB10: text(r.colorTemp),
    AB11: text(r.otherFunctions),
    AB12: text(r.switches),

    X34: numberOrText(r.electricityPrice),
    AG34: text(formatDkDate(r.loggerDate)),
  };

  for (let i = 0; i < MAX_INSTALLERS; i++) {
    const ins = r.installers[i];
    const row = 14 + i;
    c[`A${row}`] = ins ? text(ins.name) : null;
    c[`H${row}`] = ins ? text(ins.contact) : null;
    c[`M${row}`] = ins ? text(ins.offer) : null;
    c[`P${row}`] = ins ? percent(ins.discount) : null;
  }

  const desc = fitLines(r.description);
  const func = fitLines(r.functionDescription);
  for (let i = 0; i < TEMPLATE_LINES; i++) {
    c[`A${26 + i}`] = text(desc[i] ?? "");
    c[`U${2 + i}`] = text(func[i] ?? "");
  }

  MATERIALS.forEach((m, i) => {
    const row = 16 + i;
    c[`Y${row}`] = text(r[m.key]);
    c[`AB${row}`] = text(r[`${m.key}Note` as keyof ProjectReport] as string);
  });

  for (let i = 0; i < MAX_ROWS; i++) {
    const e = r.energyRows[i];
    const l = r.loggerRows[i];
    c[`U${27 + i}`] = e ? text(e.area) : null;
    c[`AA${27 + i}`] = e ? numberOrText(e.burnHours) : null;
    c[`AD${27 + i}`] = l ? text(l.area) : null;
    c[`AJ${27 + i}`] = l ? text(l.logger) : null;
  }
  return c;
}

/** Ombryd til skabelonens 7 linjer. Fylder teksten mere, samles resten i sidste linje. */
function fitLines(s: string): string[] {
  const lines = wrapLines(s, TEMPLATE_LINE_WIDTH);
  if (lines.length <= TEMPLATE_LINES) return lines;
  return [...lines.slice(0, TEMPLATE_LINES - 1), lines.slice(TEMPLATE_LINES - 1).join(" ")];
}

function colToNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  return { col: m[1], row: Number(m[2]) };
}

function findOrCreateCell(doc: Document, ref: string): Element {
  const sheetData = doc.getElementsByTagNameNS(NS, "sheetData")[0];
  const { col, row } = splitRef(ref);
  let rowEl = Array.from(sheetData.getElementsByTagNameNS(NS, "row")).find((r) => r.getAttribute("r") === String(row));
  if (!rowEl) {
    rowEl = doc.createElementNS(NS, "row");
    rowEl.setAttribute("r", String(row));
    const after = Array.from(sheetData.getElementsByTagNameNS(NS, "row")).find((r) => Number(r.getAttribute("r")) > row);
    sheetData.insertBefore(rowEl, after ?? null);
  }
  const cells = Array.from(rowEl.getElementsByTagNameNS(NS, "c"));
  const existing = cells.find((c) => c.getAttribute("r") === ref);
  if (existing) return existing;
  const cell = doc.createElementNS(NS, "c");
  cell.setAttribute("r", ref);
  const next = cells.find((c) => colToNum(splitRef(c.getAttribute("r")!).col) > colToNum(col));
  rowEl.insertBefore(cell, next ?? null);
  return cell;
}

function writeCell(doc: Document, ref: string, value: CellValue) {
  const cell = findOrCreateCell(doc, ref);
  while (cell.firstChild) cell.removeChild(cell.firstChild);
  cell.removeAttribute("t");
  if (value.kind === "number") {
    const v = doc.createElementNS(NS, "v");
    v.textContent = String(value.value);
    cell.appendChild(v);
    return;
  }
  cell.setAttribute("t", "inlineStr");
  const is = doc.createElementNS(NS, "is");
  const t = doc.createElementNS(NS, "t");
  t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
  t.textContent = value.text;
  is.appendChild(t);
  cell.appendChild(is);
}

export async function buildReportXlsx(r: ProjectReport): Promise<Blob> {
  const res = await fetch(TEMPLATE_URL);
  if (!res.ok) throw new Error("Kunne ikke hente Excel-skabelonen. Genindlæs siden, og prøv igen.");
  const zip = await JSZip.loadAsync(await res.arrayBuffer());
  const xml = await zip.file(SHEET_PATH)?.async("string");
  if (!xml) throw new Error("Excel-skabelonen er ugyldig (arket mangler).");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Excel-skabelonen kunne ikke læses.");

  for (const [ref, value] of Object.entries(reportCells(withDeferredPlaceholders(r)))) {
    if (value) writeCell(doc, ref, value);
  }

  // Åbn med markøren i første felt.
  const view = doc.getElementsByTagNameNS(NS, "sheetView")[0];
  view?.setAttribute("view", "pageLayout");
  const sel = view?.getElementsByTagNameNS(NS, "selection")[0];
  sel?.setAttribute("activeCell", "D3");
  sel?.setAttribute("sqref", "D3:K3");

  zip.file(SHEET_PATH, new XMLSerializer().serializeToString(doc));

  // Dokumentegenskaber: titel og tidspunkt.
  const core = await zip.file("docProps/core.xml")?.async("string");
  if (core) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let next = core.replace(/<dcterms:modified([^>]*)>[^<]*<\/dcterms:modified>/, `<dcterms:modified$1>${now}</dcterms:modified>`);
    if (/<dc:title>/.test(next)) next = next.replace(/<dc:title>[^<]*<\/dc:title>/, `<dc:title>${esc(reportFileBase(r))}</dc:title>`);
    else next = next.replace("</cp:coreProperties>", `<dc:title>${esc(reportFileBase(r))}</dc:title></cp:coreProperties>`);
    zip.file("docProps/core.xml", next);
  }

  return zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    compression: "DEFLATE",
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function downloadReportXlsx(r: ProjectReport) {
  const blob = await buildReportXlsx(r);
  downloadBlob(blob, `${reportFileBase(r)}.xlsx`);
}
