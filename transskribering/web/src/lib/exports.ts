// Eksport genereres i browseren ud fra den senest gemte, redigerede tekst.
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { jsPDF } from "jspdf";
import { formatDateTime, formatDuration } from "./format";
import { buildSrt, cleanText } from "./postprocess";
import type { Transcription } from "./types";

export type ExportFormat = "txt" | "docx" | "pdf" | "srt";

// Kun ASCII i filnavne: flere browsere afviser download-navne med æ/ø/å og kalder filen "download".
const DANISH: Record<string, string> = { æ: "ae", ø: "oe", å: "aa", Æ: "Ae", Ø: "Oe", Å: "Aa" };
function safeName(title: string): string {
  const ascii = (title || "")
    .replace(/[æøåÆØÅ]/g, (c) => DANISH[c])
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return ascii.replace(/[^A-Za-z0-9_ -]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "transskribering";
}

function save(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const paragraphsOf = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

function metaLines(t: Transcription): Array<[string, string]> {
  return [
    ["Oprindeligt filnavn", t.original_filename],
    ["Optagelsens længde", formatDuration(t.duration_seconds)],
    ["Dato", formatDateTime(t.completed_at || t.created_at)],
  ];
}

async function transcriptDocx(t: Transcription): Promise<Blob> {
  const doc = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [
      {
        children: [
          new Paragraph({ text: t.title, heading: HeadingLevel.TITLE }),
          ...metaLines(t).map(
            ([k, v]) => new Paragraph({ children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(v)], spacing: { after: 40 } }),
          ),
          new Paragraph({ text: "" }),
          ...paragraphsOf(t.edited_text).map((p) => new Paragraph({ text: p, spacing: { after: 160, line: 300 } })),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}

function transcriptPdf(t: Transcription): Blob {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const left = 20;
  const width = 170;
  const bottom = 277;
  let y = 25;

  pdf.setFont("helvetica", "bold").setFontSize(18);
  for (const line of pdf.splitTextToSize(t.title, width) as string[]) {
    pdf.text(line, left, y);
    y += 8;
  }
  y += 2;
  pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(90);
  for (const [k, v] of metaLines(t)) {
    pdf.text(`${k}: ${v}`, left, y);
    y += 5;
  }
  y += 6;
  pdf.setFontSize(11).setTextColor(20);
  const lineHeight = 6;
  for (const para of paragraphsOf(t.edited_text)) {
    for (const line of pdf.splitTextToSize(para, width) as string[]) {
      if (y > bottom) {
        pdf.addPage();
        y = 20;
      }
      pdf.text(line, left, y);
      y += lineHeight;
    }
    y += 3;
  }
  const pages = pdf.getNumberOfPages();
  pdf.setFontSize(9).setTextColor(120);
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.text(`Side ${i} af ${pages}`, 190, 290, { align: "right" });
  }
  return pdf.output("blob");
}

export async function exportTranscription(t: Transcription, format: ExportFormat): Promise<void> {
  const name = safeName(t.title);
  if (format === "txt") return save(new Blob([t.edited_text], { type: "text/plain;charset=utf-8" }), `${name}.txt`);
  if (format === "srt") {
    if (!t.segments?.length) throw new Error("SRT er ikke tilgængelig — der er ingen tidsstempler.");
    const segments = t.transcription_mode === "cleaned" ? t.segments.map((s) => ({ ...s, text: cleanText(s.text) })) : t.segments;
    return save(new Blob([buildSrt(segments)], { type: "application/x-subrip;charset=utf-8" }), `${name}.srt`);
  }
  if (format === "docx") return save(await transcriptDocx(t), `${name}.docx`);
  return save(transcriptPdf(t), `${name}.pdf`);
}

function runsWithBold(text: string): TextRun[] {
  return text.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) =>
    part.startsWith("**") && part.endsWith("**") ? new TextRun({ text: part.slice(2, -2), bold: true }) : new TextRun(part),
  );
}

/** Word-fil til et AI-dokument. Forstår overskrifter, punktopstilling og **fed**. */
export async function exportGeneratedDocument(t: Transcription, label: string, docType: string, content: string): Promise<void> {
  const lines = content.split("\n");
  const children: Paragraph[] = [
    new Paragraph({ text: label, heading: HeadingLevel.TITLE }),
    new Paragraph({ children: [new TextRun({ text: "Optagelse: ", bold: true }), new TextRun(t.title)] }),
    new Paragraph({ children: [new TextRun({ text: "Dato: ", bold: true }), new TextRun(formatDateTime(t.completed_at || t.created_at))] }),
    new Paragraph({ text: "" }),
  ];
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const next = (lines[i + 1] || "").trim();
    if (!line) return;
    if (/^#{1,3}\s/.test(line)) {
      children.push(new Paragraph({ text: line.replace(/^#+\s*/, ""), heading: HeadingLevel.HEADING_2 }));
    } else if (/^[-*•]\s+/.test(line)) {
      children.push(new Paragraph({ children: runsWithBold(line.replace(/^[-*•]\s+/, "")), bullet: { level: 0 } }));
    } else if (/^\s{2,}\S/.test(raw) && /^[-*•]/.test((lines[i - 1] || "").trim())) {
      children.push(new Paragraph({ children: runsWithBold(line), indent: { left: 720 } }));
    } else if (line.length <= 80 && !/[.,:;!?]$/.test(line) && /^[-*•]\s/.test(next)) {
      children.push(new Paragraph({ text: line, heading: HeadingLevel.HEADING_2 }));
    } else {
      children.push(new Paragraph({ children: runsWithBold(line), spacing: { after: 120, line: 300 } }));
    }
  });
  const doc = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [{ children }],
  });
  save(await Packer.toBlob(doc), `${safeName(t.title)}_${docType.replace(/_/g, "-")}.docx`);
}
