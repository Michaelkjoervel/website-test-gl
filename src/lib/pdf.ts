// =============================================================================
// pdf
// -----------------------------------------------------------------------------
// Genererer en professionel PDF af et estimat.
// Bruger jsPDF + jspdf-autotable.
//
// Designet matcher green light brandet (primær accent #9FC34A).
//
// NB: jsPDF's indbyggede skrifttyper (Helvetica) kan kun vise tegn fra
// Windows-1252. Tegn som "−" (matematisk minus), "₂", "≈" og "→" bliver
// ellers til forvansket, spatieret tekst. Al tekst sendes derfor gennem
// pdfSafe(), som erstatter de kendte tegn og fjerner resten.
// =============================================================================

import jsPDF from "jspdf";
import autoTable, { type RowInput } from "jspdf-autotable";
import type { CustomerEstimate } from "./types";
import { controlLabel, luminaireLinesLabels } from "./estimateEngine";
import {
  buildBusinessCaseInput,
  computeBusinessCase,
  formatPayback,
  type BusinessCaseResult,
} from "./businessCase";
import { dkkInt, formatDate, num, pct } from "./format";

const BRAND = {
  green: [159, 195, 74] as [number, number, number],
  greenDark: [101, 128, 42] as [number, number, number],
  ink: [15, 26, 10] as [number, number, number],
  inkSoft: [60, 70, 50] as [number, number, number],
  inkMute: [110, 116, 100] as [number, number, number],
  line: [220, 226, 205] as [number, number, number],
  soft: [248, 250, 244] as [number, number, number],
};

const da1 = (n: number) =>
  n.toLocaleString("da-DK", { maximumFractionDigits: 1 });

// Tegn uden for Windows-1252, som jsPDF's standardfonte ikke kan vise.
const PDF_CHAR_MAP: Record<string, string> = {
  "\u2212": "-", // − matematisk minus
  "\u2082": "2", // ₂ (CO₂)
  "\u2248": "ca.", // ≈
  "\u2192": "->", // →
  "\u21B3": "-", // ↳
  "\u2713": "", // ✓
  "\u2714": "", // ✔
  "\u00D7": "x", // × findes i Latin-1, men "x" læses sikrest i tabeller
  "\u2009": " ", // tynd mellemrum
  "\u202F": " ", // smalt hårdt mellemrum (talformatering)
  "\u2264": "<=", // ≤
  "\u2265": ">=", // ≥
};

// Windows-1252-tegn over 0xFF, som jsPDF mapper korrekt (bevares).
const WINANSI_EXTRA = new Set(
  "\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178",
);

/** Gør en tekst sikker at tegne med jsPDF's standardfonte. */
export function pdfSafe(input: string): string {
  let out = "";
  for (const ch of input) {
    const mapped = PDF_CHAR_MAP[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0xff || WINANSI_EXTRA.has(ch)) {
      out += ch;
    }
    // Øvrige tegn (emoji m.v.) udelades frem for at forvanske hele cellen.
  }
  return out;
}

const safeRows = (rows: string[][]): RowInput[] =>
  rows.map((row) => row.map(pdfSafe));

