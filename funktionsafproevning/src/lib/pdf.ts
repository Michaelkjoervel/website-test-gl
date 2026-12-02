/**
 * PDF-generering (jsPDF + jspdf-autotable), helt i browseren.
 *
 *   buildReport()      – færdig rapport: forside med oversigt + én side pr. lokale.
 *   buildBlankSheets() – tomme måleark til at tage med ud, som green lights
 *                        nuværende luxmåleark.
 *
 * Bemærk: jsPDF's standardskrift kan ikke vise tegn som ≥, ≤ og sænket skrift.
 * Derfor skrives f.eks. "U0" og "min." i stedet.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { Project, Room } from "../types";
import { judgeMean, judgeU0, pointLabel, resizeValues, type Grid, type Verdict } from "./grid";
import { fmt, fmtDate, fmtDateTime } from "./format";
import { summarize } from "./room";
import { VERDICT_SHORT, VERDICT_TEXT } from "./verdict";

const PAGE_W = 210;
const PAGE_H = 297;
const M = 15; // margen
const CONTENT_W = PAGE_W - 2 * M;

type RGB = [number, number, number];
const BRAND: RGB = [159, 195, 74];
const BRAND_DARK: RGB = [74, 94, 31];
const INK: RGB = [15, 26, 10];
const SOFT: RGB = [61, 74, 51];
const MUTE: RGB = [107, 116, 102];
const LINE: RGB = [214, 222, 205];
const BORDER_FILL: RGB = [236, 240, 231];
const VERDICT_RGB: Record<Verdict, RGB> = {
  pass: [44, 106, 54],
  tolerance: [133, 92, 28],
  fail: [148, 42, 51],
  incomplete: [107, 116, 102],
  none: [107, 116, 102],
};

const STANDARD_LINE = "DS/EN 12464-1:2021, afsnit 5.4 · Vandret belysningsstyrke";

const DISCLAIMER =
  "Målingerne er udført og vurderet ud fra de forhold, der er beskrevet i rapporten. " +
  "Resultatet gælder kun de målte lokaler på måletidspunktet.";

function lastY(doc: jsPDF): number {
  return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

function setColor(doc: jsPDF, c: RGB) {
  doc.setTextColor(c[0], c[1], c[2]);
}

let logoData: string | null = null;

/** Henter logoet (public/logo.jpg) én gang. Fejler det, bruges navnet som tekst. */
async function loadLogo(): Promise<void> {
  if (logoData) return;
  try {
    const res = await fetch("./logo.jpg");
    if (!res.ok) return;
    const blob = await res.blob();
    logoData = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  } catch {
    logoData = null;
  }
}

function brandHeader(doc: jsPDF, project: Project) {
  if (logoData) {
    // Logoet er 958 × 200 px.
    doc.addImage(logoData, "JPEG", M, 5.5, 30, (30 * 200) / 958);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    setColor(doc, BRAND_DARK);
    doc.text("green light", M, 11);
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  setColor(doc, MUTE);
  const right = [project.name, project.caseNo ? `Sag ${project.caseNo}` : ""].filter(Boolean).join(" · ");
  if (right) doc.text(right, PAGE_W - M, 11, { align: "right" });
  doc.setDrawColor(...BRAND);
  doc.setLineWidth(0.6);
  doc.line(M, 13.5, PAGE_W - M, 13.5);
}

function footers(doc: jsPDF, label: string) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(doc, MUTE);
    doc.text(label, M, PAGE_H - 8);
    doc.text(`Side ${i} af ${n}`, PAGE_W - M, PAGE_H - 8, { align: "right" });
  }
}

function m2(n: number | null | undefined) {
  return fmt(n, 2);
}
function cm1(n: number) {
  return fmt(n * 100, 1);
}

// ---------------------------------------------------------------------------
// Lokaleside (bruges både i rapporten og til tomme måleark)
// ---------------------------------------------------------------------------

