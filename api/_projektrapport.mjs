// =============================================================================
// api/_projektrapport.mjs  ·  Logik til projektrapporten (tale → udfyldt rapport)
// -----------------------------------------------------------------------------
// Ren logik uden HTTP-framework, så SAMME kode kan bruges af:
//   - api/projektrapport.js  (Vercel-funktion)
//   - server/proxy.mjs       (Node-server, fx GitHub Codespaces)
//
// runTranscribe: sælgerens optagelse (dataURL) → dansk tekst.
// runFill:       tekst + rapportens nuværende indhold → opdateret rapport.
//                Modellen returnerer HELE rapporten, så den kan flette nye
//                oplysninger ind i det, der allerede står (også manuelle rettelser).
// runCvrLookup:  CVR-nummer eller firmanavn → navn, adresse, postnr., by m.m.
//                via cvrapi.dk (gratis, men med et dagligt loft pr. IP).
//
// Env: OPENAI_API_KEY (påkrævet),
//      PR_TRANSCRIBE_MODEL (valgfri, standard gpt-4o-transcribe),
//      PR_MODEL (valgfri, standard som datablad-læsningen: gpt-5.4-mini → gpt-5.5),
//      CVRAPI_USER_AGENT (valgfri, anbefalet: "firmanavn – projektrapport – kontakt"),
//      CVRAPI_TOKEN (valgfri, hvis I køber en betalt aftale hos cvrapi.dk).
// =============================================================================

import { postChatWithFallback } from "./_core.mjs";

const OPENAI_TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions";
const TRANSCRIBE_MODELS = ["gpt-4o-transcribe", "gpt-4o-mini-transcribe", "whisper-1"];
const MODEL_GONE = /model_not_found|does not exist|deprecated|shut ?down|invalid model|unknown model|not (found|available)|do not have access to (the )?model/i;

// Fagord, som tale-til-tekst ellers let staver forkert.
const VOCABULARY =
  "green light, projektrapport, armaturer, dækningsgrad, DG, CVR, Proff, CRM, installatør, opmåling, " +
  "DWG-tegninger, plantegning, rumskema, lysberegning, energiberegning, energimåling, logger, brændtid, " +
  "elpris, kWh, lux, Kelvin, 3000K, 4000K, Tunable White, DALI, MasterConnect, Casambi, IP-klasse, IP65, " +
  "Atex, 1:1-udskiftning, tilbagebetalingstid, dagslysstyring, bevægelsessensor, nødbelysning, troldtekt.";

// ---------------------------------------------------------------------------
// Tale → tekst
// ---------------------------------------------------------------------------

function parseAudioDataUrl(dataUrl) {
  // FileReader giver fx "data:audio/webm;codecs=opus;base64,…" – mime kan have parametre.
  const m = /^data:([^,]*?);base64,(.*)$/s.exec(dataUrl || "");
  if (!m) throw new Error("bad");
  const mime = m[1].split(";")[0].trim() || "audio/webm";
  return { mime, buffer: Buffer.from(m[2], "base64") };
}

function extensionFor(mime) {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return "mp4";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  return "webm";
}

