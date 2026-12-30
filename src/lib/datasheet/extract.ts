// =============================================================================
// datasheet/extract
// -----------------------------------------------------------------------------
// Sender leverandørens PDF til /api/extract (mode "datasheet") og omsætter
// svaret til felter i databladet. AI'en giver et UDKAST – brugeren retter til.
// =============================================================================

import { fileToDataUrl } from "../image";
import { getAccessToken } from "../supabase";
import { getExtractEndpoint } from "../visualizationConfig";
import type { Datasheet, DsPair } from "./types";

interface Extracted {
  name: string | null;
  family: string | null;
  highlightValue: string | null;
  highlightUnit: string | null;
  bullets: { title: string; detail: string | null }[];
  tiles: { label: string; value: string }[];
  ip: string | null;
  ik: string | null;
  protectionClass: string | null;
  dimmable: boolean | null;
  dali: boolean | null;
  notCoverable: boolean | null;
  specs: { label: string; value: string }[];
  variants: { sku: string | null; size: string | null; watt: string | null; lumen: string | null; efficacy: string | null; kelvin: string | null; cri: string | null }[];
  /** Kan mangle, hvis serveren kører en ældre version. */
  extraNote?: string | null;
  accessories: { sku: string; description: string }[];
}

export const MAX_PDF_BYTES = 3 * 1024 * 1024;

export async function extractFromSupplierPdf(file: File): Promise<Extracted> {
  if (file.size > MAX_PDF_BYTES) {
    throw new Error(
      `PDF'en er for stor til AI-læsning (${(file.size / 1024 / 1024).toFixed(1)} MB – maks ca. 3 MB). Du kan stadig klippe billeder ud af den. Komprimér den evt. via "Udskriv → Gem som PDF".`,
    );
  }
  const endpoint = getExtractEndpoint();
  if (!endpoint) throw new Error("AI-serveren er ikke konfigureret.");
  const pdf = await fileToDataUrl(file);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = await getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ pdf, filename: file.name, mode: "datasheet" }) });
  } catch {
    throw new Error("Kunne ikke nå AI-serveren. Tjek at den nyeste version er deployet på Vercel, og prøv igen om et minut.");
  }
  const data = (await res.json().catch(() => ({}))) as { datasheet?: Extracted; fixture?: unknown; error?: string };
  if (!res.ok) throw new Error(data?.error || `Serveren svarede ${res.status}.`);
  if (!data.datasheet) {
    if (data.fixture) throw new Error("AI-serveren kører en ældre version uden datablads-læsning. Deploy den nyeste version på Vercel.");
    throw new Error("Serveren returnerede ingen data.");
  }
  return data.datasheet;
}

const s = (v: string | null | undefined) => (v ?? "").trim();

/** Læg AI-udkastet ind i databladet. Billeder og interne felter røres ikke. */
export function applyExtracted(ds: Datasheet, x: Extracted): Datasheet {
  const next = structuredClone(ds);
  if (s(x.name)) next.name = s(x.name);
  if (s(x.family) && !next.internalNote) next.internalNote = s(x.family);
  next.highlightValue = s(x.highlightValue);
  next.highlightUnit = s(x.highlightUnit);
  const bullets = (x.bullets ?? []).map((b) => ({ title: s(b.title), detail: s(b.detail) })).filter((b) => b.title);
  if (bullets.length) next.bullets = bullets.slice(0, 8);
  const tiles: DsPair[] = (x.tiles ?? []).map((t) => ({ label: s(t.label), value: s(t.value) })).slice(0, 6);
  if (tiles.length) {
    while (tiles.length < 6) tiles.push({ label: "", value: "" });
    next.tiles = tiles;
  }
  next.icons = {
    ...next.icons,
    ip: s(x.ip).toUpperCase(),
    ik: s(x.ik).toUpperCase(),
    protectionClass: (["I", "II", "III"].includes(s(x.protectionClass)) ? s(x.protectionClass) : "") as Datasheet["icons"]["protectionClass"],
    dimmable: Boolean(x.dimmable),
    dali: Boolean(x.dali),
    notCoverable: Boolean(x.notCoverable),
  };
  const specs = (x.specs ?? []).map((p) => ({ label: s(p.label), value: s(p.value) })).filter((p) => p.label && p.value);
  if (specs.length) {
    // Behold green lights faste standardværdier, hvis AI'en ikke fandt dem.
    const keep = ds.specs.filter((p) => p.value.trim() && !specs.some((q) => q.label.toLowerCase() === p.label.toLowerCase()));
    next.specs = [...specs, ...keep.filter((p) => p.label === "Producentgaranti")];
  }
  next.variants = (x.variants ?? []).map((v) => ({
    sku: s(v.sku),
    size: s(v.size),
    watt: s(v.watt),
    lumen: s(v.lumen),
    efficacy: s(v.efficacy),
    kelvin: s(v.kelvin),
    cri: s(v.cri),
  }));
  next.accessories = (x.accessories ?? []).map((a) => ({ sku: s(a.sku), description: s(a.description) }));
  if (s(x.extraNote)) next.extraNote = s(x.extraNote);
  return next;
}
