// Kører api/*.js lokalt på samme måde som Vercel (til udvikling og tests). Port: API_PORT (3001).
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const apiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "api");
const port = Number(process.env.API_PORT) || 3001;

createServer(async (req, res) => {
  const name = /^\/api\/([a-z]+)$/.exec(new URL(req.url, "http://x").pathname)?.[1];
  if (!name) {
    res.statusCode = 404;
    return res.end();
  }
  try {
    const mod = await import(pathToFileURL(join(apiDir, `${name}.js`)).href);
    await mod.default(req, res);
  } catch (e) {
    if (e.code === "ERR_MODULE_NOT_FOUND") {
      res.statusCode = 404;
      return res.end();
    }
    console.error(e);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: "Intern fejl." }));
  }
}).listen(port, () => console.log(`API kører på http://localhost:${port}`));
