// =============================================================================
// projektrapport/types
// -----------------------------------------------------------------------------
// Datamodellen for projektrapporten. Felterne svarer 1:1 til skabelonen
// "Projektrapport V3" (Excel), som rapporten eksporteres til.
// =============================================================================

export type YesNo = "" | "Ja" | "Nej";

export interface PrInstaller {
  name: string;
  contact: string;
  offer: YesNo;
  discount: string;
}

export interface PrEnergyRow {
  area: string;
  burnHours: string;
}

export interface PrLoggerRow {
  area: string;
  logger: string;
}

export interface PrTranscriptEntry {
  at: string;
  text: string;
  source: "tale" | "tekst";
}

export interface PrCompany {
  cvr: string;
  name: string;
  address: string;
  zip: string;
  city: string;
  phone: string;
  email: string;
  industry: string;
  companyType: string;
  employees: string;
  ended: boolean;
  protectedAddress: boolean;
}

/** Felterne, AI'en må udfylde. Navnene er de samme som i serverens schema. */
export interface PrFields {
  customerName: string;
  seller: string;
  projectName: string;
  deadline: string; // YYYY-MM-DD
  projectPath: string;
  desiredDg: string;
  address: string;
  zipCity: string;
  cvr: string;
  contactPerson: string;
  contactInfo: string;
  newCustomer: YesNo;
  proffChecked: YesNo;
  crmCreated: YesNo;
  crmContact: YesNo;

  installers: PrInstaller[];

  surveyWanted: YesNo;
  surveyLocation: string;
  surveyAddress: string;
  surveyZip: string;
  surveyCity: string;
  surveyContact: string;
  deliveredDwg: YesNo;
  deliveredSketches: YesNo;
  deliveredPdf: YesNo;
  deliveredPhotos: YesNo;

  description: string;
  wishPayback: string;
  wishBudget: string;
  wishIp: string;
  wishReplacement: string;

  functionDescription: string;
  control: string;
  colorTemp: string;
  otherFunctions: string;
  switches: string;

  matOffer: YesNo;
  matOfferNote: string;
  matEnergyCalc: YesNo;
  matEnergyCalcNote: string;
  matEnergyMeasurement: YesNo;
  matEnergyMeasurementNote: string;
  matRoomSchedule: YesNo;
  matRoomScheduleNote: string;
  matMarkedFloorplan: YesNo;
  matMarkedFloorplanNote: string;
  matPresentation: YesNo;
  matPresentationNote: string;
  matLightCalc: YesNo;
  matLightCalcNote: string;
  matDatasheets: YesNo;
  matDatasheetsNote: string;

  energyRows: PrEnergyRow[];
  electricityPrice: string;
  loggerRows: PrLoggerRow[];
  loggerDate: string; // YYYY-MM-DD
}

export interface ProjectReport extends PrFields {
  id: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
  transcript: PrTranscriptEntry[];
  aiNotes: string[];
  followUps: string[];
  company?: PrCompany | null;
  /** Mangel-punkter (id'er fra check.ts), som sælgeren har sagt udfyldes senere. */
  deferred: string[];
}

export interface ProjectReportSummary {
  id: string;
  customerName: string;
  projectName: string;
  seller: string;
  updatedAt: string;
  updatedBy?: string;
}

export const MAX_INSTALLERS = 4;
export const MAX_ROWS = 7;

/** Materialelinjerne i skabelonens rækkefølge (række 16–23). */
export const MATERIALS = [
  { key: "matOffer", label: "Tilbud", hint: "Hvis der skal udarbejdes tilbud til kunden." },
  { key: "matEnergyCalc", label: "Energiberegning", hint: "Kræver driftstider, elpris og lokaletyper." },
  { key: "matEnergyMeasurement", label: "Energimåling", hint: "Kræver, at der er opsat loggere." },
  { key: "matRoomSchedule", label: "Rumskema", hint: "Er rumskema nødvendigt, eller kan ét lokale beskrives på tilbuddet?" },
  { key: "matMarkedFloorplan", label: "Markeret plantegning", hint: "Udføres kun, hvis vi modtager “rene” tegninger." },
  { key: "matPresentation", label: "Præsentation", hint: "Er en præsentation nødvendig, eller er datablade nok?" },
  { key: "matLightCalc", label: "Lysberegning", hint: "Kræver mål (L × B × H), billeder eller tegninger af lokalerne." },
  { key: "matDatasheets", label: "Datablade", hint: "Som udgangspunkt er datablade altid med i et projekt." },
] as const;