export async function runTranscribe({ audio, apiKey }) {
  if (!apiKey) return { status: 500, payload: { error: "Serveren mangler OPENAI_API_KEY." } };
  if (!audio) return { status: 400, payload: { error: "Der er ingen lyd i forespørgslen." } };
  let parts;
  try {
    parts = parseAudioDataUrl(audio);
  } catch {
    return { status: 400, payload: { error: "Lyden skal sendes som en base64-dataURL." } };
  }
  if (parts.buffer.length < 1000) {
    return { status: 400, payload: { error: "Optagelsen er for kort. Prøv at tale lidt længere." } };
  }
  if (parts.buffer.length > 20 * 1024 * 1024) {
    return { status: 413, payload: { error: "Optagelsen er for stor. Del den op i flere kortere optagelser." } };
  }

  const models = [...new Set([process.env.PR_TRANSCRIBE_MODEL, ...TRANSCRIBE_MODELS].map((m) => (m || "").trim()).filter(Boolean))];
  let last = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const form = new FormData();
    form.append("file", new Blob([parts.buffer], { type: parts.mime }), `optagelse.${extensionFor(parts.mime)}`);
    form.append("model", model);
    form.append("language", "da");
    form.append("prompt", `Sælger fra green light fortæller om et belysningsprojekt til en projektrapport. Fagord: ${VOCABULARY}`);
    form.append("response_format", "json");
    let res;
    try {
      res = await fetch(OPENAI_TRANSCRIBE_URL, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form });
    } catch (e) {
      return { status: 502, payload: { error: `Kunne ikke nå OpenAI: ${e.message}` } };
    }
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      const text = String(json?.text || "").trim();
      if (!text) return { status: 422, payload: { error: "Der blev ikke hørt nogen tale i optagelsen. Tjek mikrofonen, og prøv igen." } };
      return { status: 200, payload: { text, model } };
    }
    let detail = "";
    try {
      const err = await res.json();
      detail = err?.error?.message || err?.error?.code || JSON.stringify(err);
    } catch {
      detail = await res.text().catch(() => "");
    }
    last = { status: res.status, detail, model };
    const gone = res.status === 404 || MODEL_GONE.test(String(detail));
    if (!gone || i === models.length - 1) break;
    console.warn(`[projektrapport] Transskriptionsmodellen ${model} svarer ikke (${res.status}) – prøver ${models[i + 1]}.`);
  }
  return {
    status: last?.status === 401 ? 401 : 502,
    payload: { error: `Tale til tekst fejlede (${last?.status}, model ${last?.model}): ${String(last?.detail ?? "").slice(0, 300)}` },
  };
}

// ---------------------------------------------------------------------------
// Tekst → udfyldt rapport
// ---------------------------------------------------------------------------

const S = { type: "string" };
const YN = { type: "string", enum: ["", "Ja", "Nej"] };

const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    customerName: S,
    seller: S,
    projectName: S,
    deadline: { type: "string", description: "ISO-dato YYYY-MM-DD eller tom" },
    projectPath: S,
    desiredDg: { type: "string", description: "Ønsket dækningsgrad i procent uden %-tegn, fx '45' eller '30-35'" },
    address: S,
    zipCity: { type: "string", description: "Postnummer og by, fx '5690 Brylle'" },
    cvr: { type: "string", description: "8 cifre uden mellemrum, eller tom" },
    contactPerson: S,
    contactInfo: { type: "string", description: "Kontaktpersonens telefon og/eller e-mail" },
    newCustomer: YN,
    proffChecked: YN,
    crmCreated: YN,
    crmContact: YN,
    installers: {
      type: "array",
      description: "Højst 4 installatører/elektrikere",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", description: "Firmanavn, evt. med rolle i parentes, fx 'Eiland El (sælger videre til slutkunde)'" },
          contact: S,
          offer: { ...YN, description: "Skal installatøren have tilbud på projektet?" },
          discount: { type: "string", description: "Rabat i procent uden %-tegn, fx '20', eller tom" },
        },
        required: ["name", "contact", "offer", "discount"],
      },
    },
    surveyWanted: { ...YN, description: "Ja = intern opmåling ønskes. Nej = opmåling er udført eller ikke nødvendig" },
    surveyLocation: S,
    surveyAddress: S,
    surveyZip: S,
    surveyCity: S,
    surveyContact: { type: "string", description: "Kontaktperson på lokationen, evt. med telefon/e-mail" },
    deliveredDwg: YN,
    deliveredSketches: YN,
    deliveredPdf: YN,
    deliveredPhotos: YN,
    description: { type: "string", description: "Beskrivelse af projektet, skrevet i sælgerens jeg-form på korrekt dansk" },
    wishPayback: S,
    wishBudget: S,
    wishIp: S,
    wishReplacement: { type: "string", description: "Ønsker/krav til 1:1-udskiftning eller reduktion" },
    functionDescription: { type: "string", description: "Hvordan lysanlægget skal fungere, på korrekt dansk" },
    control: { type: "string", description: "Ønsker/krav til lysstyring" },
    colorTemp: { type: "string", description: "Ønsker/krav til lysfarve, fx '4000K'" },
    otherFunctions: S,
    switches: { type: "string", description: "Ønsker/krav til tryk" },
    matOffer: YN,
    matOfferNote: S,
    matEnergyCalc: YN,
    matEnergyCalcNote: S,
    matEnergyMeasurement: YN,
    matEnergyMeasurementNote: S,
    matRoomSchedule: YN,
    matRoomScheduleNote: S,
    matMarkedFloorplan: YN,
    matMarkedFloorplanNote: S,
    matPresentation: YN,
    matPresentationNote: S,
    matLightCalc: YN,
    matLightCalcNote: S,
    matDatasheets: YN,
    matDatasheetsNote: S,
    energyRows: {
      type: "array",
      description: "Højst 7 områder/lokaletyper med brændtid (driftstimer pr. år)",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { area: S, burnHours: { type: "string", description: "Timer pr. år, kun tallet, fx '2500'" } },
        required: ["area", "burnHours"],
      },
    },
    electricityPrice: { type: "string", description: "Elpris i kr. pr. kWh med komma som decimaltegn, fx '1,20'" },
    loggerRows: {
      type: "array",
      description: "Højst 7 områder med opsatte loggere",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { area: S, logger: { type: "string", description: "Loggerens nummer/navn" } },
        required: ["area", "logger"],
      },
    },
    loggerDate: { type: "string", description: "ISO-dato YYYY-MM-DD for opsætning af loggere, eller tom" },
    changed: {
      type: "array",
      description: "Navnene på de felter, du har ændret eller udfyldt i denne omgang",
      items: S,
    },
    notes: {
      type: "array",
      description: "Korte bemærkninger til sælgeren om usikkerheder eller selvmodsigelser i det sagte (højst 4)",
      items: S,
    },
    followUps: {
      type: "array",
      description: "Højst 5 konkrete opfølgende spørgsmål, som sælgeren bør afklare, før rapporten sendes",
      items: S,
    },
    deferred: {
      type: "array",
      description: "Id'erne på de manglende punkter, som sælgeren har sagt udfyldes/følger senere (hele listen, også tidligere udsatte)",
      items: S,
    },
  },
};
REPORT_SCHEMA.required = Object.keys(REPORT_SCHEMA.properties);

