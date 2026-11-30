// Styrer en transskribering i browseren: klargør lyddele, sender dem til /api/transcribe, samler teksten.
// Kørslen lever i fanen. Lukkes fanen, stopper den — derfor advarer appen, mens noget kører.
import { ApiError, transcribeChunk } from "./api";
import { describeError, loadFFmpeg, prepareAudio, type PreparedAudio } from "./audio";
import { assemble, type ChunkResult } from "./postprocess";
import { createTranscription, updateTranscription, type TranscriptionPatch } from "./store";
import type { JobStatus, TimestampMode, TranscriptionMode } from "./types";

export const STEPS = [
  "Filen indlæses",
  "Lydfilen analyseres",
  "Lydfilen klargøres",
  "Lydfilen opdeles",
  "Transskribering er i gang",
  "Teksten samles",
  "Transskriberingen er færdig",
] as const;

export interface RunState {
  id: string;
  status: JobStatus;
  stepIndex: number;
  stepText: string;
  progress: number;
  doneChunks: number;
  totalChunks: number;
  error: string | null;
}

export interface RunOptions {
  title: string;
  transcription_mode: TranscriptionMode;
  timestamp_mode: TimestampMode;
}

interface Run {
  state: RunState;
  file: File;
  options: RunOptions;
  results: Array<ChunkResult | undefined>;
  listeners: Set<(s: RunState) => void>;
  active: boolean;
}

const LANGUAGE = "da";
const CONCURRENCY = 3;
const ATTEMPTS = 4;
const runs = new Map<string, Run>();

export const getRun = (id: string): RunState | undefined => runs.get(id)?.state;
export const getRunFile = (id: string): File | undefined => runs.get(id)?.file;
export const isAnyRunning = (): boolean => [...runs.values()].some((r) => r.active);

export function subscribe(id: string, fn: (s: RunState) => void): () => void {
  const run = runs.get(id);
  if (!run) return () => undefined;
  run.listeners.add(fn);
  fn(run.state);
  return () => run.listeners.delete(fn);
}

function emit(run: Run, patch: Partial<RunState>): void {
  run.state = { ...run.state, ...patch };
  run.listeners.forEach((fn) => fn(run.state));
}

async function persist(id: string, patch: TranscriptionPatch): Promise<void> {
  try {
    await updateTranscription(id, patch);
  } catch (err) {
    console.warn("Status kunne ikke gemmes", err);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function transcribeWithRetry(run: Run, blob: Blob, label: string): Promise<{ text: string; segments: ChunkResult["segments"] }> {
  let last: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await transcribeChunk(blob, LANGUAGE);
    } catch (err) {
      last = err;
      if (err instanceof ApiError && err.permanent) throw err;
      if (attempt < ATTEMPTS) {
        emit(run, { stepText: `${label}: ${(err as Error).message}` });
        await sleep(2000 * 2 ** (attempt - 1));
      }
    }
  }
  throw last instanceof Error ? last : new Error(`Transskriberingen kunne ikke gennemføres (teknisk detalje: ${describeError(last)}).`);
}

/** Opret en ny transskribering og start den. Returnerer id'et med det samme. */
export async function startTranscription(file: File, options: RunOptions): Promise<string> {
  if (isAnyRunning()) throw new Error("En anden transskribering er i gang. Vent til den er færdig.");
  const row = await createTranscription({
    title: options.title,
    original_filename: file.name,
    file_size: file.size,
    duration_seconds: null,
    language: LANGUAGE,
    transcription_mode: options.transcription_mode,
    timestamp_mode: options.timestamp_mode,
    status: "processing",
    progress_percent: 0,
    current_step: STEPS[0],
    current_chunk: 0,
    total_chunks: 0,
    error_message: null,
    raw_text: "",
    edited_text: "",
    segments: [],
    completed_at: null,
  });
  launch(row.id, file, options);
  return row.id;
}

/** Start forfra på en afbrudt transskribering med en (gen)valgt fil. */
export function restartWithFile(id: string, file: File, options: RunOptions): void {
  runs.delete(id);
  launch(id, file, options);
}

/** Prøv igen efter en fejl. Allerede færdige lyddele genbruges. */
export function retryTranscription(id: string): boolean {
  const run = runs.get(id);
  if (!run || run.active) return false;
  void execute(run);
  return true;
}

