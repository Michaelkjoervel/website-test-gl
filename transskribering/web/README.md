# Transskribering — webversion (gratis hosting på Vercel)

Samme opskrift som visualiseringsuniverset:

| Del | Hvor | Pris |
|-----|------|------|
| Selve siden + to små serverfunktioner | Vercel (eget projekt) | Gratis (Hobby) |
| Login + gemte transskriberinger | Supabase (samme projekt og logins som visualiseringen) | Gratis |
| Tale til tekst og AI-dokumenter | OpenAI — jeres fælles nøgle, som kun ligger i Vercel | ca. 2,50 kr. pr. times lyd |

## Sådan virker det

1. Brugeren logger ind med sin green light-konto.
2. Lydfilen **behandles i browseren** med FFmpeg (WebAssembly): den konverteres til mono 16 kHz
   MP3 og deles i bidder på 15 minutter med 3 sekunders overlap (ca. 3,6 MB pr. bid — under
   Vercels grænse på 4,5 MB pr. kald).
3. Hver bid sendes til `/api/transcribe`, som tjekker login og sender den videre til OpenAI
   Whisper med dansk som sprog. Op til tre bidder ad gangen; midlertidige fejl prøves automatisk igen.
4. Teksten samles i rækkefølge (overlap fjernes via tidsstempler), renses let hvis valgt, deles i
   afsnit og får evt. tidskoder. Kun **teksten** gemmes i Supabase — lyden gemmes ingen steder.
5. AI-dokumenter (executive summary, referat, næste skridt, opfølgning) laves via `/api/summarize`.
6. Word, PDF, TXT og SRT laves direkte i browseren ud fra den senest redigerede tekst.

**Privatliv:** Hver bruger kan kun se sine egne transskriberinger (Row Level Security i Supabase).
Lyd sendes til OpenAI (USA) til transskribering. Brugeren kan slette sine tekster permanent under
*Mine transskriberinger*.

**Begrænsning:** Behandlingen foregår i browserfanen, så fanen skal være åben, til den er færdig
(appen advarer, hvis man prøver at lukke den). Lukkes den alligevel, kan man vælge filen igen og
starte forfra.

## Opsætning (engangsarbejde, ca. 10 minutter)

### 1. Kodet skal ligge på `main`
Flet branchen med transskriberingen ind i `main` (pull request). Den tilføjer kun mappen
`transskribering/` og ændrer intet i de eksisterende værktøjer.

### 2. Opret tabellen i Supabase
Supabase → jeres projekt (samme som visualiseringen) → **SQL Editor** → **New query** → indsæt
indholdet af [`supabase/schema.sql`](supabase/schema.sql) → **Run**.

### 3. Opret Vercel-projektet
1. vercel.com → **Add New… → Project** → vælg repoet **website-test-gl** → **Import**.
2. Ud for **Root Directory** klik **Edit** og vælg `transskribering/web`. Framework bliver *Vite* automatisk.
3. Fold **Environment Variables** ud og tilføj:

   | Navn | Værdi |
   |------|-------|
   | `OPENAI_API_KEY` | jeres OpenAI-nøgle (samme som visualiseringen kan bruges) |
   | `SUPABASE_URL` | `https://czogeolinlguilkzpsyf.supabase.co` |
   | `SUPABASE_ANON_KEY` | `sb_publishable_rM1GZ1Ohg1hiDQ7ex3aqBQ_K9LFt8Pp` |
   | `ALLOWED_EMAIL_DOMAIN` | `green-light.dk` |

4. **Deploy**. Efter et par minutter får I en adresse som `https://transskribering-xxxx.vercel.app`.

Tip: under *Settings → Domains* kan navnet ændres til fx `gl-transskribering.vercel.app`.

### Valgfrie indstillinger (Vercel → Environment Variables)

| Navn | Standard | Forklaring |
|------|----------|-----------|
| `TRANSCRIBE_MODEL` | `whisper-1` | Transskriberingsmodel (skal returnere tidsstempler). |
| `SUMMARY_MODEL` | `gpt-5-mini` | Model til AI-dokumenter. |
| `TRANSCRIBE_LIMIT_PER_HOUR` | `120` | Lyddele pr. bruger pr. time (en 2-timers optagelse = 8). |
| `SUMMARY_LIMIT_PER_HOUR` | `30` | AI-dokumenter pr. bruger pr. time. |

Sæt også et månedligt forbrugsloft hos OpenAI (platform.openai.com → Limits) som sidste bremse.

### Fejlbeskeder

| Besked | Årsag |
|--------|-------|
| "Login er ikke sat op på serveren" | `SUPABASE_URL`/`SUPABASE_ANON_KEY` mangler i Vercel. |
| "OpenAI-nøglen mangler på serveren" | `OPENAI_API_KEY` mangler i Vercel (redeploy efter tilføjelse). |
| "Databasetabellen mangler" | Trin 2 er ikke kørt. |
| "Din konto har ikke adgang" | E-mailen matcher ikke `ALLOWED_EMAIL_DOMAIN`. |
| "OpenAI-kontoen mangler kredit" | Tilføj betaling på platform.openai.com. |

## Udvikling og test

```bash
cd transskribering/web
npm install
npm test        # funktioner (login, fejl, forbrugsbremse) + tekstbehandling
npm run e2e     # hele flowet i en rigtig browser mod falsk OpenAI (kræver ffmpeg + Playwright)
```

Lokalt uden login og uden rigtig OpenAI:

```bash
node scripts/mock-services.mjs &                                                          # falsk OpenAI
ALLOW_ANONYMOUS=1 OPENAI_API_KEY=x OPENAI_BASE_URL=http://localhost:3002/v1 npm run local-api &
VITE_SUPABASE_URL=off npm run dev                                                          # http://localhost:5173
```

Med en rigtig nøgle: udelad `OPENAI_BASE_URL` og sæt `OPENAI_API_KEY` til nøglen.

## Filer

```
api/
  transcribe.js        POST én lyddel → dansk tekst + tidsstempler (Whisper)
  summarize.js         POST {type, text} → AI-dokument
  status.js            GET  er serveren klar?
  _shared.mjs          login-tjek, forbrugsbremse, danske OpenAI-fejl
  _prompts.mjs         prompts til AI-dokumenter (genereret fra backend/app/services/summary.py)
src/lib/
  audio.ts             FFmpeg i browseren: analyse, konvertering, opdeling
  processor.ts         styrer en transskribering: bidder, genforsøg, status, samling
  postprocess.ts       samling uden dubletter, let rensning, afsnit, tidskoder, SRT
  store.ts             Supabase (eller localStorage ved lokal test)
  exports.ts           Word, PDF, TXT, SRT og AI-dokument som Word
supabase/schema.sql    tabel + adgangsregler
```

Transskriberingsmotoren skiftes i `api/transcribe.js` — kontrakten til browseren er blot
`{ text, segments: [{ start, end, text }] }`.
