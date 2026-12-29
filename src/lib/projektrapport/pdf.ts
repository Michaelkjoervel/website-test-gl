// =============================================================================
// projektrapport/pdf
// -----------------------------------------------------------------------------
// PDF-udgave af projektrapporten med samme indhold og rækkefølge som
// Excel-skabelonen, i green lights layout (jsPDF + jspdf-autotable).
// =============================================================================

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { MATERIALS, formatDkDate, reportFileBase, type ProjectReport } from "./types";
import { checkReport, withDeferredPlaceholders } from "./check";

const C = {
  green: [159, 195, 74] as [number, number, number],
  greenDark: [101, 128, 42] as [number, number, number],
  ink: [15, 26, 10] as [number, number, number],
  inkSoft: [60, 70, 50] as [number, number, number],
  inkMute: [110, 116, 100] as [number, number, number],
  line: [220, 226, 205] as [number, number, number],
  soft: [244, 248, 232] as [number, number, number],
};

const dash = (s: string | undefined | null) => (s ?? "").trim() || "–";
const pct = (s: string) => (s.trim() ? `${s.trim().replace(/\s*%$/, "")} %` : "–");

export function generateReportPdf(original: ProjectReport): jsPDF {
  const checks = checkReport(original);
  const r = withDeferredPlaceholders(original);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentW = pageW - margin * 2;

  // ── Hoved ──
  doc.setFillColor(...C.green);
  doc.rect(0, 0, pageW, 6, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...C.ink);
  doc.text("green light", margin, 40);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...C.inkMute);
  doc.text("Projektrapport til intern afdeling", margin, 54);
  doc.text(new Date(r.updatedAt || Date.now()).toLocaleDateString("da-DK", { day: "numeric", month: "long", year: "numeric" }), pageW - margin, 40, {
    align: "right",
  });
  if (r.seller) doc.text(`Sælger: ${r.seller}`, pageW - margin, 54, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(...C.ink);
  const title = doc.splitTextToSize(r.projectName || "Projekt uden navn", contentW) as string[];
  doc.text(title, margin, 90);
  let y = 90 + (title.length - 1) * 22 + 18;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...C.inkSoft);
  doc.text(r.customerName || "", margin, y);
  y += 16;

  const missing = checks.filter((i) => i.level === "mangler");
  const later = checks.filter((i) => i.level === "senere");
  doc.setFontSize(8.5);
  if (missing.length) {
    doc.setTextColor(180, 83, 9);
    const t = doc.splitTextToSize(`Mangler stadig: ${missing.map((m) => m.text).join(" · ")}`, contentW) as string[];
    doc.text(t, margin, y + 4);
    y += t.length * 11 + 4;
  }
  if (later.length) {
    doc.setTextColor(3, 105, 161);
    const t = doc.splitTextToSize(`Udfyldes senere: ${later.map((m) => m.text).join(" · ")}`, contentW) as string[];
    doc.text(t, margin, y + 4);
    y += t.length * 11 + 4;
  }
  y += 8;

  const section = (heading: string) => {
    if (y > pageH - 90) {
      doc.addPage();
      y = 50;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...C.greenDark);
    doc.text(heading.toUpperCase(), margin, y);
    doc.setDrawColor(...C.green);
    doc.setLineWidth(1);
    doc.line(margin, y + 5, pageW - margin, y + 5);
    y += 12;
  };

  const tableStyles = {
    theme: "plain" as const,
    margin: { left: margin, right: margin },
    styles: { font: "helvetica", fontSize: 9, cellPadding: 4, textColor: C.ink, lineColor: C.line, lineWidth: { bottom: 0.5 } },
  };

  const after = () => {
    // @ts-expect-error – autoTable lægger lastAutoTable på doc
    y = doc.lastAutoTable.finalY + 18;
  };

  /** Nøgle/værdi i to kolonner (fire celler pr. række). */
  const grid = (pairs: [string, string][]) => {
    const body: string[][] = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i];
      const b = pairs[i + 1] ?? ["", ""];
      body.push([a[0], a[1], b[0], b[1]]);
    }
    autoTable(doc, {
      ...tableStyles,
      startY: y,
      body,
      columnStyles: {
        0: { cellWidth: 95, textColor: C.inkMute },
        1: { cellWidth: contentW / 2 - 95 },
        2: { cellWidth: 95, textColor: C.inkMute },
        3: { cellWidth: contentW / 2 - 95 },
      },
    });
    after();
  };

  const table = (head: string[], body: string[][]) => {
    autoTable(doc, {
      ...tableStyles,
      startY: y,
      head: [head],
      body,
      headStyles: { fillColor: C.soft, textColor: C.inkSoft, fontStyle: "bold" },
    });
    after();
  };

  const paragraph = (s: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...C.ink);
    const lines = doc.splitTextToSize(s.trim() || "–", contentW) as string[];
    for (const line of lines) {
      if (y > pageH - 50) {
        doc.addPage();
        y = 50;
      }
      doc.text(line, margin, y + 8);
      y += 13;
    }
    y += 14;
  };

  // ── Projektinformation ──
  section("Projektinformation");
  grid([
    ["Kundenavn", dash(r.customerName)],
    ["Sælger", dash(r.seller)],
    ["Projektnavn", dash(r.projectName)],
    ["Kundedeadline", dash(formatDkDate(r.deadline))],
    ["Sti til projekt", dash(r.projectPath)],
    ["Ønsket DG", pct(r.desiredDg)],
    ["Adresse", dash(r.address)],
    ["Ny kunde", dash(r.newCustomer)],
    ["Postnr. og by", dash(r.zipCity)],
    ["Proff", dash(r.proffChecked)],
    ["CVR-nummer", dash(r.cvr)],
    ["Oprettet i CRM", dash(r.crmCreated)],
    ["Kontaktperson", dash([r.contactPerson, r.contactInfo].filter((s) => s.trim()).join(", "))],
    ["Kontakt i CRM", dash(r.crmContact)],
  ]);

  // ── Installatører ──
  section("Installatørinformation");
  if (r.installers.length) {
    table(
      ["Navn", "Kontaktperson", "Tilbud projekt", "Rabat"],
      r.installers.map((i) => [dash(i.name), dash(i.contact), dash(i.offer), i.discount ? pct(i.discount) : "–"]),
    );
  } else paragraph("Ingen installatør angivet.");

  // ── Opmåling ──
  section("Opmåling");
  grid([
    ["Opmåling ønskes", dash(r.surveyWanted)],
    ["DWG-tegninger", dash(r.deliveredDwg)],
    ["Lokation", dash(r.surveyLocation)],
    ["Skitser med armaturer", dash(r.deliveredSketches)],
    ["Adresse", dash(r.surveyAddress)],
    ["PDF-tegninger", dash(r.deliveredPdf)],
    ["Postnr. og by", dash([r.surveyZip, r.surveyCity].filter((s) => s.trim()).join(" "))],
    ["Billeder", dash(r.deliveredPhotos)],
    ["Kontaktperson", dash(r.surveyContact)],
    ["", ""],
  ]);

  // ── Beskrivelse ──
  section("Beskrivelse af projekt");
  paragraph(r.description);
  grid([
    ["Tilbagebetaling", dash(r.wishPayback)],
    ["Budget", dash(r.wishBudget)],
    ["IP-klasse", dash(r.wishIp)],
    ["1:1 eller reduktion", dash(r.wishReplacement)],
  ]);

  // ── Funktion ──
  section("Funktionsbeskrivelse");
  paragraph(r.functionDescription);
  grid([
    ["Lysstyring", dash(r.control)],
    ["Lysfarve", dash(r.colorTemp)],
    ["Andre funktioner", dash(r.otherFunctions)],
    ["Tryk", dash(r.switches)],
  ]);

  // ── Materiale ──
  section("Materiale der udføres");
  table(
    ["Materiale", "Udføres", "Note"],
    MATERIALS.map((m) => [m.label, dash(r[m.key]), dash(r[`${m.key}Note` as keyof ProjectReport] as string)]),
  );

  if (r.energyRows.length || r.electricityPrice.trim()) {
    section("Energiberegning");
    if (r.energyRows.length) table(["Område/lokaletype", "Brændtid (timer/år)"], r.energyRows.map((e) => [dash(e.area), dash(e.burnHours)]));
    paragraph(`Elpris: ${r.electricityPrice.trim() ? `${r.electricityPrice.trim()} kr./kWh` : "–"}`);
  }
  if (r.loggerRows.length || r.loggerDate) {
    section("Energimåling");
    if (r.loggerRows.length) table(["Område/lokaletype", "Logger"], r.loggerRows.map((l) => [dash(l.area), dash(l.logger)]));
    paragraph(`Dato opsat: ${dash(formatDkDate(r.loggerDate))}`);
  }

  // ── Sidefod ──
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...C.inkMute);
    doc.text(reportFileBase(r), margin, pageH - 24);
    doc.text(`Side ${i} af ${pages}`, pageW - margin, pageH - 24, { align: "right" });
  }
  return doc;
}

export function downloadReportPdf(r: ProjectReport) {
  generateReportPdf(r).save(`${reportFileBase(r)}.pdf`);
}
