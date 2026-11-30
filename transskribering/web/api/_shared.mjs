// Delt logik for Vercel-funktionerne. Filnavnet starter med "_", så Vercel ikke gør det til en rute.
// OpenAI-nøglen findes kun her på serveren (process.env.OPENAI_API_KEY), aldrig i browseren.

export const openaiBase = () => (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");

/**
 * Verificér brugerens Supabase-login, før OpenAI kaldes. Fejler lukket: mangler
 * login-konfigurationen, afvises alt (503), medmindre ALLOW_ANONYMOUS=1 (kun lokal test).
 */
export async function authorize(req) {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!url || !anon) {
    if (["1", "true", "yes"].includes(String(process.env.ALLOW_ANONYMOUS || "").toLowerCase())) {
      return { ok: true, email: "lokal" };
    }
    return { ok: false, status: 503, reason: "Login er ikke sat op på serveren (SUPABASE_URL/SUPABASE_ANON_KEY mangler)." };
  }
  const header = String(req.headers?.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { ok: false, status: 401, reason: "Log ind kræves." };

  let res;
  try {
    res = await fetch(`${url}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: anon } });
  } catch (e) {
    return { ok: false, status: 502, reason: `Kunne ikke verificere login: ${e.message}` };
  }
  if (!res.ok) return { ok: false, status: 401, reason: "Din session er udløbet. Log ind igen." };
  const user = await res.json().catch(() => ({}));
  const email = String(user?.email || "").toLowerCase();

  const entries = String(process.env.ALLOWED_EMAIL_DOMAIN || "")
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((e) => e.replace(/^["'@]+|["']+$/g, ""))
    .filter(Boolean);
  if (entries.length && !entries.some((e) => (e.includes("@") ? email === e : email.endsWith(`@${e}`)))) {
    return { ok: false, status: 403, reason: `Din konto (${email || "ukendt"}) har ikke adgang til værktøjet.` };
  }
  return { ok: true, email };
}

// Forbrugsbremse pr. serverless-instans (best effort — sæt også et budget hos OpenAI).
const HOUR = 3600_000;
const buckets = new Map();
export function rateLimit(key, limit) {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < HOUR);
  if (hits.length >= limit) return false;
  hits.push(now);
  buckets.set(key, hits);
  return true;
}

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** Læs rå request body med loft. Vercel giver en Buffer i req.body ved application/octet-stream. */
export async function readRawBody(req, maxBytes) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("Lyddelen er for stor."), { status: 413 });
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

export async function readJsonBody(req, maxBytes) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const raw = await readRawBody(req, maxBytes);
  try {
    return JSON.parse(raw.toString("utf-8") || "{}");
  } catch {
    throw Object.assign(new Error("Ugyldig forespørgsel."), { status: 400 });
  }
}

/** Oversæt et fejlsvar fra OpenAI til en forståelig dansk besked. permanent = genforsøg hjælper ikke. */
export async function openaiError(res) {
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* ikke JSON */
  }
  const code = body?.error?.code || body?.error?.type || "";
  const detail = body?.error?.message || "";
  if (res.status === 401) {
    return { status: 502, permanent: true, error: "OpenAI-nøglen på serveren er ugyldig. Kontakt administratoren." };
  }
  if (res.status === 429 && code === "insufficient_quota") {
    return { status: 502, permanent: true, error: "OpenAI-kontoen mangler kredit. Kontakt administratoren." };
  }
  if (res.status === 429) return { status: 429, permanent: false, error: "OpenAI har travlt lige nu. Prøver igen…" };
  if (res.status === 403 || res.status === 404) {
    return { status: 502, permanent: true, error: `OpenAI-kontoen har ikke adgang til modellen. (${detail})` };
  }
  if (res.status === 400 || res.status === 413) {
    return { status: 422, permanent: true, error: `OpenAI afviste lyden: ${detail || "ukendt fejl"}` };
  }
  return { status: 502, permanent: false, error: "Fejl hos OpenAI. Prøver igen…" };
}
