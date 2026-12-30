// =============================================================================
// datasheet/shortData
// -----------------------------------------------------------------------------
// De fem lysdata i det korte 1-sidede datablad (effekt, lumen, lm/W, lysfarve
// og Ra). Er et felt tomt, beregnes spændet for alle varianter, fx "30–40 W"
// og "4.650–6.000 lm". Brugeren kan altid skrive sin egen værdi.
// =============================================================================

import type { Datasheet, DsShortData } from "./types";

export type ShortKey = keyof DsShortData;

export const SHORT_FIELDS: { key: ShortKey; label: string; tile: string[]; ph: string }[] = [
  { key: "power", label: "Effekt", tile: ["Effekt"], ph: "fx 217 W" },
  { key: "lumen", label: "Lumen", tile: ["Lumen"], ph: "fx 32.810 lm" },
  { key: "efficacy", label: "Lumen/watt", tile: ["Lumen/", "Watt"], ph: "fx 151 lm/W" },
  { key: "cct", label: "Lysfarve", tile: ["Lysfarve"], ph: "fx 4000 K" },
  { key: "cri", label: "Ra-værdi", tile: ["Ra-værdi"], ph: "fx >80" },
];

/** Tal i en tekst – forstår dansk (4.650 / 1,5) og engelsk (4,650 / 1.5) talformat. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    let t = m[0];
    if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
    else if (/^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, "");
    else t = t.replace(",", ".");
    const v = parseFloat(t);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** Dansk talformat: decimalkomma og evt. tusindtalspunktum. */
function fmt(v: number, thousands: boolean): string {
  const r = Math.round(v * 10) / 10;
  const [i, d] = String(r).split(".");
  const int = thousands && i.length > 3 ? i.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : i;
  return d ? `${int},${d}` : int;
}

function span(vals: number[], unit: string, thousands: boolean, prefix = ""): string {
  if (!vals.length) return "";
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const core = lo === hi ? fmt(lo, thousands) : `${fmt(lo, thousands)}–${fmt(hi, thousands)}`;
  return `${prefix}${core}${unit ? ` ${unit}` : ""}`;
}

/** Værdierne, som de beregnes ud fra varianterne (og tekniske data som reserve). */
export function autoShortData(ds: Datasheet): DsShortData {
  const vs = ds.variants.filter((v) => Object.values(v).some((x) => String(x).trim()));
  const col = (k: keyof (typeof vs)[number]) => vs.map((v) => String(v[k] ?? "").trim()).filter(Boolean);
  const all = (texts: string[]) => texts.flatMap(numbersIn);
  const spec = (label: RegExp) => ds.specs.find((p) => label.test(p.label.trim()) && p.value.trim())?.value.trim() ?? "";

  const watts = all(col("watt"));
  const lumens = all(col("lumen"));
  let effs = all(col("efficacy"));
  if (!effs.length) {
    // lm/W regnes selv ud, hvis tabellen har watt og lumen pr. variant.
    effs = vs
      .map((v) => [numbersIn(v.lumen)[0], numbersIn(v.watt)[0]])
      .filter(([l, w]) => l && w)
      .map(([l, w]) => Math.round(l / w));
  }

  const cctTexts = col("kelvin");
  const ccts = all(cctTexts.length ? cctTexts : [spec(/^farvetemperatur|^lysfarve|^kelvin/i)]).filter((k) => k >= 1500 && k <= 10000);

  const criTexts = col("cri").length ? col("cri") : [spec(/^farvegengivelse|^ra\b|^cri/i)].filter(Boolean);
  const cris = all(criTexts).filter((n) => n > 0 && n <= 100);
  const criPrefix = criTexts.length && criTexts.every((t) => /[>≥]/.test(t)) ? (criTexts.some((t) => t.includes("≥")) ? "≥" : ">") : "";

  return {
    power: span(watts, "W", true),
    lumen: span(lumens, "lm", true),
    efficacy: span(effs, "lm/W", true),
    cct: span(ccts, "K", false),
    cri: span(cris, "", false, criPrefix),
  };
}

/** Det, der faktisk står på databladet: brugerens egen værdi, ellers den beregnede. */
export function effectiveShortData(ds: Datasheet): DsShortData {
  const auto = autoShortData(ds);
  const out = { ...auto };
  for (const f of SHORT_FIELDS) {
    const own = (ds.shortData?.[f.key] ?? "").trim();
    if (own) out[f.key] = own;
  }
  return out;
}