export function generateEstimatePdf(est: CustomerEstimate): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 48;
  const contentW = pageW - margin * 2;

  type TextOpts = Parameters<jsPDF["text"]>[3];
  const text = (s: string | string[], x: number, y: number, opts?: TextOpts) => {
    const safe = Array.isArray(s) ? s.map(pdfSafe) : pdfSafe(s);
    doc.text(safe, x, y, opts);
  };
  const wrap = (s: string, width: number): string[] =>
    doc.splitTextToSize(pdfSafe(s), width) as string[];
  // Sæt skriftstørrelsen ned, indtil teksten kan være på én linje.
  const fitFontSize = (s: string, maxWidth: number, start: number, min = 7) => {
    let size = start;
    doc.setFontSize(size);
    while (size > min && doc.getTextWidth(pdfSafe(s)) > maxWidth) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    return size;
  };

  const tableStyles = {
    theme: "plain" as const,
    // Flyt hele tabellen til næste side frem for at dele den – og del
    // aldrig en enkelt række over et sideskift.
    pageBreak: "avoid" as const,
    rowPageBreak: "avoid" as const,
    margin: { left: margin, right: margin },
    styles: {
      font: "helvetica",
      fontSize: 10,
      cellPadding: 7,
      textColor: BRAND.ink,
      lineColor: BRAND.line,
      lineWidth: 0.4,
    },
    headStyles: {
      fillColor: BRAND.soft,
      textColor: BRAND.inkSoft,
      fontStyle: "bold" as const,
    },
  };

  // ─── Top accent bar ───
  doc.setFillColor(...BRAND.green);
  doc.rect(0, 0, pageW, 6, "F");

  // ─── Header: logo mark + brand ───
  doc.setFillColor(...BRAND.green);
  doc.roundedRect(margin, 28, 36, 36, 8, 8, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  text("gl", margin + 18, 53, { align: "center" });

  doc.setTextColor(...BRAND.ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  text("green light", margin + 50, 50);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...BRAND.inkMute);
  text("Innovative belysningskoncepter", margin + 50, 64);

  doc.setFontSize(9);
  doc.setTextColor(...BRAND.inkMute);
  text("Foreløbigt estimat", pageW - margin, 50, { align: "right" });
  doc.setTextColor(...BRAND.ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  text(formatDate(est.createdAt), pageW - margin, 64, { align: "right" });

  // ─── Title block ───
  let y = 110;
  // Sideskift, når der ikke er plads til et helt afsnit (overskrift + tabel),
  // så overskrifter ikke står alene nederst på en side.
  const bottom = pageH - 48;
  const ensureSpace = (needed: number) => {
    if (y + needed > bottom) {
      doc.addPage();
      y = margin;
    }
  };
  // Anslået højde på en tabel med enkeltlinje-rækker (10 pt + 7 pt padding).
  const tableHeight = (rows: number) => 26 * (rows + 1) + 8;

  doc.setDrawColor(...BRAND.line);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageW - margin, y);
  y += 24;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(...BRAND.ink);
  text(est.projectName || "Uden titel", margin, y);
  y += 22;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...BRAND.inkSoft);
  text(`Kunde: ${est.customerName || "—"}`, margin, y);
  y += 18;

  // ─── Confidence pill ───
  const confColors: Record<string, [number, number, number]> = {
    Lav: [232, 178, 84],
    Middel: [180, 200, 110],
    Høj: BRAND.green,
  };
  const pillColor = confColors[est.confidence.level] ?? BRAND.green;
  doc.setFillColor(...pillColor);
  doc.roundedRect(margin, y, 150, 22, 11, 11, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  text(
    `Sikkerhed: ${est.confidence.level} (${est.confidence.score}%)`,
    margin + 75,
    y + 15,
    { align: "center" },
  );

  y += 38;

  // ─── Intro ───
  doc.setTextColor(...BRAND.ink);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const intro =
    "Vejledende overslag på en belysningsløsning leveret af green light a/s. " +
    "Beregningen er baseret på de indtastede oplysninger og green lights interne beregningsgrundlag. " +
    "Alle priser er ekskl. moms.";
  const introLines = wrap(intro, contentW);
  text(introLines, margin, y);
  y += introLines.length * 13 + 12;

  // ─── Installer info ───
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...BRAND.ink);
  text("Installatør", margin, y);
  y += 14;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...BRAND.inkSoft);
  const inst = est.installer;
  const instLines = [
    inst.companyName || "—",
    [inst.contactPerson, inst.phone].filter(Boolean).join(" · "),
    inst.email,
  ].filter(Boolean);
  instLines.forEach((line) => {
    text(line, margin, y);
    y += 13;
  });
  y += 8;

  // ─── Forudsætninger (table) ───
  const t = est.technical;
  autoTable(doc, {
    ...tableStyles,
    startY: y,
    head: [["Forudsætning", "Værdi"]],
    body: safeRows([
      ["Områdetype", t.areaType],
      ["Antal armaturer", num.format(t.luminaireCount)],
      ["Armaturer", luminaireLinesLabels(t).join("\n")],
      ["Styring", controlLabel(t)],
      ["Lux-niveau", `${typeof t.luxLevel === "number" ? t.luxLevel : t.luxLevel} lux`],
      ["Kelvin", String(t.kelvin)],
      ["Årlig brændetid", `${num.format(t.annualBurnHours)} timer`],
      ["Elpris", `${t.electricityPrice.toFixed(2)} kr/kWh`],
      ["Budgetønske", t.budgetWish ? dkkInt(t.budgetWish) : "—"],
    ]),
    columnStyles: {
      0: { cellWidth: 200 },
      1: { fontStyle: "bold" },
    },
  });
  // @ts-expect-error – autoTable adds lastAutoTable to doc instance
  y = doc.lastAutoTable.finalY + 20;

  // ─── Prisoverslag (highlight card) ───
  doc.setFillColor(...BRAND.soft);
  doc.roundedRect(margin, y, contentW, 110, 10, 10, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...BRAND.inkSoft);
  text("Samlet prisoverslag · ekskl. moms", margin + 16, y + 24);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(28);
  doc.setTextColor(...BRAND.ink);
  text(dkkInt(est.pricing.totalCost), margin + 16, y + 60);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...BRAND.inkMute);
  text(
    `Forventet interval: ${dkkInt(est.pricing.budgetRange.low)} – ${dkkInt(
      est.pricing.budgetRange.high,
    )} · ekskl. moms`,
    margin + 16,
    y + 80,
  );
  // Installation vises kun, når den er medregnet i estimatet.
  const installationIncluded = est.pricing.installationIncluded !== false;
  const perUnitLine = [
    `Armaturpris pr. stk.: ${dkkInt(
      est.pricing.materialPerLuminaire ??
        (est.technical.luminaireCount > 0
          ? est.pricing.materialCost / est.technical.luminaireCount
          : 0),
    )}`,
    ...(installationIncluded
      ? [
          `Installation pr. armatur: ${dkkInt(
            est.pricing.installationPerLuminaire ??
              (est.technical.luminaireCount > 0
                ? est.pricing.installationCost / est.technical.luminaireCount
                : 0),
          )}`,
        ]
      : []),
  ].join(" · ");
  text(perUnitLine, margin + 16, y + 96);
  y += 130;

  // ─── Price breakdown (table) ───
  const priceRows: string[][] = [
    ["Materiale (armaturer inkl. styringssystem)", dkkInt(est.pricing.materialCost)],
    ["Styringstilvalg (gateway m.v.)", dkkInt(est.pricing.controlCost)],
    // Rabatten fratrækkes KUN armaturer + styringstilvalg – aldrig
    // installationen. Derfor vises mellemsummen før installationen.
    ...((est.pricing.discountAmount ?? 0) > 0
      ? [
          [
            `Tilbudsrabat (${est.pricing.discountPct}%) – kun på armaturer og styring`,
            `-${dkkInt(est.pricing.discountAmount)}`,
          ],
          [
            "Armaturer og styring efter rabat",
            dkkInt(
              est.pricing.materialCost +
                est.pricing.controlCost -
                est.pricing.discountAmount,
            ),
          ],
        ]
      : []),
    ...(installationIncluded
      ? [["Installation (uden rabat)", dkkInt(est.pricing.installationCost)]]
      : []),
    ["I alt (ekskl. moms)", dkkInt(est.pricing.totalCost)],
  ];
  ensureSpace(tableHeight(priceRows.length));
  autoTable(doc, {
    ...tableStyles,
    startY: y,
    head: [["Komponent", "Estimeret pris (ekskl. moms)"]],
    body: safeRows(priceRows),
    columnStyles: {
      0: { cellWidth: 320 },
      1: { halign: "right", fontStyle: "bold" },
    },
    // Vis sumlinje med fed top-streg
    didParseCell: (data) => {
      // Fremhæv altid sidste række ("I alt"), uanset antal rabatlinjer.
      if (
        data.section === "body" &&
        data.row.index === data.table.body.length - 1
      ) {
        data.cell.styles.fillColor = [255, 255, 255];
        data.cell.styles.lineColor = BRAND.green;
        data.cell.styles.lineWidth = 1;
      }
    },
  });
  // @ts-expect-error – jspdf-autotable mutation
  y = doc.lastAutoTable.finalY + 20;

  // ─── Forretningscase (opsummering) ───
  // Samme nøgletal som den kundevendte forretningscase: forventet besparelse,
  // investering, tilbagebetalingstid, energi- og CO₂-besparelse.
  const businessCase = computeBusinessCase(buildBusinessCaseInput(est));
  if (businessCase.hasData) {
    ensureSpace(230);
    y = drawBusinessCaseSummary(doc, businessCase, {
      y,
      margin,
      contentW,
      text,
      wrap,
      fitFontSize,
    });
  }

  // ─── Energi ───
  const energyRows: string[][] = [
    ["Samlet effekt (nyt anlæg)", `${num.format(est.energy.totalWatts)} W`],
    [
      "Årligt forbrug (nyt anlæg, inkl. styring)",
      `${num.format(est.energy.annualKwh)} kWh`,
    ],
    [
      "Årlig energiomkostning (nyt anlæg)",
      dkkInt(est.energy.annualEnergyCost),
    ],
    ...(est.energy.estimatedAnnualSavings
      ? [
          [
            "Forventet årlig besparelse",
            dkkInt(est.energy.estimatedAnnualSavings),
          ],
        ]
      : []),
  ];
  ensureSpace(20 + tableHeight(energyRows.length));

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...BRAND.ink);
  text("Energi", margin, y);
  y += 8;

  autoTable(doc, {
    ...tableStyles,
    startY: y + 4,
    head: [["Energiparameter", "Værdi"]],
    body: safeRows(energyRows),
    columnStyles: {
      0: { cellWidth: 320 },
      1: { halign: "right" },
    },
  });
  // @ts-expect-error
  y = doc.lastAutoTable.finalY + 24;

  // ─── Energibesparelse (før/efter) ───
  if (est.energyComparison) {
    const ec = est.energyComparison;
    const ecRows: string[][] = [
      ["Nuværende forbrug", `${num.format(ec.currentAnnualKwh)} kWh/år`],
      [
        "Nyt anlæg uden styring",
        `${num.format(ec.newBaseAnnualKwh)} kWh/år`,
      ],
      ...(ec.controlSavingsPct > 0
        ? [
            [
              `Besparelse ved styring (${pct(ec.controlSavingsPct, 0)})`,
              `-${num.format(
                ec.controlSavedKwh ??
                  ec.newBaseAnnualKwh - ec.newAnnualKwh,
              )} kWh/år`,
            ],
          ]
        : []),
      ...(ec.daylightSavedKwh && ec.daylightSavedKwh > 0
        ? [
            [
              `Anslået dagslysbesparelse (${pct(
                ec.daylightSavingsPct ?? 0,
                0,
              )} af resten)`,
              `-${num.format(ec.daylightSavedKwh)} kWh/år`,
            ],
          ]
        : []),
      ["Forbrug ny løsning", `${num.format(ec.newAnnualKwh)} kWh/år`],
      ["Sparet pr. år", `${num.format(ec.savedKwh)} kWh (${pct(ec.savedPct, 0)})`],
      ["Sparet i kr. pr. år", dkkInt(ec.savedAnnualCost)],
    ];
    ensureSpace(20 + tableHeight(ecRows.length));
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...BRAND.ink);
    text("Energibesparelse · før/efter", margin, y);
    y += 8;

    autoTable(doc, {
      ...tableStyles,
      startY: y + 4,
      head: [["Energibesparelse", "Værdi"]],
      body: safeRows(ecRows),
      columnStyles: {
        0: { cellWidth: 320 },
        1: { halign: "right", fontStyle: "bold" },
      },
      didParseCell: (data) => {
        if (
          data.section === "body" &&
          data.row.index === data.table.body.length - 1
        ) {
          data.cell.styles.lineColor = BRAND.green;
          data.cell.styles.lineWidth = 1;
        }
      },
    });
    // @ts-expect-error – jspdf-autotable mutation
    y = doc.lastAutoTable.finalY + 24;
  }

  // ─── Bemærkninger ───
  if (est.technical.notes) {
    ensureSpace(80);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...BRAND.ink);
    text("Bemærkninger", margin, y);
    y += 14;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...BRAND.inkSoft);
    // Lange bemærkninger fordeles over flere sider linje for linje.
    for (const line of wrap(est.technical.notes, contentW)) {
      ensureSpace(13);
      text(line, margin, y);
      y += 13;
    }
    y += 8;
  }

  // ─── Disclaimer ───
  ensureSpace(110);
  doc.setFillColor(...BRAND.soft);
  doc.roundedRect(margin, y, contentW, 96, 10, 10, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...BRAND.ink);
  text("Forbehold", margin + 14, y + 22);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...BRAND.inkSoft);
  const disclaimer =
    "Dette estimat er vejledende og baseret på de indtastede oplysninger samt green lights " +
    "interne beregningsgrundlag. Estimatet er ikke et bindende tilbud og kan ændre sig efter " +
    "nærmere gennemgang, lysberegning, teknisk afklaring og endelig projektering. " +
    "Alle priser er ekskl. moms.";
  const lines = wrap(disclaimer, contentW - 28);
  text(lines, margin + 14, y + 38);

  // Footer på alle sider
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BRAND.line);
    doc.setLineWidth(0.5);
    doc.line(margin, pageH - 32, pageW - margin, pageH - 32);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...BRAND.inkMute);
    text(
      "green light a/s · vejledende estimat · alle priser ekskl. moms",
      margin,
      pageH - 18,
    );
    text(`Side ${i} af ${pageCount}`, pageW - margin, pageH - 18, {
      align: "right",
    });
  }

  return doc;
}

