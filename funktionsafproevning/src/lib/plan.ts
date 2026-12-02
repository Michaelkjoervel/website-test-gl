import type { Plan, PlanMarker, PlanScale, Project, Room } from "../types";
import { pointInPolygon, type Pt } from "./geometry";
import { layoutOf } from "./room";

/** Længden af en PDF-enhed (1/72 tomme) i meter på papiret. */
export const UNIT_PAPER_METERS = 0.0254 / 72;

export function scaleFromRatio(ratio: number): PlanScale {
  return { method: "ratio", ratio, metersPerUnit: ratio * UNIT_PAPER_METERS };
}

export function scaleFromLine(a: Pt, b: Pt, meters: number): PlanScale | null {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(len > 0) || !(meters > 0)) return null;
  return { method: "line", line: [a, b], lineMeters: meters, metersPerUnit: meters / len };
}

export function toMeters(poly: [number, number][], scale: PlanScale): [number, number][] {
  return poly.map(([x, y]) => [x * scale.metersPerUnit, y * scale.metersPerUnit]);
}

/** Opdaterer alle rum på en tegning, når målestokken ændres. */
export function applyScale(project: Project, planId: string, scale: PlanScale): Project {
  return {
    ...project,
    plans: project.plans.map((p) => (p.id === planId ? { ...p, scale } : p)),
    rooms: project.rooms.map((r) =>
      r.plan?.planId === planId ? { ...r, plan: { ...r.plan, polygonM: toMeters(r.plan.polygon, scale) } } : r,
    ),
  };
}

export function roomsOnPlan(project: Project, planId: string): Room[] {
  return project.rooms.filter((r) => r.plan?.planId === planId);
}

export function roomAt(project: Project, planId: string, p: Pt): Room | undefined {
  return roomsOnPlan(project, planId).find((r) => pointInPolygon(p, r.plan!.polygon));
}

/** Rummets målepunkter i tegningens enheder (til visning på tegningen). */
export function pointsOnPlan(room: Room, plan: Plan): { pts: Pt[][]; mask: boolean[][] } | null {
  const layout = layoutOf(room);
  if (!layout || !plan.scale) return null;
  const k = 1 / plan.scale.metersPerUnit;
  return { pts: layout.points.map((row) => row.map(([x, y]) => [x * k, y * k] as Pt)), mask: layout.mask };
}

function bumpFixture(room: Room, typeId: string, delta: number): Room {
  const counts = { ...room.fixtureCounts };
  const n = (counts[typeId] ?? 0) + delta;
  if (n > 0) counts[typeId] = n;
  else delete counts[typeId];
  return { ...room, fixtureCounts: counts };
}

/**
 * Sætter en markering på tegningen. Ligger den i et rum, opdateres rummet:
 * en armatur tælles med i rummets antal, og en sensor sætter rummets sensortype,
 * hvis rummet ikke har en i forvejen.
 */
export function addMarker(project: Project, planId: string, marker: PlanMarker): Project {
  const room = roomAt(project, planId, [marker.x, marker.y]);
  return {
    ...project,
    plans: project.plans.map((p) => (p.id === planId ? { ...p, markers: [...p.markers, marker] } : p)),
    rooms: project.rooms.map((r) => {
      if (r.id !== room?.id) return r;
      if (marker.kind === "fixture") return bumpFixture(r, marker.typeId, 1);
      return r.sensorTypeId ? r : { ...r, sensorTypeId: marker.typeId };
    }),
  };
}

export function removeMarker(project: Project, planId: string, markerId: string): Project {
  const plan = project.plans.find((p) => p.id === planId);
  const marker = plan?.markers.find((m) => m.id === markerId);
  if (!plan || !marker) return project;
  const room = roomAt(project, planId, [marker.x, marker.y]);
  return {
    ...project,
    plans: project.plans.map((p) => (p.id === planId ? { ...p, markers: p.markers.filter((m) => m.id !== markerId) } : p)),
    rooms: project.rooms.map((r) => (r.id === room?.id && marker.kind === "fixture" ? bumpFixture(r, marker.typeId, -1) : r)),
  };
}

/** Antal markeringer af hver armaturtype inden for rummet. */
export function fixturesInRoom(project: Project, room: Room): Record<string, number> {
  const out: Record<string, number> = {};
  if (!room.plan) return out;
  const plan = project.plans.find((p) => p.id === room.plan!.planId);
  for (const m of plan?.markers ?? []) {
    if (m.kind === "fixture" && pointInPolygon([m.x, m.y], room.plan.polygon)) out[m.typeId] = (out[m.typeId] ?? 0) + 1;
  }
  return out;
}

/** Fjerner en tegning. Rummene beholder deres data, men mister placeringen. */
export function removePlan(project: Project, planId: string): Project {
  return {
    ...project,
    plans: project.plans.filter((p) => p.id !== planId),
    rooms: project.rooms.map((r) => (r.plan?.planId === planId ? detachRoom(r) : r)),
  };
}

/** Rummet fjernes fra tegningen. Rummålene beholdes som rektangel. */
export function detachRoom(r: Room): Room {
  const layout = layoutOf(r);
  return {
    ...r,
    plan: null,
    roomWidth: layout ? Math.round(layout.width * 100) / 100 : r.roomWidth,
    roomDepth: layout ? Math.round(layout.depth * 100) / 100 : r.roomDepth,
  };
}
