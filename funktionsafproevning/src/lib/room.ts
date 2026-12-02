import type { Project, Room } from "../types";
import { computeGrid, computeStats, judgeRoom, resizeValues, type Grid, type Stats, type Verdict } from "./grid";

export interface RoomSummary {
  grid: Grid | null;
  stats: Stats | null;
  verdict: Verdict;
}

export function gridOf(room: Room): Grid | null {
  if (room.roomWidth == null || room.roomDepth == null) return null;
  return computeGrid({
    roomWidth: room.roomWidth,
    roomDepth: room.roomDepth,
    border: room.border,
    rounding: room.rounding,
  });
}

export function summarize(room: Room): RoomSummary {
  const grid = gridOf(room);
  if (!grid) return { grid: null, stats: null, verdict: "none" };
  const values = resizeValues(room.values, grid.rows, grid.cols);
  const stats = computeStats(values, grid.rows, grid.cols);
  return { grid, stats, verdict: judgeRoom(stats, room.requiredMean, room.requiredU0) };
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Nyt lokale. Krav og måleforhold arves fra forrige lokale for at spare tastearbejde. */
export function newRoom(project: Project): Room {
  const prev = project.rooms[project.rooms.length - 1];
  return {
    id: newId(),
    name: "",
    roomType: prev?.roomType ?? "",
    roomWidth: null,
    roomDepth: null,
    border: prev?.border ?? 0.5,
    rounding: prev?.rounding ?? "nearest",
    requiredMean: prev?.requiredMean ?? 500,
    requiredU0: prev?.requiredU0 ?? null,
    conditions: {
      dateTime: "",
      measuredBy: prev?.conditions.measuredBy || project.inspector || "",
      meterId: prev?.conditions.meterId ?? "",
      height: prev?.conditions.height ?? null,
      daylight: prev?.conditions.daylight ?? "",
      control: prev?.conditions.control ?? "",
      burnIn: prev?.conditions.burnIn ?? false,
    },
    values: [],
    remark: "",
  };
}

export function newProject(): Project {
  const now = new Date().toISOString();
  return {
    id: newId(),
    name: "",
    address: "",
    client: "",
    contact: "",
    caseNo: "",
    inspector: "",
    notes: "",
    createdAt: now,
    updatedAt: now,
    rooms: [],
  };
}