function roomPage(doc: jsPDF, project: Project, room: Room, blank: boolean) {
  brandHeader(doc, project);
  const { grid, stats, verdict } = summarize(room);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setColor(doc, SOFT);
  doc.text(`${(project.name || "Projekt").toUpperCase()} / LUXMÅLING`, M, 22);

  doc.setFontSize(20);
  setColor(doc, INK);
  const title = [room.name || "Lokale uden navn", room.roomType].filter(Boolean).join("  |  ");
  doc.text(title, M, 31);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(doc, MUTE);
  doc.text(STANDARD_LINE, M, 37);

  let y = 43;
  doc.setFontSize(9.5);
  setColor(doc, INK);
  if (!grid) {
    doc.text("Rummål mangler – målenettet kan ikke beregnes.", M, y);
    return;
  }
  const reqParts = [
    room.requiredMean != null ? `middelværdi ${fmt(room.requiredMean)} lx` : null,
    room.requiredU0 != null ? `U0 min. ${m2(room.requiredU0)}` : null,
  ].filter(Boolean);
  doc.setFont("helvetica", "bold");
  doc.text(
    `Rummål: ${m2(room.roomWidth)} × ${m2(room.roomDepth)} m   |   Aktivitetsområde: ${m2(grid.areaWidth)} × ${m2(grid.areaDepth)} m`,
    M,
    y,
  );
  doc.setFont("helvetica", "normal");
  y += 5;
  doc.text(
    `Net: ${grid.cols} kolonner × ${grid.rows} rækker = ${grid.cols * grid.rows} punkter   |   Krav: ${reqParts.join(", ") || "ikke angivet"}`,
    M,
    y,
  );
  y += 4.5;
  doc.setFontSize(8.5);
  doc.text(
    `Punktafstand X: ${cm1(grid.spacingX)} cm  /  Y: ${cm1(grid.spacingY)} cm   (p = ${fmt(grid.p, 3)} m)   ·   Randzone: ${fmt(room.border * 100, 0)} cm`,
    M,
    y,
  );
  y += 4.5;
  doc.text(
    `Første punkt A1: ${cm1(grid.firstX)} cm fra venstre væg og ${cm1(grid.firstY)} cm fra øverste væg.`,
    M,
    y,
  );
  y += 4;

  const values = resizeValues(room.values, grid.rows, grid.cols);
  const planBottom = drawPlan(doc, room, grid, blank ? null : values, y + 4, PAGE_H - 92);

  // Måleforhold og resultat
  let ty = planBottom + 5;
  const c = room.conditions;
  const v = (s: string) => (blank ? "" : s);
  autoTable(doc, {
    startY: ty,
    margin: { left: M, right: M },
    theme: "plain",
    styles: { fontSize: 8.5, cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 }, textColor: INK, lineColor: LINE },
    head: [[{ content: "MÅLEFORHOLD", colSpan: 4, styles: { fontStyle: "bold", textColor: SOFT } }]],
    body: [
      ["Dato/tid", v(fmtDateTime(c.dateTime)), "Målt af", v(c.measuredBy)],
      ["Luxmeter/ID", v(c.meterId), "Målehøjde", blank ? "              m" : c.height != null ? `${m2(c.height)} m` : ""],
      ["Dagslys", v(c.daylight), "Indbrænding", blank ? "[  ] min. 100 timer" : c.burnIn ? "Mindst 100 timer bekræftet" : "Ikke bekræftet"],
      ["Lysstyring", { content: v(c.control), colSpan: 3 }],
    ],
    columnStyles: {
      0: { cellWidth: 26, textColor: MUTE },
      1: { cellWidth: 64 },
      2: { cellWidth: 26, textColor: MUTE },
    },
    didDrawCell: (d) => {
      if (d.section === "body") {
        doc.setDrawColor(...LINE);
        doc.setLineWidth(0.2);
        doc.line(d.cell.x, d.cell.y + d.cell.height, d.cell.x + d.cell.width, d.cell.y + d.cell.height);
      }
    },
  });
  ty = lastY(doc) + 3;

  const meanV = judgeMean(stats?.mean ?? null, room.requiredMean);
  const u0V = judgeU0(stats?.u0 ?? null, room.requiredU0);
  autoTable(doc, {
    startY: ty,
    margin: { left: M, right: M },
    theme: "plain",
    styles: { fontSize: 8.5, cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 }, textColor: INK },
    head: [[{ content: "RESULTAT", colSpan: 8, styles: { fontStyle: "bold", textColor: SOFT } }]],
    body: [
      [
        "Middel",
        blank ? "         lx" : `${fmt(stats?.mean, 0)} lx`,
        "Min.",
        blank ? "         lx" : `${fmt(stats?.min, 0)} lx`,
        "Maks.",
        blank ? "         lx" : `${fmt(stats?.max, 0)} lx`,
        "U0 = min./middel",
        blank ? "" : m2(stats?.u0),
      ],
    ],
    columnStyles: {
      0: { textColor: MUTE, cellWidth: 14 },
      2: { textColor: MUTE, cellWidth: 10 },
      4: { textColor: MUTE, cellWidth: 12 },
      6: { textColor: MUTE, cellWidth: 28 },
    },
    didParseCell: (d) => {
      if (blank || d.section !== "body") return;
      if (d.column.index === 1 && meanV !== "none") d.cell.styles.textColor = VERDICT_RGB[meanV];
      if (d.column.index === 7 && u0V !== "none") d.cell.styles.textColor = VERDICT_RGB[u0V];
      if (d.column.index === 1 || d.column.index === 7) d.cell.styles.fontStyle = "bold";
    },
  });
  ty = lastY(doc) + 2;

  doc.setFontSize(9);
  if (!blank) {
    doc.setFont("helvetica", "bold");
    setColor(doc, VERDICT_RGB[verdict]);
    const counted = stats && stats.count < stats.total ? ` (${stats.count} af ${stats.total} punkter målt)` : "";
    doc.text(`Vurdering: ${VERDICT_TEXT[verdict]}${counted}`, M + 1.5, ty + 3);
    ty += 7;
  }
  doc.setFont("helvetica", "normal");
  setColor(doc, MUTE);
  doc.text("Bemærkning:", M + 1.5, ty + 3);
  setColor(doc, INK);
  if (!blank && room.remark) {
    const lines = doc.splitTextToSize(room.remark, CONTENT_W - 26);
    doc.text(lines.slice(0, 4), M + 23, ty + 3);
  } else {
    doc.setDrawColor(...LINE);
    doc.line(M + 23, ty + 3.6, PAGE_W - M, ty + 3.6);
  }

  if (blank) {
    doc.setFontSize(7.5);
    setColor(doc, MUTE);
    doc.text(
      "Punkt = mål i cellens centrum; skriv lux på linjen. Gråt felt = randzone. Kontrollér rummål, arbejdsfelter i randzonen og armaturplacering inden måling.",
      M,
      PAGE_H - 14,
      { maxWidth: CONTENT_W },
    );
  }
}

