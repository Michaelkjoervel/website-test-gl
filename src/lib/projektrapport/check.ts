// =============================================================================
// projektrapport/check
// -----------------------------------------------------------------------------
// Fortæller, hvad der mangler, før rapporten kan sendes til intern afdeling.
// Reglerne følger "Vejledning til udfyldelse af projektrapport" (V3):
//   - "mangler": skal udfyldes (fx obligatorisk materiale til en energiberegning)
//   - "overvej": bør afklares, men rapporten kan sendes uden
//   - "senere":  sælgeren har sagt, at punktet udfyldes senere (tæller ikke
//                som mangel, så rapporten kan laves alligevel)
// Tjekket er bevidst regelbaseret (ikke AI), så det altid er forudsigeligt.
// =============================================================================

import { TEMPLATE_LINES, TEMPLATE_LINE_WIDTH, isYesNoKey, wrapLines, type PrFields } from "./types";

export type CheckLevel = "mangler" | "overvej" | "senere";

/** Teksten, der skrives i rapporten for punkter, som udfyldes senere. */
export const DEFERRED_TEXT = "Følger senere";

export interface CheckItem {
  id: string;
  level: CheckLevel;
  text: string;
  /** Feltets anker i formularen, så man kan klikke sig hen til det. */
  field: string;
  /** Et forslag, der kan sættes ind med ét klik. */
  fix?: { label: string; patch: Partial<PrFields> };
  /** Kort formulering til oplæsning, fx "om kunden er tjekket på Proff". */
  say: string;
}

/** Formuleringer til oplæsning af de faste punkter. */
const SAY: Record<string, string> = {
  customerName: "kundenavnet",
  seller: "dine initialer",
  projectName: "projektnavnet",
  projectPath: "stien til projektet",
  address: "kundens adresse",
  zipCity: "kundens postnummer og by",
  cvr: "CVR-nummeret",
  cvrFormat: "et gyldigt CVR-nummer på otte cifre",
  contactPerson: "kontaktpersonen hos kunden",
  newCustomer: "om det er en ny kunde",
  proffChecked: "om kunden er tjekket på Proff",
  crmCreated: "om kunden er oprettet i CRM",
  crmContact: "om kontaktpersonen er oprettet i CRM",
  surveyWanted: "om der skal laves opmåling",
  surveyLocation: "lokationen for opmålingen",
  surveyAddress: "adressen for opmålingen",
  surveyZipCity: "postnummer og by for opmålingen",
  surveyContact: "kontaktpersonen ved opmålingen",
  description: "en beskrivelse af projektet",
  matOffer: "om der skal laves tilbud",
  energyRows: "lokaletyper og brændtider til energiberegningen",
  electricityPrice: "elprisen",
  loggerRows: "områder og loggere til energimålingen",
  loggerDate: "datoen for opsætning af loggerne",
  floorplan: "rene tegninger til den markerede plantegning",
  lightCalc: "mål, tegninger eller billeder til lysberegningen",
};

function defaultSay(text: string): string {
  const t = text.replace(/\s*\([^)]*\)/g, "").replace(/\?$/, "").trim();
  return t.charAt(0).toLowerCase() + t.slice(1);
}

const blank = (s: string | undefined | null) => !(s ?? "").trim();

