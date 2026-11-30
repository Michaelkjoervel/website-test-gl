import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { StatusBadge } from "../components/StatusBadge";
import { displayStatus, formatDateTime, formatDuration } from "../lib/format";
import { getRun } from "../lib/processor";
import { deleteTranscription, getTranscription, listTranscriptions, updateTranscription } from "../lib/store";
import type { TranscriptionSummary } from "../lib/types";

export function HistoryPage() {
  const [items, setItems] = useState<TranscriptionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setItems(await listTranscriptions());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, []);

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const remove = (t: TranscriptionSummary) =>
    window.confirm(`Slet "${t.title}" permanent? Det kan ikke fortrydes.`) && act(() => deleteTranscription(t.id));

  const rename = (t: TranscriptionSummary) => {
    const title = window.prompt("Nyt navn:", t.title)?.trim();
    if (title && title !== t.title) void act(() => updateTranscription(t.id, { title }));
  };

  const download = (t: TranscriptionSummary) => act(async () => (await import("../lib/exports")).exportTranscription(await getTranscription(t.id), "docx"));

  const linkFor = (t: TranscriptionSummary) => (t.status === "completed" ? `/jobs/${t.id}` : `/jobs/${t.id}/status`);

  function Actions({ t }: { t: TranscriptionSummary }) {
    const small = "btn-secondary !px-3 !py-1.5 text-xs";
    return (
      <div className="flex flex-wrap justify-end gap-1.5">
        {t.status === "completed" && (
          <button type="button" className={small} onClick={() => download(t)}>Word</button>
        )}
        {t.status !== "completed" && (
          <Link to={`/jobs/${t.id}/status`} className={small}>{t.status === "failed" ? "Prøv igen" : "Se status"}</Link>
        )}
        <button type="button" className={small} onClick={() => rename(t)}>Omdøb</button>
        <button type="button" className="btn-danger !px-3 !py-1.5 text-xs" onClick={() => remove(t)}>Slet</button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">Mine transskriberinger</h1>
        <Link to="/" className="btn-primary">Ny transskribering</Link>
      </header>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {!items ? (
        <div className="card text-center text-slate-600">Henter…</div>
      ) : items.length === 0 ? (
        <div className="card text-center">
          <p className="text-slate-600">Du har endnu ikke lavet en transskribering.</p>
          <Link to="/" className="btn-primary mt-4 inline-flex">Lav den første</Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="hidden w-full text-sm md:table">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Titel</th>
                <th className="px-4 py-3">Længde</th>
                <th className="px-4 py-3">Uploadet</th>
                <th className="px-4 py-3">Seneste ændring</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Handlinger</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <Link to={linkFor(t)} className="font-medium text-slate-900 hover:text-brand-700">{t.title}</Link>
                    <div className="text-xs text-slate-500">{t.original_filename}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatDuration(t.duration_seconds)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(t.created_at)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(t.updated_at)}</td>
                  <td className="px-4 py-3"><StatusBadge status={displayStatus(t.status, Boolean(getRun(t.id)))} /></td>
                  <td className="px-4 py-3"><Actions t={t} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          <ul className="divide-y divide-slate-100 md:hidden">
            {items.map((t) => (
              <li key={t.id} className="space-y-3 p-4">
                <Link to={linkFor(t)} className="block">
                  <div className="font-medium text-slate-900">{t.title}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {t.original_filename} · {formatDuration(t.duration_seconds)} · {formatDateTime(t.created_at)}
                  </div>
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge status={displayStatus(t.status, Boolean(getRun(t.id)))} />
                  <Actions t={t} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
