// =============================================================================
// projektrapport/api
// -----------------------------------------------------------------------------
// Klientkald til /api/projektrapport (tale → tekst, tekst → felter, CVR).
// Adressen afledes af den fælles AI-proxy (…/api/visualize → …/api/projektrapport),
// så der kun er ÉN adresse at konfigurere i appen.
// =============================================================================

import { getAccessToken } from "../supabase";
import { getEndpoint } from "../visualizationConfig";
import type { PrCompany, PrFields } from "./types";

export function getProjektrapportEndpoint(): string {
  const base = getEndpoint();
  if (!base) return "";
  if (/\/visualize\/?$/.test(base)) return base.replace(/\/visualize\/?$/, "/projektrapport");
  return `${base.replace(/\/$/, "")}/projektrapport`;
}

/**
 * Fejl fra AI-serveren. retryable = det giver mening at prøve igen senere
 * (ingen dækning, serveren er nede eller travl). Ellers er fejlen varig,
 * fx en optagelse uden tale.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
    public offline = false,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const endpoint = getProjektrapportEndpoint();
  if (!endpoint) throw new ApiError("AI-serveren er ikke konfigureret. Indsæt proxy-adressen under “Live AI-opsætning” i visualiseringen.", false);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = await getAccessToken().catch(() => null);
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiError("Ingen forbindelse til serveren. Det er gemt på enheden og sendes automatisk, når der er dækning igen.", true, true);
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 404 && !data?.error) {
    throw new ApiError("AI-serveren kender ikke projektrapporten endnu. Deploy den nyeste version på Vercel.", false);
  }
  if (!res.ok) {
    const retryable = res.status >= 500 || res.status === 429 || res.status === 408 || res.status === 401;
    throw new ApiError(data?.error || `Serveren svarede ${res.status}.`, retryable);
  }
  return data;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Kunne ikke læse optagelsen."));
    r.readAsDataURL(blob);
  });
}

/** Vercel tager højst ca. 4,5 MB pr. forespørgsel (inkl. base64-tillæg). */
export const MAX_AUDIO_BYTES = 3_200_000;

export async function transcribe(audio: Blob): Promise<string> {
  if (audio.size > MAX_AUDIO_BYTES) {
    throw new ApiError("Optagelsen er for lang til at blive sendt på én gang. Del den op i flere kortere optagelser.", false);
  }
  const data = await post<{ text: string }>({ mode: "transcribe", audio: await blobToDataUrl(audio) });
  return data.text;
}

export interface FillResult {
  report: Partial<PrFields>;
  changed: string[];
  notes: string[];
  followUps: string[];
  /** Mangel-punkter, som sælgeren har sagt udfyldes senere (mangler hos ældre servere). */
  deferred?: string[];
}

export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function fillReport(
  text: string,
  current: PrFields,
  missing: { id: string; text: string }[] = [],
  deferred: string[] = [],
): Promise<FillResult> {
  return post<FillResult>({ mode: "fill", text, report: current, today: todayIso(), missing, deferred });
}

export async function lookupCompany(query: string): Promise<PrCompany> {
  const data = await post<{ company: PrCompany }>({ mode: "cvr", query });
  return data.company;
}

/** Link til virksomheden på Proff (søgning på CVR-nummer eller navn). */
export function proffUrl(cvrOrName: string): string {
  return `https://www.proff.dk/branches%C3%B8g?q=${encodeURIComponent(cvrOrName.trim())}`;
}
