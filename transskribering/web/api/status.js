// GET /api/status — er serveren klar? Uden login afsløres kun om login kræves (ingen nøgle-oplysninger).
import { authorize, sendJson } from "./_shared.mjs";

export default async function handler(req, res) {
  const auth = await authorize(req);
  if (!auth.ok) return sendJson(res, auth.status === 503 ? 503 : 200, { ready: false, loggedIn: false, error: auth.reason });
  return sendJson(res, 200, { ready: Boolean(process.env.OPENAI_API_KEY), loggedIn: true, email: auth.email });
}
