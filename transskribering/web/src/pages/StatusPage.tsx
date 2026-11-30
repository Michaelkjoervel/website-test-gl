import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ProgressBar } from "../components/ProgressBar";
import { getRun, restartWithFile, retryTranscription, STEPS, subscribe, type RunState } from "../lib/processor";
import { getTranscription } from "../lib/store";
import type { Transcription } from "../lib/types";

export function StatusPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [run, setRun] = useState<RunState | undefined>(() => getRun(id));
  const [row, setRow] = useState<Transcription | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => subscribe(id, setRun), [id, run === undefined]);

  useEffect(() => {
    if (run) return;
    getTranscription(id)
      .then((r) => (r.status === "completed" ? navigate(`/jobs/${id}`, { replace: true }) : setRow(r)))
      .catch((e) => setError((e as Error).message));
  }, [id, run, navigate]);

  useEffect(() => {
    if (run?.status === "completed") navigate(`/jobs/${id}`, { replace: true });
  }, [run?.status, id, navigate]);

  function chooseFileAgain(file: File | undefined) {
    if (!file || !row) return;
    if (file.name !== row.original_filename || file.size !== row.file_size) {
      if (!window.confirm("Filen ser ikke ud til at være den samme som før. Fortsæt alligevel?")) return;
    }
    restartWithFile(id, file, { title: row.title, transcription_mode: row.transcription_mode, timestamp_mode: row.timestamp_mode });
    setStarted(Date.now());
    setRun(getRun(id));
  }

  if (error) {
    return (
      <div className="card">
        <p className="text-rose-700">{error}</p>
        <Link to="/historik" className="btn-secondary mt-4 inline-flex">Mine transskriberinger</Link>
      </div>
    );
  }

  const failedMessage = run?.status === "failed" ? run.error : !run && row?.status === "failed" ? row.error_message : null;

  if (!run && !row) return <div className="card text-center text-slate-600">Henter status…</div>;

  if (!run || failedMessage) {
    const interrupted = !run && row?.status === "processing";
    return (
      <div className="card space-y-4">
        <h1 className={`text-xl font-semibold ${interrupted ? "text-slate-900" : "text-rose-700"}`}>
          {interrupted ? "Transskriberingen blev afbrudt" : "Transskriberingen kunne ikke gennemføres"}
        </h1>
        <p className="text-sm text-slate-700">
          {interrupted
            ? "Siden blev lukket eller genindlæst, mens lydfilen blev behandlet. Lyden gemmes ikke på serveren, så vælg filen igen for at starte forfra."
            : failedMessage || "Der opstod en fejl."}
        </p>
        <div className="flex flex-wrap gap-3">
          {run && (
            <button type="button" className="btn-primary" onClick={() => retryTranscription(id) && setStarted(Date.now())}>
              Prøv igen
            </button>
          )}
          {!run && row && (
            <>
              <button type="button" className="btn-primary" onClick={() => fileRef.current?.click()}>
                Vælg filen igen
              </button>
              <input ref={fileRef} type="file" className="hidden" onChange={(e) => chooseFileAgain(e.target.files?.[0])} />
            </>
          )}
          <Link to="/historik" className="btn-secondary">Mine transskriberinger</Link>
        </div>
      </div>
    );
  }

  const elapsed = (Date.now() - started) / 1000;
  const estimate =
    run.progress >= 20 && run.progress < 100 ? Math.round((elapsed / run.progress) * (100 - run.progress) / 60) : null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Transskriberingen er i gang</h1>
        <p className="mt-1 text-sm text-slate-600">
          Lad denne fane være åben, til den er færdig — du kan godt bruge andre programmer imens.
        </p>
      </header>

      <div className="card space-y-6">
        <ProgressBar percent={run.progress} label={run.stepText} />
        <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600">
          {run.totalChunks > 1 && <span>{run.doneChunks} af {run.totalChunks} lyddele er transskriberet</span>}
          {estimate !== null && <span>Cirka {estimate < 1 ? "under 1 minut" : `${estimate} min.`} tilbage</span>}
        </div>
        <ol className="space-y-2">
          {STEPS.map((label, idx) => {
            const state = idx < run.stepIndex ? "done" : idx === run.stepIndex ? "active" : "pending";
            return (
              <li key={label} className={`flex items-center gap-3 rounded-lg px-3 py-2 ${state === "active" ? "bg-brand-50" : ""}`}>
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                    state === "done" ? "bg-emerald-500 text-white" : state === "active" ? "bg-brand-500 text-white" : "bg-slate-200 text-slate-500"
                  }`}
                >
                  {state === "done" ? "✓" : idx + 1}
                </span>
                <span className={`text-sm ${state === "pending" ? "text-slate-500" : "text-slate-900"}`}>{label}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
