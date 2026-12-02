/**
 * PDF-generering (jsPDF + jspdf-autotable), helt i browseren.
 *
 *   buildReport()      – færdig rapport:
 *                          1. Oversigt (liggende) – som green lights FA-skema
 *                          2. Samlet vurdering, stikprøver, fejl og udbedringer,
 *                             sensorindstillinger, luxmålinger, kriterier, metode, underskrift
 *                          3. Ny belysning (liggende)
 *                          4. Én side pr. rum med fuldt luxmålenet
 *   buildBlankForm()   – tomt FA-skema til at tage med ud (liggende).
 *   buildBlankSheets() – tomme luxmåleark (fuldt målenet).
 *
 * Bemærk: jsPDF's standardskrift kan ikke vise tegn som ✓, ≥ og sænket skrift.
 * Derfor skrives f.eks. "OK", "U0" og "min.".
 */
import jsPDF from "jspdf";
import autoTable, { type CellHookData } from "jspdf-autotable";
import type { Plan, Project, Room, Settings, TestKey, TestStatus } from "../types";
import { cropToDataUrl, renderPlanPage, type RenderedPage } from "./pdfRender";
import { pointsOnPlan, roomsOnPlan } from "./plan";
import { polygonCentroid } from "./geometry";
import { TEST_KEYS } from "../types";
import { judgeMean, judgeU0, pointLabel, resizeValues, type Grid, type Verdict } from "./grid";
import { fmt, fmtDate, fmtDateTime } from "./format";
import { summarize, totalFixtures } from "./room";
import { VERDICT_SHORT, VERDICT_TEXT } from "./verdict";
import { fixtureLetter, METHOD_TEXT, MOUNTING_OPTIONS } from "./defaults";
import {
  effectiveStatus,
  isDone,
  isRequired,
  projectProgress,
  sampleGroups,
  STATUS_SHORT,
  STATUS_TEXT,
  testDef,
} from "./tests";

const M = 15; // margen

type RGB = [number, number, number];
const BRAND: RGB = [159, 195, 74];
const BRAND_DARK: RGB = [74, 94, 31];
const INK: RGB = [15, 26, 10];
const SOFT: RGB = [61, 74, 51];
const MUTE: RGB = [107, 116, 102];
const LINE: RGB = [214, 222, 205];
const BORDER_FILL: RGB = [236, 240, 231];
const REQUIRED_FILL: RGB = [232, 241, 209];
const STRIPE: RGB = [246, 249, 240];
const VERDICT_RGB: Record<Verdict, RGB> = {
  pass: [44, 106, 54],
  tolerance: [133, 92, 28],
  fail: [148, 42, 51],
  incomplete: [107, 116, 102],
  none: [107, 116, 102],
  noreq: [133, 92, 28],
};
const STATUS_RGB: Record<TestStatus, RGB> = {
  ok: [44, 106, 54],
  fail: [148, 42, 51],
  fixed: [133, 92, 28],
  na: [107, 116, 102],
};
const MISSING_RGB: RGB = [201, 144, 47];

const STANDARD_LINE = "DS/EN 12464-1:2021, afsnit 5.4 · Vandret belysningsstyrke";

const pw = (doc: jsPDF) => doc.internal.pageSize.getWidth();
const ph = (doc: jsPDF) => doc.internal.pageSize.getHeight();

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

/** Logo, projektnavn og grøn linje øverst. Returnerer y under headeren. */
function brandHeader(doc: jsPDF, project: Project): number {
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
  if (right) doc.text(right, pw(doc) - M, 11, { align: "right" });
  doc.setDrawColor(...BRAND);
  doc.setLineWidth(0.6);
  doc.line(M, 13.5, pw(doc) - M, 13.5);
  return 20;
}

function footers(doc: jsPDF, label: string) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    setColor(doc, MUTE);
    doc.text(label, M, ph(doc) - 8);
    doc.text(`Side ${i} af ${n}`, pw(doc) - M, ph(doc) - 8, { align: "right" });
  }
}

function heading(doc: jsPDF, text: string, y: number, size = 11): number {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(size);
  setColor(doc, INK);
  doc.text(text, M, y);
  return y + 3;
}

/** Sørger for plads til mindst `need` mm. Laver ellers en ny stående side. */
function ensureSpace(doc: jsPDF, project: Project, y: number, need: number): number {
  if (y + need <= ph(doc) - 18) return y;
  doc.addPage("a4", "portrait");
  return brandHeader(doc, project) + 4;
}

/** Fælles tabelopsætning, så tabeller der fortsætter på en ny side får header. */
function tableBase(project: Project) {
  return {
    margin: { left: M, right: M, top: 20, bottom: 16 },
    didDrawPage: (d: { pageNumber: number; doc: jsPDF }) => {
      if (d.pageNumber > 1) brandHeader(d.doc, project);
    },
  };
}