const SYSTEM_PROMPT = `Du hjælper sælgere hos green light (belysningsvirksomhed; skrives altid med små bogstaver) med at udfylde deres interne projektrapport. Sælgeren har talt frit om et projekt, og du skal omsætte det til rapportens felter.

Regler:
- Du får rapportens NUVÆRENDE indhold og den NYE tale. Returnér HELE rapporten. Behold alle eksisterende værdier, medmindre den nye tale tydeligt ændrer eller supplerer dem. Slet aldrig noget, sælgeren ikke selv har bedt om at fjerne.
- Gæt aldrig. Felter, der ikke er nævnt, forbliver som de er (tom tekst, hvis de er tomme).
- Ja/Nej-felter må kun være "Ja", "Nej" eller "". Sæt kun Ja eller Nej, når det fremgår af det sagte. Siger sælgeren fx "de har sendt billeder", er deliveredPhotos "Ja".
- matDatasheets (datablade) er som udgangspunkt "Ja", medmindre sælgeren siger andet.
- Datoer skrives som YYYY-MM-DD. Relative datoer ("om tre uger", "fredag") regnes ud fra dagens dato.
- Procenter (DG og rabat) skrives uden %-tegn. "DG på 45" = "45". "30 til 35" = "30-35".
- CVR-nummer skrives som 8 cifre uden mellemrum.
- Sælgerens initialer (seller) er typisk 2-3 store bogstaver. Udfyld kun, hvis de nævnes.
- description: projektbeskrivelsen skrives i sælgerens jeg-form, sagligt og kort, på 100 % korrekt dansk retskrivning og tegnsætning. Tag baggrund, nuværende belysning, lokalernes brug, etaper, særlige hensyn, prioriteringer og aftaler med kunden med. Fyldord, gentagelser og talesprog fjernes. Højst ca. 600 tegn. Flet nye oplysninger ind i den eksisterende tekst i stedet for at skrive en ny.
- functionDescription: hvordan anlægget skal fungere (sensorer, styring, dagslys, montage, armaturdesign, nødbelysning), samme sprogkrav, højst ca. 600 tegn.
- Korte felter (lysstyring, lysfarve, ønsker osv.) skrives kort og præcist, fx "Dagslys- og bevægelsesstyring" eller "4000K".
- Installatører: name er firmanavnet. Nævnes rollen (fx "monterer kun" eller "sælger videre til slutkunden"), skrives den i parentes efter navnet.
- energyRows bruges kun, når sælgeren nævner driftstider/brændtider for områder. loggerRows kun, når der er opsat loggere.
- changed: list de feltnavne, du har ændret i denne omgang.
- notes: nævn kun reelle usikkerheder, fx hvis et navn eller tal var utydeligt, eller hvis det nye modsiger det gamle.
- deferred: Du får en liste over MANGLENDE PUNKTER (id og tekst) og de punkter, der ALLEREDE ER UDSAT. Siger sælgeren, at et punkt udfyldes senere, følger senere, kommer bagefter, ikke er afklaret endnu eller lignende, så tilføj punktets id. Siger sælgeren, at "resten", "alt det andet" eller "det, der mangler" kommer senere, så tilføj alle manglende punkter. Returnér HELE listen: behold tidligere udsatte punkter, medmindre sælgeren nu giver oplysningen. Brug kun id'er fra de to lister, og opfind aldrig nye.
- followUps: konkrete spørgsmål, som en erfaren projektafdeling ville stille på baggrund af projektet (fx IP-klasse i vådrum, nødbelysning, loftstype, mål til lysberegning). Gentag ikke spørgsmål, som allerede er besvaret.
- Al tekst skrives på dansk.`;