/** Tegner rummet med randzone, målenet og (evt.) målte værdier. Returnerer bund-y. */
function drawPlan(
  doc: jsPDF,
  room: Room,
  grid: Grid,
  values: (number | null)[][] | null,
  top: number,
  maxBottom: number,
): number {
  const W = room.roomWidth!;
  const D = room.roomDepth!;
  const axisLeft = 14;
  const axisTop = 11;
  const availW = CONTENT_W - axisLeft - 4;
  const availH = maxBottom - top - axisTop;
  const s = Math.min(availW / W, availH / D);
  const w = W * s;
  const h = D * s;
  const x0 = M + axisLeft + (availW - w) / 2;
  const y0 = top + axisTop;

  // Dimensioner
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setColor(doc, INK);
  doc.text(`${m2(W)} m  /  X >`, x0 + w / 2, top + 2.5, { align: "center" });
  doc.text(`${m2(D)} m  /  Y fra toppen`, x0 - 10, y0 + h / 2, { angle: 90, align: "center" });

  // Rum og randzone
  doc.setFillColor(...BORDER_FILL);
  doc.setDrawColor(30, 50, 60);
  doc.setLineWidth(0.7);
  doc.rect(x0, y0, w, h, "FD");
  const bx = room.border * s;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.2);
  doc.rect(x0 + bx, y0 + bx, w - 2 * bx, h - 2 * bx, "FD");

  const cw = grid.spacingX * s;
  const ch = grid.spacingY * s;
  const cellMin = Math.min(cw, ch);
  const valueSize = Math.max(4.5, Math.min(10, cellMin * 0.6));
  const labelSize = Math.max(3.5, valueSize * 0.65);
  const showLabels = cellMin >= 7;

  // Akser
  doc.setFont("helvetica", "bold");
  doc.setFontSize(Math.max(5, Math.min(8.5, cellMin * 0.6)));
  setColor(doc, INK);
  for (let c = 0; c < grid.cols; c++) {
    doc.text(String(c + 1), x0 + bx + c * cw + cw / 2, y0 - 2, { align: "center" });
  }
  for (let r = 0; r < grid.rows; r++) {
    doc.text(pointLabel(r, 0).replace(/\d+$/, ""), x0 - 3, y0 + bx + r * ch + ch / 2 + 1, { align: "right" });
  }

  // Cellelinjer
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.15);
  for (let c = 1; c < grid.cols; c++) {
    const x = x0 + bx + c * cw;
    doc.line(x, y0 + bx, x, y0 + h - bx);
  }
  for (let r = 1; r < grid.rows; r++) {
    const y = y0 + bx + r * ch;
    doc.line(x0 + bx, y, x0 + w - bx, y);
  }

  // Punkter
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const cx = x0 + bx + c * cw + cw / 2;
      const cy = y0 + bx + r * ch + ch / 2;
      if (showLabels) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(labelSize);
        setColor(doc, MUTE);
        doc.text(pointLabel(r, c), cx, cy - ch * 0.18, { align: "center" });
      }
      doc.setFillColor(30, 50, 60);
      doc.circle(cx, cy, Math.min(0.45, cellMin * 0.05), "F");
      const v = values?.[r]?.[c];
      if (values && typeof v === "number") {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(valueSize);
        setColor(doc, INK);
        doc.text(fmt(v, v < 10 ? 1 : 0), cx, cy + ch * 0.28, { align: "center" });
      } else if (!values) {
        doc.setDrawColor(150, 150, 150);
        doc.setLineWidth(0.15);
        doc.line(cx - cw * 0.35, cy + ch * 0.32, cx + cw * 0.35, cy + ch * 0.32);
      }
    }
  }
  return y0 + h;
}

