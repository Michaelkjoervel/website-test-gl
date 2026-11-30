// Samling og efterbehandling af transskriberet tekst. Ingen afhængigheder, så den kan testes direkte med node --test.

export interface Segment {
  start: number;
  end: number;
  text: string;
}

export interface ChunkResult {
  start: number;
  end: number;
  text: string;
  segments: Segment[];
}

export type TranscriptionMode = "verbatim" | "cleaned";
export type TimestampMode = "none" | "paragraph" | "interval";

// \b kender ikke æ/ø/å, så ordgrænser skrives eksplicit med Unicode-klasser.
const W = "[\\p{L}\\d]";
const FILLER_WORDS = ["øh+m*", "æh+m*", "hmm+", "mmh+"];
const FILLERS = FILLER_WORDS.map((f) => new RegExp(`(?<!${W})${f}(?!${W})`, "giu"));
const SENTENCE_START_FILLERS = FILLER_WORDS.map((f) => new RegExp(`(^|[.!?]\\s+)${f}[,.]?\\s+(\\p{L})`, "giu"));

/** Let rensning: fjern fyldord og umiddelbare ordgentagelser, men bevar indhold og betydning. */
export function cleanText(text: string): string {
  let out = text;
  // Fyldord først i en sætning: fjern det og giv næste ord stort begyndelsesbogstav.
  for (const re of SENTENCE_START_FILLERS) {
    out = out.replace(re, (_m, lead: string, first: string) => lead + first.toUpperCase());
  }
  for (const re of FILLERS) out = out.replace(re, "");
  out = out.replace(/(^|[\s,.!?])([\p{L}\d]+)((?:\s+\2)+)(?=[\s,.!?]|$)/giu, "$1$2");
  out = out.replace(/\s+([,.!?])/g, "$1");
  out = out.replace(/,\s*,/g, ",");
  out = out.replace(/(^|[.!?]\s+),\s*/g, "$1");
  out = out.replace(/[ \t]{2,}/g, " ");
  out = out.trim();
  // Kun starten store-bogstaveres (fx når et fyldord stod først) — "kr." og "f.eks." er ikke sætningsslut.
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `[${pad(h)}:${pad(m)}:${pad(sec)}]`;
}

/** Find længste fælles stykke mellem slutningen af a og starten af b (case-insensitivt). */
function longestOverlap(a: string, b: string): { aStart: number; bEnd: number; size: number } {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let best = { aStart: 0, bEnd: 0, size: 0 };
  let prev = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array<number>(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best.size) best = { aStart: i - cur[j], bEnd: j, size: cur[j] };
      }
    }
    prev = cur;
  }
  return best;
}

/** Tekstbaseret samling (bruges kun hvis motoren ikke leverer tidsstempler). */
export function mergeTexts(texts: string[], window = 200): string {
  const parts = texts.map((t) => t.trim()).filter(Boolean);
  if (!parts.length) return "";
  let result = parts[0];
  for (const next of parts.slice(1)) {
    const tail = result.slice(-window);
    const head = next.slice(0, window);
    const m = longestOverlap(tail, head);
    result = m.size >= 20 ? result + next.slice(m.bEnd) : `${result}\n\n${next}`;
  }
  return result;
}

/**
 * Saml segmenter fra overlappende lyddele. Hver grænse skæres midt i overlappet:
 * del k beholder segmenter, der starter før snittet, del k+1 dem, der starter efter.
 */
export function mergeSegments(chunks: ChunkResult[]): Segment[] {
  const out: Segment[] = [];
  chunks.forEach((chunk, k) => {
    const prev = chunks[k - 1];
    const next = chunks[k + 1];
    const from = prev ? (chunk.start + prev.end) / 2 : -Infinity;
    const to = next ? (next.start + chunk.end) / 2 : Infinity;
    for (const s of chunk.segments) {
      if (s.start >= from && s.start < to && s.text.trim()) out.push({ ...s, text: s.text.trim() });
    }
  });
  return out;
}

interface Paragraph {
  start: number;
  text: string;
}

/** Gruppér segmenter i læsevenlige afsnit: ca. 4 sætninger, eller ved en tydelig pause. */
export function toParagraphs(segments: Segment[], intervalSeconds?: number): Paragraph[] {
  const paras: Paragraph[] = [];
  let cur: Segment[] = [];
  let sentences = 0;
  let nextInterval = intervalSeconds ?? Infinity;

  const flush = () => {
    if (cur.length) paras.push({ start: cur[0].start, text: cur.map((s) => s.text).join(" ") });
    cur = [];
    sentences = 0;
  };

  segments.forEach((seg, i) => {
    if (intervalSeconds && seg.start >= nextInterval && cur.length) {
      flush();
      while (nextInterval <= seg.start) nextInterval += intervalSeconds;
    }
    cur.push(seg);
    sentences += (seg.text.match(/[.!?](\s|$)/g) || []).length;
    const endsSentence = /[.!?]["»”]?$/.test(seg.text);
    const gap = segments[i + 1] ? segments[i + 1].start - seg.end : 0;
    const longEnough = cur.reduce((n, s) => n + s.text.length, 0) > 700;
    if (!intervalSeconds && endsSentence && (sentences >= 4 || gap > 2 || longEnough)) flush();
  });
  flush();
  return paras;
}

/** Bryd tekst uden tidsstempler op i afsnit på ca. 4 sætninger. */
export function splitIntoParagraphs(text: string, perParagraph = 4): string {
  if (!text || text.includes("\n\n")) return text;
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i += perParagraph) out.push(sentences.slice(i, i + perParagraph).join(" "));
  return out.join("\n\n");
}

export interface AssembledText {
  rawText: string;
  editedText: string;
  segments: Segment[];
}

/** Byg den færdige tekst ud fra alle lyddele i korrekt rækkefølge. */
export function assemble(chunks: ChunkResult[], mode: TranscriptionMode, timestamps: TimestampMode): AssembledText {
  const ordered = [...chunks].sort((a, b) => a.start - b.start);
  const hasSegments = ordered.every((c) => c.segments.length > 0);
  const clean = (t: string) => (mode === "cleaned" ? cleanText(t) : t.trim());

  if (!hasSegments) {
    const raw = mergeTexts(ordered.map((c) => c.text));
    return { rawText: raw, editedText: splitIntoParagraphs(clean(raw)), segments: [] };
  }

  const segments = mergeSegments(ordered);
  const rawText = segments.map((s) => s.text).join(" ");
  const paragraphs = toParagraphs(segments, timestamps === "interval" ? 60 : undefined);
  const editedText = paragraphs
    .map((p) => {
      const body = clean(p.text);
      return timestamps === "none" ? body : `${formatTimestamp(p.start)} ${body}`;
    })
    .filter((p) => p.replace(/^\[[\d:]+\]\s*/, "").trim())
    .join("\n\n");
  return { rawText, editedText, segments };
}

function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${pad(ms % 1000, 3)}`;
}

export function buildSrt(segments: Segment[]): string {
  return segments
    .filter((s) => s.text.trim())
    .map((s, i) => {
      const end = s.end > s.start ? s.end : s.start + 2;
      return `${i + 1}\n${srtTime(s.start)} --> ${srtTime(end)}\n${s.text.trim()}\n`;
    })
    .join("\n");
}
