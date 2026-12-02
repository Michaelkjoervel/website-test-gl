import type { Rounding } from "./lib/grid";

export interface MeasurementConditions {
  /** ISO-lignende "YYYY-MM-DDTHH:mm" fra datetime-local-feltet. */
  dateTime: string;
  measuredBy: string;
  meterId: string;
  /** Målehøjde i meter. */
  height: number | null;
  /** F.eks. "Mørkt udenfor" eller "Gardiner trukket for". */
  daylight: string;
  /** Lysstyring / indstilling under målingen. */
  control: string;
  /** Lyskilderne har brændt i mindst 100 timer (BR18-vejledningen). */
  burnIn: boolean;
}

export interface Room {
  id: string;
  name: string;
  roomType: string;
  roomWidth: number | null;
  roomDepth: number | null;
  border: number;
  rounding: Rounding;
  requiredMean: number | null;
  requiredU0: number | null;
  conditions: MeasurementConditions;
  values: (number | null)[][];
  remark: string;
}

export interface Project {
  id: string;
  name: string;
  address: string;
  client: string;
  contact: string;
  caseNo: string;
  inspector: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  rooms: Room[];
}
