import type {
  DocumentType,
  DocumentTypeInfo,
  GeneratedDocument,
  JobDetail,
  JobOut,
  JobStatusOut,
} from "./types";

const BASE = "/api";

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Fejl ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") message = body.detail;
    } catch {
      // fall through
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export interface UploadOptions {
  title?: string;
  transcription_mode: "verbatim" | "cleaned";
  timestamp_mode: "none" | "paragraph" | "interval" | "speaker";
  speaker_detection_enabled: boolean;
  onProgress?: (percent: number) => void;
}

const PART_SIZE = 5 * 1024 * 1024;
const PART_ATTEMPTS = 4;

function newUploadId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function errorMessage(res: Response): Promise<string> {
  if (res.status === 413) return "Filen er for stor til at blive sendt.";
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    /* ikke JSON — fx fra en proxy */
  }
  return `Fejl ${res.status}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendPart(uploadId: string, index: number, blob: Blob): Promise<void> {
  let lastError: Error = new Error("Upload fejlede.");
  for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`${BASE}/transcriptions/upload-parts/${uploadId}/${index}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: blob,
      });
      if (res.ok) return;
      lastError = new Error(await errorMessage(res));
      if (res.status < 500 && res.status !== 408 && res.status !== 429) throw lastError;
    } catch (err) {
      if (err === lastError) throw err;
      lastError = new Error("Netværket svarede ikke. Tjek forbindelsen og prøv igen.");
    }
    if (attempt < PART_ATTEMPTS) await sleep(1000 * 2 ** attempt);
  }
  throw lastError;
}

/** Sender filen i stykker på 5 MB, så store filer ikke afvises af proxies undervejs. */
export async function uploadFile(file: File, options: UploadOptions): Promise<JobOut> {
  const uploadId = newUploadId();
  const totalParts = Math.max(1, Math.ceil(file.size / PART_SIZE));
  options.onProgress?.(0);

  for (let i = 0; i < totalParts; i++) {
    await sendPart(uploadId, i, file.slice(i * PART_SIZE, (i + 1) * PART_SIZE));
    options.onProgress?.(Math.round(((i + 1) / totalParts) * 100));
  }

  const form = new FormData();
  form.append("filename", file.name);
  form.append("total_parts", String(totalParts));
  if (options.title) form.append("title", options.title);
  form.append("transcription_mode", options.transcription_mode);
  form.append("timestamp_mode", options.timestamp_mode);
  form.append("speaker_detection_enabled", String(options.speaker_detection_enabled));

  const res = await fetch(`${BASE}/transcriptions/upload-parts/${uploadId}/complete`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<JobOut>;
}

export interface Health {
  status: string;
  engine: string;
  ready: boolean;
  max_upload_mb: number;
}

export async function getHealth(): Promise<Health> {
  const res = await fetch(`${BASE}/health`);
  return jsonOrThrow<Health>(res);
}

export async function startJob(id: string): Promise<JobStatusOut> {
  const res = await fetch(`${BASE}/transcriptions/${id}/start`, { method: "POST" });
  return jsonOrThrow<JobStatusOut>(res);
}

export async function listJobs(): Promise<JobOut[]> {
  const res = await fetch(`${BASE}/transcriptions`);
  return jsonOrThrow<JobOut[]>(res);
}

export async function getJob(id: string): Promise<JobDetail> {
  const res = await fetch(`${BASE}/transcriptions/${id}`);
  return jsonOrThrow<JobDetail>(res);
}

export async function getJobStatus(id: string): Promise<JobStatusOut> {
  const res = await fetch(`${BASE}/transcriptions/${id}/status`);
  return jsonOrThrow<JobStatusOut>(res);
}

export async function updateJob(
  id: string,
  payload: { title?: string; edited_text?: string }
): Promise<JobDetail> {
  const res = await fetch(`${BASE}/transcriptions/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return jsonOrThrow<JobDetail>(res);
}

export async function deleteJob(id: string): Promise<void> {
  const res = await fetch(`${BASE}/transcriptions/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(`Sletning fejlede (${res.status})`);
  }
}

export function audioUrl(id: string): string {
  return `${BASE}/transcriptions/${id}/audio`;
}

export function exportUrl(id: string, format: "txt" | "docx" | "pdf" | "srt"): string {
  return `${BASE}/transcriptions/${id}/export/${format}`;
}

export async function listDocumentTypes(): Promise<DocumentTypeInfo[]> {
  const res = await fetch(`${BASE}/transcriptions/meta/document-types`);
  return jsonOrThrow<DocumentTypeInfo[]>(res);
}

export async function generateDocument(id: string, type: DocumentType): Promise<GeneratedDocument> {
  const res = await fetch(`${BASE}/transcriptions/${id}/documents/${type}`, { method: "POST" });
  return jsonOrThrow<GeneratedDocument>(res);
}

export async function downloadDocumentDocx(
  id: string,
  type: DocumentType,
  content: string,
  suggestedName: string
): Promise<void> {
  const res = await fetch(`${BASE}/transcriptions/${id}/documents/${type}/docx`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) {
    let message = `Download fejlede (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") message = body.detail;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
