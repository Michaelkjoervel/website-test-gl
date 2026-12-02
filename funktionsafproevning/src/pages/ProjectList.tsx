import { useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { download, exportBackup, importBackup, saveProject, useProjects, useSettings } from "../lib/storage";
import { newProject } from "../lib/room";
import { projectProgress } from "../lib/tests";
import { fmtDate } from "../lib/format";

export default function ProjectList() {
  const projects = useProjects();
  const settings = useSettings();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  function create() {
    const p = newProject();
    saveProject(p);
    navigate(`/projekt/${p.id}`);
  }

  async function onImport(file: File) {
    try {
      const n = await importBackup(await file.text(), () =>
        confirm("Backupfilen indeholder også indstillinger (kriterier, luxkrav og tekster). Vil du overskrive dine nuværende indstillinger med dem?"),
      );
      alert(`${n} ${n === 1 ? "projekt" : "projekter"} er hentet ind.`);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Filen kunne ikke læses.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Funktionsafprøvning</h1>
          <p className="mt-1 text-sm text-ink-soft">Funktionsafprøvning af belysningsanlæg – fra kontrol og luxmåling til færdig rapport.</p>
        </div>
        <button className="btn-primary" onClick={create}>
          + Nyt projekt
        </button>
      </div>

      {projects.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="font-semibold text-ink">Der er ingen projekter endnu</p>
          <p className="mt-1 text-sm text-ink-soft">Opret et projekt, tilføj rummene, og registrér kontroller og målinger direkte på stedet.</p>
          <button className="btn-primary mt-5" onClick={create}>
            Opret første projekt
          </button>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map((p) => {
            const prog = projectProgress(p, settings);
            return (
              <li key={p.id}>
                <Link to={`/projekt/${p.id}`} className="card block p-5 transition-shadow hover:shadow-glow">
                  <p className="font-semibold text-ink">{p.name || "Projekt uden navn"}</p>
                  <p className="mt-0.5 text-sm text-ink-soft">{[p.client, p.address].filter(Boolean).join(" · ") || "Ingen kunde eller adresse"}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-mute">
                    <span>{p.rooms.length} rum</span>
                    {prog.required > 0 && (
                      <span className={`chip ${prog.done === prog.required ? "bg-ok-50 text-ok-700" : "bg-surface-soft text-ink-soft"}`}>
                        {prog.done} af {prog.required} kontroller
                      </span>
                    )}
                    {prog.failed > 0 && <span className="chip bg-danger-50 text-danger-700">{prog.failed} med fejl</span>}
                    <span className="ml-auto">Rettet {fmtDate(p.updatedAt)}</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <div className="card p-5">
        <p className="section-title">Backup</p>
        <p className="hint mt-1 max-w-2xl">
          Alle data gemmes kun på denne enhed. Gem en backup jævnligt, og altid før du rydder browseren eller skifter enhed.
          Backupfilen kan hentes ind igen på en anden enhed.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className="btn-outline"
            disabled={projects.length === 0}
            onClick={async () => download(`funktionsafproevning-backup-${new Date().toISOString().slice(0, 10)}.json`, await exportBackup())}
          >
            Gem backup
          </button>
          <button className="btn-outline" onClick={() => fileRef.current?.click()}>
            Hent backup
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImport(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </div>
  );
}
