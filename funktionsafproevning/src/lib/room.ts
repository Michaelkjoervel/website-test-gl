import type { InstallInfo, MeasurementConditions, Project, Room } from "../types";
import { polygonLayout, type PolygonLayout } from "./geometry";
import {
  computeGrid,
  computeStats,
  judgeMean,
  judgeRoom,
  resizeValues,
  type Grid,
  type Stats,
  type Verdict,
} from "./grid";

export interface RoomSummary {
  method: Room["luxMethod"];
  grid: Grid | null;
  stats: Stats | null;
  verdict: Verdict;
  /** Kun for rum tegnet på en plantegning. */
  layout: PolygonLayout | null;
}

/** Målenet for et rum tegnet på en plantegning. */
export function layoutOf(room: Room): PolygonLayout | null {
  if (!room.plan || room.plan.polygonM.length < 3) return null;
  return polygonLayout(room.plan.polygonM, room.border, room.rounding);
}

export function gridOf(room: Room): Grid | null {
  if (room.plan) return layoutOf(room)?.grid ?? null;
  if (room.roomWidth == null || room.roomDepth == null) return null;
  return computeGrid({
    roomWidth: room.roomWidth,
    roomDepth: room.roomDepth,
    border: room.border,
    rounding: room.rounding,
  });
}

/** Luxresultat for rummet – enten fuldt målenet eller vejledende stikprøvepunkter. */
export function summarize(room: Room): RoomSummary {
  const grid = gridOf(room);
  if (room.luxMethod === "points") {
    const pts = room.luxPoints;
    const filled = pts.filter((v): v is number => typeof v === "number");
    const stats = computeStats([filled], 1, filled.length);
    // Ved få punkter giver U0 ikke mening – den vises ikke.
    const s: Stats = { ...stats, total: pts.length, u0: null };
    const verdict: Verdict =
      filled.length === 0 ? "none" : room.requiredMean == null ? "noreq" : judgeMean(s.mean, room.requiredMean);
    return { method: "points", grid, stats: s, verdict, layout: null };
  }
  const layout = layoutOf(room);
  if (!grid) return { method: "grid", grid: null, stats: null, verdict: "none", layout };
  const values = resizeValues(room.values, grid.rows, grid.cols);
  const stats = computeStats(values, grid.rows, grid.cols, layout?.mask);
  return { method: "grid", grid, stats, verdict: judgeRoom(stats, room.requiredMean, room.requiredU0), layout };
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const emptyConditions = (): MeasurementConditions => ({
  dateTime: "",
  measuredBy: "",
  meterId: "",
  height: null,
  daylight: "",
  control: "",
  burnIn: false,
});

const emptyInstall = (): InstallInfo => ({
  lb: false,
  oneToOne: false,
  mounting: "",
  suspensions: null,
  switchBlanked: false,
  pushButtons: null,
});

/** Udfylder manglende felter, så data fra ældre versioner af appen stadig virker. */
export function normalizeRoom(r: Partial<Room>): Room {
  return {
    id: r.id ?? newId(),
    name: r.name ?? "",
    drawing: r.drawing ?? "",
    roomType: r.roomType ?? "",
    notes: r.notes ?? "",
    sensorTypeId: r.sensorTypeId ?? null,
    hasPushButton: r.hasPushButton ?? false,
    hasDaylight: r.hasDaylight ?? false,
    hasZones: r.hasZones ?? false,
    sensorDelayMin: r.sensorDelayMin ?? null,
    sensorThresholdLux: r.sensorThresholdLux ?? null,
    sampled: r.sampled ?? {},
    tests: r.tests ?? {},
    // Rum fra version 0.1 havde kun fuldt målenet.
    luxMethod: r.luxMethod ?? (r.values && r.values.length > 0 ? "grid" : "points"),
    luxPoints: r.luxPoints ?? [null, null, null, null],
    roomWidth: r.roomWidth ?? null,
    roomDepth: r.roomDepth ?? null,
    border: r.border ?? 0.5,
    rounding: r.rounding ?? "nearest",
    requiredMean: r.requiredMean ?? null,
    requiredU0: r.requiredU0 ?? null,
    conditions: { ...emptyConditions(), ...(r.conditions ?? {}) },
    values: r.values ?? [],
    remark: r.remark ?? "",
    fixtureCounts: r.fixtureCounts ?? {},
    install: { ...emptyInstall(), ...(r.install ?? {}) },
    plan: r.plan ?? null,
  };
}

export function normalizeProject(p: Partial<Project>): Project {
  const now = new Date().toISOString();
  return {
    id: p.id ?? newId(),
    name: p.name ?? "",
    address: p.address ?? "",
    client: p.client ?? "",
    contact: p.contact ?? "",
    caseNo: p.caseNo ?? "",
    inspector: p.inspector ?? "",
    date: p.date ?? "",
    revised: p.revised ?? "",
    notes: p.notes ?? "",
    createdAt: p.createdAt ?? now,
    updatedAt: p.updatedAt ?? now,
    sensorTypes: p.sensorTypes ?? [],
    fixtureTypes: p.fixtureTypes ?? [],
    plans: p.plans ?? [],
    rooms: (p.rooms ?? []).map((r) => normalizeRoom(r)),
  };
}

/** Nyt rum. Måleforhold og opsætning af luxmåling arves fra forrige rum. */
export function newRoom(project: Project): Room {
  const prev = project.rooms[project.rooms.length - 1];
  return normalizeRoom({
    luxMethod: prev?.luxMethod ?? "points",
    border: prev?.border ?? 0.5,
    rounding: prev?.rounding ?? "nearest",
    conditions: {
      ...emptyConditions(),
      measuredBy: prev?.conditions.measuredBy || project.inspector || "",
      meterId: prev?.conditions.meterId ?? "",
      height: prev?.conditions.height ?? null,
      daylight: prev?.conditions.daylight ?? "",
      control: prev?.conditions.control ?? "",
      burnIn: prev?.conditions.burnIn ?? false,
    },
  });
}

export function newProject(): Project {
  const p = normalizeProject({});
  p.date = new Date().toISOString().slice(0, 10);
  return p;
}

export function totalFixtures(room: Room): number {
  return Object.values(room.fixtureCounts).reduce((a, b) => a + (b || 0), 0);
}
