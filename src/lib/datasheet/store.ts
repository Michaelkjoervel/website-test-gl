// =============================================================================
// datasheet/store
// -----------------------------------------------------------------------------
// Gemmer datablade. Logget ind → fælles Supabase-tabel "datasheets" (hele
// teamet ser samme bibliotek). Uden login (lokale testbuilds) → localStorage.
// Biblioteket henter kun de slanke felter (navn, varenr., miniature), så
// listen er hurtig, selvom hvert datablad rummer billeder.
// =============================================================================

import { supabase } from "../supabase";
import { normalizeDatasheet, type Datasheet, type DatasheetSummary } from "./types";

const TABLE = "datasheets";
const LOCAL_KEY = "gl.datasheets.v1";

export type DsMode = "shared" | "local";

function friendly(error: { code?: string; message?: string }): Error {
  if (error?.code === "42P01" || error?.code === "PGRST205" || /schema cache/i.test(error?.message ?? "")) {
    return new Error(
      "Databasen mangler tabellen til datablade. Kør supabase/schema.sql i Supabase → SQL Editor (se README). Er scriptet lige kørt, så vent ét minut og genindlæs.",
    );
  }
  if (error?.code === "42501" || /row-level security/i.test(error?.message ?? "")) {
    return new Error("Databasen afviste adgangen (Row Level Security). Kør supabase/schema.sql igen.");
  }
  if (/payload too large|413/i.test(error?.message ?? "")) {
    return new Error("Databladet er for stort til at gemme. Brug færre eller mindre billeder.");
  }
  return new Error(error?.message || "Databasefejl. Prøv igen.");
}

async function shared(): Promise<boolean> {
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

function readLocal(): Datasheet[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as Datasheet[]).map(normalizeDatasheet) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: Datasheet[]) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    throw new Error("Browserens lokale lager er fuldt. Log ind for at gemme i den fælles database, eller slet gamle datablade.");
  }
}

function summary(ds: Datasheet): DatasheetSummary {
  return { id: ds.id, name: ds.name, sku: ds.sku, updatedAt: ds.updatedAt, updatedBy: ds.updatedBy, thumb: ds.thumb };
}

export const datasheetStore = {
  async mode(): Promise<DsMode> {
    return (await shared()) ? "shared" : "local";
  },

  async list(): Promise<DatasheetSummary[]> {
    if (!(await shared())) {
      return readLocal()
        .map(summary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    const { data, error } = await supabase!
      .from(TABLE)
      .select("id, updated_at, name:data->>name, sku:data->>sku, updatedBy:data->>updatedBy, thumb:data->>thumb")
      .order("updated_at", { ascending: false });
    if (error) throw friendly(error);
    return (data ?? []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      sku: String(r.sku ?? ""),
      updatedAt: String(r.updated_at ?? ""),
      updatedBy: (r.updatedBy as string) || undefined,
      thumb: (r.thumb as string) || undefined,
    }));
  },

  async get(id: string): Promise<Datasheet | null> {
    if (!(await shared())) return readLocal().find((d) => d.id === id) ?? null;
    const { data, error } = await supabase!.from(TABLE).select("data").eq("id", id).maybeSingle();
    if (error) throw friendly(error);
    return data ? normalizeDatasheet(data.data as Datasheet) : null;
  },

  async save(ds: Datasheet): Promise<void> {
    ds.updatedAt = new Date().toISOString();
    if (!(await shared())) {
      const list = readLocal().filter((d) => d.id !== ds.id);
      writeLocal([ds, ...list]);
      return;
    }
    const { data: u } = await supabase!.auth.getUser();
    ds.updatedBy = u.user?.email ?? ds.updatedBy;
    const { error } = await supabase!.from(TABLE).upsert({ id: ds.id, data: ds });
    if (error) throw friendly(error);
  },

  async remove(id: string): Promise<void> {
    if (!(await shared())) {
      writeLocal(readLocal().filter((d) => d.id !== id));
      return;
    }
    const { error } = await supabase!.from(TABLE).delete().eq("id", id);
    if (error) throw friendly(error);
  },
};