const REPORT_KEYS = Object.keys(REPORT_SCHEMA.properties).filter((k) => !["changed", "notes", "followUps", "deferred"].includes(k));

function cleanItems(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ id: String(x?.id ?? "").slice(0, 60), text: String(x?.text ?? "").slice(0, 200) }))
    .filter((x) => x.id)
    .slice(0, 80);
}

function pickReport(input) {
  const out = {};
  for (const k of REPORT_KEYS) if (input && k in input) out[k] = input[k];
  return out;
}

export async function runFill({ text, report, today, missing, deferred, apiKey }) {
  if (!apiKey) return { status: 500, payload: { error: "Serveren mangler OPENAI_API_KEY." } };
  const said = String(text || "").trim();
  if (!said) return { status: 400, payload: { error: "Der er ingen tekst at udfylde ud fra." } };
  if (said.length > 40_000) return { status: 413, payload: { error: "Teksten er for lang. Del den op i flere omgange." } };
  const current = pickReport(report || {});
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(today || "")) ? today : new Date().toISOString().slice(0, 10);
  const missingItems = cleanItems(missing);
  const deferredIds = (Array.isArray(deferred) ? deferred : []).map((x) => String(x).slice(0, 60)).filter(Boolean).slice(0, 80);
  const knownIds = new Set([...missingItems.map((x) => x.id), ...deferredIds]);

  const body = {
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content:
          `Dagens dato: ${dateStr}\n\n` +
          `RAPPORTENS NUVÆRENDE INDHOLD (JSON):\n${JSON.stringify(current)}\n\n` +
          `MANGLENDE PUNKTER (id: tekst):\n${missingItems.map((x) => `- ${x.id}: ${x.text}`).join("\n") || "(ingen)"}\n\n` +
          `ALLEREDE UDSAT TIL SENERE (id'er): ${deferredIds.join(", ") || "(ingen)"}\n\n` +
          `DET SÆLGEREN HAR SAGT NU:\n"""\n${said}\n"""\n\n` +
          "Returnér den opdaterede rapport.",
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "projektrapport", strict: true, schema: REPORT_SCHEMA },
    },
  };

  const sent = await postChatWithFallback(body, [process.env.PR_MODEL], apiKey);
  if (sent.error) return sent.error;
  const { res, model } = sent;
  let json;
  try {
    json = await res.json();
  } catch {
    return { status: 502, payload: { error: "Uventet svar fra OpenAI." } };
  }
  const msg = json?.choices?.[0]?.message;
  if (msg?.refusal) return { status: 422, payload: { error: `Modellen afviste teksten: ${msg.refusal}` } };
  let out;
  try {
    out = JSON.parse(msg?.content ?? "");
  } catch {
    return { status: 502, payload: { error: "Kunne ikke tolke svaret fra modellen." } };
  }
  const { changed = [], notes = [], followUps = [], deferred: outDeferred = deferredIds, ...fields } = out || {};
  // Kun kendte id'er – modellen må ikke opfinde punkter.
  const cleanDeferred = [...new Set((Array.isArray(outDeferred) ? outDeferred : []).map(String))].filter((id) => knownIds.has(id));
  return { status: 200, payload: { report: fields, changed, notes, followUps, deferred: cleanDeferred, model } };
}