export function checkReport(r: PrFields & { deferred?: string[] }): CheckItem[] {
  const items: CheckItem[] = [];
  const deferred = new Set(r.deferred ?? []);
  const need = (id: string, field: string, text: string, fix?: CheckItem["fix"], say?: string) =>
    items.push({ id, level: deferred.has(id) ? "senere" : "mangler", field, text, fix, say: say ?? SAY[id] ?? defaultSay(text) });
  const consider = (id: string, field: string, text: string, fix?: CheckItem["fix"]) =>
    items.push({ id, level: "overvej", field, text, fix, say: defaultSay(text) });

  // ── Projektinformation ──
  if (blank(r.customerName)) need("customerName", "customerName", "Kundenavn");
  if (blank(r.seller)) need("seller", "seller", "Sælgerens initialer");
  if (blank(r.projectName)) need("projectName", "projectName", "Projektnavn");
  if (blank(r.projectPath)) {
    const name = r.customerName.trim();
    need(
      "projectPath",
      "projectPath",
      "Sti til projekt",
      name ? { label: `Brug G:\\Kunder\\${name}`, patch: { projectPath: `G:\\Kunder\\${name}` } } : undefined,
    );
  }
  if (blank(r.address)) need("address", "address", "Kundens adresse");
  if (blank(r.zipCity)) need("zipCity", "zipCity", "Kundens postnr. og by");
  if (blank(r.cvr)) need("cvr", "cvr", "CVR-nummer");
  else if (!/^\d{8}$/.test(r.cvr.trim())) need("cvrFormat", "cvr", "CVR-nummeret skal være 8 cifre");
  if (blank(r.contactPerson)) need("contactPerson", "contactPerson", "Kontaktperson hos kunden");
  if (!r.newCustomer) need("newCustomer", "newCustomer", "Er det en ny kunde? (Ja/Nej)");
  if (r.proffChecked !== "Ja") need("proffChecked", "proffChecked", "Kunden er ikke kontrolleret på Proff");
  if (r.crmCreated !== "Ja") need("crmCreated", "crmCreated", "Kunden er ikke oprettet i CRM");
  if (r.crmContact !== "Ja") need("crmContact", "crmContact", "Kontaktpersonen er ikke oprettet i CRM");

  if (r.matOffer === "Ja" && blank(r.desiredDg)) consider("desiredDg", "desiredDg", "Ønsket DG % til tilbuddet");
  if (blank(r.deadline)) consider("deadline", "deadline", "Har kunden en deadline?");

  // ── Installatører ──
  r.installers.forEach((ins, i) => {
    const n = `Installatør ${i + 1}${ins.name ? ` (${ins.name})` : ""}`;
    const who = ins.name.trim() || `installatør ${i + 1}`;
    if (blank(ins.name)) need(`ins${i}name`, "installers", `${n}: navn mangler`, undefined, `navnet på installatør ${i + 1}`);
    if (blank(ins.contact)) consider(`ins${i}contact`, "installers", `${n}: kontaktperson`);
    if (!ins.offer) need(`ins${i}offer`, "installers", `${n}: skal installatøren have tilbud? (Ja/Nej)`, undefined, `om ${who} skal have tilbud`);
    if (ins.offer === "Ja" && blank(ins.discount)) need(`ins${i}discount`, "installers", `${n}: rabat % mangler`, undefined, `rabatten til ${who}`);
  });

  // ── Opmåling ──
  if (!r.surveyWanted) need("surveyWanted", "surveyWanted", "Ønskes opmåling udført af intern? (Ja/Nej)");
  if (r.surveyWanted === "Ja") {
    if (blank(r.surveyLocation)) need("surveyLocation", "surveyLocation", "Opmåling: lokation");
    if (blank(r.surveyAddress)) {
      need(
        "surveyAddress",
        "surveyAddress",
        "Opmåling: adresse",
        !blank(r.address) ? { label: "Brug kundens adresse", patch: surveyFromCustomer(r) } : undefined,
      );
    }
    if (blank(r.surveyZip) || blank(r.surveyCity)) need("surveyZipCity", "surveyZip", "Opmåling: postnr. og by");
    if (blank(r.surveyContact)) {
      need(
        "surveyContact",
        "surveyContact",
        "Opmåling: kontaktperson på stedet",
        !blank(r.contactPerson)
          ? { label: `Brug ${r.contactPerson}`, patch: { surveyContact: [r.contactPerson, r.contactInfo].filter((s) => s.trim()).join(", ") } }
          : undefined,
      );
    }
  }

  // ── Beskrivelse og funktion ──
  if (blank(r.description)) need("description", "description", "Beskrivelse af projektet");
  else if (r.description.trim().length < 80) consider("descriptionShort", "description", "Beskrivelsen er meget kort");
  if (wrapLines(r.description, TEMPLATE_LINE_WIDTH).length > TEMPLATE_LINES) {
    consider("descriptionLong", "description", `Beskrivelsen fylder mere end skabelonens ${TEMPLATE_LINES} linjer. Forkort den, så alt kommer med i Excel-filen.`);
  }
  if (wrapLines(r.functionDescription, TEMPLATE_LINE_WIDTH).length > TEMPLATE_LINES) {
    consider("functionLong", "functionDescription", `Funktionsbeskrivelsen fylder mere end skabelonens ${TEMPLATE_LINES} linjer. Forkort den, så alt kommer med i Excel-filen.`);
  }
  if (blank(r.functionDescription)) consider("functionDescription", "functionDescription", "Funktionsbeskrivelse: hvordan skal anlægget fungere?");

  // ── Materiale ──
  if (!r.matOffer) need("matOffer", "matOffer", "Skal der udarbejdes tilbud? (Ja/Nej)");

  if (r.matEnergyCalc === "Ja") {
    const rows = r.energyRows.filter((x) => !blank(x.area) || !blank(x.burnHours));
    if (!rows.length) need("energyRows", "energyRows", "Energiberegning: lokaletyper og brændtider mangler");
    rows.forEach((x, i) => {
      if (blank(x.area)) need(`energyArea${i}`, "energyRows", `Energiberegning, linje ${i + 1}: lokaletype mangler`, undefined, `lokaletypen i linje ${i + 1} af energiberegningen`);
      if (blank(x.burnHours)) need(`energyHours${i}`, "energyRows", `Energiberegning: brændtid for ${x.area || `linje ${i + 1}`} mangler`, undefined, `brændtiden for ${x.area || `linje ${i + 1}`}`);
    });
    if (blank(r.electricityPrice)) need("electricityPrice", "electricityPrice", "Energiberegning: elpris (kr./kWh) mangler");
  }

  if (r.matEnergyMeasurement === "Ja") {
    const rows = r.loggerRows.filter((x) => !blank(x.area) || !blank(x.logger));
    if (!rows.length) need("loggerRows", "loggerRows", "Energimåling: områder og loggere mangler");
    rows.forEach((x, i) => {
      if (blank(x.area)) need(`loggerArea${i}`, "loggerRows", `Energimåling, linje ${i + 1}: område mangler`, undefined, `området i linje ${i + 1} af energimålingen`);
      if (blank(x.logger)) need(`loggerId${i}`, "loggerRows", `Energimåling: logger for ${x.area || `linje ${i + 1}`} mangler`, undefined, `loggeren for ${x.area || `linje ${i + 1}`}`);
    });
    if (blank(r.loggerDate)) need("loggerDate", "loggerDate", "Energimåling: dato for opsætning af loggere mangler");
  }

  const hasDrawings = r.deliveredDwg === "Ja" || r.deliveredPdf === "Ja";
  if (r.matMarkedFloorplan === "Ja" && !hasDrawings) {
    need("floorplan", "deliveredDwg", "Markeret plantegning kræver “rene” tegninger (DWG eller PDF)");
  }
  if (r.matLightCalc === "Ja" && !hasDrawings && r.deliveredPhotos !== "Ja" && r.surveyWanted !== "Ja") {
    need("lightCalc", "matLightCalc", "Lysberegning kræver mål (L × B × H), tegninger, billeder eller opmåling");
  }

  // ── Ønsker/krav (valgfrie, men gode at have afklaret) ──
  const wishes = [r.wishPayback, r.wishBudget, r.wishIp, r.wishReplacement];
  if (wishes.every(blank)) {
    consider("wishes", "wishPayback", "Ingen ønsker/krav til tilbagebetaling, budget, IP-klasse eller 1:1 er nævnt. Skriv “Nej”, hvis kunden ikke har nogen.");
  }

  // Obligatoriske punkter først, så de aldrig gemmer sig nederst i listen.
  const order: CheckLevel[] = ["mangler", "senere", "overvej"];
  return order.flatMap((lvl) => items.filter((i) => i.level === lvl));
}

