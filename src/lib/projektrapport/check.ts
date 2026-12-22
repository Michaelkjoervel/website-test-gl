// =============================================================================
// projektrapport/check
// -----------------------------------------------------------------------------
// Fortæller, hvad der mangler, før rapporten kan sendes til intern afdeling.
// Reglerne følger "Vejledning til udfyldelse af projektrapport" (V3):
//   - "mangler": skal udfyldes (fx obligatorisk materiale til en energiberegning)
//   - "overvej": bør afklares, men rapporten kan sendes uden
// Tjekket er bevidst regelbaseret (ikke AI), så det altid er forudsigeligt.
// =============================================================================

import { TEMPLATE_LINES, TEMPLATE_LINE_WIDTH, wrapLines, type PrFields } from "./types";

export type CheckLevel = "mangler" | "overvej";

export interface CheckItem {
  id: string;
  level: CheckLevel;
  text: string;
  /** Feltets anker i formularen, så man kan klikke sig hen til det. */
  field: string;
  /** Et forslag, der kan sættes ind med ét klik. */
  fix?: { label: string; patch: Partial<PrFields> };
}

const blank = (s: string | undefined | null) => !(s ?? "").trim();

export function checkReport(r: PrFields): CheckItem[] {
  const items: CheckItem[] = [];
  const need = (id: string, field: string, text: string, fix?: CheckItem["fix"]) =>
    items.push({ id, level: "mangler", field, text, fix });
  const consider = (id: string, field: string, text: string, fix?: CheckItem["fix"]) =>
    items.push({ id, level: "overvej", field, text, fix });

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
    if (blank(ins.name)) need(`ins${i}name`, "installers", `${n}: navn mangler`);
    if (blank(ins.contact)) consider(`ins${i}contact`, "installers", `${n}: kontaktperson`);
    if (!ins.offer) need(`ins${i}offer`, "installers", `${n}: skal installatøren have tilbud? (Ja/Nej)`);
    if (ins.offer === "Ja" && blank(ins.discount)) need(`ins${i}discount`, "installers", `${n}: rabat % mangler`);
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
      if (blank(x.area)) need(`energyArea${i}`, "energyRows", `Energiberegning, linje ${i + 1}: lokaletype mangler`);
      if (blank(x.burnHours)) need(`energyHours${i}`, "energyRows", `Energiberegning: brændtid for ${x.area || `linje ${i + 1}`} mangler`);
    });
    if (blank(r.electricityPrice)) need("electricityPrice", "electricityPrice", "Energiberegning: elpris (kr./kWh) mangler");
  }

  if (r.matEnergyMeasurement === "Ja") {
    const rows = r.loggerRows.filter((x) => !blank(x.area) || !blank(x.logger));
    if (!rows.length) need("loggerRows", "loggerRows", "Energimåling: områder og loggere mangler");
    rows.forEach((x, i) => {
      if (blank(x.area)) need(`loggerArea${i}`, "loggerRows", `Energimåling, linje ${i + 1}: område mangler`);
      if (blank(x.logger)) need(`loggerId${i}`, "loggerRows", `Energimåling: logger for ${x.area || `linje ${i + 1}`} mangler`);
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
  return [...items.filter((i) => i.level === "mangler"), ...items.filter((i) => i.level === "overvej")];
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
    overvej: items.filter((i) => i.level === "overvej").length,
  };
}
