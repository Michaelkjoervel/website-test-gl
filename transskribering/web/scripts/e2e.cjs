const { chromium } = require("playwright");
const fs = require("fs");
// Kør: npm run e2e  (kræver Playwright + ffmpeg; starter selv mock, API og preview)
const { execFileSync, spawn } = require("child_process");
const os = require("os");
const path = require("path");
const S = fs.mkdtempSync(path.join(os.tmpdir(), "transskribering-e2e-"));
fs.mkdirSync(`${S}/dl`);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=200:duration=2400", "-ac", "2", "-c:a", "aac", "-b:a", "96k", `${S}/moede-40min.m4a`]);
const BASE = "http://localhost:4173/";
const root = path.join(__dirname, "..");
const env = { ...process.env, ALLOW_ANONYMOUS: "1", OPENAI_API_KEY: "sk-test", OPENAI_BASE_URL: "http://localhost:3002/v1", MOCK_FAIL_FIRST: "1" };
execFileSync("npm", ["run", "build"], { cwd: root, env: { ...env, VITE_SUPABASE_URL: "off" }, stdio: "ignore" });
const procs = [
  spawn("node", ["scripts/mock-services.mjs"], { cwd: root, env }),
  spawn("node", ["scripts/local-api.mjs"], { cwd: root, env }),
  spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], { cwd: root, env }),
];
process.on("exit", () => procs.forEach((p) => p.kill()));
const log = (...a) => console.log("✓", ...a);

(async () => {
  await new Promise((r) => setTimeout(r, 3000));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Kundemøde Vestas" : undefined));

  // 1. Upload + indstillinger
  await page.goto(BASE);
  await page.setInputFiles('input[type="file"]', `${S}/moede-40min.m4a`);
  await page.fill("#title", "Kundemøde");
  await page.selectOption("#ts", "interval");
  await page.getByRole("button", { name: "Start transskribering" }).click();
  await page.waitForURL(/status$/);
  log("upload startet, statusside vist");
  await page.getByText(/af 3 lyddele er transskriberet|transskriberes|klargøres/).first().waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${S}/status.png` });
  log("fremdrift vises:", await page.locator("text=/Del \\d af 3|lyddele/").first().textContent());

  // 2. Resultat
  await page.waitForURL(/#\/jobs\/[^/]+$/, { timeout: 180000 });
  const ta = page.getByLabel("Transskribering");
  const text = await ta.inputValue();
  if (!text.includes("[00:01:")) throw new Error("mangler minut-tidskoder");
  if (/Øh/.test(text)) throw new Error("fyldord ikke fjernet i let renset");
  const nums = [...text.matchAll(/punkt (\d+)/g)].length;
  log(`resultat: ${text.length} tegn, ${nums} punkter, tidskoder ok, fyldord fjernet`);
  log("lydafspiller:", await page.locator("audio").count(), "tidskode-knapper:", await page.locator("button", { hasText: /^\[\d\d:/ }).count());

  // 3. Redigér, autosave, genindlæs
  await ta.press("Control+End");
  await ta.type(" Tilføjet af test med æøå.");
  await page.getByText("Gemt").waitFor();
  await page.reload();
  await page.getByLabel("Transskribering").waitFor();
  if (!(await page.getByLabel("Transskribering").inputValue()).endsWith("Tilføjet af test med æøå.")) throw new Error("redigering ikke gemt");
  log("redigering gemt og bevaret efter genindlæsning");

  // 4. Søg og erstat
  await page.fill("#search", "Tilføjet af test");
  await page.fill("#replace", "Rettet af test");
  await page.getByRole("button", { name: /Erstat alle \(1\)/ }).click();
  await page.getByText("Gemt").waitFor();
  log("søg/erstat virker");

  // 5. Eksport
  for (const fmt of ["Word", "PDF", "TXT", "SRT"]) {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: fmt, exact: true }).click()]);
    const p = `${S}/dl/${dl.suggestedFilename()}`;
    await dl.saveAs(p);
    log(`eksport ${fmt}: ${dl.suggestedFilename()} (${fs.statSync(p).size} bytes)`);
  }

  // 6. AI-dokument
  await page.getByRole("button", { name: /Referat/ }).click();
  await page.getByLabel("Referat").waitFor({ timeout: 30000 });
  const [aiDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download som Word" }).click()]);
  await aiDl.saveAs(`${S}/dl/${aiDl.suggestedFilename()}`);
  log("AI-referat genereret og hentet:", aiDl.suggestedFilename());
  await page.screenshot({ path: `${S}/resultat-web.png`, fullPage: true });

  // 7. Historik: omdøb, status
  await page.getByRole("link", { name: "Mine transskriberinger" }).first().click();
  await page.getByText("Kundemøde").first().waitFor();
  await page.getByRole("button", { name: "Omdøb" }).first().click();
  await page.getByText("Kundemøde Vestas").first().waitFor();
  log("historik viser jobbet, omdøbning virker:", await page.locator("table td").nth(4).textContent());

  // 8. Afbrudt kørsel: genindlæs midt i behandlingen
  await page.goto(BASE);
  await page.setInputFiles('input[type="file"]', `${S}/moede-40min.m4a`);
  await page.getByRole("button", { name: "Start transskribering" }).click();
  await page.waitForURL(/status$/);
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByText("Transskriberingen blev afbrudt").waitFor();
  log("afbrudt kørsel genkendes efter genindlæsning");
  await page.setInputFiles('input[type="file"]', `${S}/moede-40min.m4a`);
  await page.waitForURL(/#\/jobs\/[^/]+$/, { timeout: 180000 });
  log("genoptaget ved at vælge filen igen → færdig");

  // 9. Slet
  await page.goto(BASE + "#/historik");
  await page.getByText("Kundemøde Vestas").first().waitFor();
  const before = await page.locator("table tbody tr").count();
  await page.getByRole("button", { name: "Slet" }).first().click();
  await page.waitForFunction((n) => document.querySelectorAll("table tbody tr").length === n - 1, before);
  log(`sletning virker (${before} → ${before - 1})`);

  // 10. Mobil
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await m.goto(BASE);
  await m.screenshot({ path: `${S}/mobil-upload.png`, fullPage: true });
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  log("mobil: vandret scroll =", overflow);
  await browser.close();
  process.exit(0);
})().catch((e) => { console.error("FEJL:", e.message.slice(0, 600)); process.exit(1); });