// ---------------------------------------------------------------------------
// CVR-opslag (cvrapi.dk)
// ---------------------------------------------------------------------------

const CVR_ERRORS = {
  NOT_FOUND: "Virksomheden blev ikke fundet i CVR.",
  QUOTA_EXCEEDED: "Dagens gratis CVR-opslag er brugt op. Udfyld adressen manuelt, eller prøv igen i morgen.",
  BANNED: "CVR-tjenesten har midlertidigt blokeret opslag fra serveren. Udfyld adressen manuelt.",
  INVALID_VAT: "CVR-nummeret er ugyldigt.",
  INVALID_UA: "CVR-tjenesten afviste forespørgslen (manglende identifikation). Sæt CVRAPI_USER_AGENT på serveren.",
};

/**
 * HTTP-headere må kun indeholde almindelige tegn. En tankestreg (–) eller et "ø"
 * i CVRAPI_USER_AGENT ville ellers få opslaget til at fejle, så de omskrives.
 */
function asciiHeader(value) {
  return String(value)
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "Ae"))
    .replace(/[øØ]/g, (c) => (c === "ø" ? "oe" : "Oe"))
    .replace(/[åÅ]/g, (c) => (c === "å" ? "aa" : "Aa"))
    .replace(/[\u2010-\u2015]/g, "-")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export async function runCvrLookup({ query }) {
  const q = String(query || "").trim();
  if (q.length < 2) return { status: 400, payload: { error: "Skriv et CVR-nummer eller et firmanavn." } };
  const digits = q.replace(/\s|-/g, "");
  const isVat = /^\d{8}$/.test(digits);
  const params = new URLSearchParams({ country: "dk", [isVat ? "vat" : "search"]: isVat ? digits : q });
  if (process.env.CVRAPI_TOKEN) params.set("token", process.env.CVRAPI_TOKEN);
  const ua = asciiHeader(process.env.CVRAPI_USER_AGENT || "") || "green light projektrapport";

  let res;
  try {
    res = await fetch(`https://cvrapi.dk/api?${params}`, { headers: { "User-Agent": ua, Accept: "application/json" } });
  } catch (e) {
    return { status: 502, payload: { error: `Kunne ikke nå CVR-tjenesten: ${e.message}` } };
  }
  const json = await res.json().catch(() => null);
  if (!json) return { status: 502, payload: { error: `CVR-tjenesten svarede uventet (${res.status}).` } };
  if (json.error) {
    const key = String(json.error).toUpperCase();
    return { status: key === "NOT_FOUND" ? 404 : 502, payload: { error: CVR_ERRORS[key] || `CVR-fejl: ${json.error}` } };
  }
  const company = {
    cvr: String(json.vat ?? ""),
    name: String(json.name ?? ""),
    address: [json.address, json.addressco ? `c/o ${json.addressco}` : ""].filter(Boolean).join(", "),
    zip: String(json.zipcode ?? ""),
    city: String(json.city ?? ""),
    phone: String(json.phone ?? ""),
    email: String(json.email ?? ""),
    industry: String(json.industrydesc ?? ""),
    companyType: String(json.companydesc ?? ""),
    employees: json.employees == null ? "" : String(json.employees),
    ended: Boolean(json.enddate),
    protectedAddress: Boolean(json.protected),
  };
  return { status: 200, payload: { company } };
}
