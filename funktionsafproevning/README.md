# green light · Funktionsafprøvning

En selvstændig webapp til funktionsafprøvning af belysningsanlæg. Første version dækker **luxmåling**: fra målenet til færdig rapport.

Appen ligger i sin egen mappe med sin egen `package.json` og sit eget build. Den deler ikke kode, data eller afhængigheder med de andre værktøjer i repoet.

## Hvad den kan (version 0.1)

- **Projekter:** Kunde, adresse, sagsnummer og ansvarlig for afprøvningen.
- **Lokaler:** Rummål, randzone og krav (middelværdi i lux og eventuelt U0).
- **Automatisk målenet** efter DS/EN 12464-1:2021, afsnit 5.4: `p = 0,2 × 5^log10(d)`, hvor d er den længste side af aktivitetsområdet. Beregningen er testet mod green lights eget luxmåleark fra Brørup Skole og giver samme net.
- **Plantegning** af rummet med randzone og målepunkter. Man kan klikke på et punkt for at hoppe til feltet.
- **Hurtig indtastning** på tablet: Enter springer videre til næste punkt.
- **Resultat med det samme:** Middel, min., maks., U0 og vurdering. 10 % måleusikkerhed accepteres jf. BR18-vejledningen.
- **Måleforhold:** Dato/tid, målt af, luxmeter, målehøjde, dagslys, lysstyring og indbrænding (100 timer).
- **PDF-rapport** med forside, oversigt, metode, underskriftsfelt og én side pr. lokale.
- **Tomme måleark** (PDF) til at tage med ud. De har samme opbygning som de nuværende ark.
- **Virker uden net:** Data gemmes på enheden, og en service worker gemmer selve appen.
- **Backup:** Eksport og import af en JSON-fil, f.eks. når man skifter enhed.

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
├── lib/room.ts      – hjælpefunktioner til lokaler og projekter
├── lib/storage.ts   – lagring på enheden og backup
├── lib/pdf.ts       – rapport og tomme måleark
├── pages/           – projektoversigt, projekt og lokale
└── components/      – layout, felter, plantegning
```

## Åbne spørgsmål

1. **Afrunding af antal punkter:** Arket runder til nærmeste hele tal. Derfor kan punktafstanden blive en smule større end p. Det er standardvalget i appen, men der kan vælges "Altid op" pr. lokale. Det skal afklares fagligt, hvad der er korrekt efter 2021-udgaven af standarden.
2. **Krav pr. rumtype:** Appen har ingen tabel med krav fra standarden. Kravet tastes ind pr. lokale. En tabel kan bygges ind, når green light leverer den.
3. **Sensortests** (bevægelsessensorer/PIR, dagslysstyring og zoner, mindst 25 % af hver sensortype) kommer i næste version, når vi har set en af green lights egne funktionsafprøvninger.
