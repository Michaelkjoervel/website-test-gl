// =============================================================================
// datasheet/types
// -----------------------------------------------------------------------------
// Datamodel for databladsgeneratoren. Ét Datasheet = ét green light-datablad,
// som kan hentes både som det 2-sidede og som det korte 1-sidede datablad. Billeder gemmes som (nedskalerede) dataURL'er sammen med teksten,
// så et datablad altid kan åbnes og genskabes 1:1.
// =============================================================================

export interface DsImage {
  /** Billedet som det bruges i PDF'en (evt. med fjernet baggrund). */
  src: string;
  /** Originalen, hvis baggrunden er fjernet (så det kan fortrydes). */
  orig?: string;
  w: number;
  h: number;
  bgRemoved?: boolean;
  /** Lodret udsnit ved beskæring (0 = top, 1 = bund). Bruges til miljøbilleder. */
  focusY?: number;
  /** Hvor mange gange billedet er forstørret af generatoren (til opløsningstjek). */
  upscale?: number;
  /** Produktbilledet i den opløsning, det blev sat ind i (bruges til at fjerne baggrunden igen). */
  native?: string;
}

export type ImageSlot =
  | "hero"
  | "detail1"
  | "detail2"
  | "ambience1"
  | "ambience2"
  | "curve1"
  | "curve2"
  | "drawing1"
  | "drawing2";

export interface DsBullet {
  title: string;
  detail: string;
}

export interface DsPair {
  label: string;
  value: string;
}

export interface DsVariant {
  sku: string;
  size: string;
  watt: string;
  lumen: string;
  efficacy: string;
  kelvin: string;
  cri: string;
}

export interface DsAccessory {
  sku: string;
  description: string;
}

export interface DsIcons {
  led: boolean;
  ce: boolean;
  ip: string; // fx "IP44" – tom = vises ikke
  ik: string; // fx "IK08"
  protectionClass: "" | "I" | "II" | "III";
  dimmable: boolean;
  dali: boolean;
  notCoverable: boolean;
}

/** De fem lysdata i det korte datablad. Tom værdi = beregnes ud fra varianterne. */
export interface DsShortData {
  power: string;
  lumen: string;
  efficacy: string;
  cct: string;
  cri: string;
}

export interface Datasheet {
  id: string;
  name: string;
  /** Internt varenummer/serie – vises ikke på databladet, bruges til søgning. */
  sku: string;
  /** Intern note, fx producent – vises ikke på databladet. */
  internalNote: string;

  highlightValue: string;
  highlightUnit: string;

  bullets: DsBullet[];
  tiles: DsPair[]; // altid 6
  icons: DsIcons;

  specs: DsPair[];
  specNote: string;
  /** "Ekstra noter" i det korte datablad, fx medfølgende kabel og ophæng. */
  extraNote: string;
  /** Lysdata i det korte datablad (tom = automatisk ud fra varianterne). */
  shortData: DsShortData;
  variants: DsVariant[];
  accessories: DsAccessory[];

  images: Partial<Record<ImageSlot, DsImage>>;

  revision: string; // fx "21.12.2026"
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
  /** Lille JPEG af side 1 til biblioteket. */
  thumb?: string;
}

/** Den slanke version, biblioteket viser (uden billeder). */
export interface DatasheetSummary {
  id: string;
  name: string;
  sku: string;
  updatedAt: string;
  updatedBy?: string;
  thumb?: string;
}

export const SPEC_LABELS = [
  "Længde",
  "Diameter",
  "Bredde",
  "Højde",
  "Hulmål",
  "Levetid driver",
  "Lysnedgang",
  "MacAdam",
  "Flimmer",
  "Farvegengivelse",
  "Farvetemperatur",
  "Styring",
  "Materiale",
  "Afskærmning",
  "Farve",
  "Montage",
  "Vægt",
  "Producentgaranti",
];

export const DEFAULT_SPEC_NOTE = "Armaturet kan leveres med andre watt/lumen end de anviste eksempler.";

function uid(): string {
  return `ds_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function todayDk(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function emptyDatasheet(): Datasheet {
  const now = new Date().toISOString();
  return {
    id: uid(),
    name: "",
    sku: "",
    internalNote: "",
    highlightValue: "",
    highlightUnit: "",
    bullets: [
      { title: "", detail: "" },
      { title: "", detail: "" },
      { title: "", detail: "" },
    ],
    tiles: [
      { label: "Levetid", value: "" },
      { label: "L80/B10", value: "" },
      { label: "Op til", value: "" },
      { label: "Op til", value: "" },
      { label: "5 års", value: "producentgaranti" },
      { label: "Effektfaktor", value: "" },
    ],
    icons: {
      led: true,
      ce: true,
      ip: "",
      ik: "",
      protectionClass: "",
      dimmable: false,
      dali: false,
      notCoverable: false,
    },
    specs: [
      { label: "Længde", value: "" },
      { label: "Bredde", value: "" },
      { label: "Højde", value: "" },
      { label: "Levetid driver", value: "100.000 timer, fejlrate maks. 10 %" },
      { label: "Lysnedgang", value: "L80/B10 >100.000 timer v/Ta 25 °C" },
      { label: "MacAdam", value: "3 SDCM" },
      { label: "Styring", value: "" },
      { label: "Materiale", value: "" },
      { label: "Afskærmning", value: "" },
      { label: "Farve", value: "" },
      { label: "Montage", value: "" },
      { label: "Vægt", value: "" },
      { label: "Producentgaranti", value: "5 år" },
    ],
    specNote: DEFAULT_SPEC_NOTE,
    extraNote: "",
    shortData: { power: "", lumen: "", efficacy: "", cct: "", cri: "" },
    variants: [],
    accessories: [],
    images: {},
    revision: todayDk(),
    createdAt: now,
    updatedAt: now,
  };
}

/** Kopi med nyt id – bruges af "Duplikér". */
export function duplicateDatasheet(ds: Datasheet): Datasheet {
  const now = new Date().toISOString();
  return {
    ...structuredClone(ds),
    id: uid(),
    name: ds.name ? `${ds.name} (kopi)` : "",
    revision: todayDk(),
    createdAt: now,
    updatedAt: now,
    thumb: undefined,
  };
}

/** Sørg for at ældre/ufuldstændige objekter har alle felter. */
export function normalizeDatasheet(raw: Partial<Datasheet>): Datasheet {
  const base = emptyDatasheet();
  const ds = { ...base, ...raw } as Datasheet;
  ds.icons = { ...base.icons, ...(raw.icons ?? {}) };
  ds.shortData = { ...base.shortData, ...(raw.shortData ?? {}) };
  ds.extraNote = typeof raw.extraNote === "string" ? raw.extraNote : "";
  ds.images = { ...(raw.images ?? {}) };
  ds.bullets = Array.isArray(raw.bullets) ? raw.bullets : base.bullets;
  ds.specs = Array.isArray(raw.specs) ? raw.specs : base.specs;
  ds.variants = Array.isArray(raw.variants) ? raw.variants : [];
  ds.accessories = Array.isArray(raw.accessories) ? raw.accessories : [];
  const tiles = Array.isArray(raw.tiles) ? raw.tiles.slice(0, 6) : base.tiles;
  while (tiles.length < 6) tiles.push({ label: "", value: "" });
  ds.tiles = tiles;
  return ds;
}
