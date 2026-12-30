import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { datasheetStore, type DsMode } from "../lib/datasheet/store";
import { duplicateDatasheet, type DatasheetSummary } from "../lib/datasheet/types";
import { renderDatasheet, datasheetFileName } from "../lib/datasheet/render";
import { renderShortDatasheet, shortDatasheetFileName } from "../lib/datasheet/renderShort";

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("da-DK", { day: "numeric", month: "short", year: "numeric" });
}

export function Datasheets() {
  const navigate = useNavigate();
  const [items, setItems] = useState<DatasheetSummary[]>([]);
  const [mode, setMode] = useState<DsMode>("local");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setMode(await datasheetStore.mode());
      setItems(await datasheetStore.list());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke hente datablade.");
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
    return items.filter((i) => i.name.toLowerCase().includes(n) || i.sku.toLowerCase().includes(n));
  }, [items, q]);

  const duplicate = async (id: string) => {
    setBusyId(id);
    try {
      const ds = await datasheetStore.get(id);
      if (!ds) return;
      const copy = duplicateDatasheet(ds);
      await datasheetStore.save(copy);
      navigate(`/datablad/${copy.id}`);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Kunne ikke kopiere.");
    } finally {
      setBusyId(null);
    }
  };

  const download = async (id: string, format: "full" | "short") => {
    setBusyId(id);
    try {
      const ds = await datasheetStore.get(id);
      if (!ds) return;
      if (format === "short") {
        const { doc } = await renderShortDatasheet(ds);
        doc.save(shortDatasheetFileName(ds));
      } else {
        const { doc } = await renderDatasheet(ds);
        doc.save(datasheetFileName(ds));
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "Kunne ikke lave PDF'en.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (item: DatasheetSummary) => {
    if (!window.confirm(`Slet databladet "${item.name || "uden navn"}"? Det kan ikke fortrydes.`)) return;
    try {
      await datasheetStore.remove(item.id);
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
            Lav green light-datablade på få minutter: upload leverandørens PDF, lad AI lave et dansk udkast, og hent en færdig PDF – som
            det 2-sidede datablad eller det korte 1-sidede.
          </p>
          <div className="mt-2 text-[11px] text-ink-mute">
            {mode === "shared" ? "Fælles bibliotek – hele teamet ser de samme datablade." : "Lokalt bibliotek – gemmes kun i denne browser."}
          </div>
        </div>
        <Link to="/datablad/ny" className="btn-primary ml-auto">
          + Nyt datablad
        </Link>
      </div>

      <input className="input max-w-md" placeholder="Søg på produktnavn eller varenr." value={q} onChange={(e) => setQ(e.target.value)} />

      {error && <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-2.5">{error}</div>}

      {loading ? (
        <div className="text-sm text-ink-mute">Henter datablade …</div>
      ) : filtered.length === 0 ? (
        <div className="card p-10 text-center">
          <div className="font-semibold text-ink">{items.length ? "Ingen datablade matcher søgningen" : "Ingen datablade endnu"}</div>
          {!items.length && (
            <p className="text-sm text-ink-mute mt-1">
              Start med et nyt datablad. Har du et lignende produkt, så lav det første færdigt og brug “Kopiér” til de næste.
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((it) => (
            <div key={it.id} className="card overflow-hidden flex flex-col">
              <Link to={`/datablad/${it.id}`} className="block bg-surface-soft border-b border-surface-line">
                {it.thumb ? (
                  <img src={it.thumb} alt="" className="w-full aspect-[210/297] object-cover object-top" />
                ) : (
                  <div className="w-full aspect-[210/297] flex items-center justify-center text-xs text-ink-mute">Ingen miniature</div>
                )}
              </Link>
              <div className="p-4 flex-1 flex flex-col">
                <Link to={`/datablad/${it.id}`} className="font-semibold text-ink hover:text-brand-700 truncate">
                  {it.name || "Uden navn"}
                </Link>
                <div className="text-[11px] text-ink-mute mt-0.5 truncate">
                  {[it.sku, formatWhen(it.updatedAt), it.updatedBy].filter(Boolean).join(" · ")}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button className="btn-outline text-xs px-2.5 py-1.5" disabled={busyId === it.id} onClick={() => download(it.id, "full")} title="Hent det 2-sidede datablad">
                    2-sidet
                  </button>
                  <button className="btn-outline text-xs px-2.5 py-1.5" disabled={busyId === it.id} onClick={() => download(it.id, "short")} title="Hent det korte 1-sidede datablad">
                    1-sidet
                  </button>
                  <button className="btn-outline text-xs px-2.5 py-1.5" disabled={busyId === it.id} onClick={() => duplicate(it.id)}>
                    Kopiér
                  </button>
                  <button className="btn-ghost text-xs px-2.5 py-1.5 ml-auto hover:text-red-600" onClick={() => remove(it)}>
                    Slet
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
