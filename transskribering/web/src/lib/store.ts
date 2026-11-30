// Gemte transskriberinger: Supabase når login er slået til, ellers browserens localStorage (lokal test).
import { supabase } from "./supabase";
import type { Transcription, TranscriptionSummary } from "./types";

const TABLE = "transskriberinger";
const SUMMARY_COLUMNS =
  "id,title,original_filename,file_size,duration_seconds,language,transcription_mode,timestamp_mode,status,progress_percent,current_step,current_chunk,total_chunks,error_message,created_at,updated_at,completed_at";
const LOCAL_KEY = "transskribering:items";

export const storageMode: "cloud" | "local" = supabase ? "cloud" : "local";

export type NewTranscription = Omit<Transcription, "id" | "created_at" | "updated_at">;
export type TranscriptionPatch = Partial<Omit<Transcription, "id" | "created_at">>;

function fail(message: string, err?: { message?: string } | null): never {
  const detail = err?.message ?? "";
  if (/relation .* does not exist|could not find the table/i.test(detail)) {
    throw new Error("Databasetabellen mangler. Administratoren skal køre supabase/schema.sql i Supabase.");
  }
  throw new Error(detail ? `${message} (${detail})` : message);
}

function readLocal(): Record<string, Transcription> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeLocal(items: Record<string, Transcription>): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(items));
  } catch {
    throw new Error("Browserens lager er fuldt. Slet gamle transskriberinger og prøv igen.");
  }
}

export async function listTranscriptions(): Promise<TranscriptionSummary[]> {
  if (supabase) {
    const { data, error } = await supabase.from(TABLE).select(SUMMARY_COLUMNS).order("created_at", { ascending: false });
    if (error) fail("Kunne ikke hente dine transskriberinger.", error);
    return (data ?? []) as TranscriptionSummary[];
  }
  return Object.values(readLocal()).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getTranscription(id: string): Promise<Transcription> {
  if (supabase) {
    const { data, error } = await supabase.from(TABLE).select("*").eq("id", id).maybeSingle();
    if (error) fail("Kunne ikke hente transskriberingen.", error);
    if (!data) throw new Error("Transskriberingen blev ikke fundet.");
    return data as Transcription;
  }
  const item = readLocal()[id];
  if (!item) throw new Error("Transskriberingen blev ikke fundet.");
  return item;
}

export async function createTranscription(fields: NewTranscription): Promise<Transcription> {
  if (supabase) {
    const { data, error } = await supabase.from(TABLE).insert(fields).select("*").single();
    if (error) fail("Transskriberingen kunne ikke oprettes.", error);
    return data as Transcription;
  }
  const now = new Date().toISOString();
  const item: Transcription = { ...fields, id: crypto.randomUUID(), created_at: now, updated_at: now };
  writeLocal({ ...readLocal(), [item.id]: item });
  return item;
}

export async function updateTranscription(id: string, patch: TranscriptionPatch): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from(TABLE).update(patch).eq("id", id);
    if (error) fail("Ændringen kunne ikke gemmes.", error);
    return;
  }
  const items = readLocal();
  if (!items[id]) throw new Error("Transskriberingen blev ikke fundet.");
  items[id] = { ...items[id], ...patch, updated_at: new Date().toISOString() };
  writeLocal(items);
}

export async function deleteTranscription(id: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from(TABLE).delete().eq("id", id);
    if (error) fail("Sletning fejlede.", error);
    return;
  }
  const items = readLocal();
  delete items[id];
  writeLocal(items);
}
