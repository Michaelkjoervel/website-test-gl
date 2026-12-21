// =============================================================================
// datasheet/icons
// -----------------------------------------------------------------------------
// Certificerings- og egenskabsikoner tegnet som vektorgrafik direkte i PDF'en,
// så de altid står skarpt og ens på tværs af datablade (i dag er de indsat
// som små billeder i forskellig kvalitet).
// =============================================================================

import type jsPDF from "jspdf";
import { DS_BRAND } from "./brand";
import type { DsIcons } from "./types";

const C = DS_BRAND.colors;

export type IconSpec =
  | { kind: "led" }
  | { kind: "ip"; value: string }
  | { kind: "ik"; value: string }
  | { kind: "ce" }
  | { kind: "class"; value: "I" | "II" | "III" }
  | { kind: "dim" }
  | { kind: "dali" }
  | { kind: "nocover" };

export function iconList(icons: DsIcons): IconSpec[] {
  const out: IconSpec[] = [];
  if (icons.led) out.push({ kind: "led" });
  const ip = icons.ip.trim().replace(/^ip\s*/i, "");
  if (ip) out.push({ kind: "ip", value: ip });
  const ik = icons.ik.trim().replace(/^ik\s*/i, "");
  if (ik) out.push({ kind: "ik", value: ik });
  if (icons.protectionClass) out.push({ kind: "class", value: icons.protectionClass });
  if (icons.ce) out.push({ kind: "ce" });
  if (icons.dimmable) out.push({ kind: "dim" });
  if (icons.dali) out.push({ kind: "dali" });
  if (icons.notCoverable) out.push({ kind: "nocover" });
  return out;
}

/** Bue tegnet som Bézier-kurver (vinkler i grader, matematisk retning, y opad). */
function arc(doc: jsPDF, cx: number, cy: number, r: number, a0: number, a1: number) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const segs: number[][] = [];
  const n = Math.ceil(Math.abs(a1 - a0) / 90);
  const step = (a1 - a0) / n;
  const pt = (a: number) => [cx + r * Math.cos(toRad(a)), cy - r * Math.sin(toRad(a))];
  let [px, py] = pt(a0);
  const start = [px, py];
  for (let i = 0; i < n; i++) {
    const s = a0 + i * step;
    const e = s + step;
    const k = (4 / 3) * Math.tan(toRad(step) / 4);
    const [sx, sy] = pt(s);
    const [ex, ey] = pt(e);
    const c1x = sx - k * r * Math.sin(toRad(s));
    const c1y = sy - k * r * Math.cos(toRad(s));
    const c2x = ex + k * r * Math.sin(toRad(e));
    const c2y = ey + k * r * Math.cos(toRad(e));
    segs.push([c1x - px, c1y - py, c2x - px, c2y - py, ex - px, ey - py]);
    px = ex;
    py = ey;
  }
  doc.lines(segs, start[0], start[1], [1, 1], "S", false);
}

function frame(doc: jsPDF, x: number, y: number, s: number) {
  doc.setDrawColor(C.iconLine);
  doc.setLineWidth(0.25);
  doc.setFillColor("#FFFFFF");
  doc.rect(x, y, s, s, "FD");
}

function txt(doc: jsPDF, t: string, x: number, y: number, size: number, opts: { bold?: boolean; color?: string; align?: "left" | "center" | "right"; baseline?: "top" | "middle" | "bottom" | "alphabetic" } = {}) {
  doc.setFont("OpenSans", opts.bold ? "bold" : "normal");
  doc.setFontSize(size);
  doc.setTextColor(opts.color ?? C.ink);
  doc.text(t, x, y, { align: opts.align ?? "center", baseline: opts.baseline ?? "middle" });
}

