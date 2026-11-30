import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { DocumentGenerator } from "../components/DocumentGenerator";
import { StatusBadge } from "../components/StatusBadge";
import type { ExportFormat } from "../lib/exports";
import { formatDateTime, formatDuration, formatFileSize } from "../lib/format";
import { getRunFile } from "../lib/processor";
import { deleteTranscription, getTranscription, updateTranscription } from "../lib/store";
import type { Transcription } from "../lib/types";

type SaveState = "idle" | "saving" | "saved" | "error";
const TS_RE = /\[(\d{2}):(\d{2}):(\d{2})\]/g;

export function ResultPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [item, setItem] = useState<Transcription | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState("");
  const [copied, setCopied] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const saved = useRef({ text: "", title: "" });

  useEffect(() => {
    getTranscription(id)
      .then((t) => {
        if (t.status !== "completed") return navigate(`/jobs/${id}/status`, { replace: true });
        setItem(t);
        setText(t.edited_text);
        setTitle(t.title);
        saved.current = { text: t.edited_text, title: t.title };
      })
      .catch((e) => setError((e as Error).message));
  }, [id, navigate]);

  const audioUrl = useMemo(() => {
    const file = getRunFile(id);
    return file ? URL.createObjectURL(file) : null;
  }, [id]);
  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  // Automatisk lagring 1 sekund efter sidste tastetryk.
  useEffect(() => {
    if (!item) return;
    if (text === saved.current.text && title === saved.current.title) return;
    setSaveState("saving");
    const timer = window.setTimeout(async () => {
      const patch = { edited_text: text, title: title.trim() || item.title };
      try {
        await updateTranscription(id, patch);
        saved.current = { text: patch.edited_text, title: patch.title };
        setItem((cur) => (cur ? { ...cur, ...patch } : cur));
        setSaveState("saved");
      } catch (e) {
        setSaveState("error");
        setError((e as Error).message);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [text, title, id, item]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (text !== saved.current.text || title !== saved.current.title) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [text, title]);

  const timestamps = useMemo(() => Array.from(new Set(text.match(TS_RE) ?? [])), [text]);
  const matches = useMemo(() => (search ? text.split(search).length - 1 : 0), [text, search]);

  function jump(ts: string) {
    const [h, m, s] = ts.slice(1, -1).split(":").map(Number);
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = h * 3600 + m * 60 + s;
    void audio.play().catch(() => undefined);
  }

  async function doExport(format: ExportFormat) {
    if (!item) return;
    setError(null);
    try {
      const { exportTranscription } = await import("../lib/exports");
      await exportTranscription({ ...item, title: title.trim() || item.title, edited_text: text }, format);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleDelete() {
    if (!window.confirm("Slet transskriberingen permanent? Det kan ikke fortrydes.")) return;
    try {
      await deleteTranscription(id);
      navigate("/historik");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error && !item) {
    return (
      <div className="card">
        <p className="text-rose-700">{error}</p>
        <Link to="/historik" className="btn-secondary mt-4 inline-flex">Tilbage til mine transskriberinger</Link>
      </div>
    );
  }
  if (!item) return <div className="card text-center text-slate-600">Henter transskriberingen…</div>;

  const current = { ...item, title: title.trim() || item.title, edited_text: text };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <input
            aria-label="Titel"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border border-transparent bg-transparent px-1 text-2xl font-semibold text-slate-900 hover:border-slate-200 focus:border-brand-500 focus:outline-none"
          />
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm text-slate-500">
            <span>{item.original_filename}</span>
            <span>·</span>
            <span>{formatDuration(item.duration_seconds)}</span>
            <span>·</span>
            <span>{formatFileSize(item.file_size)}</span>
            <span>·</span>
            <span>Uploadet {formatDateTime(item.created_at)}</span>
            <StatusBadge status={item.status} />
          </div>
        </div>
        <span className="pt-2 text-xs" aria-live="polite">
          {saveState === "saving" && <span className="text-slate-500">Gemmer…</span>}
          {saveState === "saved" && <span className="text-emerald-600">Gemt</span>}
          {saveState === "error" && <span className="text-rose-600">Kunne ikke gemme</span>}
        </span>
      </header>

      <div className="card">
        {audioUrl ? (
          <>
            <audio ref={audioRef} controls className="w-full" src={audioUrl} />
            {timestamps.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {timestamps.slice(0, 120).map((ts) => (
                  <button key={ts} type="button" onClick={() => jump(ts)} className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100">
                    {ts}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">
            Lyden gemmes ikke, så den kan kun afspilles lige efter transskriberingen i samme fane.
          </p>
        )}
      </div>

      <div className="card space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div>
            <label className="label" htmlFor="search">Søg</label>
            <input id="search" className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Søg i teksten" />
          </div>
          <div>
            <label className="label" htmlFor="replace">Erstat med</label>
            <input id="replace" className="input" value={replacement} onChange={(e) => setReplacement(e.target.value)} />
          </div>
          <button type="button" className="btn-secondary" disabled={!matches} onClick={() => setText(text.split(search).join(replacement))}>
            Erstat alle{matches ? ` (${matches})` : ""}
          </button>
        </div>
        {search && <p className="text-xs text-slate-500">{matches ? `${matches} forekomster fundet.` : "Ingen forekomster."}</p>}

        <textarea
          aria-label="Transskribering"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-[55vh] w-full rounded-lg border border-slate-200 bg-white p-4 text-[15px] leading-7 text-slate-900 shadow-inner focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })}
          >
            {copied ? "Kopieret" : "Kopiér hele teksten"}
          </button>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => doExport("docx")}>Word</button>
            <button type="button" className="btn-secondary" onClick={() => doExport("pdf")}>PDF</button>
            <button type="button" className="btn-secondary" onClick={() => doExport("txt")}>TXT</button>
            {item.segments?.length > 0 && (
              <button type="button" className="btn-secondary" onClick={() => doExport("srt")}>SRT</button>
            )}
          </div>
        </div>
      </div>

      {error && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{error}</div>}

      <DocumentGenerator transcription={current} />

      <div className="flex items-center justify-between">
        <Link to="/historik" className="text-sm text-slate-600 hover:text-slate-900">← Mine transskriberinger</Link>
        <button type="button" className="btn-danger" onClick={handleDelete}>Slet transskribering</button>
      </div>
    </div>
  );
}
