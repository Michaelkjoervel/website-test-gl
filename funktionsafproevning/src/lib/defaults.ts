/**
 * Standardindstillinger. Alt kan rettes under Indstillinger i appen.
 *
 * Kriterier, metode- og ansvarstekst er FORSLAG skrevet ud fra BR18-vejledningen
 * om funktionsafprøvning og green lights eget FA-skema. De skal gennemgås og
 * godkendes af green light, før rapporterne sælges til kunder.
 *
 * Luxkravene pr. rumtype er hentet fra green lights egne skemaer
 * (FA-eksemplet og luxmålearket fra Brørup Skole) – ikke fra standarden.
 */
import type { Settings } from "../types";

export const DEFAULT_SETTINGS: Settings = {
  company: {
    name: "green light a/s",
    address: "Stensgårdvej 8",
    city: "DK-5500 Middelfart",
    phone: "+45 64 41 61 20",
    email: "mail@green-light.dk",
    web: "www.green-light.dk",
  },
  tests: [
    {
      key: "A",
      name: "Visuel kontrol af lokale",
      method: "all",
      criteria:
        "Armaturerne er monteret som projekteret, er hele og rene, og alle lyskilder lyser. Der er ingen synlige fejl eller mangler.",
    },
    {
      key: "B",
      name: "Kontrol af sensor",
      method: "relevant",
      criteria:
        "Lyset tænder, når en person går ind i sensorens område. Når rummet er tomt, slukker eller dæmper lyset efter den indstillede efterløbstid. Sensoren registrerer bevægelse i hele det område, den skal dække.",
    },
    {
      key: "C",
      name: "Kontrol af tryk/betjeningspanel",
      method: "relevant",
      criteria:
        "Alle tryk og betjeningspaneler virker som beskrevet: tænd, sluk, dæmpning og eventuelle scener.",
    },
    {
      key: "D",
      name: "Kontrol af dagslysregulering",
      method: "sample",
      criteria:
        "Lyset dæmper ned, når der er meget dagslys, og op igen, når dagslyset falder. Kontrollen udføres ved både lavt og højt dagslys, f.eks. med gardinerne trukket for ved lavt dagslys.",
    },
    {
      key: "E",
      name: "Kontrol af zoneopdeling",
      method: "sample",
      criteria:
        "Armaturerne er fordelt i zoner som projekteret, og hver zone styres som beskrevet, f.eks. rækken ved vinduerne for sig.",
    },
    {
      key: "F",
      name: "Kontrol af luxmåling",
      method: "sample",
      criteria:
        "Den målte middelbelysningsstyrke opfylder luxkravet. En afvigelse på op til 10 % accepteres på grund af måleusikkerhed.",
    },
  ],
  roomTypes: [
    { name: "Kontor", lux: 500, u0: null },
    { name: "Klasserum", lux: 500, u0: null },
    { name: "Skolekøkken", lux: 500, u0: null },
    { name: "Kopirum", lux: 300, u0: null },
    { name: "Toilet", lux: 200, u0: null },
    { name: "Depot", lux: 200, u0: null },
    { name: "Gang", lux: 100, u0: null },
  ],
  samplePercent: 25,
  methodText:
    "Afprøvningen er udført efter BR18 og vejledningen om funktionsafprøvning af belysningsanlæg. Kontrollerne og metoderne fremgår af oversigten. " +
    "Ved stikprøver er mindst den angivne andel af de relevante rum afprøvet, og for sensorer mindst den angivne andel af hver sensortype. " +
    "Fulde luxmålinger er udført i et net af målepunkter efter DS/EN 12464-1:2021, afsnit 5.4. Aktivitetsområdet er rummet fratrukket randzonen, og der er målt i midten af hver celle. " +
    "Stikprøvemålinger med få punkter er vejledende og dokumenterer ikke middelbelysningsstyrken efter standarden. " +
    "En afvigelse på op til 10 % accepteres på grund af måleusikkerhed. U0 er forholdet mellem den laveste målte værdi og middelværdien.",
  disclaimer:
    "Afprøvningen er udført og vurderet ud fra de forhold, der er beskrevet i rapporten. Resultatet gælder kun de afprøvede rum og installationer på tidspunktet for afprøvningen.",
};

export const METHOD_TEXT: Record<"all" | "relevant" | "sample", string> = {
  all: "Alle rum",
  relevant: "Alle relevante rum",
  sample: "Stikprøve",
};

export const MOUNTING_OPTIONS = [
  { key: "N", label: "Nedhængt" },
  { key: "P", label: "Påbygget" },
  { key: "I", label: "Indbygget" },
  { key: "V", label: "Væghængt" },
];

/** Højst 12 armaturtyper (A–L), som i FA-skemaet. */
export const MAX_FIXTURE_TYPES = 12;
export const fixtureLetter = (i: number) => String.fromCharCode(65 + i);