// ---------------------------------------------------------------------------
// Forside
// ---------------------------------------------------------------------------

function coverPage(doc: jsPDF, project: Project) {
  brandHeader(doc, project);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  setColor(doc, INK);
  doc.text("Funktionsafprøvning af belysning", M, 30);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  setColor(doc, SOFT);
  doc.text("Luxmåling · vandret belysningsstyrke", M, 37);

  autoTable(doc, {
    startY: 44,
    margin: { left: M, right: M },
    theme: "plain",
    styles: { fontSize: 9.5, cellPadding: { top: 1.4, bottom: 1.4, left: 0, right: 2 }, textColor: INK },
    columnStyles: { 0: { cellWidth: 52, textColor: MUTE } },
    body: [
      ["Projekt", project.name || "–"],
      ["Adresse", project.address || "–"],
      ["Kunde/bygherre", project.client || "–"],
      ["Kontaktperson", project.contact || "–"],
      ["Sagsnummer", project.caseNo || "–"],
      ["Ansvarlig for afprøvningen", project.inspector || "–"],
      ["Rapportdato", fmtDate(new Date().toISOString())],
    ],
  });

  let y = lastY(doc) + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  setColor(doc, INK);
  doc.text("Metode", M, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  setColor(doc, SOFT);
  const method =
    "Den vandrette belysningsstyrke er målt i et net af målepunkter efter DS/EN 12464-1:2021, afsnit 5.4. " +
    "Aktivitetsområdet er rummet fratrukket randzonen. Punktafstanden er beregnet som p = 0,2 × 5^log(d), hvor d er " +
    "den længste side af aktivitetsområdet, og der er målt i midten af hver celle. Resultatet accepteres, når den målte " +
    "middelbelysningsstyrke mindst opfylder kravet. Jf. BR18-vejledningen om funktionsafprøvning accepteres en afvigelse " +
    "på op til 10 % på grund af måleusikkerhed. U0 er forholdet mellem den laveste målte værdi og middelværdien.";
  const lines = doc.splitTextToSize(method, CONTENT_W);
  doc.text(lines, M, y + 5.5);
  y += 5.5 + lines.length * 4.1 + 4;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  setColor(doc, INK);
  doc.text("Oversigt", M, y);

  const rows = project.rooms.map((room) => {
    const { stats, verdict } = summarize(room);
    return {
      verdict,
      cells: [
        room.name || "–",
        room.roomType || "",
        room.requiredMean != null ? `${fmt(room.requiredMean)} lx` : "–",
        stats?.mean != null ? `${fmt(stats.mean)} lx` : "–",
        room.requiredU0 != null ? m2(room.requiredU0) : "–",
        m2(stats?.u0),
        VERDICT_SHORT[verdict],
      ],
    };
  });
  autoTable(doc, {
    startY: y + 3,
    margin: { left: M, right: M },
    theme: "striped",
    headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 1.8, textColor: INK },
    alternateRowStyles: { fillColor: [246, 249, 240] },
    head: [["Lokale", "Type", "Krav middel", "Målt middel", "Krav U0", "Målt U0", "Resultat"]],
    body: rows.map((r) => r.cells),
    columnStyles: { 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    didParseCell: (d) => {
      if (d.section === "body" && d.column.index === 6) {
        d.cell.styles.textColor = VERDICT_RGB[rows[d.row.index].verdict];
        d.cell.styles.fontStyle = "bold";
      }
    },
  });
  y = lastY(doc) + 6;

  const passed = rows.filter((r) => r.verdict === "pass" || r.verdict === "tolerance").length;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  setColor(doc, INK);
  doc.text(`${passed} af ${rows.length} lokaler er godkendt.`, M, y);
  y += 6;

  if (project.notes.trim()) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("Bemærkninger", M, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    setColor(doc, SOFT);
    const n = doc.splitTextToSize(project.notes, CONTENT_W);
    doc.text(n, M, y + 5);
    y += 5 + n.length * 4.1 + 3;
  }

  // Underskrift – placeres nederst, eller på ny side hvis der ikke er plads.
  if (y > PAGE_H - 55) {
    doc.addPage();
    brandHeader(doc, project);
    y = 25;
  }
  const sy = Math.max(y + 8, PAGE_H - 48);
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.3);
  doc.line(M, sy, M + 60, sy);
  doc.line(M + 80, sy, PAGE_W - M, sy);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(doc, MUTE);
  doc.text("Dato", M, sy + 4.5);
  doc.text(`Underskrift${project.inspector ? ` · ${project.inspector}` : ""}`, M + 80, sy + 4.5);

  doc.setFontSize(7.5);
  doc.text(DISCLAIMER, M, PAGE_H - 22, { maxWidth: CONTENT_W });
}

// ---------------------------------------------------------------------------

export async function buildReport(project: Project): Promise<jsPDF> {
  await loadLogo();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  coverPage(doc, project);
  for (const room of project.rooms) {
    doc.addPage();
    roomPage(doc, project, room, false);
  }
  footers(doc, "green light · Funktionsafprøvning · luxmåling");
  return doc;
}

export async function buildBlankSheets(project: Project, rooms: Room[] = project.rooms): Promise<jsPDF> {
  await loadLogo();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  rooms.forEach((room, i) => {
    if (i > 0) doc.addPage();
    roomPage(doc, project, room, true);
  });
  footers(doc, "green light · Måleark til luxmåling");
  return doc;
}
