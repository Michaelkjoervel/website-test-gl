// =============================================================================
// datasheet/proofread
// -----------------------------------------------------------------------------
// Sprog- og typografitjek efter dansk retskrivning og green lights praksis.
// Hver regel kan rette automatisk. Tjekket erstatter ikke en menneskelig
// korrektur, men fanger de fejl, der oftest går igen på datablade.
// =============================================================================

import type { Datasheet } from "./types";

export interface ProofRule {
  id: string;
  test: RegExp;
  fix: (m: string, ...g: string[]) => string;
  message: string;
}

const UNITS = "mm|cm|kg|g|W|V|K|lm|mA|Hz|h";

export const PROOF_RULES: ProofRule[] = [
  {
    id: "powerfactor",
    test: /\bpower\s?fa[ck]tor\b/gi,
    fix: (m) => (m[0] === "P" ? "Effektfaktor" : "effektfaktor"),
    message: "Skriv 'effektfaktor' (dansk) frem for 'powerfactor/powerfaktor'.",
  },
  {
    id: "ugr",
    test: /\bUGR\s*>\s*(\d+)/g,
    fix: (_m, n) => `UGR <${n}`,
    message: "UGR angives som 'UGR <19' – et lavt tal er godt, så det skal være 'mindre end'.",
  },
  {
    id: "aars",
    test: /\b(\d+)\s+Års\b/g,
    fix: (_m, n) => `${n} års`,
    message: "'års' skrives med lille forbogstav (fx '5 års producentgaranti').",
  },
  {
    id: "producent-garanti",
    test: /\b([Pp])roducent-\s*garanti\b/g,
    fix: (_m, p) => `${p}roducentgaranti`,
    message: "'producentgaranti' er ét ord uden bindestreg.",
  },
  {
    id: "muligtheder",
    test: /\bmuligtheder\b/gi,
    fix: (m) => (m[0] === "M" ? "Muligheder" : "muligheder"),
    message: "Stavefejl: 'muligheder'.",
  },
  {
    id: "decimal",
    test: new RegExp(`\\b(\\d+)\\.(\\d{1,2})\\s?(${UNITS})\\b`, "g"),
    fix: (_m, a, b, u) => `${a},${b} ${u}`,
    message: "Dansk decimaltegn er komma (fx '4,4 kg').",
  },
  {
    id: "unit-space",
    test: new RegExp(`(?<![\\d.,])(\\d+(?:,\\d+)?)(${UNITS})\\b`, "g"),
    fix: (_m, n, u) => `${n} ${u}`,
    message: "Der skal være mellemrum mellem tal og enhed (fx '51 mm').",
  },
  {
    id: "percent-space",
    test: /(\d)%/g,
    fix: (_m, n) => `${n} %`,
    message: "Der skal være mellemrum før procenttegn (fx '98 %').",
  },
  {
    id: "celsius",
    test: /(\d)(?:°\s*C|\s°\s+C)\b/g,
    fix: (_m, n) => `${n} °C`,
    message: "Skriv mellemrum før gradtegn (fx '25 °C').",
  },
  {
    id: "thousands",
    test: /\b(\d{1,3})(\d{3})\s(timer|lumen|lm)\b/g,
    fix: (_m, a, b, u) => `${a}.${b} ${u}`,
    message: "Brug tusindtalspunktum ved store tal (fx '2.963 lumen').",
  },
  {
    id: "double-space",
    test: / {2,}/g,
    fix: () => " ",
    message: "Dobbelt mellemrum.",
  },
  {
    id: "space-before-punct",
    test: / +([,.:;])(?=\s|$)/g,
    fix: (_m, p) => p,
    message: "Mellemrum før tegnsætning.",
  },
];

export interface ProofHit {
  field: string;
  text: string;
  rule: ProofRule;
}

type Visitor = (field: string, get: () => string, set: (v: string) => void) => void;

function visit(ds: Datasheet, fn: Visitor) {
  fn("Produktnavn", () => ds.name, (v) => (ds.name = v));
  fn("Nøgletal (badge)", () => ds.highlightUnit, (v) => (ds.highlightUnit = v));
  ds.bullets.forEach((b, i) => {
    fn(`Salgspunkt ${i + 1}`, () => b.title, (v) => (b.title = v));
    fn(`Salgspunkt ${i + 1}`, () => b.detail, (v) => (b.detail = v));
  });
  ds.tiles.forEach((t, i) => {
    fn(`Nøgletal ${i + 1}`, () => t.label, (v) => (t.label = v));
    fn(`Nøgletal ${i + 1}`, () => t.value, (v) => (t.value = v));
  });
  ds.specs.forEach((p) => {
    fn(`Tekniske data: ${p.label || "?"}`, () => p.value, (v) => (p.value = v));
  });
  fn("OBS-note", () => ds.specNote, (v) => (ds.specNote = v));
  fn("Ekstra noter", () => ds.extraNote, (v) => (ds.extraNote = v));
  (["power", "lumen", "efficacy", "cct", "cri"] as const).forEach((k) =>
    fn("Kort datablad: lysdata", () => ds.shortData[k], (v) => (ds.shortData[k] = v)),
  );
  ds.variants.forEach((v, i) => {
    (["size", "watt", "lumen", "efficacy", "kelvin", "cri"] as const).forEach((k) =>
      fn(`Variant ${i + 1}`, () => v[k], (x) => (v[k] = x)),
    );
  });
  ds.accessories.forEach((a, i) => fn(`Tilbehør ${i + 1}`, () => a.description, (v) => (a.description = v)));
}

export function proofread(ds: Datasheet): ProofHit[] {
  const hits: ProofHit[] = [];
  visit(ds, (field, get) => {
    const text = get();
    if (!text) return;
    for (const rule of PROOF_RULES) {
      rule.test.lastIndex = 0;
      for (const m of text.matchAll(rule.test)) {
        // Kun rigtige fejl: en "rettelse", der ikke ændrer noget, vises ikke.
        const fixed = (rule.fix as (...a: string[]) => string)(m[0], ...m.slice(1));
        if (fixed !== m[0]) hits.push({ field, text: m[0], rule });
      }
    }
  });
  return hits;
}

export function applyAllFixes(ds: Datasheet): Datasheet {
  const next = structuredClone(ds);
  visit(next, (_f, get, set) => {
    let t = get();
    if (!t) return;
    for (const rule of PROOF_RULES) {
      rule.test.lastIndex = 0;
      t = t.replace(rule.test, rule.fix as (substring: string, ...args: string[]) => string);
    }
    set(t);
  });
  return next;
}
