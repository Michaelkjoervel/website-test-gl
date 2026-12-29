// =============================================================================
// api/projektrapport.js  ·  Vercel-adapter: tale → udfyldt projektrapport
// -----------------------------------------------------------------------------
// POST /api/projektrapport { mode: "transcribe", audio: dataURL }      → { text }
// POST /api/projektrapport { mode: "fill", text, report, today }       → { report, changed, notes, followUps }
// POST /api/projektrapport { mode: "cvr", query }                      → { company }
// GET  /api/projektrapport                                             → status
//
// Kræver login (samme Supabase-verificering som de andre AI-endpoints).
// Tale og udfyldning tæller på hver sin rate-limit-spand. CVR-opslag koster
// ingen AI-credits og tæller derfor ikke med.
//
// Env: se api/_projektrapport.mjs.
// =============================================================================

import { authorize, rateLimit, corsOrigin } from "./_core.mjs";
import { runTranscribe, runFill, runCvrLookup } from "./_projektrapport.mjs";

export const config = {
  maxDuration: 120,
};

function setCors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", corsOrigin(req.headers?.origin || ""));
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "86400");
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

/** Fælles håndtering, så Node-serveren (server/proxy.mjs) kan genbruge den. */
export async function handleProjektrapport(body, email) {
  const mode = body?.mode;
  const apiKey = process.env.OPENAI_API_KEY;
  if (mode === "cvr") return runCvrLookup({ query: body?.query });
  if (mode === "transcribe" || mode === "fill") {
    const rl = rateLimit(`pr-${mode}:${email || "anonymous"}`);
    if (!rl.ok) return { status: rl.status, payload: { error: rl.reason } };
    if (mode === "transcribe") return runTranscribe({ audio: body?.audio, apiKey });
    return runFill({ text: body?.text, report: body?.report, today: body?.today, missing: body?.missing, deferred: body?.deferred, apiKey });
  }
  return { status: 400, payload: { error: "Ukendt mode. Brug 'transcribe', 'fill' eller 'cvr'." } };
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method === "GET") {
    return res.status(200).json({ service: "green-light-projektrapport", modes: ["transcribe", "fill", "cvr"] });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Brug POST." });

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ error: "Ugyldig JSON i request." });
  }

  const token = (req.headers?.authorization || "").replace(/^Bearer\s+/i, "");
  const auth = await authorize(token);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.reason });

  const { status, payload } = await handleProjektrapport(body, auth.email);
  return res.status(status).json(payload);
}