export function drawIcon(doc: jsPDF, ic: IconSpec, x: number, y: number, s: number) {
  frame(doc, x, y, s);
  const cx = x + s / 2;
  const cy = y + s / 2;
  doc.setDrawColor(C.ink);
  doc.setLineCap("butt");

  switch (ic.kind) {
    case "led": {
      txt(doc, "LED", cx, cy, s * 1.25);
      break;
    }
    case "ip":
    case "ik": {
      doc.setFillColor("#8C9196");
      doc.triangle(x, y, x + s, y, x, y + s, "F");
      doc.setDrawColor(C.iconLine);
      doc.setLineWidth(0.25);
      doc.rect(x, y, s, s, "S");
      txt(doc, ic.kind.toUpperCase(), x + s * 0.08, y + s * 0.08, s * 0.95, { color: "#FFFFFF", align: "left", baseline: "top" });
      txt(doc, ic.value, x + s * 0.93, y + s * 0.93, s * (ic.value.length > 2 ? 0.95 : 1.15), { align: "right", baseline: "bottom" });
      break;
    }
    case "ce": {
      const R = s * 0.27;
      const w = R * 0.32;
      doc.setLineWidth(w);
      const groupW = 2.55 * R;
      const c1 = x + (s - groupW) / 2 + R;
      const c2 = c1 + 1.55 * R;
      arc(doc, c1, cy, R - w / 2, 90, 270);
      arc(doc, c2, cy, R - w / 2, 90, 270);
      doc.setLineWidth(w * 0.85);
      doc.line(c2 - R + w * 0.6, cy, c2 - R * 0.12, cy);
      break;
    }
    case "class": {
      doc.setLineWidth(0.45);
      if (ic.value === "I") {
        doc.circle(cx, cy, s * 0.33, "S");
        doc.line(cx, cy - s * 0.2, cx, cy + s * 0.02);
        doc.line(cx - s * 0.17, cy + s * 0.02, cx + s * 0.17, cy + s * 0.02);
        doc.line(cx - s * 0.11, cy + s * 0.1, cx + s * 0.11, cy + s * 0.1);
        doc.line(cx - s * 0.05, cy + s * 0.18, cx + s * 0.05, cy + s * 0.18);
      } else if (ic.value === "II") {
        const o = s * 0.56;
        const i = s * 0.3;
        doc.rect(cx - o / 2, cy - o / 2, o, o, "S");
        doc.rect(cx - i / 2, cy - i / 2, i, i, "S");
      } else {
        const d = s * 0.36;
        doc.lines(
          [
            [d, d],
            [-d, d],
            [-d, -d],
            [d, -d],
          ],
          cx,
          cy - d,
          [1, 1],
          "S",
          true,
        );
        txt(doc, "III", cx, cy + s * 0.02, s * 0.9, { bold: true });
      }
      break;
    }
    case "dim": {
      const r = s * 0.2;
      const ccy = y + s * 0.4;
      doc.setLineWidth(0.4);
      doc.circle(cx, ccy, r, "S");
      // Venstre halvdel fyldt
      doc.setFillColor(C.ink);
      const k = 0.5523 * r;
      doc.lines(
        [
          [-k, 0, -r, r - k, -r, r],
          [0, k, r - k, r, r, r],
        ],
        cx,
        ccy - r,
        [1, 1],
        "F",
        true,
      );
      txt(doc, "DIM", cx, y + s * 0.82, s * 0.62, { bold: true });
      break;
    }
    case "dali": {
      txt(doc, "DALI", cx, cy, s * 0.95, { bold: true });
      break;
    }
    case "nocover": {
      doc.setLineWidth(0.35);
      doc.setDrawColor(C.ink);
      // Isolering (zigzag)
      const zx0 = x + s * 0.16;
      const zx1 = x + s * 0.84;
      const zy = y + s * 0.3;
      const n = 6;
      const segs: number[][] = [];
      const dx = (zx1 - zx0) / n;
      for (let i = 0; i < n; i++) segs.push([dx, i % 2 === 0 ? s * 0.1 : -s * 0.1]);
      doc.lines(segs, zx0, zy, [1, 1], "S", false);
      // Armatur
      doc.lines(
        [
          [s * 0.36, 0],
          [s * 0.08, s * 0.14],
          [-s * 0.52, 0],
        ],
        x + s * 0.32,
        y + s * 0.56,
        [1, 1],
        "S",
        true,
      );
      // Lys
      doc.setLineWidth(0.25);
      doc.line(cx, y + s * 0.74, cx, y + s * 0.88);
      doc.line(cx - s * 0.14, y + s * 0.74, cx - s * 0.22, y + s * 0.86);
      doc.line(cx + s * 0.14, y + s * 0.74, cx + s * 0.22, y + s * 0.86);
      // Kryds
      doc.setLineWidth(0.7);
      doc.setDrawColor("#C0392B");
      doc.line(x + s * 0.22, y + s * 0.14, x + s * 0.78, y + s * 0.62);
      doc.line(x + s * 0.78, y + s * 0.14, x + s * 0.22, y + s * 0.62);
      break;
    }
  }
}

export const ICON_LABELS: Record<string, string> = {
  led: "LED",
  ce: "CE-mærket",
  dimmable: "Dæmpbar",
  dali: "DALI",
  notCoverable: "Må ikke tildækkes med isolering",
};
