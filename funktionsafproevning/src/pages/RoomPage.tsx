import { Link, useNavigate, useParams } from "react-router-dom";
import type { Project, Room } from "../types";
import { download, saveProject, useProject, useSettings } from "../lib/storage";
import { newId, summarize } from "../lib/room";
import { slug } from "../lib/format";
import { roomProgress } from "../lib/tests";
import { Check, Field, NumberInput, TextInput } from "../components/Fields";
import StatusBadges from "../components/StatusBadges";
import TestsSection from "../components/TestsSection";
import LuxSection from "../components/LuxSection";
import FixturesSection from "../components/FixturesSection";

export default function RoomPage() {
  const { projectId, roomId } = useParams();
  const project = useProject(projectId);
  const settings = useSettings();
  const navigate = useNavigate();

  const room = project?.rooms.find((r) => r.id === roomId);
  if (!project || !room) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Rummet findes ikke.</p>
        <Link to={project ? `/projekt/${project.id}` : "/"} className="btn-outline mt-4">
          Tilbage
        </Link>
      </div>
    );
  }
  const p: Project = project;
  const r: Room = room;
  const index = p.rooms.findIndex((x) => x.id === r.id);
  const prev = p.rooms[index - 1];
  const next = p.rooms[index + 1];
  const progress = roomProgress(r, settings);

  const setRoom = (patch: Partial<Room>) =>
    saveProject({ ...p, rooms: p.rooms.map((x) => (x.id === r.id ? { ...r, ...patch } : x)) });

  function setRoomType(roomType: string) {
    const match = settings.roomTypes.find((t) => t.name.trim().toLowerCase() === roomType.trim().toLowerCase());
    setRoom(match ? { roomType, requiredMean: match.lux, requiredU0: match.u0 } : { roomType });
  }

  function duplicate() {
    const copy: Room = {
      ...structuredClone(r),
      id: newId(),
      name: `${r.name || "Rum"} (kopi)`,
      values: [],
      luxPoints: r.luxPoints.map(() => null),
      tests: {},
      remark: "",
    };
    copy.conditions.dateTime = "";
    const rooms = [...p.rooms];
    rooms.splice(index + 1, 0, copy);
    saveProject({ ...p, rooms });
    navigate(`/projekt/${p.id}/lokale/${copy.id}`);
  }

  function remove() {
    if (!confirm(`Slet "${r.name || "rum uden navn"}" og alle data for rummet?`)) return;
    saveProject({ ...p, rooms: p.rooms.filter((x) => x.id !== r.id) });
    navigate(`/projekt/${p.id}`);
  }

  async function blankSheet() {
    const { buildBlankSheets } = await import("../lib/pdf");
    download(`maaleark-${slug(r.name || "rum")}.pdf`, (await buildBlankSheets(p, [r])).output("blob"));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/projekt/${p.id}`} className="text-sm text-ink-mute hover:text-ink">
            ← {p.name || "Projekt"}
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">
            <span className="mr-2 text-ink-mute">{index + 1}.</span>
            {r.name || "Nyt rum"}
            {r.roomType && <span className="font-normal text-ink-mute"> | {r.roomType}</span>}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <StatusBadges room={r} settings={settings} />
            <span className="text-sm text-ink-soft">
              {progress.done} af {progress.required} kontroller udført
            </span>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn-outline" disabled={!prev} onClick={() => prev && navigate(`/projekt/${p.id}/lokale/${prev.id}`)}>
            ← Forrige
          </button>
          <button className="btn-outline" disabled={!next} onClick={() => next && navigate(`/projekt/${p.id}/lokale/${next.id}`)}>
            Næste →
          </button>
        </div>
      </div>

      <section className="card p-5">
        <p className="section-title">1 · Rum</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Område/rumbeskrivelse">
            <TextInput value={r.name} onChange={(name) => setRoom({ name })} placeholder="F.eks. Kontor 1" />
          </Field>
          <Field label="Tegning">
            <TextInput value={r.drawing} onChange={(drawing) => setRoom({ drawing })} placeholder="Tegningsnr." />
          </Field>
          <Field label="Rumtype" hint="Udfylder luxkravet fra Indstillinger.">
            <TextInput value={r.roomType} onChange={setRoomType} list="room-types" placeholder="F.eks. Kontor" />
            <datalist id="room-types">
              {settings.roomTypes.map((t) => (
                <option key={t.name} value={t.name} />
              ))}
            </datalist>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Luxkrav">
              <NumberInput value={r.requiredMean} onChange={(requiredMean) => setRoom({ requiredMean })} suffix="lx" />
            </Field>
            <Field label="Krav U0">
              <NumberInput value={r.requiredU0} onChange={(requiredU0) => setRoom({ requiredU0 })} />
            </Field>
          </div>
        </div>

        <p className="label mt-5 block">Hvad findes i rummet?</p>
        <p className="hint">Afgør, hvilke kontroller der er relevante.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <select
            className="select"
            value={r.sensorTypeId ?? ""}
            onChange={(e) => setRoom({ sensorTypeId: e.target.value || null })}
          >
            <option value="">Ingen sensor</option>
            {p.sensorTypes.map((s) => (
              <option key={s.id} value={s.id}>
                Sensor: {s.name || "uden navn"}
              </option>
            ))}
          </select>
          <Check checked={r.hasPushButton} onChange={(hasPushButton) => setRoom({ hasPushButton })}>
            Tryk/betjeningspanel
          </Check>
          <Check checked={r.hasDaylight} onChange={(hasDaylight) => setRoom({ hasDaylight })}>
            Dagslysregulering
          </Check>
          <Check checked={r.hasZones} onChange={(hasZones) => setRoom({ hasZones })}>
            Flere zoner
          </Check>
        </div>
        {p.sensorTypes.length === 0 && (
          <p className="hint mt-2">
            Har rummet en sensor? Opret først sensortypen på <Link to={`/projekt/${p.id}`} className="underline">projektsiden</Link>.
          </p>
        )}
        <Field label="Noter" className="mt-4">
          <textarea className="textarea min-h-[60px]" value={r.notes} onChange={(e) => setRoom({ notes: e.target.value })} />
        </Field>
      </section>

      <TestsSection project={p} room={r} settings={settings} setRoom={setRoom} />
      <LuxSection project={p} room={r} setRoom={setRoom} />
      <FixturesSection project={p} room={r} setRoom={setRoom} />

      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button className="btn-outline" onClick={duplicate}>
            Kopiér rum
          </button>
          <button className="btn-outline" disabled={r.luxMethod !== "grid" || !summarize(r).grid} onClick={blankSheet}>
            Tomt luxmåleark (PDF)
          </button>
        </div>
        <button className="btn-ghost text-danger-700" onClick={remove}>
          Slet rum
        </button>
      </div>
    </div>
  );
}
