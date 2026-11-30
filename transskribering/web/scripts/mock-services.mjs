// Falsk OpenAI + Supabase til tests. Starter på MOCK_PORT (3002).
//   MOCK_FAIL_FIRST=n  → de første n transskriberinger svarer 500
//   MOCK_QUOTA=1       → alle transskriberinger svarer 429 insufficient_quota
import { createServer } from "node:http";

export function startMock(port = Number(process.env.MOCK_PORT) || 3002) {
  const state = { transcribeCalls: 0, failFirst: Number(process.env.MOCK_FAIL_FIRST) || 0 };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const json = (status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };

    if (req.url.endsWith("/auth/v1/user")) {
      const token = String(req.headers.authorization || "").replace("Bearer ", "");
      if (!token.startsWith("gyldig:")) return json(401, { msg: "invalid" });
      return json(200, { email: token.slice(7) });
    }
    if (req.url.endsWith("/audio/transcriptions")) {
      state.transcribeCalls++;
      if (process.env.MOCK_QUOTA === "1") return json(429, { error: { code: "insufficient_quota", message: "quota" } });
      if (state.transcribeCalls <= state.failFirst) return json(500, { error: { message: "midlertidig fejl" } });
      if (!String(req.headers["content-type"]).includes("multipart/form-data")) return json(400, { error: { message: "forventede multipart" } });
      const form = body.toString("latin1");
      const lang = /name="language"\r\n\r\n([a-z]+)/.exec(form)?.[1];
      // 32 kbit/s mono ≈ 4000 bytes pr. sekund: lav ét segment pr. 10 sekunder lyd.
      const seconds = Math.max(1, Math.round(body.length / 4000));
      const segments = [];
      for (let t = 0; t < seconds; t += 10) {
        segments.push({ start: t, end: Math.min(seconds, t + 9), text: ` Øh vi taler om punkt ${t / 10 + 1}, på ${lang}.` });
      }
      return json(200, { text: segments.map((s) => s.text).join(""), segments, language: "danish", duration: seconds });
    }
    if (req.url.endsWith("/chat/completions")) {
      const payload = JSON.parse(body.toString("utf-8"));
      const system = payload.messages[0].content;
      return json(200, { choices: [{ message: { content: `Overskrift\n- Punkt fra ${system.slice(0, 30)}\n- **Beslutning:** Testen virker.` } }] });
    }
    json(404, {});
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, state })));
}

if (import.meta.url === `file://${process.argv[1]}`) startMock().then(() => console.log("Mock kører"));
