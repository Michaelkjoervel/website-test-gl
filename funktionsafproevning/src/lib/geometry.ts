/**
 * Geometri til rum tegnet op på en plantegning.
 *
 * Et rum er en polygon i meter. Målenettet lægges sådan:
 *   1. Nettet drejes, så det følger rummets længste væg (inden for ±45°).
 *      Et almindeligt, lige rum får derfor et net, der flugter med væggene.
 *   2. Den omskrevne firkant om rummet bruges som "rummål", og nettet beregnes
 *      med samme formel som for rektangulære rum (DS/EN 12464-1, afsnit 5.4).
 *   3. Kun punkter, der ligger inde i rummet og mindst en randzone fra alle
 *      vægge, bruges. Resten markeres som uden for rummet (mask = false).
 *
 * For L-formede og skæve rum er det en tilnærmelse: Standardens formel er
 * lavet til rektangulære områder. Store L-rum bør deles i to rum.
 *
 * Filen må kun importere grid.ts, så den kan testes direkte med Node.
 */
import { computeGrid, type Grid, type Rounding } from "./grid.ts";

export type Pt = [number, number];

export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function polygonCentroid(poly: Pt[]): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const f = x1 * y2 - x2 * y1;
    a += f;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-12) {
    const n = poly.length || 1;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPolygon([x, y]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment([px, py]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function minDistToEdges(p: Pt, poly: Pt[]): number {
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return m;
}

function rotate([x, y]: Pt, a: number): Pt {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

/** Vinklen på rummets længste væg, lagt ind i intervallet (-45°, 45°]. */
export function principalAngle(poly: Pt[]): number {
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len > bestLen) {
      bestLen = len;
      best = Math.atan2(y2 - y1, x2 - x1);
    }
  }
  const q = Math.PI / 2;
  let a = ((best % q) + q) % q; // [0, 90°)
  if (a > Math.PI / 4) a -= q; // (-45°, 45°]
  // Afrund næsten-vandrette vægge, så små klikunøjagtigheder ikke drejer nettet.
  if (Math.abs(a) < (0.5 * Math.PI) / 180) a = 0;
  return a;
}

export interface PolygonLayout {
  grid: Grid;
  /** Nettets drejning i radianer. */
  angle: number;
  /** Rummets omskrevne mål i nettets retning (bruges som rummål). */
  width: number;
  depth: number;
  /** true = punktet ligger i rummet og uden for randzonen. */
  mask: boolean[][];
  /** Punkternes placering i meter i tegningens koordinater. */
  points: Pt[][];
  /** Antal aktive punkter. */
  active: number;
  /** Rummet er (næsten) et rektangel. */
  isRect: boolean;
}

export function polygonLayout(poly: Pt[], border: number, rounding: Rounding): PolygonLayout | null {
  if (poly.length < 3 || polygonArea(poly) < 0.01) return null;
  const angle = principalAngle(poly);
  const local = poly.map((p) => rotate(p, -angle));
  const xs = local.map((p) => p[0]);
  const ys = local.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const depth = Math.max(...ys) - minY;
  const grid = computeGrid({ roomWidth: width, roomDepth: depth, border, rounding });
  if (!grid) return null;

  const mask: boolean[][] = [];
  const points: Pt[][] = [];
  let active = 0;
  for (let r = 0; r < grid.rows; r++) {
    const mrow: boolean[] = [];
    const prow: Pt[] = [];
    for (let c = 0; c < grid.cols; c++) {
      const lp: Pt = [minX + grid.firstX + c * grid.spacingX, minY + grid.firstY + r * grid.spacingY];
      const ok = pointInPolygon(lp, local) && minDistToEdges(lp, local) >= border - 1e-6;
      mrow.push(ok);
      prow.push(rotate(lp, angle));
      if (ok) active++;
    }
    mask.push(mrow);
    points.push(prow);
  }
  const isRect = poly.length === 4 && Math.abs(polygonArea(poly) - width * depth) < 0.01 * width * depth;
  return { grid, angle, width, depth, mask, points, active, isRect };
}
