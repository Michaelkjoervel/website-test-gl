import { Link, useNavigate, useParams } from "react-router-dom";
import type { Project } from "../types";
import { deleteProject, download, saveProject, useProject } from "../lib/storage";
import { newRoom, summarize } from "../lib/room";
import { fmt, slug } from "../lib/format";
import { Field, TextInput } from "../components/Fields";
import VerdictChip from "../components/VerdictChip";

export default function ProjectPage() {
  const { projectId } = useParams();
  const project = useProject(projectId);
  const navigate = useNavigate();

  if (!project) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Projektet findes ikke på denne enhed.</p>
        <Link to="/" className="btn-outline mt-4">
          Til projekter
        </Link>
      </div>
    );
  }
  const p = project;
  const set = (patch: Partial<Project>) => saveProject({ ...p, ...patch });

  function addRoom() {
    const room = newRoom(p);
    saveProject({ ...p, rooms: [...p.rooms, room] });
    navigate(`/projekt/${p.id}/lokale/${room.id}`);
  }

  async function makeReport() {
    const unfinished = p.rooms.filter((r) => {
      const v = summarize(r).verdict;
      return v === "incomplete" || v === "none";
    });
    if (
      unfinished.length > 0 &&
      !confirm(
        `${unfinished.length} ${unfinished.length === 1 ? "lokale er" : "lokaler er"} ikke færdigmålt (${unfinished
          .map((r) => r.name || "uden navn")
          .join(", ")}). Vil du lave rapporten alligevel?`,
      )
    )
      return;
    const { buildReport } = await import("../lib/pdf");
    download(`funktionsafproevning-${slug(p.name)}.pdf`, (await buildReport(p)).output("blob"));
  }

  async function makeSheets() {
    const rooms = p.rooms.filter((r) => summarize(r).grid);
    if (rooms.length === 0) {
      alert("Tilføj mindst ét lokale med rummål først.");
      return;
    }
    const { buildBlankSheets } = await import("../lib/pdf");
    download(`maaleark-${slug(p.name)}.pdf`, (await buildBlankSheets(p, rooms)).output("blob"));
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm text-ink-mute hover:text-ink">
          ← Alle projekter
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{p.name || "Nyt projekt"}</h1>
      </div>

      <section className="card p-5">
        <p className="section-title">Projekt</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Projektnavn">
            <TextInput value={p.name} onChange={(name) => set({ name })} placeholder="F.eks. Brørup Skole" />
          </Field>
          <Field label="Sagsnummer">
            <TextInput value={p.caseNo} onChange={(caseNo) => set({ caseNo })} />
          </Field>
          <Field label="Adresse">
            <TextInput value={p.address} onChange={(address) => set({ address })} />
          </Field>
          <Field label="Kunde/bygherre">
            <TextInput value={p.client} onChange={(client) => set({ client })} />
          </Field>
          <Field label="Kontaktperson hos kunden">
            <TextInput value={p.contact} onChange={(contact) => set({ contact })} />
          </Field>
          <Field label="Ansvarlig for afprøvningen" hint="Står under underskriften i rapporten.">
            <TextInput value={p.inspector} onChange={(inspector) => set({ inspector })} />
          </Field>
          <Field label="Bemærkninger til rapporten" className="sm:col-span-2">
            <textarea className="textarea min-h-[80px]" value={p.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="section-title">Lokaler</p>
          <button className="btn-primary" onClick={addRoom}>
            + Tilføj lokale
          </button>
        </div>
        {p.rooms.length === 0 ? (
          <p className="hint mt-3">Der er ingen lokaler endnu.</p>
        ) : (
          <ul className="mt-4 divide-y divide-surface-line">
            {p.rooms.map((room) => {
              const { grid, stats, verdict } = summarize(room);
              return (
                <li key={room.id}>
                  <Link to={`/projekt/${p.id}/lokale/${room.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 hover:bg-surface-soft sm:px-2">
                    <span className="min-w-[10rem] flex-1">
                      <span className="block font-medium text-ink">{room.name || "Lokale uden navn"}</span>
                      <span className="block text-xs text-ink-mute">
                        {[room.roomType, grid ? `${grid.cols * grid.rows} punkter` : "Mangler rummål"].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="text-sm tabular-nums text-ink-soft">
                      {stats?.mean != null ? `${fmt(stats.mean)} lx` : ""}
                      {stats?.u0 != null ? ` · U0 ${fmt(stats.u0, 2)}` : ""}
                    </span>
                    <VerdictChip verdict={verdict} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card p-5">
        <p className="section-title">Dokumenter</p>
        <p className="hint mt-1">Rapporten får en forside med oversigt og én side pr. lokale. Målearkene er tomme ark til at tage med ud.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary" disabled={p.rooms.length === 0} onClick={makeReport}>
            Hent rapport (PDF)
          </button>
          <button className="btn-outline" disabled={p.rooms.length === 0} onClick={makeSheets}>
            Tomme måleark (PDF)
          </button>
        </div>
      </section>

      <div className="flex justify-end">
        <button
          className="btn-ghost text-danger-700"
          onClick={() => {
            if (confirm(`Slet projektet "${p.name || "uden navn"}" og alle målinger? Det kan ikke fortrydes.`)) {
              deleteProject(p.id);
              navigate("/");
            }
          }}
        >
          Slet projekt
        </button>
      </div>
    </div>
  );
}
