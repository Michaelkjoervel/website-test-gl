// Selvtest af målenettet mod green lights eget luxmåleark (Brørup Skole).
// Kør: npm run selftest  (kræver Node 22.18+ eller 23.6+, som kan læse .ts direkte)
import assert from "node:assert/strict";
import {
  computeGrid, computeStats, judgeRoom, judgeMean, rowLabel, resizeValues,
} from "../src/lib/grid.ts";

const cm = (m) => Math.round(m * 1000) / 10; // meter → cm med én decimal

const cases = [
  { name: "Lokale 27 · Klasserum",  w: 7.00, d: 8.20,  cols: 8, rows: 9,  p: 0.795, sx: 75.0,  sy: 80.0,  fx: 87.5,  fy: 90.0 },
  { name: "Lokale 24 · Skolekøkken", w: 8.05, d: 13.28, cols: 6, rows: 11, p: 1.154, sx: 117.5, sy: 111.6, fx: 108.7, fy: 105.8 },
  { name: "Lokale 14 · Klasserum",  w: 7.87, d: 8.48,  cols: 8, rows: 9,  p: 0.816, sx: 85.9,  sy: 83.1,  fx: 92.9,  fy: 91.6 },
];

for (const c of cases) {
  const g = computeGrid({ roomWidth: c.w, roomDepth: c.d, border: 0.5, rounding: "nearest" });
  assert.ok(g, c.name);
  assert.equal(g.cols, c.cols, `${c.name}: kolonner`);
  assert.equal(g.rows, c.rows, `${c.name}: rækker`);
  assert.equal(Math.round(g.p * 1000) / 1000, c.p, `${c.name}: p`);
  assert.equal(cm(g.spacingX), c.sx, `${c.name}: afstand X`);
  assert.equal(cm(g.spacingY), c.sy, `${c.name}: afstand Y`);
  // ½ mm tolerance: 108,75 cm står som 108,7 i arket og bliver 108,8 her.
  assert.ok(Math.abs(cm(g.firstX) - c.fx) <= 0.1, `${c.name}: første punkt X`);
  assert.ok(Math.abs(cm(g.firstY) - c.fy) <= 0.1, `${c.name}: første punkt Y`);
  const up = computeGrid({ roomWidth: c.w, roomDepth: c.d, border: 0.5, rounding: "up" });
  assert.ok(up.spacingX <= up.p + 1e-9 && up.spacingY <= up.p + 1e-9, `${c.name}: oprunding holder afstand ≤ p`);
  console.log(`✓ ${c.name}: ${g.cols}×${g.rows} (nærmeste) · ${up.cols}×${up.rows} (op)`);
}

assert.equal(rowLabel(0), "A");
assert.equal(rowLabel(25), "Z");
assert.equal(rowLabel(26), "AA");
assert.equal(computeGrid({ roomWidth: 1, roomDepth: 5, border: 0.5, rounding: "nearest" }), null);

const s = computeStats([[400, 500], [600, null]], 2, 2);
assert.equal(s.count, 3);
assert.equal(s.mean, 500);
assert.equal(s.u0, 0.8);
assert.equal(judgeRoom(s, 500, 0.6), "incomplete");
assert.equal(judgeRoom(computeStats([[400, 500], [600, 500]], 2, 2), 500, 0.6), "pass");
assert.equal(judgeMean(455, 500), "tolerance");
assert.equal(judgeMean(449, 500), "fail");
assert.equal(judgeRoom(computeStats([[100, 500], [600, 800]], 2, 2), 500, 0.6), "fail");
assert.deepEqual(resizeValues([[1, 2], [3, 4]], 1, 3), [[1, 2, null]]);

// --- Rum tegnet på plantegning (polygoner) ---
const { polygonLayout, principalAngle, pointInPolygon } = await import("../src/lib/geometry.ts");

// Lige rektangel 7,00 × 8,20 m skal give præcis samme net som arket.
const rect = [[0, 0], [7, 0], [7, 8.2], [0, 8.2]];
const L1 = polygonLayout(rect, 0.5, "nearest");
assert.equal(L1.grid.cols, 8);
assert.equal(L1.grid.rows, 9);
assert.equal(L1.active, 72);
assert.ok(L1.isRect);
assert.equal(cm(L1.points[0][0][0]), 87.5);
assert.equal(cm(L1.points[0][0][1]), 90.0);

// Samme rum drejet 30° giver samme antal punkter, og de ligger inde i rummet.
const a = (30 * Math.PI) / 180;
const rot = rect.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 20, x * Math.sin(a) + y * Math.cos(a) + 5]);
const L2 = polygonLayout(rot, 0.5, "nearest");
assert.equal(L2.active, 72);
assert.ok(Math.abs(principalAngle(rot) - (-60 * Math.PI) / 180 + Math.PI / 2) < 1e-9 || Math.abs(Math.abs(principalAngle(rot)) - (30 * Math.PI) / 180) < 1e-9);
for (const row of L2.points) for (const p of row) assert.ok(pointInPolygon(p, rot));

// L-formet rum: 10 × 10 m minus et hjørne på 5 × 5 m. Punkter i det manglende hjørne udelades.
const Lshape = [[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]];
const L3 = polygonLayout(Lshape, 0.5, "nearest");
assert.ok(L3.active < L3.grid.rows * L3.grid.cols);
L3.points.forEach((row, r) => row.forEach((p, c) => {
  if (L3.mask[r][c]) assert.ok(!(p[0] > 5 && p[1] > 5), "punkt i det manglende hjørne");
}));
console.log(`✓ Polygoner: rektangel 72 pkt., drejet 72 pkt., L-rum ${L3.active} af ${L3.grid.rows * L3.grid.cols} pkt.`);

// Statistik med maske
const sm = computeStats([[100, 999], [300, 500]], 2, 2, [[true, false], [true, true]]);
assert.equal(sm.total, 3);
assert.equal(sm.mean, 300);

console.log("Alle selvtest bestået.");
