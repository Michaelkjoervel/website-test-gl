// Kald til Vercel-funktionerne. Brugerens login-token sendes med; OpenAI-nøglen kender browseren aldrig.
import { getAccessToken } from "./supabase";
import type { DocumentType, Segment } from "./types";

export class ApiError extends Error {
  status: number;
  permanent: boolean;
  constructor(message: string, status: number, permanent: boolean) {
    super(message);
    this.status = status;
    this.permanent = permanent;
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseError(res: Response): Promise<ApiError> {
  let body: { error?: string; permanent?: boolean } = {};
  try {
    body = await res.json();
  } catch {
    /* fx en proxy-fejlside */
  }
  if (res.status === 413) return new ApiError("Lyddelen er for stor til at blive sendt.", 413, true);
  if (res.status === 504) return new ApiError("Serveren svarede ikke i tide. Prøver igen…", 504, false);
  const permanent = body.permanent ?? (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429);
  return new ApiError(body.error || `Serverfejl (${res.status}). Prøver igen…`, res.status, permanent);
}

export interface ServerStatus {
  ready: boolean;
  error?: string;
}

export async function getServerStatus(): Promise<ServerStatus> {
  try {
    const res = await fetch("/api/status", { headers: await authHeaders() });
    const body = await res.json();
    if (body.ready) return { ready: true };
    return { ready: false, error: body.error || "Serveren mangler en OpenAI-nøgle. Kontakt administratoren." };
  } catch {
    return { ready: false, error: "Serveren svarer ikke. Tjek forbindelsen og genindlæs siden." };
  }
}

export async function transcribeChunk(audio: Blob, language: string): Promise<{ text: string; segments: Segment[] }> {
  let res: Response;
  try {
    res = await fetch("/api/transcribe", {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/octet-stream", "X-Language": language },
      body: audio,
    });
  } catch {
    throw new ApiError("Netværket svarede ikke. Prøver igen…", 0, false);
  }
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export async function generateDocument(type: DocumentType, text: string): Promise<{ label: string; content: string }> {
  let res: Response;
  try {
    res = await fetch("/api/summarize", {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/json" },
      body: JSON.stringify({ type, text }),
    });
  } catch {
    throw new ApiError("Netværket svarede ikke. Tjek forbindelsen og prøv igen.", 0, false);
  }
  if (!res.ok) throw await parseError(res);
  return res.json();
}