/** Kolonneoverskrift med samme justering som tallene under den. */
const hr = (content: string) => ({ content, styles: { halign: "right" as const } });
const hc = (content: string) => ({ content, styles: { halign: "center" as const } });

function m2(n: number | null | undefined) {
  return fmt(n, 2);
}
function cm1(n: number) {
  return fmt(n * 100, 1);
}

function luxSummaryText(room: Room): string {
  const { stats, method } = summarize(room);
  if (!stats || stats.count === 0) return "";
  return `${fmt(stats.mean)} lx${method === "points" ? " (vejl.)" : ""}`;
}

// ---------------------------------------------------------------------------
// 1. Oversigt – liggende, som green lights FA-skema
// ---------------------------------------------------------------------------

function overviewPage(doc: jsPDF, project: Project, settings: Settings, blank: boolean) {
  const W = pw(doc);
  let y = brandHeader(doc, project);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  setColor(doc, INK);
  doc.text("Funktionsafprøvning", M, y + 3);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(doc, MUTE);
  const meta = [
    project.date && !blank ? `Dato: ${fmtDate(project.date)}` : "Dato: ____________",
    project.revised && !blank ? `Revideret: ${project.revised}` : "",
  ]
    .filter(Boolean)
    .join("     ");
  doc.text(meta, W - M, y + 3, { align: "right" });
  y += 7;

  // Projektinfo (venstre), firma (midt), kontroller (højre)
  const infoW = 95;
  const companyW = 52;
  const testsX = M + infoW + companyW + 6;
  autoTable(doc, {
    startY: y,
    margin: { left: M, right: W - M - infoW },
    theme: "plain",
    styles: { fontSize: 8, cellPadding: { top: 0.9, bottom: 0.9, left: 1.5, right: 1.5 }, textColor: INK, lineColor: LINE, lineWidth: 0.1 },
    columnStyles: { 0: { cellWidth: 22, fontStyle: "bold" } },
    body: [
      ["Kunde", project.client],
      ["Projekt", project.name],
      ["Adresse", project.address],
      ["Kontakt", project.contact],
      ["Sagsnr.", project.caseNo],
      ["Note", project.notes],
    ].map(([a, b]) => [a, blank && !b ? "" : b || ""]),
  });
  const infoBottom = lastY(doc);

  const c = settings.company;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setColor(doc, SOFT);
  const companyLines = [c.name, c.address, c.city, c.phone && `Tlf.: ${c.phone}`, c.email, c.web].filter(Boolean) as string[];
  doc.text(companyLines, M + infoW + 3 + companyW / 2, y + 4, { align: "center", lineHeightFactor: 1.35 });

  autoTable(doc, {
    startY: y,
    margin: { left: testsX, right: M },
    theme: "plain",
    styles: { fontSize: 7.5, cellPadding: { top: 0.8, bottom: 0.8, left: 1.5, right: 1.5 }, textColor: INK },
    headStyles: { fillColor: BRAND_DARK, textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: STRIPE },
    columnStyles: { 0: { cellWidth: 6, fontStyle: "bold" }, 2: { halign: "right", cellWidth: 30 } },
    head: [["", "Kontrol", hr("Metode")]],
    body: settings.tests.map((t) => [t.key, t.name, METHOD_TEXT[t.method]]),
  });
  y = Math.max(infoBottom, lastY(doc)) + 5;

  // Hovedtabel
  const statusCell = (room: Room, k: TestKey) => {
    if (blank) return "";
    const s = effectiveStatus(room, k);
    if (s) return STATUS_SHORT[s];
    return isRequired(room, k, settings) ? "Mgl." : "";
  };
  const body = project.rooms.map((room, i) => [
    String(i + 1),
    room.drawing,
    room.name,
    room.requiredMean != null ? fmt(room.requiredMean) : "",
    ...TEST_KEYS.map((k) => statusCell(room, k)),
    blank ? "" : luxSummaryText(room),
    room.notes,
  ]);
  if (blank) {
    const n = project.rooms.length;
    for (let i = n; i < Math.max(n + 5, 16); i++) body.push([String(i + 1), "", "", "", ...TEST_KEYS.map(() => ""), "", ""]);
  }

  autoTable(doc, {
    ...tableBase(project),
    startY: y,
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 1.4, textColor: INK, lineColor: LINE, lineWidth: 0.15, minCellHeight: blank ? 7 : 0, valign: "middle" },
    headStyles: { fillColor: BRAND_DARK, textColor: 255, fontStyle: "bold", halign: "center" },
    head: [["Linje", "Tegning", "Område/rumbeskrivelse", "Luxkrav", ...TEST_KEYS, "Målt lux", "Noter"]],
    body,
    columnStyles: {
      0: { cellWidth: 11, halign: "center" },
      1: { cellWidth: 18 },
      2: { cellWidth: 52 },
      3: { cellWidth: 15, halign: "right" },
      ...Object.fromEntries(TEST_KEYS.map((_, i) => [4 + i, { cellWidth: 12, halign: "center" as const, fontStyle: "bold" as const }])),
      10: { cellWidth: 24, halign: "right" },
    },
    didParseCell: (d: CellHookData) => {
      if (d.section !== "body") return;
      const ci = d.column.index;
      const room = project.rooms[d.row.index];
      if (!room || ci < 4 || ci > 9) return;
      const k = TEST_KEYS[ci - 4];
      if (isRequired(room, k, settings)) d.cell.styles.fillColor = REQUIRED_FILL;
      if (blank) return;
      const s = effectiveStatus(room, k);
      if (s) d.cell.styles.textColor = STATUS_RGB[s];
      else if (isRequired(room, k, settings)) d.cell.styles.textColor = MISSING_RGB;
    },
  });
  y = lastY(doc) + 4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setColor(doc, MUTE);
  const legend = blank
    ? "Grønt felt = skal udføres. Skriv OK, Fejl, Udb. (fejl udbedret og testet igen) eller IR (ikke relevant). Lux skrives i Noter eller på et luxmåleark."
    : "OK = godkendt · Fejl = fejl fundet · Udb. = fejl udbedret og testet igen · IR = ikke relevant · Mgl. = mangler · Grønt felt = skal udføres · Tomt felt = ikke krævet · (vejl.) = vejledende stikprøvemåling";
  if (y < ph(doc) - 14) doc.text(legend, M, y, { maxWidth: W - 2 * M });
}

