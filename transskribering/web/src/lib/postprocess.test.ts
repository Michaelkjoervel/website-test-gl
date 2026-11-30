import assert from "node:assert/strict";
import { test } from "node:test";
import { assemble, buildSrt, cleanText, formatTimestamp, mergeSegments, mergeTexts, type ChunkResult } from "./postprocess.ts";

test("let rensning fjerner fyldord og gentagelser, men bevarer indhold", () => {
  const out = cleanText("Øh vi vi skal hmm have budgettet på 450.000 kr. klar, øhm, til fredag.");
  assert.equal(out, "Vi skal have budgettet på 450.000 kr. klar, til fredag.");
});

test("fyldord først i en sætning giver stort begyndelsesbogstav", () => {
  assert.equal(cleanText("Det er godt. Øh, vi tager den. Hmm vi ses."), "Det er godt. Vi tager den. Vi ses.");
});

test("rensning ændrer ikke tal eller navne", () => {
  const t = "Peter fra Green Light sagde 12 armaturer à 1.450 kr.";
  assert.equal(cleanText(t), t);
});

test("tidskodeformat", () => {
  assert.equal(formatTimestamp(0), "[00:00:00]");
  assert.equal(formatTimestamp(3725.9), "[01:02:05]");
});

test("tekst-samling fjerner overlap mellem lyddele", () => {
  const merged = mergeTexts([
    "Vi aftalte at sende tilbuddet senest på fredag til kunden.",
    "senest på fredag til kunden. Derefter følger vi op i uge 12.",
  ]);
  assert.equal(merged.match(/senest på fredag/g)?.length, 1);
  assert.ok(merged.endsWith("uge 12."));
});

const seg = (start: number, end: number, text: string) => ({ start, end, text });

test("segmenter fra overlappende dele samles uden dubletter og i rækkefølge", () => {
  const chunks: ChunkResult[] = [
    { start: 0, end: 900, text: "", segments: [seg(0, 5, "Første."), seg(895, 899, "Grænse A.")] },
    { start: 897, end: 1797, text: "", segments: [seg(895.5, 899, "Grænse A."), seg(899, 905, "Anden del."), seg(1795, 1797, "Grænse B.")] },
    { start: 1794, end: 2400, text: "", segments: [seg(1795, 1797, "Grænse B."), seg(1800, 1805, "Sidste.")] },
  ];
  const texts = mergeSegments(chunks).map((s) => s.text);
  assert.deepEqual(texts, ["Første.", "Grænse A.", "Anden del.", "Grænse B.", "Sidste."]);
});

test("assemble med tidskoder pr. minut", () => {
  const chunks: ChunkResult[] = [
    { start: 0, end: 130, text: "", segments: [seg(0, 4, "Velkommen."), seg(30, 34, "Punkt et."), seg(65, 70, "Punkt to."), seg(125, 129, "Tak.")] },
  ];
  const { editedText } = assemble(chunks, "verbatim", "interval");
  assert.equal(editedText, "[00:00:00] Velkommen. Punkt et.\n\n[00:01:05] Punkt to.\n\n[00:02:05] Tak.");
});

test("assemble uden segmenter falder tilbage til tekst og afsnit", () => {
  const chunks: ChunkResult[] = [{ start: 0, end: 10, text: "En. To. Tre. Fire. Fem.", segments: [] }];
  const { editedText } = assemble(chunks, "cleaned", "none");
  assert.equal(editedText, "En. To. Tre. Fire.\n\nFem.");
});

test("SRT-format", () => {
  assert.equal(buildSrt([seg(1.5, 3.25, "Hej.")]), "1\n00:00:01,500 --> 00:00:03,250\nHej.\n");
});