export type MaterialKey = (typeof MATERIALS)[number]["key"];

const emptyInstaller = (): PrInstaller => ({ name: "", contact: "", offer: "", discount: "" });

export function emptyFields(): PrFields {
  return {
    customerName: "",
    seller: "",
    projectName: "",
    deadline: "",
    projectPath: "",
    desiredDg: "",
    address: "",
    zipCity: "",
    cvr: "",
    contactPerson: "",
    contactInfo: "",
    newCustomer: "",
    proffChecked: "",
    crmCreated: "",
    crmContact: "",
    installers: [],
    surveyWanted: "",
    surveyLocation: "",
    surveyAddress: "",
    surveyZip: "",
    surveyCity: "",
    surveyContact: "",
    deliveredDwg: "",
    deliveredSketches: "",
    deliveredPdf: "",
    deliveredPhotos: "",
    description: "",
    wishPayback: "",
    wishBudget: "",
    wishIp: "",
    wishReplacement: "",
    functionDescription: "",
    control: "",
    colorTemp: "",
    otherFunctions: "",
    switches: "",
    matOffer: "",
    matOfferNote: "",
    matEnergyCalc: "",
    matEnergyCalcNote: "",
    matEnergyMeasurement: "",
    matEnergyMeasurementNote: "",
    matRoomSchedule: "",
    matRoomScheduleNote: "",
    matMarkedFloorplan: "",
    matMarkedFloorplanNote: "",
    matPresentation: "",
    matPresentationNote: "",
    matLightCalc: "",
    matLightCalcNote: "",
    // Vejledningen: "Som udgangspunkt er datablade altid med i et projekt."
    matDatasheets: "Ja",
    matDatasheetsNote: "",
    energyRows: [],
    electricityPrice: "",
    loggerRows: [],
    loggerDate: "",
  };
}