function surveyFromCustomer(r: PrFields): Partial<PrFields> {
  const m = /^(\d{4})\s+(.+)$/.exec(r.zipCity.trim());
  return {
    surveyAddress: r.address,
    surveyZip: m ? m[1] : r.surveyZip,
    surveyCity: m ? m[2] : r.surveyCity || r.zipCity,
    surveyLocation: r.surveyLocation || r.customerName,
  };
}

export function countLevels(items: CheckItem[]) {
  return {
    mangler: items.filter((i) => i.level === "mangler").length,
    senere: items.filter((i) => i.level === "senere").length,
    overvej: items.filter((i) => i.level === "overvej").length,
  };
}

/** Punkter, der udfyldes senere, og hvilke tekstfelter de svarer til i rapporten. */
const DEFERRED_FIELDS: Record<string, (keyof PrFields)[]> = { surveyZipCity: ["surveyZip", "surveyCity"] };

/**
 * Kopi af rapporten til eksport, hvor tomme tekstfelter, der udfyldes senere,
 * får teksten "Følger senere". Ja/Nej-felter, datoer og tabeller lades tomme.
 */
export function withDeferredPlaceholders<T extends PrFields & { deferred?: string[] }>(r: T): T {
  const out = { ...r };
  const rec = out as unknown as Record<string, unknown>;
  for (const item of checkReport(r)) {
    if (item.level !== "senere") continue;
    const keys = DEFERRED_FIELDS[item.id] ?? (item.id in r ? [item.id as keyof PrFields] : []);
    for (const k of keys) {
      if (isYesNoKey(k) || k === "deadline" || k === "loggerDate") continue;
      if (typeof rec[k] === "string" && !(rec[k] as string).trim()) rec[k] = DEFERRED_TEXT;
    }
  }
  return out;
}

