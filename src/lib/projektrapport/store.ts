// =============================================================================
// projektrapport/store
// -----------------------------------------------------------------------------
// Gemmer projektrapporter. Logget ind → fælles Supabase-tabel "project_reports"
// (hele teamet kan genåbne hinandens rapporter). Uden login, eller hvis tabellen
// endnu ikke er oprettet → localStorage i denne browser, så funktionen virker
// fra dag ét.
// =============================================================================

import { supabase } from "../supabase";
import { normalizeReport, type ProjectReport, type ProjectReportSummary } from "./types";

const TABLE = "project_reports";
const LOCAL_KEY = "gl.projectReports.v1";

export type PrMode = "shared" | "local";

let tableMissing = false;

function isMissingTable(error: { code?: string; message?: string }): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205" || /schema cache|does not exist/i.test(error?.message ?? "");
}

function friendly(error: { code?: string; message?: string }): Error {
  if (error?.code === "42501" || /row-level security/i.test(error?.message ?? "")) {
    return new Error("Databasen afviste adgangen (Row Level Security). Kør supabase/schema.sql igen.");
  }
  return new Error(error?.message || "Databasefejl. Prøv igen.");
}

async function shared(): Promise<boolean> {
  if (!supabase || tableMissing) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

function readLocal(): ProjectReport[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as ProjectReport[]).map(normalizeReport) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: ProjectReport[]) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    throw new Error("Browserens lokale lager er fuldt. Slet gamle projektrapporter, og prøv igen.");
  }
}

function summary(r: ProjectReport): ProjectReportSummary {
  return {
    id: r.id,
    customerName: r.customerName,
    projectName: r.projectName,
    seller: r.seller,
    updatedAt: r.updatedAt,
    updatedBy: r.updatedBy,
  };
}

/** Kør mod databasen; mangler tabellen, skiftes der stille til lokal lagring. */
async function withTable<T>(run: () => Promise<{ data: T; error: { code?: string; message?: string } | null }>, local: () => T): Promise<T> {
  const { data, error } = await run();
  if (error) {
    if (isMissingTable(error)) {
      tableMissing = true;
      console.warn("[projektrapport] Tabellen project_reports findes ikke endnu – gemmer lokalt. Kør supabase/schema.sql.");
      return local();
    }
    throw friendly(error);
  }
  return data;
}

export const projectReportStore = {
  async mode(): Promise<PrMode> {
    if (!(await shared())) return "local";
    // Første kald afslører, om tabellen findes.
    await this.list();
    return tableMissing ? "local" : "shared";
  },

  async list(): Promise<ProjectReportSummary[]> {
    const localList = () =>
      readLocal()
        .map(summary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!(await shared())) return localList();
    return withTable(async () => {
      const { data, error } = await supabase!
        .from(TABLE)
        .select(
          "id, updated_at, customerName:data->>customerName, projectName:data->>projectName, seller:data->>seller, updatedBy:data->>updatedBy",
        )
        .order("updated_at", { ascending: false });
      return {
        error,
        data: (data ?? []).map((r: Record<string, unknown>) => ({
          id: String(r.id),
          customerName: String(r.customerName ?? ""),
          projectName: String(r.projectName ?? ""),
          seller: String(r.seller ?? ""),
          updatedAt: String(r.updated_at ?? ""),
          updatedBy: (r.updatedBy as string) || undefined,
        })),
      };
    }, localList);
  },

  async get(id: string): Promise<ProjectReport | null> {
    const fromLocal = () => readLocal().find((r) => r.id === id) ?? null;
    if (!(await shared())) return fromLocal();
    return withTable(async () => {
      const { data, error } = await supabase!.from(TABLE).select("data").eq("id", id).maybeSingle();
      return { error, data: data ? normalizeReport(data.data as ProjectReport) : null };
    }, fromLocal);
  },

  async save(r: ProjectReport): Promise<void> {
    r.updatedAt = new Date().toISOString();
    const saveLocal = () => {
      const list = readLocal().filter((x) => x.id !== r.id);
      writeLocal([r, ...list]);
    };
    if (!(await shared())) return saveLocal();
    const { data: u } = await supabase!.auth.getUser();
    r.updatedBy = u.user?.email ?? r.updatedBy;
    await withTable(async () => {
      const { error } = await supabase!.from(TABLE).upsert({ id: r.id, data: r });
      return { error, data: undefined };
    }, saveLocal);
  },

  async remove(id: string): Promise<void> {
    const removeLocal = () => writeLocal(readLocal().filter((x) => x.id !== id));
    if (!(await shared())) return removeLocal();
    await withTable(async () => {
      const { error } = await supabase!.from(TABLE).delete().eq("id", id);
      return { error, data: undefined };
    }, removeLocal);
  },
};
