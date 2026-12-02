/**
 * Målenet og resultatberegning for luxmåling (vandret belysningsstyrke).
 *
 * Metoden følger green lights eksisterende luxmåleark, som bygger på
 * DS/EN 12464-1:2021, afsnit 5.4:
 *
 *   - Aktivitetsområdet = rummet minus en randzone (standard 0,5 m) hele vejen rundt.
 *   - Største cellestørrelse:  p = 0,2 × 5^log10(d),  hvor d er den længste side
 *     af aktivitetsområdet (i meter).
 *   - Antal punkter pr. retning = side / p, afrundet.
 *   - Punkterne ligger i midten af hver celle.
 *
 * Afrunding: green lights ark runder til NÆRMESTE hele tal. Det kan give en
 * punktafstand, der er en smule større end p. Vælg "op" for altid at holde
 * afstanden ≤ p (giver flere punkter). Valget gemmes pr. lokale.
 *
 * Filen må ikke importere noget, så den kan testes direkte med Node
 * (se scripts/selftest.mjs).
 */

export type Rounding = "nearest" | "up";

export interface GridInput {
  /** Rummets bredde (X, venstre → højre) i meter. */
  roomWidth: number;
  /** Rummets dybde (Y, top → bund) i meter. */
  roomDepth: number;
  /** Randzone i meter (standard 0,5). */
  border: number;
  rounding: Rounding;
}

export interface Grid {
  /** Aktivitetsområdets bredde (X) i meter. */
  areaWidth: number;
  /** Aktivitetsområdets dybde (Y) i meter. */
  areaDepth: number;
  /** Største cellestørrelse p i meter. */
  p: number;
  cols: number;
  rows: number;
  /** Punktafstand i X og Y i meter. */
  spacingX: number;
  spacingY: number;
  /** Afstand fra venstre væg til første punkt (A1) i meter. */
  firstX: number;
  /** Afstand fra øverste væg til første punkt (A1) i meter. */
  firstY: number;
}

export function maxCellSize(d: number): number {
  return 0.2 * Math.pow(5, Math.log10(d));
}

function countPoints(side: number, p: number, rounding: Rounding): number {
  const raw = side / p;
  // Lille tolerance, så f.eks. 8,0000001 ikke bliver til 9 ved oprunding.
  const n = rounding === "up" ? Math.ceil(raw - 1e-9) : Math.round(raw);
  return Math.max(1, n);
}

/** Returnerer null, hvis målene ikke giver et gyldigt aktivitetsområde. */
export function computeGrid(input: GridInput): Grid | null {
  const { roomWidth, roomDepth, border, rounding } = input;
  if (!(roomWidth > 0) || !(roomDepth > 0) || !(border >= 0)) return null;
  const areaWidth = roomWidth - 2 * border;
  const areaDepth = roomDepth - 2 * border;
  if (!(areaWidth > 0) || !(areaDepth > 0)) return null;

  const d = Math.max(areaWidth, areaDepth);
  const p = maxCellSize(d);
  const cols = countPoints(areaWidth, p, rounding);
  const rows = countPoints(areaDepth, p, rounding);
  const spacingX = areaWidth / cols;
  const spacingY = areaDepth / rows;
  return {
    areaWidth,
    areaDepth,
    p,
    cols,
    rows,
    spacingX,
    spacingY,
    firstX: border + spacingX / 2,
    firstY: border + spacingY / 2,
  };
}

/** Rækkebogstav: 0 → A, 25 → Z, 26 → AA … */
export function rowLabel(index: number): string {
  let s = "";
  let n = index;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function pointLabel(row: number, col: number): string {
  return `${rowLabel(row)}${col + 1}`;
}

export interface Stats {
  /** Antal udfyldte punkter. */
  count: number;
  total: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  /** U0 = min. / middel. */
  u0: number | null;
}

/** mask: punkter, der ligger uden for rummet (false), tælles ikke med. */
export function computeStats(
  values: (number | null)[][],
  rows: number,
  cols: number,
  mask?: boolean[][],
): Stats {
  const nums: number[] = [];
  let total = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (mask && !mask[r]?.[c]) continue;
      total++;
      const v = values[r]?.[c];
      if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
    }
  }
  if (nums.length === 0) {
    return { count: 0, total, mean: null, min: null, max: null, u0: null };
  }
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / nums.length;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return { count: nums.length, total, mean, min, max, u0: mean > 0 ? min / mean : null };
}

/**
 * Vurdering:
 *   pass        – kravet er opfyldt.
 *   tolerance   – middelværdien ligger under kravet, men inden for de 10 %
 *                 måleusikkerhed, som BR18-vejledningen accepterer.
 *   fail        – kravet er ikke opfyldt.
 *   incomplete  – ikke alle punkter er målt.
 *   none        – intet målt.
 *   noreq       – der er målt, men der er ikke angivet noget krav.
 */
export type Verdict = "pass" | "tolerance" | "fail" | "incomplete" | "none" | "noreq";

export const MEASUREMENT_TOLERANCE = 0.1;

export function judgeMean(mean: number | null, required: number | null): Verdict {
  if (mean == null || required == null || !(required > 0)) return "none";
  if (mean >= required) return "pass";
  if (mean >= required * (1 - MEASUREMENT_TOLERANCE)) return "tolerance";
  return "fail";
}

export function judgeU0(u0: number | null, required: number | null): Verdict {
  if (u0 == null || required == null || !(required > 0)) return "none";
  // U0 afrundes til to decimaler, som det står i rapporten.
  return Math.round(u0 * 100) / 100 >= required ? "pass" : "fail";
}

/** Samlet vurdering af et lokale. */
export function judgeRoom(
  stats: Stats,
  requiredMean: number | null,
  requiredU0: number | null,
): Verdict {
  if (stats.count === 0) return "none";
  if (stats.count < stats.total) return "incomplete";
  const m = judgeMean(stats.mean, requiredMean);
  const u = judgeU0(stats.u0, requiredU0);
  if (m === "none" && u === "none") return "noreq";
  if (m === "fail" || u === "fail") return "fail";
  if (m === "tolerance") return "tolerance";
  return "pass";
}

/** Tilpasser en eksisterende værditabel til en ny størrelse uden at miste data. */
export function resizeValues(
  values: (number | null)[][],
  rows: number,
  cols: number,
): (number | null)[][] {
  const out: (number | null)[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: (number | null)[] = [];
    for (let c = 0; c < cols; c++) row.push(values[r]?.[c] ?? null);
    out.push(row);
  }
  return out;
}
