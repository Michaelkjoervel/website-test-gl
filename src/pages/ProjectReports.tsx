import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { projectReportStore, type PrMode } from "../lib/projektrapport/store";
import { checkReport, countLevels } from "../lib/projektrapport/check";
import { reportTitle, type ProjectReportSummary } from "../lib/projektrapport/types";
import { downloadReportXlsx } from "../lib/projektrapport/xlsx";
import { downloadReportPdf } from "../lib/projektrapport/pdf";
import { pendingStore, type PendingRecording } from "../lib/projektrapport/pending";

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("da-DK", { day: "numeric", month: "short", year: "numeric" });
}

export function ProjectReports() {
  const [items, setItems] = useState<ProjectReportSummary[]>([]);
  const [mode, setMode] = useState<PrMode>("local");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingRecording[]>([]);

  const refresh = async () => {
    try {
      setMode(await projectReportStore.mode());
      setItems(await projectReportStore.list());
      setPending(await pendingStore.list().catch(() => []));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke hente projektrapporter.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return items;
    return items.filter((i) => [i.customerName, i.projectName, i.seller].some((s) => s.toLowerCase().includes(n)));
  }, [items, q]);

  const download = async (id: string, kind: "xlsx" | "pdf") => {
    setBusyId(id);
    try {
      const r = await projectReportStore.get(id);
      if (!r) return;
      const missing = countLevels(checkReport(r)).mangler;
      if (missing && !window.confirm(`Der mangler stadig ${missing} ${missing === 1 ? "oplysning" : "oplysninger"} i rapporten. Vil du hente den alligevel?`)) return;
      if (kind === "xlsx") await downloadReportXlsx(r);
      else downloadReportPdf(r);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Eksporten fejlede.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (item: ProjectReportSummary) => {
    if (!window.confirm(`Slet projektrapporten "${reportTitle(item)}"? Det kan ikke fortrydes.`)) return;
    try {
      await projectReportStore.remove(item.id);
      refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Kunne ikke slette.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0">
          <p className="text-sm text-ink-soft max-w-2xl">
            Fortæl om projektet med din egen stemme, så udfylder AI'en projektrapporten, henter kundens oplysninger i CVR og fortæller dig, hvad der
            mangler. Hent den færdige rapport som Excel i den faste skabelon eller som PDF.
          </p>
          <div className="mt-2 text-[11px] text-ink-mute">
            {mode === "shared" ? "Fælles arkiv – hele teamet kan genåbne rapporterne." : "Lokalt arkiv – rapporterne gemmes kun i denne browser."}
          </div>
        </div>
        <Link to="/projektrapport/ny" className="btn-primary ml-auto">
          + Ny projektrapport
        </Link>
      </div>

      {pending.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <div className="font-semibold text-amber-900">
            {pending.length === 1 ? "1 optagelse venter på at blive sendt" : `${pending.length} optagelser venter på at blive sendt`}
          </div>
          <div className="text-xs text-amber-800 mt-0.5">Åbn rapporten, når du har dækning, så sendes optagelsen automatisk.</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[...new Set(pending.map((p) => p.reportId))].map((rid) => {
              const item = items.find((i) => i.id === rid);
              return (
                <Link key={rid} to={item ? `/projektrapport/${rid}` : "/projektrapport/ny"} className="btn-outline text-xs px-2.5 py-1.5">
                  {item ? reportTitle(item) : "Ikke-gemt rapport"}
                </Link>
              );
            })}
          </div>
        </div>
      )}

      <input className="input max-w-md" placeholder="Søg på kunde, projekt eller sælger" value={q} onChange={(e) => setQ(e.target.value)} />

      {error && <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-2.5">{error}</div>}

      {loading ? (
        <div className="text-sm text-ink-mute">Henter projektrapporter …</div>
      ) : filtered.length === 0 ? (
        <div className="card p-10 text-center">
          <div className="font-semibold text-ink">{items.length ? "Ingen rapporter matcher søgningen" : "Ingen projektrapporter endnu"}</div>
          {!items.length && (
            <p className="text-sm text-ink-mute mt-1">Start en ny rapport, tryk på mikrofonen, og fortæl om projektet, som du ville gøre til en kollega.</p>
          )}
        </div>
      ) : (
        <div className="card divide-y divide-surface-line">
          {filtered.map((it) => (
            <div key={it.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
              <Link to={`/projektrapport/${it.id}`} className="min-w-0 flex-1">
                <div className="font-semibold text-ink hover:text-brand-700 truncate">{reportTitle(it)}</div>
                <div className="text-[11px] text-ink-mute mt-0.5 truncate">
                  {[it.seller && `Sælger: ${it.seller}`, formatWhen(it.updatedAt), it.updatedBy].filter(Boolean).join(" · ")}
                </div>
              </Link>
              <div className="flex gap-1.5">
                <button className="btn-outline text-xs px-2.5 py-1.5" disabled={busyId === it.id} onClick={() => download(it.id, "xlsx")}>
                  Excel
                </button>
                <button className="btn-outline text-xs px-2.5 py-1.5" disabled={busyId === it.id} onClick={() => download(it.id, "pdf")}>
                  PDF
                </button>
                <button className="btn-ghost text-xs px-2.5 py-1.5 hover:text-red-600" onClick={() => remove(it)}>
                  Slet
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