// -----------------------------------------------------------------------------
// Forretningscase-opsummering: grønt kort med forventet besparelse + fire
// nøgletal (investering, tilbagebetalingstid, energi- og CO₂-besparelse).
// Returnerer y-positionen under sektionen.
// -----------------------------------------------------------------------------
function drawBusinessCaseSummary(
  doc: jsPDF,
  bc: BusinessCaseResult,
  ctx: {
    y: number;
    margin: number;
    contentW: number;
    text: (s: string | string[], x: number, y: number, opts?: Parameters<jsPDF["text"]>[3]) => void;
    wrap: (s: string, width: number) => string[];
    fitFontSize: (s: string, maxWidth: number, start: number, min?: number) => number;
  },
): number {
  const { margin, contentW, text, wrap, fitFontSize } = ctx;
  let y = ctx.y;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...BRAND.ink);
  text("Forretningscase", margin, y);
  y += 12;

  // Grønt hero-kort
  const heroH = 86;
  doc.setFillColor(...BRAND.greenDark);
  doc.roundedRect(margin, y, contentW, heroH, 10, 10, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  text("FORVENTET BESPARELSE", margin + 16, y + 20);

  doc.setFontSize(26);
  const big = dkkInt(bc.firstYearTotalSavingsKr);
  text(big, margin + 16, y + 50);
  const bigW = doc.getTextWidth(pdfSafe(big));
  doc.setFontSize(11);
  text("om året", margin + 16 + bigW + 8, y + 50);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  text(
    `Det svarer til ${dkkInt(bc.horizonGrossSavings)} sparet over ${bc.horizonYears} år.`,
    margin + 16,
    y + 70,
  );
  y += heroH + 10;

  // Fire nøgletal
  const gap = 8;
  const tileW = (contentW - gap * 3) / 4;
  const tileH = 64;
  const innerW = tileW - 20;

  const payback =
    bc.paybackYears === null
      ? { value: `Over ${bc.horizonYears} år`, sub: "ikke inden for perioden" }
      : bc.paybackYears <= 0
        ? { value: "Straks", sub: "" }
        : {
            value: `${da1(bc.paybackYears)} år`,
            sub: `ca. ${formatPayback(bc.paybackYears)}`,
          };

  const tiles: { label: string; value: string; sub: string; accent?: boolean }[] = [
    {
      label: "INVESTERING",
      value: dkkInt(bc.investment),
      sub: "ekskl. montering og moms",
    },
    { label: "TILBAGEBETALINGSTID", value: payback.value, sub: payback.sub },
    {
      label: "ENERGIBESPARELSE",
      value: `${num.format(Math.round(bc.annualKwhSaved))} kWh/år`,
      sub: bc.savedPct > 0 ? `${pct(bc.savedPct, 0)} mindre elforbrug` : "",
      accent: true,
    },
    {
      label: "CO2-BESPARELSE",
      value: `${num.format(Math.round(bc.co2.annualKg))} kg/år`,
      sub: `ca. ${da1(bc.co2.horizonKg / 1000)} ton over ${bc.horizonYears} år`,
    },
  ];

  tiles.forEach((tile, i) => {
    const x = margin + i * (tileW + gap);
    if (tile.accent) {
      doc.setFillColor(...BRAND.green);
    } else {
      doc.setFillColor(...BRAND.soft);
    }
    doc.roundedRect(x, y, tileW, tileH, 8, 8, "F");

    const white: [number, number, number] = [255, 255, 255];
    const labelColor: [number, number, number] = tile.accent ? white : BRAND.inkMute;
    const valueColor: [number, number, number] = tile.accent ? white : BRAND.ink;

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...labelColor);
    fitFontSize(tile.label, innerW, 7, 6);
    text(tile.label, x + 10, y + 16);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...valueColor);
    fitFontSize(tile.value, innerW, 13, 8);
    text(tile.value, x + 10, y + 37);

    if (tile.sub) {
      doc.setFont("helvetica", "normal");
      doc.setTextColor(...labelColor);
      fitFontSize(tile.sub, innerW, 7.5, 6);
      text(tile.sub, x + 10, y + 52);
    }
  });
  y += tileH + 10;

  // Forudsætninger for casen
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...BRAND.inkMute);
  const note =
    `Investeringen er armaturer og styringstilvalg (ekskl. montering og moms). ` +
    `Beregnet over ${bc.horizonYears} år med ${da1(bc.escalationPct)}% årlig el-prisstigning, ` +
    `elpris ${bc.electricityPrice.toLocaleString("da-DK", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} kr/kWh og CO2-faktor ${da1(
      bc.co2.factorKgPerKwh * 1000,
    )} g/kWh. Vejledende tal – ikke et bindende tilbud.`;
  const noteLines = wrap(note, contentW);
  text(noteLines, margin, y);
  y += noteLines.length * 10 + 16;

  return y;
}

export function downloadEstimatePdf(est: CustomerEstimate): void {
  const doc = generateEstimatePdf(est);
  const safe = (est.projectName || "estimat").replace(/[^a-z0-9æøåÆØÅ\- ]/gi, "");
  doc.save(`greenlight-estimat-${safe}-${formatDate(est.createdAt)}.pdf`);
}
