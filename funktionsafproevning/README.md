# green light · Funktionsafprøvning

En selvstændig webapp til funktionsafprøvning af belysningsanlæg: kontroller, stikprøver, luxmåling, ny belysning og færdig rapport.

Appen ligger i sin egen mappe med sin egen `package.json` og sit eget build. Den deler ikke kode, data eller afhængigheder med de andre værktøjer i repoet.

## Hvad den kan (version 0.3)

**Opbygget efter green lights FA-skema**, med kontrol A–F for hvert rum:

| | Kontrol | Standardmetode |
|---|---|---|
| A | Visuel kontrol af lokale | Alle rum |
| B | Kontrol af sensor | Alle relevante rum |
| C | Kontrol af tryk/betjeningspanel | Alle relevante rum |
| D | Kontrol af dagslysregulering | Stikprøve |
| E | Kontrol af zoneopdeling | Stikprøve |
| F | Kontrol af luxmåling | Stikprøve |

- **Status pr. kontrol:** OK, Fejl, Udbedret (fejl rettet og testet igen) eller Ikke relevant. Ved fejl skrives, hvad der er fundet, og hvad der er rettet.
- **Relevans:** Man markerer, hvad der findes i rummet (sensortype, tryk, dagslysregulering, flere zoner). Så ved appen, hvilke kontroller der skal udføres.
- **Stikprøver:** Appen regner den mindste stikprøve ud (standard 25 %, rundet op). For sensor og dagslysregulering regnes den pr. sensortype, jf. BR18-vejledningen. Knappen "Foreslå stikprøve" udvælger rum jævnt fordelt.
- **Sensorindstillinger:** Efterløbstid og luxtærskel registreres.
- **To slags luxmåling pr. rum:**
  - *Stikprøvepunkter (vejledende):* Få punkter, som i FA-skemaet. Markeres altid som vejledende.
  - *Fuldt målenet:* Efter DS/EN 12464-1:2021, afsnit 5.4, med plantegning, middel, min., maks. og U0. Beregningen er testet mod luxmålearket fra Brørup Skole.
  - Kontrol F afgøres automatisk af målingen. 10 % måleusikkerhed accepteres jf. BR18-vejledningen.
- **Ny belysning:** Op til 12 armaturtyper (A–L) med wattage og styring, antal pr. rum samt LB, 1/1, Mont, Oph, Afbr og Tryk. Totaler og samlet effekt beregnes.
- **Indstillinger:** Kriterier og metoder for hver kontrol, luxkrav pr. rumtype, stikprøveprocent, rapporttekster og firmaoplysninger. Alt kan rettes.
- **Rapport (PDF):**
  1. Oversigt på en liggende side, som FA-skemaet.
  2. Samlet vurdering, stikprøver, fejl og udbedringer, sensorer, luxmålinger, kriterier, metode og underskrift.
  3. Ny belysning (liggende).
  4. Én side pr. rum med fuldt luxmålenet.
- **Plantegninger (PDF):**
  - Upload kundens tegning. Ved PDF'er med flere sider vælger man siden.
  - Målestok: Træk en streg over et kendt mål og tast længden ind, eller tast målestokken (1:N).
  - Tegn rum som firkant eller fri form (L-formede og skæve rum). "Lige vinkler" hjælper med at ramme væggene.
  - Målepunkterne lægges automatisk ind efter DS/EN 12464-1. Nettet drejes efter rummets længste væg, og punkter uden for rummet eller i randzonen udelades.
  - Sæt sensorer og armaturer på tegningen. Armaturer tælles automatisk med i rummet, og rummet får sensortypen.
  - I rapporten kommer en side med hele tegningen og udsnit af tegningen på siderne med luxmålinger.
  - Tegningerne gemmes på enheden (IndexedDB) og kommer med i backupfilen.
- **Tomt FA-skema og tomme luxmåleark** (PDF) til at tage med ud.
- **Virker uden net,** og der er backup til en fil (projekter og indstillinger).

## Vigtigt om data

Der er intet login og ingen server endnu. **Alt ligger kun i browseren på den enhed, man bruger.** Hvis man rydder browserdata, er projekterne væk. Tag derfor backup jævnligt. Lagringen ligger samlet i `src/lib/storage.ts`, så den kan skiftes til en database, når login kommer.

## Kom i gang

```bash
cd funktionsafproevning
npm install
npm run dev        # http://localhost:5175
npm run selftest   # tester målenettet mod Brørup-arket
npm run build      # produktionsbuild i ./dist
```

## Struktur

```
src/
├── lib/grid.ts      – målenet, statistik og vurdering (ren logik, testes af scripts/selftest.mjs)
├── lib/room.ts      – rum og projekter, luxresultat, opgradering af gamle data
├── lib/tests.ts     – kontrollerne A–F: relevans, stikprøver, status og fremdrift
├── lib/defaults.ts  – standardindstillinger (kriterier, luxkrav, tekster)
├── lib/storage.ts   – lagring på enheden og backup
├── lib/geometry.ts  – rum som polygoner: målepunkter, drejning og randzone (testes af selftest)
├── lib/plan.ts      – målestok, markeringer og kobling mellem rum og tegning
├── lib/planStore.ts – tegningsfiler i IndexedDB
├── lib/pdfRender.ts – visning af PDF-tegninger med PDF.js
├── lib/pdf.ts       – rapport, tomt FA-skema og tomme luxmåleark
├── pages/           – projektoversigt, projekt, rum, plantegning og indstillinger
└── components/      – layout, felter, plantegning og rummets sektioner
```

## Åbne spørgsmål

1. **Kriterier og rapporttekster** er forslag. De skal godkendes af green light, før rapporterne sælges.
2. **Luxkrav pr. rumtype** er hentet fra green lights egne skemaer, ikke fra standarden. U0-krav er ikke udfyldt.
3. **Afrunding af antal punkter** i fuldt målenet: Skal det være nærmeste hele tal eller altid op? Det skal afklares fagligt.
4. **"Oph" står to gange** i det oprindelige FA-skema. Appen har kun én kolonne for ophæng.
5. **DWG-tegninger** understøttes ikke direkte. Det eneste gratis bibliotek har licensen GPL-3.0. Eksportér til PDF fra AutoCAD.
6. **L-formede rum:** Standardens formel er lavet til rektangulære områder. Store L-rum bør deles i to rum.
7. **Login, flere brugere på samme projekt og fotos** kommer i en senere version.