// ---------------------------------------------------------------------------
// 2. Samlet vurdering m.m. – stående
// ---------------------------------------------------------------------------

function summaryPages(doc: jsPDF, project: Project, settings: Settings) {
  let y = brandHeader(doc, project) + 4;
  y = heading(doc, "Samlet vurdering", y, 14) + 3;

  const prog = projectProgress(project, settings);
  const openFails = prog.failed;
  const missing = prog.required - prog.done - prog.failed;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  const ok = missing === 0 && openFails === 0 && prog.required > 0;
  setColor(doc, ok ? VERDICT_RGB.pass : VERDICT_RGB.fail);
  const conclusion = ok
    ? "Alle krævede kontroller er udført og godkendt."
    : [
        missing > 0 ? `${missing} ${missing === 1 ? "krævet kontrol mangler" : "krævede kontroller mangler"}` : "",
        openFails > 0 ? `${openFails} ${openFails === 1 ? "kontrol har en fejl, der ikke er udbedret" : "kontroller har fejl, der ikke er udbedret"}` : "",
      ]
        .filter(Boolean)
        .join(", og ") + ".";
  doc.text(conclusion, M, y + 2);
  y += 6;

  const base = tableBase(project);
  const small = { fontSize: 8.5, cellPadding: 1.6, textColor: INK, lineColor: LINE };

  // Kontroller
  autoTable(doc, {
    ...base,
    startY: y,
    theme: "striped",
    headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
    alternateRowStyles: { fillColor: STRIPE },
    styles: small,
    head: [["Kontrol", "Metode", hc("Skal udføres"), hc("Udført"), hc("OK"), hc("Udbedret"), hc("Fejl"), hc("Ikke relevant")]],
    body: settings.tests.map((t) => {
      const req = project.rooms.filter((r) => isRequired(r, t.key, settings));
      const st = req.map((r) => effectiveStatus(r, t.key));
      const count = (s: TestStatus) => st.filter((x) => x === s).length;
      return [
        `${t.key} · ${t.name}`,
        METHOD_TEXT[t.method],
        String(req.length),
        String(st.filter(isDone).length),
        String(count("ok")),
        String(count("fixed")),
        String(count("fail")),
        String(count("na")),
      ];
    }),
    columnStyles: Object.fromEntries([2, 3, 4, 5, 6, 7].map((i) => [i, { halign: "center" as const }])),
  });
  y = lastY(doc) + 7;

  // Stikprøver
  const sampleTests = settings.tests.filter((t) => t.method === "sample");
  if (sampleTests.length) {
    y = ensureSpace(doc, project, y, 30);
    y = heading(doc, "Stikprøver", y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    setColor(doc, SOFT);
    doc.text(
      `Mindst ${fmt(settings.samplePercent)} % af de relevante rum, rundet op. For sensor og dagslysregulering regnet pr. sensortype.`,
      M,
      y + 2,
    );
    autoTable(doc, {
      ...base,
      startY: y + 4,
      theme: "striped",
      headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      alternateRowStyles: { fillColor: STRIPE },
      styles: small,
      head: [["Kontrol", "Gruppe", hc("Relevante rum"), hc("Mindst"), hc("Udvalgt"), hc("Opfyldt")]],
      body: sampleTests.flatMap((t) => {
        const groups = sampleGroups(project, t.key, settings);
        if (groups.length === 0) return [[`${t.key} · ${t.name}`, "Ingen relevante rum", "0", "0", "0", "–"]];
        return groups.map((g) => [
          `${t.key} · ${t.name}`,
          g.label,
          String(g.rooms.length),
          String(g.min),
          String(g.selected),
          g.selected >= g.min ? "Ja" : "Nej",
        ]);
      }),
      columnStyles: Object.fromEntries([2, 3, 4, 5].map((i) => [i, { halign: "center" as const }])),
      didParseCell: (d) => {
        if (d.section === "body" && d.column.index === 5) {
          d.cell.styles.textColor = d.cell.raw === "Nej" ? VERDICT_RGB.fail : VERDICT_RGB.pass;
          d.cell.styles.fontStyle = "bold";
        }
      },
    });
    y = lastY(doc) + 7;
  }

  // Fejl og udbedringer
  const issues: string[][] = [];
  project.rooms.forEach((room, i) => {
    for (const k of TEST_KEYS) {
      const s = effectiveStatus(room, k);
      if (s !== "fail" && s !== "fixed") continue;
      const res = room.tests[k];
      let found = res?.note ?? "";
      if (k === "F" && !found) {
        const st = summarize(room).stats;
        found = `Målt middel ${fmt(st?.mean)} lx, krav ${fmt(room.requiredMean)} lx`;
      }
      issues.push([String(i + 1), room.name, `${k} · ${testDef(settings, k).name}`, found, res?.fix ?? "", STATUS_TEXT[s]]);
    }
  });
  y = ensureSpace(doc, project, y, 25);
  y = heading(doc, "Fejl og udbedringer", y);
  if (issues.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    setColor(doc, SOFT);
    doc.text("Der er ikke registreret fejl.", M, y + 3);
    y += 10;
  } else {
    autoTable(doc, {
      ...base,
      startY: y + 1,
      theme: "striped",
      headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      alternateRowStyles: { fillColor: STRIPE },
      styles: small,
      head: [[hc("Linje"), "Rum", "Kontrol", "Fundet", "Rettet", "Status"]],
      body: issues,
      columnStyles: { 0: { cellWidth: 11, halign: "center" }, 1: { cellWidth: 28 }, 2: { cellWidth: 36 }, 5: { cellWidth: 20, fontStyle: "bold" } },
      didParseCell: (d) => {
        if (d.section === "body" && d.column.index === 5) d.cell.styles.textColor = d.cell.raw === "Fejl" ? STATUS_RGB.fail : STATUS_RGB.fixed;
      },
    });
    y = lastY(doc) + 7;
  }

  // Sensorindstillinger
  const sensorRooms = project.rooms.map((r, i) => ({ r, i })).filter(({ r }) => r.sensorTypeId);
  if (sensorRooms.length) {
    y = ensureSpace(doc, project, y, 25);
    y = heading(doc, "Sensorer", y);
    autoTable(doc, {
      ...base,
      startY: y + 1,
      theme: "striped",
      headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      alternateRowStyles: { fillColor: STRIPE },
      styles: small,
      head: [[hc("Linje"), "Rum", "Sensortype", hr("Efterløbstid"), hr("Luxtærskel"), "Kontrol B"]],
      body: sensorRooms.map(({ r, i }) => {
        const s = effectiveStatus(r, "B");
        return [
          String(i + 1),
          r.name,
          project.sensorTypes.find((t) => t.id === r.sensorTypeId)?.name ?? "",
          r.sensorDelayMin != null ? `${fmt(r.sensorDelayMin, r.sensorDelayMin % 1 ? 1 : 0)} min` : "",
          r.sensorThresholdLux != null ? `${fmt(r.sensorThresholdLux)} lx` : "",
          s ? STATUS_TEXT[s] : isRequired(r, "B", settings) ? "Mangler" : "Ikke krævet",
        ];
      }),
      columnStyles: { 0: { cellWidth: 11, halign: "center" }, 3: { halign: "right" }, 4: { halign: "right" } },
    });
    y = lastY(doc) + 7;
  }

  // Luxmålinger
  const luxRooms = project.rooms.map((r, i) => ({ r, i, s: summarize(r) })).filter(({ s }) => s.stats && s.stats.count > 0);
  if (luxRooms.length) {
    y = ensureSpace(doc, project, y, 25);
    y = heading(doc, "Luxmålinger", y);
    autoTable(doc, {
      ...base,
      startY: y + 1,
      theme: "striped",
      headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      alternateRowStyles: { fillColor: STRIPE },
      styles: small,
      head: [[hc("Linje"), "Rum", "Metode", hr("Krav"), hr("Middel"), hr("Min."), hr("U0"), "Vurdering"]],
      body: luxRooms.map(({ r, i, s }) => [
        String(i + 1),
        r.name,
        s.method === "points"
          ? `Stikprøve: ${r.luxPoints.filter((v) => v != null).map((v) => fmt(v)).join(" / ")}`
          : `Fuldt net, ${s.stats!.total} punkter`,
        r.requiredMean != null ? `${fmt(r.requiredMean)} lx` : "–",
        `${fmt(s.stats!.mean)} lx`,
        `${fmt(s.stats!.min)} lx`,
        s.method === "grid" ? m2(s.stats!.u0) : "–",
        VERDICT_SHORT[s.verdict] + (s.method === "points" && s.verdict !== "none" ? " (vejl.)" : ""),
      ]),
      columnStyles: { 0: { cellWidth: 11, halign: "center" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
      didParseCell: (d) => {
        if (d.section === "body" && d.column.index === 7) {
          d.cell.styles.textColor = VERDICT_RGB[luxRooms[d.row.index].s.verdict];
          d.cell.styles.fontStyle = "bold";
        }
      },
    });
    y = lastY(doc) + 7;
  }

  // Kriterier
  y = ensureSpace(doc, project, y, 30);
  y = heading(doc, "Kriterier", y);
  autoTable(doc, {
    ...base,
    startY: y + 1,
    theme: "plain",
    styles: { ...small, cellPadding: { top: 1.4, bottom: 1.4, left: 0, right: 2 } },
    columnStyles: { 0: { cellWidth: 55, fontStyle: "bold" } },
    body: settings.tests.map((t) => [`${t.key} · ${t.name}`, t.criteria]),
  });
  y = lastY(doc) + 7;

  // Metode
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const methodLines = doc.splitTextToSize(settings.methodText, pw(doc) - 2 * M);
  y = ensureSpace(doc, project, y, 10 + methodLines.length * 3.8);
  y = heading(doc, "Metode", y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(doc, SOFT);
  doc.text(methodLines, M, y + 2.5);
  y += 2.5 + methodLines.length * 3.8 + 5;

  // Underskrift og ansvarsfraskrivelse
  doc.setFontSize(7.5);
  const discLines = doc.splitTextToSize(settings.disclaimer, pw(doc) - 2 * M);
  y = ensureSpace(doc, project, y, 30 + discLines.length * 3.4);
  const sy = Math.max(y + 12, ph(doc) - 50);
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.3);
  doc.line(M, sy, M + 60, sy);
  doc.line(M + 80, sy, pw(doc) - M, sy);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  setColor(doc, MUTE);
  doc.text("Dato", M, sy + 4.5);
  doc.text(`Underskrift${project.inspector ? ` · ${project.inspector}` : ""}`, M + 80, sy + 4.5);
  doc.setFontSize(7.5);
  doc.text(discLines, M, sy + 14);
}

// ---------------------------------------------------------------------------
// 3. Ny belysning – liggende
// ---------------------------------------------------------------------------

function fixturesPage(doc: jsPDF, project: Project) {
  let y = brandHeader(doc, project) + 4;
  y = heading(doc, "Ny belysning", y, 14) + 2;
  const base = tableBase(project);
  const types = project.fixtureTypes;

  if (types.length) {
    const totals = types.map((f) => project.rooms.reduce((a, r) => a + (r.fixtureCounts[f.id] || 0), 0));
    const sumCount = totals.reduce((a, b) => a + b, 0);
    const sumWatt = types.reduce((a, f, i) => a + totals[i] * (f.wattage || 0), 0);
    autoTable(doc, {
      ...base,
      startY: y,
      theme: "striped",
      headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      footStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8 },
      alternateRowStyles: { fillColor: STRIPE },
      styles: { fontSize: 8.5, cellPadding: 1.6, textColor: INK },
      head: [[hc("Type"), "Typenavn", hr("Wattage"), "Styring", hr("Antal i alt"), hr("Effekt i alt")]],
      body: types.map((f, i) => [
        fixtureLetter(i),
        f.name,
        f.wattage != null ? `${fmt(f.wattage)} W` : "",
        f.control,
        fmt(totals[i]),
        f.wattage != null ? `${fmt(totals[i] * f.wattage)} W` : "",
      ]),
      foot: [["", "I alt", "", "", hr(fmt(sumCount)), hr(sumWatt ? `${fmt(sumWatt)} W` : "")]],
      columnStyles: { 0: { cellWidth: 12, halign: "center", fontStyle: "bold" }, 2: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    });
    y = lastY(doc) + 7;
  }

  const yes = (b: boolean) => (b ? "X" : "");
  const body = project.rooms.map((r, i) => [
    String(i + 1),
    r.name,
    ...types.map((f) => (r.fixtureCounts[f.id] ? fmt(r.fixtureCounts[f.id]) : "")),
    yes(r.install.lb),
    yes(r.install.oneToOne),
    r.install.mounting,
    r.install.suspensions != null ? fmt(r.install.suspensions) : "",
    yes(r.install.switchBlanked),
    r.install.pushButtons != null ? fmt(r.install.pushButtons) : "",
  ]);
  const sum = (f: (r: Room) => number) => project.rooms.reduce((a, r) => a + f(r), 0);
  const mountAll = MOUNTING_OPTIONS.map((o) => o.key)
    .filter((k) => project.rooms.some((r) => r.install.mounting.includes(k)))
    .join("");
  const foot = [
    "",
    "I alt",
    ...types.map((f) => fmt(sum((r) => r.fixtureCounts[f.id] || 0))),
    fmt(sum((r) => (r.install.lb ? 1 : 0))),
    fmt(sum((r) => (r.install.oneToOne ? 1 : 0))),
    mountAll,
    fmt(sum((r) => r.install.suspensions || 0)),
    fmt(sum((r) => (r.install.switchBlanked ? 1 : 0))),
    fmt(sum((r) => r.install.pushButtons || 0)),
  ];
  const firstInfo = 2 + types.length;
  autoTable(doc, {
    ...base,
    startY: y,
    theme: "grid",
    headStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8, halign: "center" },
    footStyles: { fillColor: BRAND_DARK, textColor: 255, fontSize: 8, halign: "center" },
    styles: { fontSize: 8, cellPadding: 1.4, textColor: INK, lineColor: LINE, lineWidth: 0.15, halign: "center" },
    head: [["Linje", "Område/rumbeskrivelse", ...types.map((_, i) => fixtureLetter(i)), "LB", "1/1", "Mont", "Oph", "Afbr", "Tryk"]],
    body,
    foot: [foot],
    columnStyles: { 0: { cellWidth: 11 }, 1: { halign: "left", cellWidth: 55 } },
    didParseCell: (d) => {
      if (d.section === "body" && d.column.index >= firstInfo) d.cell.styles.fillColor = STRIPE;
    },
  });
  y = lastY(doc) + 4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setColor(doc, MUTE);
  doc.text(
    "LB = lysberegning findes i materialet · 1/1 = en-til-en-udskiftning (armatur ned, nyt op) · Mont = N nedhængt, P påbygget, I indbygget, V væghængt · Oph = antal ophæng (sæt) · Afbr = afbryder afblændes · Tryk = antal tryk/paneler",
    M,
    y + 2,
    { maxWidth: pw(doc) - 2 * M },
  );
}

// ---------------------------------------------------------------------------
// 4. Rumside med fuldt luxmålenet (også tomme luxmåleark)
// ---------------------------------------------------------------------------

type PlanImages = Map<string, RenderedPage>;

async function loadPlanImages(project: Project, plans: Plan[] = project.plans): Promise<PlanImages> {
  const out: PlanImages = new Map();
  for (const plan of plans) {
    try {
      out.set(plan.id, await renderPlanPage(plan.id, plan.pageIndex));
    } catch {
      // Filen findes ikke på enheden – tegningen springes over.
    }
  }
  return out;
}

function roomPage(doc: jsPDF, project: Project, room: Room, blank: boolean, images: PlanImages) {
  brandHeader(doc, project);
  const PAGE_W = pw(doc);
  const PAGE_H = ph(doc);
  const CONTENT_W = PAGE_W - 2 * M;
  const { grid, stats, verdict } = summarize({ ...room, luxMethod: "grid" });
  const line = project.rooms.findIndex((r) => r.id === room.id) + 1;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setColor(doc, SOFT);
  doc.text(`${(project.name || "Projekt").toUpperCase()} / LUXMÅLING${line > 0 ? ` / LINJE ${line}` : ""}`, M, 22);

  doc.setFontSize(20);
  setColor(doc, INK);
  const title = [room.name || "Rum uden navn", room.roomType].filter(Boolean).join("  |  ");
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
  const plan = room.plan ? project.plans.find((x) => x.id === room.plan!.planId) : undefined;
  const planImg = plan ? images.get(plan.id) : undefined;
  const layout = summarize({ ...room, luxMethod: "grid" }).layout;
  doc.setFont("helvetica", "bold");
  doc.text(
    layout
      ? `Rummål (omskrevet): ${m2(layout.width)} × ${m2(layout.depth)} m${layout.isRect ? "" : " · fri form"}   |   Aktivitetsområde: ${m2(grid.areaWidth)} × ${m2(grid.areaDepth)} m`
      : `Rummål: ${m2(room.roomWidth)} × ${m2(room.roomDepth)} m   |   Aktivitetsområde: ${m2(grid.areaWidth)} × ${m2(grid.areaDepth)} m`,
    M,
    y,
  );
  doc.setFont("helvetica", "normal");
  y += 5;
  doc.text(
    `Net: ${grid.cols} kolonner × ${grid.rows} rækker = ${layout ? `${layout.active} punkter i rummet` : `${grid.cols * grid.rows} punkter`}   |   Krav: ${reqParts.join(", ") || "ikke angivet"}`,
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
    layout
      ? `Placering: se punkterne på tegningen "${plan?.name ?? ""}".${layout.isRect ? "" : " Punkter uden for rummet og i randzonen er udeladt."}`
      : `Første punkt A1: ${cm1(grid.firstX)} cm fra venstre væg og ${cm1(grid.firstY)} cm fra øverste væg.`,
    M,
    y,
  );
  y += 4;

  const values = resizeValues(room.values, grid.rows, grid.cols);
  const planBottom =
    plan && planImg && layout
      ? drawPlanCrop(doc, room, plan, planImg, blank ? null : values, y + 4, PAGE_H - 92)
      : drawPlan(doc, room, grid, blank ? null : values, y + 4, PAGE_H - 92);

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
function drawPlan(doc: jsPDF, room: Room, grid: Grid, values: (number | null)[][] | null, top: number, maxBottom: number): number {
  const CONTENT_W = pw(doc) - 2 * M;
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

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  setColor(doc, INK);
  doc.text(`${m2(W)} m  /  X >`, x0 + w / 2, top + 2.5, { align: "center" });
  doc.text(`${m2(D)} m  /  Y fra toppen`, x0 - 10, y0 + h / 2, { angle: 90, align: "center" });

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

  doc.setFont("helvetica", "bold");
  doc.setFontSize(Math.max(5, Math.min(8.5, cellMin * 0.6)));
  setColor(doc, INK);
  for (let c = 0; c < grid.cols; c++) doc.text(String(c + 1), x0 + bx + c * cw + cw / 2, y0 - 2, { align: "center" });
  for (let r = 0; r < grid.rows; r++) {
    doc.text(pointLabel(r, 0).replace(/\d+$/, ""), x0 - 3, y0 + bx + r * ch + ch / 2 + 1, { align: "right" });
  }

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

/** Udsnit af plantegningen med rummet, målepunkter og (evt.) værdier. Returnerer bund-y. */
function drawPlanCrop(
  doc: jsPDF,
  room: Room,
  plan: Plan,
  img: RenderedPage,
  values: (number | null)[][] | null,
  top: number,
  maxBottom: number,
): number {
  const CONTENT_W = pw(doc) - 2 * M;
  const poly = room.plan!.polygon;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const bw = Math.max(...xs) - Math.min(...xs);
  const bh = Math.max(...ys) - Math.min(...ys);
  const pad = Math.max(bw, bh) * 0.1;
  const cx0 = Math.max(0, Math.min(...xs) - pad);
  const cy0 = Math.max(0, Math.min(...ys) - pad);
  const cw = Math.min(plan.width, Math.max(...xs) + pad) - cx0;
  const ch = Math.min(plan.height, Math.max(...ys) + pad) - cy0;
  const s = Math.min(CONTENT_W / cw, (maxBottom - top) / ch);
  const w = cw * s;
  const h = ch * s;
  const x0 = M + (CONTENT_W - w) / 2;
  const y0 = top;
  doc.addImage(cropToDataUrl(img, cx0, cy0, cw, ch), "JPEG", x0, y0, w, h);
  doc.setDrawColor(200, 205, 195);
  doc.setLineWidth(0.2);
  doc.rect(x0, y0, w, h);
  const X = (ux: number) => x0 + (ux - cx0) * s;
  const Y = (uy: number) => y0 + (uy - cy0) * s;

  doc.setDrawColor(...BRAND_DARK);
  doc.setLineWidth(0.6);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    doc.line(X(a[0]), Y(a[1]), X(b[0]), Y(b[1]));
  }

  const pts = pointsOnPlan(room, plan);
  if (!pts) return y0 + h;
  let cell = Infinity;
  if (pts.pts[0]?.length > 1) cell = Math.hypot(pts.pts[0][1][0] - pts.pts[0][0][0], pts.pts[0][1][1] - pts.pts[0][0][1]) * s;
  if (pts.pts.length > 1) cell = Math.min(cell, Math.hypot(pts.pts[1][0][0] - pts.pts[0][0][0], pts.pts[1][0][1] - pts.pts[0][0][1]) * s);
  if (!Number.isFinite(cell)) cell = 10;
  const valueSize = Math.max(4.5, Math.min(9, cell * 0.55));
  const labelSize = Math.max(3.5, valueSize * 0.65);
  pts.pts.forEach((row, r) =>
    row.forEach((q, c) => {
      if (!pts.mask[r][c]) return;
      const px = X(q[0]);
      const py = Y(q[1]);
      doc.setFillColor(30, 50, 60);
      doc.circle(px, py, Math.min(0.5, cell * 0.05), "F");
      if (cell >= 7) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(labelSize);
        setColor(doc, MUTE);
        doc.text(pointLabel(r, c), px, py - cell * 0.16, { align: "center" });
      }
      const v = values?.[r]?.[c];
      if (values && typeof v === "number") {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(valueSize);
        setColor(doc, INK);
        doc.text(fmt(v, v < 10 ? 1 : 0), px, py + cell * 0.28, { align: "center" });
      } else if (!values) {
        doc.setDrawColor(120, 120, 120);
        doc.setLineWidth(0.15);
        doc.line(px - cell * 0.3, py + cell * 0.3, px + cell * 0.3, py + cell * 0.3);
      }
    }),
  );
  return y0 + h;
}

/** Hele plantegningen med rum, linjenumre, sensorer og armaturer. */
function planOverviewPage(doc: jsPDF, project: Project, plan: Plan, img: RenderedPage) {
  let y = brandHeader(doc, project) + 2;
  y = heading(doc, `Plantegning: ${plan.name || "uden navn"}`, y + 2, 13) + 2;
  const W = pw(doc) - 2 * M;
  const H = ph(doc) - y - 24;
  const s = Math.min(W / plan.width, H / plan.height);
  const w = plan.width * s;
  const h = plan.height * s;
  const x0 = M + (W - w) / 2;
  const y0 = y;
  doc.addImage(cropToDataUrl(img, 0, 0, plan.width, plan.height, 0.8), "JPEG", x0, y0, w, h);
  doc.setDrawColor(200, 205, 195);
  doc.setLineWidth(0.2);
  doc.rect(x0, y0, w, h);
  const X = (ux: number) => x0 + ux * s;
  const Y = (uy: number) => y0 + uy * s;

  const rooms = roomsOnPlan(project, plan.id);
  for (const r of rooms) {
    const poly = r.plan!.polygon;
    doc.setDrawColor(...BRAND_DARK);
    doc.setLineWidth(0.5);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      doc.line(X(a[0]), Y(a[1]), X(b[0]), Y(b[1]));
    }
    const [cx, cy] = polygonCentroid(poly);
    const no = String(project.rooms.findIndex((x) => x.id === r.id) + 1);
    doc.setFillColor(...BRAND_DARK);
    doc.circle(X(cx), Y(cy), 2.6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(255, 255, 255);
    doc.text(no, X(cx), Y(cy) + 1, { align: "center" });
  }
  for (const m of plan.markers) {
    const mx = X(m.x);
    const my = Y(m.y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.5);
    if (m.kind === "sensor") {
      doc.setFillColor(76, 143, 245);
      doc.circle(mx, my, 1.5, "F");
      doc.setTextColor(255, 255, 255);
      doc.text("S", mx, my + 0.8, { align: "center" });
    } else {
      const i = project.fixtureTypes.findIndex((f) => f.id === m.typeId);
      doc.setFillColor(...BRAND);
      doc.rect(mx - 1.4, my - 1.4, 2.8, 2.8, "F");
      doc.setTextColor(255, 255, 255);
      doc.text(i >= 0 ? fixtureLetter(i) : "?", mx, my + 0.8, { align: "center" });
    }
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setColor(doc, MUTE);
  const scale = plan.scale
    ? plan.scale.method === "ratio"
      ? `Målestok 1:${fmt(plan.scale.ratio)}`
      : `Målestok sat ud fra mål på ${fmt(plan.scale.lineMeters, 2)} m`
    : "Målestok ikke sat";
  doc.text(
    `Tal i grøn cirkel = linjenummer i oversigten · S = sensor · Bogstav i grøn firkant = armaturtype · ${scale} · Fil: ${plan.fileName}`,
    M,
    y0 + h + 5,
    { maxWidth: W },
  );
}

// ---------------------------------------------------------------------------

export async function buildReport(project: Project, settings: Settings): Promise<jsPDF> {
  await loadLogo();
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  overviewPage(doc, project, settings, false);

  doc.addPage("a4", "portrait");
  summaryPages(doc, project, settings);

  const hasFixtureData =
    project.fixtureTypes.length > 0 ||
    project.rooms.some((r) => totalFixtures(r) > 0 || Object.values(r.install).some((v) => v !== false && v !== null && v !== ""));
  if (hasFixtureData) {
    doc.addPage("a4", "landscape");
    fixturesPage(doc, project);
  }

  const images = await loadPlanImages(project);
  for (const plan of project.plans) {
    const img = images.get(plan.id);
    if (!img || (roomsOnPlan(project, plan.id).length === 0 && plan.markers.length === 0)) continue;
    doc.addPage("a4", plan.width >= plan.height ? "landscape" : "portrait");
    planOverviewPage(doc, project, plan, img);
  }

  for (const room of project.rooms) {
    const s = summarize(room);
    if (s.method !== "grid" || !s.grid || !s.stats || s.stats.count === 0) continue;
    doc.addPage("a4", "portrait");
    roomPage(doc, project, room, false, images);
  }
  footers(doc, `${settings.company.name} · Funktionsafprøvning`);
  return doc;
}

export async function buildBlankForm(project: Project, settings: Settings): Promise<jsPDF> {
  await loadLogo();
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  overviewPage(doc, project, settings, true);
  footers(doc, `${settings.company.name} · FA-skema`);
  return doc;
}

export async function buildBlankSheets(project: Project, rooms: Room[] = project.rooms): Promise<jsPDF> {
  await loadLogo();
  const images = await loadPlanImages(
    project,
    project.plans.filter((pl) => rooms.some((r) => r.plan?.planId === pl.id)),
  );
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  rooms.forEach((room, i) => {
    if (i > 0) doc.addPage("a4", "portrait");
    roomPage(doc, project, room, true, images);
  });
  footers(doc, "Måleark til luxmåling");
  return doc;
}