/** "a", "a og b", "a, b og c" */
export function danishList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} og ${parts[parts.length - 1]}`;
}

/** Opsummering efter en optagelse. Skærmteksten er fuld; oplæsningen er kort. */
export function reportSummary(items: CheckItem[]): { screen: string; spoken: string } {
  const missing = items.filter((i) => i.level === "mangler");
  const later = items.filter((i) => i.level === "senere");
  const SPOKEN_MAX = 4;
  if (!missing.length) {
    const ready = "Rapporten er klar til intern afdeling.";
    const end = " Du kan hente den som Excel, når du holder stille.";
    const laterAll = later.length ? ` Følgende udfyldes senere: ${danishList(later.map((i) => i.say))}.` : "";
    const laterShort = !later.length
      ? ""
      : later.length === 1
        ? ` Ét punkt udfyldes senere.`
        : ` Der er ${later.length} punkter, som udfyldes senere.`;
    return { screen: ready + laterAll + end, spoken: ready + laterShort + end };
  }
  const n = missing.length === 1 ? "ét punkt" : `${missing.length} punkter`;
  const ask = " Indtal det, eller sig, hvis noget af det kommer senere.";
  const screen = `Rapporten er opdateret. Der mangler stadig ${n}: ${danishList(missing.map((i) => i.say))}.${ask}`;
  if (missing.length <= SPOKEN_MAX + 1) return { screen, spoken: screen };
  const rest = missing.length - SPOKEN_MAX;
  const spoken = `Rapporten er opdateret. Der mangler stadig ${n}. Det er blandt andet ${danishList(
    missing.slice(0, SPOKEN_MAX).map((i) => i.say),
  )}. De sidste ${rest} kan du se på skærmen.${ask}`;
  return { screen, spoken };
}
