import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dropzone } from "../components/Dropzone";
import { getServerStatus } from "../lib/api";
import { checkFileBasics, MAX_FILE_MB } from "../lib/audio";
import { formatFileSize } from "../lib/format";
import { startTranscription } from "../lib/processor";
import type { TimestampMode, TranscriptionMode } from "../lib/types";

export function UploadPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<TranscriptionMode>("cleaned");
  const [timestamps, setTimestamps] = useState<TimestampMode>("none");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState<string | null>(null);

  useEffect(() => {
    getServerStatus().then((s) => setNotReady(s.ready ? null : s.error ?? "Serveren er ikke klar."));
  }, []);

  function pickFile(picked: File) {
    try {
      checkFileBasics(picked);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setError(null);
    setFile(picked);
    setTitle((t) => t || picked.name.replace(/\.[^.]+$/, ""));
  }

  async function handleStart() {
    if (!file || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const id = await startTranscription(file, {
        title: title.trim() || file.name,
        transcription_mode: mode,
        timestamp_mode: timestamps,
      });
      navigate(`/jobs/${id}/status`);
    } catch (err) {
      setError((err as Error).message);
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2 text-center">
        <h1 className="text-3xl font-semibold text-slate-900 sm:text-4xl">Transskriber din lydoptagelse</h1>
        <p className="mx-auto max-w-2xl text-base text-slate-600">
          Upload en lydfil på op til 2 timer, og få den transskriberet til dansk tekst.
        </p>
      </header>

      {notReady && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{notReady}</div>
      )}

      <section className="card">
        {!file ? (
          <div className="space-y-3">
            <Dropzone onFile={pickFile} maxMb={MAX_FILE_MB} />
            {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-xl bg-slate-50 p-4">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-slate-900">{file.name}</div>
                <div className="text-xs text-slate-500">{formatFileSize(file.size)}</div>
              </div>
              <button type="button" className="btn-secondary" onClick={() => setFile(null)} disabled={submitting}>
                Skift fil
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="title">Titel</label>
                <input id="title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="mode">Transskriberingstype</label>
                <select id="mode" className="input" value={mode} onChange={(e) => setMode(e.target.value as TranscriptionMode)}>
                  <option value="cleaned">Let renset (anbefalet)</option>
                  <option value="verbatim">Ordret</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="ts">Tidskoder</label>
                <select id="ts" className="input" value={timestamps} onChange={(e) => setTimestamps(e.target.value as TimestampMode)}>
                  <option value="none">Ingen</option>
                  <option value="paragraph">Ved hvert afsnit</option>
                  <option value="interval">Hvert minut</option>
                </select>
              </div>
            </div>
            <p className="text-xs text-slate-500">
              {mode === "cleaned"
                ? "Let renset fjerner fyldord som “øh” og tydelige gentagelser, men bevarer indhold og formuleringer."
                : "Ordret bevarer fyldord, gentagelser og afbrudte sætninger så tæt på optagelsen som muligt."}
            </p>

            {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

            <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">
                Upload kun lydoptagelser, som du har ret til at behandle. Lydfilen behandles med det formål at generere en
                transskribering: den klargøres i din browser og sendes i bidder til OpenAI. Selve lyden gemmes ikke — kun teksten.
              </p>
              <button type="button" className="btn-primary shrink-0" onClick={handleStart} disabled={submitting || !!notReady}>
                {submitting ? "Starter…" : "Start transskribering"}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Info title="Op til 2 timer" body="Lange optagelser opdeles automatisk i mindre stykker og samles igen." />
        <Info title="Dansk som standard" body="Æ, ø og å, naturlig tegnsætning og læsevenlige afsnit." />
        <Info title="Eksport som du vil" body="Hent som Word, PDF eller TXT — og som SRT med tidsstempler." />
      </section>
    </div>
  );
}

function Info({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-sm font-semibold text-slate-900">{title}</div>
      <div className="mt-1 text-sm text-slate-600">{body}</div>
    </div>
  );
}
