/**
 * Kontrollerne A–F: hvilke rum de gælder for, stikprøver og status.
 *
 * Relevans (hvilke rum en kontrol kan udføres i):
 *   A Visuel kontrol      – alle rum
 *   B Sensor              – rum med en sensortype
 *   C Tryk/betjening      – rum med tryk/betjeningspanel
 *   D Dagslysregulering   – rum med dagslysregulering
 *   E Zoneopdeling        – rum med flere zoner
 *   F Luxmåling           – alle rum
 *
 * Stikprøve: Mindst samplePercent (standard 25 %) af de relevante rum, rundet op.
 * For B og D regnes stikprøven pr. sensortype, jf. BR18-vejledningen
 * ("minimum 25 % af hver type sensor").
 */
import type { Project, Room, Settings, TestDef, TestKey, TestStatus } from "../types";
import { TEST_KEYS } from "../types";
import { summarize } from "./room";

export const STATUS_TEXT: Record<TestStatus, string> = {
  ok: "OK",
  fail: "Fejl",
  fixed: "Udbedret",
  na: "Ikke relevant",
};

export const STATUS_SHORT: Record<TestStatus, string> = {
  ok: "OK",
  fail: "Fejl",
  fixed: "Udb.",
  na: "IR",
};

export const STATUS_CLASS: Record<TestStatus, string> = {
  ok: "bg-ok-50 text-ok-700 border-ok",
  fail: "bg-danger-50 text-danger-700 border-danger",
  fixed: "bg-warn-50 text-warn-700 border-warn",
  na: "bg-surface-soft text-ink-mute border-surface-line",
};

export function testDef(settings: Settings, key: TestKey): TestDef {
  return settings.tests.find((t) => t.key === key)!;
}

export function isRelevant(room: Room, key: TestKey): boolean {
  switch (key) {
    case "A":
    case "F":
      return true;
    case "B":
      return room.sensorTypeId != null;
    case "C":
      return room.hasPushButton;
    case "D":
      return room.hasDaylight;
    case "E":
      return room.hasZones;
  }
}

/** Skal kontrollen udføres i dette rum? */
export function isRequired(room: Room, key: TestKey, settings: Settings): boolean {
  const { method } = testDef(settings, key);
  if (method === "all") return true;
  if (!isRelevant(room, key)) return false;
  return method === "relevant" || !!room.sampled[key];
}

/** Luxkontrollen (F) afgøres automatisk af målingen. */
export function luxStatus(room: Room): TestStatus | null {
  const v = summarize(room).verdict;
  if (v === "pass" || v === "tolerance") return "ok";
  if (v === "fail") return "fail";
  return null;
}

export function effectiveStatus(room: Room, key: TestKey): TestStatus | null {
  const manual = room.tests[key]?.status ?? null;
  if (key === "F") return manual === "na" ? "na" : luxStatus(room);
  return manual;
}

export const isDone = (s: TestStatus | null) => s === "ok" || s === "fixed" || s === "na";

// ---------------------------------------------------------------------------
// Stikprøver
// ---------------------------------------------------------------------------

export interface SampleGroup {
  key: TestKey;
  label: string;
  rooms: Room[];
  min: number;
  selected: number;
}

export function minSample(n: number, percent: number): number {
  if (n === 0) return 0;
  return Math.max(1, Math.ceil((n * percent) / 100 - 1e-9));
}

export function sampleGroups(project: Project, key: TestKey, settings: Settings): SampleGroup[] {
  const relevant = project.rooms.filter((r) => isRelevant(r, key));
  const bySensor = key === "B" || key === "D";
  const groups = new Map<string, Room[]>();
  for (const r of relevant) {
    const g = bySensor ? r.sensorTypeId ?? "" : "";
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  return [...groups.entries()].map(([g, rooms]) => ({
    key,
    label: bySensor
      ? project.sensorTypes.find((s) => s.id === g)?.name || "Uden sensortype"
      : "Relevante rum",
    rooms,
    min: minSample(rooms.length, settings.samplePercent),
    selected: rooms.filter((r) => r.sampled[key]).length,
  }));
}

/** Alle stikprøvegrupper, der har for få udvalgte rum. */
export function sampleShortfalls(project: Project, settings: Settings): SampleGroup[] {
  return settings.tests
    .filter((t) => t.method === "sample")
    .flatMap((t) => sampleGroups(project, t.key, settings))
    .filter((g) => g.selected < g.min);
}

/**
 * Udvælger flere rum, hvor stikprøven er for lille. Allerede udvalgte rum
 * beholdes, og nye vælges jævnt fordelt over rumlisten.
 */
export function suggestSample(project: Project, settings: Settings): Project {
  const rooms = project.rooms.map((r) => ({ ...r, sampled: { ...r.sampled } }));
  const byId = new Map(rooms.map((r) => [r.id, r]));
  for (const t of settings.tests.filter((t) => t.method === "sample")) {
    for (const g of sampleGroups({ ...project, rooms }, t.key, settings)) {
      const need = g.min - g.selected;
      if (need <= 0) continue;
      const candidates = g.rooms.filter((r) => !r.sampled[t.key]);
      for (let i = 0; i < need && i < candidates.length; i++) {
        const pick = candidates[Math.floor(((i + 0.5) * candidates.length) / need)];
        byId.get(pick.id)!.sampled[t.key] = true;
      }
    }
  }
  return { ...project, rooms };
}

// ---------------------------------------------------------------------------
// Fremdrift
// ---------------------------------------------------------------------------

export interface Progress {
  required: number;
  done: number;
  failed: number;
}

export function roomProgress(room: Room, settings: Settings): Progress {
  const p: Progress = { required: 0, done: 0, failed: 0 };
  for (const k of TEST_KEYS) {
    if (!isRequired(room, k, settings)) continue;
    p.required++;
    const s = effectiveStatus(room, k);
    if (isDone(s)) p.done++;
    if (s === "fail") p.failed++;
  }
  return p;
}

export function projectProgress(project: Project, settings: Settings): Progress {
  return project.rooms.reduce(
    (acc, r) => {
      const p = roomProgress(r, settings);
      return { required: acc.required + p.required, done: acc.done + p.done, failed: acc.failed + p.failed };
    },
    { required: 0, done: 0, failed: 0 },
  );
}
