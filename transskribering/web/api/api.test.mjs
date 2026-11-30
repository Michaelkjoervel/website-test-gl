import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { startMock } from "../scripts/mock-services.mjs";
import status from "./status.js";
import summarize from "./summarize.js";
import transcribe from "./transcribe.js";

let mock;
let api;
const MOCK = "http://localhost:3102";

before(async () => {
  mock = await startMock(3102);
  const routes = { transcribe, summarize, status };
  api = createServer((req, res) => routes[req.url.split("/").pop()](req, res));
  await new Promise((r) => api.listen(3101, r));
});
after(() => {
  mock.server.close();
  api.close();
});
beforeEach(() => {
  for (const k of ["SUPABASE_URL", "SUPABASE_ANON_KEY", "ALLOW_ANONYMOUS", "ALLOWED_EMAIL_DOMAIN", "TRANSCRIBE_LIMIT_PER_HOUR", "MOCK_QUOTA"]) {
    delete process.env[k];
  }
  process.env.OPENAI_API_KEY = "sk-test";
  process.env.OPENAI_BASE_URL = `${MOCK}/v1`;
  mock.state.transcribeCalls = 0;
  mock.state.failFirst = 0;
});

const audio = Buffer.alloc(40_000, 1); // ≈ 10 sekunder ved 32 kbit/s
const call = (name, init = {}) => fetch(`http://localhost:3101/api/${name}`, { method: "POST", ...init });
const loggedIn = (email) => {
  process.env.SUPABASE_URL = MOCK;
  process.env.SUPABASE_ANON_KEY = "anon";
  return { Authorization: `Bearer gyldig:${email}` };
};

test("fejler lukket, når login ikke er sat op", async () => {
  const r = await call("transcribe", { body: audio });
  assert.equal(r.status, 503);
  assert.equal(mock.state.transcribeCalls, 0);
});

test("kræver login, når Supabase er sat op", async () => {
  loggedIn("x@green-light.dk");
  const r = await call("transcribe", { body: audio });
  assert.equal(r.status, 401);
  const bad = await call("transcribe", { body: audio, headers: { Authorization: "Bearer forkert" } });
  assert.equal(bad.status, 401);
});

test("afviser e-mails uden for det tilladte domæne", async () => {
  const headers = loggedIn("hacker@example.com");
  process.env.ALLOWED_EMAIL_DOMAIN = "green-light.dk";
  const r = await call("transcribe", { body: audio, headers });
  assert.equal(r.status, 403);
  assert.equal(mock.state.transcribeCalls, 0);
});

test("transskriberer en lyddel på dansk og returnerer segmenter", async () => {
  const headers = { ...loggedIn("mkj@green-light.dk"), "Content-Type": "application/octet-stream" };
  process.env.ALLOWED_EMAIL_DOMAIN = "green-light.dk";
  const r = await call("transcribe", { body: audio, headers });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.segments[0].start, 0);
  assert.match(body.segments[0].text, /på da\.$/);
  assert.ok(!JSON.stringify(body).includes("sk-test"));
});

test("manglende kredit er en permanent fejl med dansk besked", async () => {
  process.env.ALLOW_ANONYMOUS = "1";
  process.env.MOCK_QUOTA = "1";
  const r = await call("transcribe", { body: audio });
  const body = await r.json();
  assert.equal(body.permanent, true);
  assert.match(body.error, /mangler kredit/);
});

test("midlertidig OpenAI-fejl markeres som ikke-permanent", async () => {
  process.env.ALLOW_ANONYMOUS = "1";
  mock.state.failFirst = 1;
  const r = await call("transcribe", { body: audio });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).permanent, false);
});

test("forbrugsbremse pr. bruger", async () => {
  process.env.ALLOW_ANONYMOUS = "1";
  process.env.TRANSCRIBE_LIMIT_PER_HOUR = "1";
  await call("transcribe", { body: audio });
  const r = await call("transcribe", { body: audio });
  assert.equal(r.status, 429);
});

test("AI-dokument genereres med den rigtige prompt", async () => {
  process.env.ALLOW_ANONYMOUS = "1";
  const r = await call("summarize", {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "minutes", text: "Vi aftalte at sende tilbuddet." }),
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.label, "Referat");
  assert.match(body.content, /Beslutning/);
});

test("ukendt dokumenttype afvises", async () => {
  process.env.ALLOW_ANONYMOUS = "1";
  const r = await call("summarize", { body: JSON.stringify({ type: "roman", text: "x" }) });
  assert.equal(r.status, 400);
});

test("status røber intet uden login", async () => {
  loggedIn("x@green-light.dk");
  const r = await fetch("http://localhost:3101/api/status");
  const body = await r.json();
  assert.equal(body.ready, false);
  assert.equal(body.loggedIn, false);
});