export const FIELD_KEYS = Object.keys(emptyFields()) as (keyof PrFields)[];

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `pr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newReport(seller = ""): ProjectReport {
  const now = new Date().toISOString();
  return {
    ...emptyFields(),
    seller,
    id: uid(),
    createdAt: now,
    updatedAt: now,
    transcript: [],
    aiNotes: [],
    followUps: [],
    company: null,
    deferred: [],
  };
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const yn = (v: unknown): YesNo => {
  const s = str(v).trim().toLowerCase();
  return s === "ja" ? "Ja" : s === "nej" ? "Nej" : "";
};
const iso = (v: unknown) => {
  const s = str(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
};

/** Rens et sæt felter (fra AI'en, databasen eller en gammel version). */
export function normalizeFields(input: Partial<Record<keyof PrFields, unknown>>, base: PrFields = emptyFields()): PrFields {
  const out = { ...base } as PrFields;
  const rec = out as unknown as Record<string, unknown>;
  for (const k of FIELD_KEYS) {
    if (!(k in input)) continue;
    const v = input[k];
    if (k === "installers") {
      out.installers = (Array.isArray(v) ? v : [])
        .map((r: Record<string, unknown>) => ({ name: str(r?.name), contact: str(r?.contact), offer: yn(r?.offer), discount: str(r?.discount) }))
        .filter((r) => r.name || r.contact || r.offer || r.discount)
        .slice(0, MAX_INSTALLERS);
    } else if (k === "energyRows") {
      out.energyRows = (Array.isArray(v) ? v : [])
        .map((r: Record<string, unknown>) => ({ area: str(r?.area), burnHours: str(r?.burnHours) }))
        .filter((r) => r.area || r.burnHours)
        .slice(0, MAX_ROWS);
    } else if (k === "loggerRows") {
      out.loggerRows = (Array.isArray(v) ? v : [])
        .map((r: Record<string, unknown>) => ({ area: str(r?.area), logger: str(r?.logger) }))
        .filter((r) => r.area || r.logger)
        .slice(0, MAX_ROWS);
    } else if (k === "deadline" || k === "loggerDate") {
      rec[k] = iso(v);
    } else if (isYesNoKey(k)) {
      rec[k] = yn(v);
    } else {
      rec[k] = str(v);
    }
  }
  out.cvr = out.cvr.replace(/\D/g, "").slice(0, 8) || out.cvr.trim();
  return out;
}

const YES_NO_KEYS = new Set<keyof PrFields>([
  "newCustomer",
  "proffChecked",
  "crmCreated",
  "crmContact",
  "surveyWanted",
  "deliveredDwg",
  "deliveredSketches",
  "deliveredPdf",
  "deliveredPhotos",
  "matOffer",
  "matEnergyCalc",
  "matEnergyMeasurement",
  "matRoomSchedule",
  "matMarkedFloorplan",
  "matPresentation",
  "matLightCalc",
  "matDatasheets",
]);

export function isYesNoKey(k: keyof PrFields): boolean {
  return YES_NO_KEYS.has(k);
}

export function normalizeReport(raw: Partial<ProjectReport>): ProjectReport {
  const base = newReport();
  const fields = normalizeFields(raw as Partial<Record<keyof PrFields, unknown>>, emptyFields());
  return {
    ...base,
    ...fields,
    id: str(raw.id) || base.id,
    createdAt: str(raw.createdAt) || base.createdAt,
    updatedAt: str(raw.updatedAt) || base.updatedAt,
    updatedBy: raw.updatedBy ? str(raw.updatedBy) : undefined,
    transcript: Array.isArray(raw.transcript) ? raw.transcript.filter((t) => t && typeof t.text === "string") : [],
    aiNotes: Array.isArray(raw.aiNotes) ? raw.aiNotes.map(str).filter(Boolean) : [],
    followUps: Array.isArray(raw.followUps) ? raw.followUps.map(str).filter(Boolean) : [],
    company: raw.company ?? null,
    deferred: Array.isArray(raw.deferred) ? raw.deferred.map(str).filter(Boolean) : [],
  };
}

/** Kun de felter, AI'en skal se (ikke transskription, id osv.). */
export function fieldsOf(r: ProjectReport): PrFields {
  const out = {} as Record<string, unknown>;
  for (const k of FIELD_KEYS) out[k] = (r as unknown as Record<string, unknown>)[k];
  return out as unknown as PrFields;
}

/** Hvilke felter er forskellige? Bruges til at fremhæve AI'ens ændringer. */
export function diffFields(a: PrFields, b: PrFields): (keyof PrFields)[] {
  return FIELD_KEYS.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

export function reportTitle(r: Pick<ProjectReport, "customerName" | "projectName">): string {
  return [r.customerName, r.projectName].filter((s) => s.trim()).join(" · ") || "Ny projektrapport";
}

export function reportFileBase(r: Pick<ProjectReport, "customerName" | "projectName">): string {
  const base = ["Projektrapport", r.customerName, r.projectName]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" - ");
  return base.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").slice(0, 120) || "Projektrapport";
}

/** Danske datoer til visning og eksport. */
export function formatDkDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}

/** Sælgerinitialer ud fra e-mail (fx "abc@firma.dk" → "ABC"), hvis det ligner initialer. */
export function initialsFromEmail(email?: string | null): string {
  const local = (email || "").split("@")[0] || "";
  return /^[a-zA-ZæøåÆØÅ]{2,4}$/.test(local) ? local.toUpperCase() : "";
}

/** Ordbrydning til skabelonens faste linjer (fx 7 linjer á ca. 90 tegn). */
export function wrapLines(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of (text || "").replace(/\r/g, "").split("\n")) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    let line = "";
    for (const w of words) {
      if (!line) line = w;
      else if ((line + " " + w).length <= width) line += " " + w;
      else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/** Skabelonens fritekstfelter har 7 linjer á ca. 100 tegn (18 kolonner, Aptos Narrow 11). */
export const TEMPLATE_LINES = 7;
export const TEMPLATE_LINE_WIDTH = 100;
