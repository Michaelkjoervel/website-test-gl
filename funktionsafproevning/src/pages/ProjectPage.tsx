import { Link, useNavigate, useParams } from "react-router-dom";
import { useRef, useState } from "react";
import type { FixtureType, Plan, Project, SensorType } from "../types";
import { deletePlanFile, putPlanFile } from "../lib/planStore";
import { removePlan, roomsOnPlan } from "../lib/plan";
import { deleteProject, download, saveProject, useProject, useSettings } from "../lib/storage";
import { newId, newRoom, summarize, totalFixtures } from "../lib/room";
import { fmt, slug } from "../lib/format";
import { fixtureLetter, MAX_FIXTURE_TYPES, METHOD_TEXT } from "../lib/defaults";
import { projectProgress, sampleGroups, sampleShortfalls, suggestSample } from "../lib/tests";
import { Field, NumberInput, TextInput } from "../components/Fields";
import StatusBadges from "../components/StatusBadges";

export default function ProjectPage() {
  const { projectId } = useParams();
  const project = useProject(projectId);
  const settings = useSettings();
  const navigate = useNavigate();
  const planInput = useRef<HTMLInputElement>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);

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
  const progress = projectProgress(p, settings);
  const shortfalls = sampleShortfalls(p, settings);
  const sampleTests = settings.tests.filter((t) => t.method === "sample");

  function addRoom() {
    const room = newRoom(p);
    saveProject({ ...p, rooms: [...p.rooms, room] });
    navigate(`/projekt/${p.id}/lokale/${room.id}`);
  }

  function moveRoom(i: number, dir: -1 | 1) {
    const rooms = [...p.rooms];
    const j = i + dir;
    if (j < 0 || j >= rooms.length) return;
    [rooms[i], rooms[j]] = [rooms[j], rooms[i]];
    set({ rooms });
  }

  const setSensor = (i: number, patch: Partial<SensorType>) =>
    set({ sensorTypes: p.sensorTypes.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setFixture = (i: number, patch: Partial<FixtureType>) =>
    set({ fixtureTypes: p.fixtureTypes.map((f, j) => (j === i ? { ...f, ...patch } : f)) });

  function removeSensor(id: string) {
    const used = p.rooms.filter((r) => r.sensorTypeId === id).length;
    if (used && !confirm(`Sensortypen bruges i ${used} rum. Vil du fjerne den alligevel?`)) return;
    set({
      sensorTypes: p.sensorTypes.filter((s) => s.id !== id),
      rooms: p.rooms.map((r) => (r.sensorTypeId === id ? { ...r, sensorTypeId: null } : r)),
    });
  }

  function removeFixture(id: string) {
    const used = p.rooms.filter((r) => r.fixtureCounts[id]).length;
    if (used && !confirm(`Armaturtypen er talt med i ${used} rum. Vil du fjerne den alligevel?`)) return;
    set({ fixtureTypes: p.fixtureTypes.filter((f) => f.id !== id) });
  }

  async function addPlan(file: File) {
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      alert("Vælg en PDF-fil. DWG-tegninger kan eksporteres til PDF fra AutoCAD.");
      return;
    }
    setLoadingPlan(true);
    try {
      const { readPdfInfo } = await import("../lib/pdfRender");
      const info = await readPdfInfo(file);
      const id = newId();
      await putPlanFile(id, file);
      const plan: Plan = {
        id,
        name: file.name.replace(/\.pdf$/i, ""),
        fileName: file.name,
        pageIndex: 0,
        pageCount: info.pageCount,
        width: info.pages[0].width,
        height: info.pages[0].height,
        scale: null,
        markers: [],
      };
      saveProject({ ...p, plans: [...p.plans, plan] });
      navigate(`/projekt/${p.id}/tegning/${id}`);
    } catch {
      alert("PDF-filen kunne ikke læses.");
    } finally {
      setLoadingPlan(false);
    }
  }

  function deletePlan(plan: Plan) {
    const n = roomsOnPlan(p, plan.id).length;
    const msg = n
      ? `Slet tegningen "${plan.name}"? ${n} rum mister deres placering, men beholder målingerne.`
      : `Slet tegningen "${plan.name}"?`;
    if (!confirm(msg)) return;
    saveProject(removePlan(p, plan.id));
    deletePlanFile(plan.id).catch(() => {});
  }

  async function makeReport() {
    const missing = progress.required - progress.done;
    const warnings = [
      missing > 0 ? `${missing} krævede kontroller mangler eller har fejl.` : "",
      shortfalls.length > 0 ? "Der er udvalgt for få rum til en eller flere stikprøver." : "",
    ].filter(Boolean);
    if (warnings.length && !confirm(`${warnings.join(" ")} Vil du lave rapporten alligevel?`)) return;
    const { buildReport } = await import("../lib/pdf");
    download(`funktionsafproevning-${slug(p.name)}.pdf`, (await buildReport(p, settings)).output("blob"));
  }

  async function makeBlankForm() {
    const { buildBlankForm } = await import("../lib/pdf");
    download(`fa-skema-${slug(p.name)}.pdf`, (await buildBlankForm(p, settings)).output("blob"));
  }

  async function makeSheets() {
    const rooms = p.rooms.filter((r) => r.luxMethod === "grid" && summarize(r).grid);
    if (rooms.length === 0) {
      alert("Ingen rum er sat op til fuldt målenet med rummål.");
      return;
    }
    const { buildBlankSheets } = await import("../lib/pdf");
    download(`maaleark-${slug(p.name)}.pdf`, (await buildBlankSheets(p, rooms)).output("blob"));
  }

  const totalCount = p.rooms.reduce((a, r) => a + totalFixtures(r), 0);
  const totalWatt = p.rooms.reduce(
    (a, r) => a + p.fixtureTypes.reduce((b, f) => b + (r.fixtureCounts[f.id] || 0) * (f.wattage || 0), 0),
    0,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/" className="text-sm text-ink-mute hover:text-ink">
            ← Alle projekter
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{p.name || "Nyt projekt"}</h1>
        </div>
        {progress.required > 0 && (
          <div className="text-right text-sm">
            <p className="font-semibold text-ink">
              {progress.done} af {progress.required} kontroller udført
            </p>
            {progress.failed > 0 && <p className="text-danger-700">{progress.failed} med fejl</p>}
          </div>
        )}
      </div>

      <section className="card p-5">
        <p className="section-title">Projekt</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Projekt">
            <TextInput value={p.name} onChange={(name) => set({ name })} placeholder="F.eks. Brørup Skole" />
          </Field>
          <Field label="Kunde">
            <TextInput value={p.client} onChange={(client) => set({ client })} />
          </Field>
          <Field label="Adresse">
            <TextInput value={p.address} onChange={(address) => set({ address })} />
          </Field>
          <Field label="Kontakt">
            <TextInput value={p.contact} onChange={(contact) => set({ contact })} />
          </Field>
          <Field label="Sagsnummer">
            <TextInput value={p.caseNo} onChange={(caseNo) => set({ caseNo })} />
          </Field>
          <Field label="Ansvarlig for afprøvningen" hint="Står under underskriften i rapporten.">
            <TextInput value={p.inspector} onChange={(inspector) => set({ inspector })} />
          </Field>
          <Field label="Dato for afprøvningen">
            <input className="input" type="date" value={p.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label="Revideret" hint="Udfyldes, hvis rapporten er rettet efter første udgave.">
            <TextInput value={p.revised} onChange={(revised) => set({ revised })} placeholder="F.eks. Rev. B – rettet efter gennemgang" />
          </Field>
          <Field label="Note" className="sm:col-span-2">
            <textarea className="textarea min-h-[70px]" value={p.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="section-title">Rum</p>
            <p className="hint mt-0.5">A–F viser kontrollerne. Grøn = OK, gul = udbedret, rød = fejl, stiplet = mangler.</p>
          </div>
          <button className="btn-primary" onClick={addRoom}>
            + Tilføj rum
          </button>
        </div>
        {p.rooms.length === 0 ? (
          <p className="hint mt-3">Der er ingen rum endnu.</p>
        ) : (
          <ul className="mt-4 divide-y divide-surface-line">
            {p.rooms.map((room, i) => {
              const { stats } = summarize(room);
              return (
                <li key={room.id} className="flex items-center gap-2">
                  <div className="flex flex-col">
                    <button className="px-1 text-xs text-ink-mute hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => moveRoom(i, -1)} title="Flyt op">
                      ▲
                    </button>
                    <button className="px-1 text-xs text-ink-mute hover:text-ink disabled:opacity-30" disabled={i === p.rooms.length - 1} onClick={() => moveRoom(i, 1)} title="Flyt ned">
                      ▼
                    </button>
                  </div>
                  <Link to={`/projekt/${p.id}/lokale/${room.id}`} className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-2 py-3 hover:bg-surface-soft sm:px-2">
                    <span className="w-6 text-sm font-semibold text-ink-mute">{i + 1}</span>
                    <span className="min-w-[9rem] flex-1">
                      <span className="block font-medium text-ink">{room.name || "Rum uden navn"}</span>
                      <span className="block text-xs text-ink-mute">
                        {[room.roomType, room.requiredMean != null ? `${fmt(room.requiredMean)} lx` : null, room.drawing && `Tegning ${room.drawing}`]
                          .filter(Boolean)
                          .join(" · ") || "–"}
                      </span>
                    </span>
                    <span className="w-20 text-right text-sm tabular-nums text-ink-soft">{stats?.mean != null ? `${fmt(stats.mean)} lx` : ""}</span>
                    <StatusBadges room={room} settings={settings} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="section-title">Plantegninger</p>
            <p className="hint mt-0.5">Upload kundens tegning som PDF. Tegn rummene op, så lægges målepunkterne ind automatisk.</p>
          </div>
          <button className="btn-primary" disabled={loadingPlan} onClick={() => planInput.current?.click()}>
            {loadingPlan ? "Indlæser …" : "+ Tilføj plantegning (PDF)"}
          </button>
          <input
            ref={planInput}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) addPlan(f);
              e.target.value = "";
            }}
          />
        </div>
        {p.plans.length > 0 && (
          <ul className="mt-4 divide-y divide-surface-line">
            {p.plans.map((plan) => (
              <li key={plan.id} className="flex flex-wrap items-center gap-3 py-3">
                <Link to={`/projekt/${p.id}/tegning/${plan.id}`} className="min-w-[12rem] flex-1 hover:underline">
                  <span className="block font-medium text-ink">{plan.name || "Plantegning"}</span>
                  <span className="block text-xs text-ink-mute">
                    {roomsOnPlan(p, plan.id).length} rum · {plan.markers.length} markeringer ·{" "}
                    {plan.scale ? "målestok sat" : <span className="text-warn-700">målestok mangler</span>}
                  </span>
                </Link>
                <Link to={`/projekt/${p.id}/tegning/${plan.id}`} className="btn-outline">
                  Åbn
                </Link>
                <button className="btn-ghost text-danger-700" onClick={() => deletePlan(plan)}>
                  Slet
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sampleTests.length > 0 && (
        <section className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="section-title">Stikprøver</p>
              <p className="hint mt-0.5">
                Mindst {fmt(settings.samplePercent)} % af de relevante rum. For sensor og dagslysregulering regnes det pr. sensortype.
              </p>
            </div>
            <button className="btn-outline" disabled={shortfalls.length === 0} onClick={() => saveProject(suggestSample(p, settings))}>
              Foreslå stikprøve
            </button>
          </div>
          <div className="mt-4 space-y-2">
            {sampleTests.map((t) => {
              const groups = sampleGroups(p, t.key, settings);
              return (
                <div key={t.key} className="rounded-xl bg-surface-soft p-3 text-sm">
                  <p className="font-medium text-ink">
                    {t.key} · {t.name}
                  </p>
                  {groups.length === 0 ? (
                    <p className="hint">Ingen rum er markeret som relevante for denne kontrol.</p>
                  ) : (
                    groups.map((g) => (
                      <p key={g.label} className={g.selected >= g.min ? "text-ok-700" : "text-warn-700"}>
                        {g.label}: {g.selected} af {g.rooms.length} rum udvalgt (mindst {g.min}){g.selected >= g.min ? " ✓" : ""}
                      </p>
                    ))
                  )}
                </div>
              );
            })}
          </div>
          <p className="hint mt-3">Man kan også vælge rum til stikprøven selv inde i hvert rum.</p>
        </section>
      )}

      <section className="card p-5">
        <p className="section-title">Sensortyper</p>
        <p className="hint mt-1">Bruges til at regne stikprøven pr. sensortype. Angiv f.eks. fabrikat og model.</p>
        <div className="mt-4 space-y-2">
          {p.sensorTypes.map((s, i) => (
            <div key={s.id} className="flex gap-2">
              <TextInput value={s.name} onChange={(name) => setSensor(i, { name })} placeholder="F.eks. PIR-loftsensor, 360°" />
              <button className="btn-ghost text-danger-700" title="Fjern" onClick={() => removeSensor(s.id)}>
                ✕
              </button>
            </div>
          ))}
          <button className="btn-outline" onClick={() => set({ sensorTypes: [...p.sensorTypes, { id: newId(), name: "" }] })}>
            + Tilføj sensortype
          </button>
        </div>
      </section>

      <section className="card p-5">
        <p className="section-title">Ny belysning · armaturtyper</p>
        <p className="hint mt-1">Op til {MAX_FIXTURE_TYPES} typer (A–L). Antal pr. rum tastes inde i hvert rum.</p>
        <div className="mt-4 space-y-2">
          {p.fixtureTypes.map((f, i) => (
            <div key={f.id} className="flex flex-wrap items-center gap-2">
              <span className="flex h-10 w-8 items-center justify-center rounded-lg bg-brand-50 font-bold text-brand-800">{fixtureLetter(i)}</span>
              <div className="min-w-[10rem] flex-1">
                <TextInput value={f.name} onChange={(name) => setFixture(i, { name })} placeholder="Typenavn" />
              </div>
              <div className="w-28">
                <NumberInput value={f.wattage} onChange={(wattage) => setFixture(i, { wattage })} suffix="W" placeholder="Wattage" />
              </div>
              <div className="w-40">
                <TextInput value={f.control} onChange={(control) => setFixture(i, { control })} placeholder="Styring, f.eks. DALI" />
              </div>
              <button className="btn-ghost px-2 text-danger-700" title="Fjern" onClick={() => removeFixture(f.id)}>
                ✕
              </button>
            </div>
          ))}
          <button
            className="btn-outline"
            disabled={p.fixtureTypes.length >= MAX_FIXTURE_TYPES}
            onClick={() => set({ fixtureTypes: [...p.fixtureTypes, { id: newId(), name: "", wattage: null, control: "" }] })}
          >
            + Tilføj armaturtype
          </button>
          {totalCount > 0 && (
            <p className="pt-2 text-sm text-ink-soft">
              I alt {fmt(totalCount)} nye armaturer{totalWatt > 0 ? ` · ${fmt(totalWatt)} W` : ""}
            </p>
          )}
        </div>
      </section>

      <section className="card p-5">
        <p className="section-title">Dokumenter</p>
        <p className="hint mt-1">
          Rapporten har en oversigt som jeres FA-skema, samlet vurdering, fejl og udbedringer, ny belysning og en side pr. fuld luxmåling.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary" disabled={p.rooms.length === 0} onClick={makeReport}>
            Hent rapport (PDF)
          </button>
          <button className="btn-outline" onClick={makeBlankForm}>
            Tomt FA-skema (PDF)
          </button>
          <button className="btn-outline" disabled={p.rooms.length === 0} onClick={makeSheets}>
            Tomme luxmåleark (PDF)
          </button>
        </div>
        <p className="hint mt-3">
          Metoder: {settings.tests.map((t) => `${t.key} ${METHOD_TEXT[t.method].toLowerCase()}`).join(" · ")}. Rettes under Indstillinger.
        </p>
      </section>

      <div className="flex justify-end">
        <button
          className="btn-ghost text-danger-700"
          onClick={() => {
            if (confirm(`Slet projektet "${p.name || "uden navn"}" og alle data? Det kan ikke fortrydes.`)) {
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