function launch(id: string, file: File, options: RunOptions): void {
  const run: Run = {
    file,
    options,
    results: [],
    listeners: new Set(),
    active: false,
    state: { id, status: "processing", stepIndex: 0, stepText: STEPS[0], progress: 0, doneChunks: 0, totalChunks: 0, error: null },
  };
  runs.set(id, run);
  void execute(run);
}

async function execute(run: Run): Promise<void> {
  const { id } = run.state;
  run.active = true;
  emit(run, { status: "processing", error: null, stepIndex: 0, stepText: "Lydværktøjet indlæses (første gang ca. 30 MB)…", progress: 1 });
  await persist(id, { status: "processing", error_message: null, current_step: STEPS[0], progress_percent: 1 });

  let prepared: PreparedAudio | null = null;
  try {
    await loadFFmpeg();
    emit(run, { stepIndex: 1, stepText: STEPS[1], progress: 5 });
    await persist(id, { current_step: STEPS[1], progress_percent: 5 });

    prepared = await prepareAudio(run.file);
    const total = prepared.chunks.length;
    emit(run, { stepIndex: 3, stepText: total > 1 ? `Lydfilen opdeles i ${total} dele` : STEPS[2], progress: 10, totalChunks: total });
    await persist(id, { duration_seconds: prepared.durationSeconds, total_chunks: total, current_step: STEPS[3], progress_percent: 10 });

    // Pr. del: klargøring tæller 25 %, transskribering 75 % af andelen mellem 10 og 95 %.
    const weight = 85 / total;
    let extractedShare = 0;
    const done = () => run.results.filter(Boolean).length;
    const progressNow = () => Math.round(10 + weight * (0.25 * extractedShare + 0.75 * done()));

    let aborted: unknown = null;
    let inFlight = 0;
    const waiters: Array<() => void> = [];
    const tasks: Promise<void>[] = [];

    for (let i = 0; i < total; i++) {
      if (aborted) break;
      if (run.results[i]) {
        extractedShare++;
        continue;
      }
      while (inFlight >= CONCURRENCY) await new Promise<void>((r) => waiters.push(r));
      if (aborted) break;

      const label = `Del ${i + 1} af ${total}`;
      emit(run, { stepIndex: 2, stepText: `${label} klargøres` });
      prepared.onProgress((ratio) => emit(run, { progress: Math.round(10 + weight * (0.25 * (extractedShare + ratio) + 0.75 * done())) }));
      const blob = await prepared.extract(i);
      extractedShare++;
      inFlight++;

      const chunk = prepared.chunks[i];
      emit(run, { stepIndex: 4, stepText: `${label} transskriberes`, progress: progressNow() });
      tasks.push(
        transcribeWithRetry(run, blob, label)
          .then(async (r) => {
            run.results[i] = {
              start: chunk.start,
              end: chunk.end,
              text: r.text,
              segments: r.segments.map((s) => ({ ...s, start: s.start + chunk.start, end: s.end + chunk.start })),
            };
            const n = done();
            emit(run, { doneChunks: n, progress: progressNow(), stepText: n < total ? `${n} af ${total} dele er transskriberet` : STEPS[4] });
            await persist(id, { current_chunk: n, progress_percent: progressNow(), current_step: `Del ${n} af ${total} transskriberet` });
          })
          .catch((err) => {
            aborted = aborted ?? err;
          })
          .finally(() => {
            inFlight--;
            waiters.shift()?.();
          }),
      );
    }
    await Promise.all(tasks);
    if (aborted) throw aborted;

    emit(run, { stepIndex: 5, stepText: STEPS[5], progress: 96 });
    const text = assemble(run.results as ChunkResult[], run.options.transcription_mode, run.options.timestamp_mode);
    if (!text.rawText.trim()) throw new Error("Der blev ikke fundet nogen tale i optagelsen.");

    await updateTranscription(id, {
      status: "completed",
      progress_percent: 100,
      current_step: STEPS[6],
      current_chunk: total,
      raw_text: text.rawText,
      edited_text: text.editedText,
      segments: text.segments,
      completed_at: new Date().toISOString(),
      error_message: null,
    });
    emit(run, { status: "completed", stepIndex: 6, stepText: STEPS[6], progress: 100 });
  } catch (err) {
    console.error("Transskriberingen fejlede", err);
    const message = err instanceof Error ? err.message : `Transskriberingen kunne ikke gennemføres (teknisk detalje: ${describeError(err)}).`;
    emit(run, { status: "failed", error: message });
    await persist(id, { status: "failed", error_message: message });
  } finally {
    run.active = false;
    await prepared?.dispose();
  }
}
