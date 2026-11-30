// POST /api/transcribe — modtager én lyddel (MP3, maks. ca. 4 MB) og returnerer dansk tekst med tidsstempler.
import { authorize, openaiBase, openaiError, rateLimit, readRawBody, sendJson } from "./_shared.mjs";

export const config = { maxDuration: 300 };

const MAX_BYTES = 4.4 * 1024 * 1024;
// Whisper bruger prompten som "foregående tekst". En kort dansk stiltekst styrer æ/ø/å og tegnsætning.
const STYLE_PROMPT = "Hej, og velkommen. Vi gennemgår dagsordenen, og så følger vi op på de næste skridt.";

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Kun POST." });

  const auth = await authorize(req);
  if (!auth.ok) return sendJson(res, auth.status, { error: auth.reason, permanent: true });

  const key = process.env.OPENAI_API_KEY;
  if (!key) return sendJson(res, 503, { error: "OpenAI-nøglen mangler på serveren. Kontakt administratoren.", permanent: true });

  if (!rateLimit(`t:${auth.email}`, Number(process.env.TRANSCRIBE_LIMIT_PER_HOUR) || 120)) {
    return sendJson(res, 429, { error: "Grænsen for transskribering pr. time er nået. Prøv igen senere.", permanent: true });
  }

  let audio;
  try {
    audio = await readRawBody(req, MAX_BYTES);
  } catch (e) {
    return sendJson(res, e.status || 400, { error: e.message, permanent: true });
  }
  if (audio.length < 100) return sendJson(res, 400, { error: "Lyddelen er tom.", permanent: true });

  const language = /^[a-z]{2}$/.test(String(req.headers["x-language"] || "")) ? req.headers["x-language"] : "da";
  const form = new FormData();
  form.append("file", new Blob([audio], { type: "audio/mpeg" }), "del.mp3");
  form.append("model", process.env.TRANSCRIBE_MODEL || "whisper-1");
  form.append("language", language);
  form.append("response_format", "verbose_json");
  form.append("prompt", STYLE_PROMPT);

  let r;
  try {
    r = await fetch(`${openaiBase()}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
  } catch {
    return sendJson(res, 502, { error: "Kunne ikke få forbindelse til OpenAI. Prøver igen…", permanent: false });
  }
  if (!r.ok) {
    const e = await openaiError(r);
    return sendJson(res, e.status, { error: e.error, permanent: e.permanent });
  }

  const data = await r.json();
  const segments = (data.segments || []).map((s) => ({
    start: Number(s.start) || 0,
    end: Number(s.end) || 0,
    text: String(s.text || "").trim(),
  }));
  return sendJson(res, 200, { text: String(data.text || "").trim(), segments });
}
