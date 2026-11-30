// POST /api/summarize — { type, text } → { content }: executive summary, referat, næste skridt eller opfølgning.
import { DOCUMENT_LABELS, SYSTEM_PROMPTS } from "./_prompts.mjs";
import { authorize, openaiBase, openaiError, rateLimit, readJsonBody, sendJson } from "./_shared.mjs";

export const config = { maxDuration: 300 };

const MAX_TEXT_CHARS = 400_000;

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Kun POST." });

  const auth = await authorize(req);
  if (!auth.ok) return sendJson(res, auth.status, { error: auth.reason });

  const key = process.env.OPENAI_API_KEY;
  if (!key) return sendJson(res, 503, { error: "OpenAI-nøglen mangler på serveren. Kontakt administratoren." });

  let body;
  try {
    body = await readJsonBody(req, 2 * 1024 * 1024);
  } catch (e) {
    return sendJson(res, e.status || 400, { error: e.message });
  }
  const type = String(body.type || "");
  const text = String(body.text || "").trim();
  if (!SYSTEM_PROMPTS[type]) return sendJson(res, 400, { error: "Ukendt dokumenttype." });
  if (!text) return sendJson(res, 400, { error: "Der er ingen tekst at generere ud fra." });
  if (text.length > MAX_TEXT_CHARS) return sendJson(res, 413, { error: "Transskriberingen er for lang til at blive opsummeret." });

  if (!rateLimit(`s:${auth.email}`, Number(process.env.SUMMARY_LIMIT_PER_HOUR) || 30)) {
    return sendJson(res, 429, { error: "Grænsen for AI-dokumenter pr. time er nået. Prøv igen senere." });
  }

  let r;
  try {
    r = await fetch(`${openaiBase()}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.SUMMARY_MODEL || "gpt-5-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPTS[type] },
          { role: "user", content: `Her er transskriberingen:\n\n${text}` },
        ],
      }),
    });
  } catch {
    return sendJson(res, 502, { error: "Kunne ikke få forbindelse til OpenAI. Prøv igen." });
  }
  if (!r.ok) {
    const e = await openaiError(r);
    return sendJson(res, e.status, { error: e.error.replace("Prøver igen…", "Prøv igen.") });
  }
  const data = await r.json();
  const content = String(data?.choices?.[0]?.message?.content || "").trim();
  if (!content) return sendJson(res, 502, { error: "AI'en returnerede et tomt svar. Prøv igen." });
  return sendJson(res, 200, { type, label: DOCUMENT_LABELS[type], content });
}
