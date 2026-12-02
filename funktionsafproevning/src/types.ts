import type { Rounding } from "./lib/grid";

/** De seks kontroller fra green lights FA-skema (kolonne A–F). */
export type TestKey = "A" | "B" | "C" | "D" | "E" | "F";
export const TEST_KEYS: TestKey[] = ["A", "B", "C", "D", "E", "F"];

/** all = alle rum · relevant = alle relevante rum · sample = stikprøve */
export type TestMethod = "all" | "relevant" | "sample";

/** ok · fail = fejl fundet · fixed = fejl udbedret og testet igen · na = ikke relevant */
export type TestStatus = "ok" | "fail" | "fixed" | "na";

export interface TestResult {
  status: TestStatus | null;
  note: string;
  /** Hvad er rettet (ved fejl/udbedret). */
  fix: string;
}

export interface MeasurementConditions {
  /** "YYYY-MM-DDTHH:mm" fra datetime-local-feltet. */
  dateTime: string;
  measuredBy: string;
  meterId: string;
  /** Målehøjde i meter. */
  height: number | null;
  daylight: string;
  control: string;
  /** Lyskilderne har brændt i mindst 100 timer (BR18-vejledningen). */
  burnIn: boolean;
}

export interface InstallInfo {
  /** LB: Lysberegning findes i materialet. */
  lb: boolean;
  /** 1/1: En-til-en-udskiftning (armatur ned, nyt op). */
  oneToOne: boolean;
  /** Mont: Kombination af N (nedhængt), P (påbygget), I (indbygget), V (væghængt). */
  mounting: string;
  /** Oph: Antal ophæng i rummet (tælles i sæt). */
  suspensions: number | null;
  /** Afbr: Afbryder afblændes. */
  switchBlanked: boolean;
  /** Tryk: Antal tryk/betjeningspaneler. */
  pushButtons: number | null;
}

export type LuxMethod = "points" | "grid";

/** Rummets placering på en plantegning. */
export interface PlanRef {
  planId: string;
  /** Hjørner i tegningens enheder (PDF-punkter på siden, y nedad). */
  polygon: [number, number][];
  /** Samme hjørner omregnet til meter med tegningens målestok. */
  polygonM: [number, number][];
}

export interface Room {
  id: string;
  name: string;
  /** Tegningsnummer/-reference. */
  drawing: string;
  roomType: string;
  notes: string;

  // Hvad findes i rummet – afgør, hvilke kontroller der er relevante.
  sensorTypeId: string | null;
  hasPushButton: boolean;
  hasDaylight: boolean;
  hasZones: boolean;
  /** Indstillinger fundet på sensoren. */
  sensorDelayMin: number | null;
  sensorThresholdLux: number | null;

  /** Rum udvalgt til stikprøve pr. kontrol. */
  sampled: Partial<Record<TestKey, boolean>>;
  tests: Partial<Record<TestKey, TestResult>>;

  // Luxmåling
  luxMethod: LuxMethod;
  /** Vejledende stikprøvepunkter (som G–J i FA-skemaet). */
  luxPoints: (number | null)[];
  roomWidth: number | null;
  roomDepth: number | null;
  border: number;
  rounding: Rounding;
  requiredMean: number | null;
  requiredU0: number | null;
  conditions: MeasurementConditions;
  values: (number | null)[][];
  remark: string;

  // Ny belysning
  fixtureCounts: Record<string, number>;
  install: InstallInfo;

  /** Sat, når rummet er tegnet op på en plantegning. */
  plan: PlanRef | null;
}

export interface FixtureType {
  id: string;
  name: string;
  wattage: number | null;
  control: string;
}

export interface SensorType {
  id: string;
  name: string;
}

export interface PlanMarker {
  id: string;
  kind: "sensor" | "fixture";
  /** Id på sensortype eller armaturtype. */
  typeId: string;
  x: number;
  y: number;
}

export interface PlanScale {
  /** Meter pr. tegningsenhed (PDF-punkt). */
  metersPerUnit: number;
  method: "line" | "ratio";
  /** Ved "ratio": målestok 1:N. */
  ratio?: number;
  /** Ved "line": stregen og dens længde i meter. */
  line?: [[number, number], [number, number]];
  lineMeters?: number;
}

/** En plantegning (én side fra en PDF). Selve filen ligger i IndexedDB. */
export interface Plan {
  id: string;
  name: string;
  fileName: string;
  pageIndex: number;
  pageCount: number;
  /** Sidens størrelse i PDF-punkter. */
  width: number;
  height: number;
  scale: PlanScale | null;
  markers: PlanMarker[];
}

export interface Project {
  id: string;
  name: string;
  address: string;
  client: string;
  contact: string;
  caseNo: string;
  inspector: string;
  /** Dato for afprøvningen (YYYY-MM-DD). */
  date: string;
  /** Revisionstekst, f.eks. "Rev. B – rettet efter gennemgang". */
  revised: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  sensorTypes: SensorType[];
  fixtureTypes: FixtureType[];
  plans: Plan[];
  rooms: Room[];
}

// ---------------------------------------------------------------------------
// Indstillinger (fælles for alle projekter på enheden)
// ---------------------------------------------------------------------------

export interface TestDef {
  key: TestKey;
  name: string;
  method: TestMethod;
  criteria: string;
}

export interface RoomTypeReq {
  name: string;
  lux: number | null;
  u0: number | null;
}

export interface Company {
  name: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  web: string;
}

export interface Settings {
  company: Company;
  tests: TestDef[];
  roomTypes: RoomTypeReq[];
  /** Mindste stikprøve i procent af de relevante rum (BR18-vejledningen: 25 %). */
  samplePercent: number;
  methodText: string;
  disclaimer: string;
}
