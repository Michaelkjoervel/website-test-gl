import { useState } from "react";
import { generateDocument } from "../lib/api";
import { DOCUMENT_TYPES, type DocumentType, type Transcription } from "../lib/types";

interface Result {
  type: DocumentType;
  label: string;
  content: string;
}

export function DocumentGenerator({ transcription }: { transcription: Transcription }) {
  const [generating, setGenerating] = useState<DocumentType | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generate(type: DocumentType) {
    if (generating) return;
    setGenerating(type);
    setError(null);
    try {
      const res = await generateDocument(type, transcription.edited_text);
      setResult({ type, label: res.label, content: res.content });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGenerating(null);
    }
  }

  async function download() {
    if (!result) return;
    setDownloading(true);
    setError(null);
    try {
      const { exportGeneratedDocument } = await import("../lib/exports");
      await exportGeneratedDocument(transcription, result.label, result.type, result.content);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section className="card space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">AI-dokumenter</h2>
        <p className="mt-1 text-sm text-slate-600">
          Vælg et dokument. Det laves ud fra din redigerede tekst, og du kan rette det, før du henter det som Word.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {DOCUMENT_TYPES.map((t) => {
          const loading = generating === t.type;
          const selected = result?.type === t.type;
          return (
            <button
              key={t.type}
              type="button"
              onClick={() => generate(t.type)}
              disabled={generating !== null}
              className={`rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                selected ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white hover:border-brand-300 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-900">{t.label}</span>
                {loading && <span className="text-xs text-slate-500">Laver dokumentet… (op til et minut)</span>}
              </div>
              <div className="mt-1 text-sm text-slate-600">{t.description}</div>
            </button>
          );
        })}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {result && (
        <div className="space-y-3 border-t border-slate-200 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-900">{result.label}</div>
              <div className="text-xs text-slate-500">Gennemlæs og ret teksten, før du henter den.</div>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => generate(result.type)} disabled={generating !== null}>
                {generating === result.type ? "Laver nyt bud…" : "Lav et nyt bud"}
              </button>
              <button type="button" className="btn-primary" onClick={download} disabled={downloading || !result.content.trim()}>
                {downloading ? "Henter…" : "Download som Word"}
              </button>
            </div>
          </div>
          <textarea
            aria-label={result.label}
            value={result.content}
            onChange={(e) => setResult({ ...result, content: e.target.value })}
            className="min-h-[260px] w-full rounded-lg border border-slate-200 bg-white p-4 text-[15px] leading-7 text-slate-900 shadow-inner focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
        </div>
      )}
    </section>
  );
}
