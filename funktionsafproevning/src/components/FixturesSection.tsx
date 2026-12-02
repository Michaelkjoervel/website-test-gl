import { Link } from "react-router-dom";
import type { InstallInfo, Project, Room } from "../types";
import { fixtureLetter, MOUNTING_OPTIONS } from "../lib/defaults";
import { fmt } from "../lib/format";
import { totalFixtures } from "../lib/room";
import { Check, Field, NumberInput } from "./Fields";

export default function FixturesSection({
  project,
  room,
  setRoom,
}: {
  project: Project;
  room: Room;
  setRoom: (patch: Partial<Room>) => void;
}) {
  const setInstall = (patch: Partial<InstallInfo>) => setRoom({ install: { ...room.install, ...patch } });
  const toggleMount = (k: string) => {
    const set = new Set(room.install.mounting.split(""));
    set.has(k) ? set.delete(k) : set.add(k);
    setInstall({ mounting: MOUNTING_OPTIONS.map((o) => o.key).filter((x) => set.has(x)).join("") });
  };

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="section-title">4 · Ny belysning i rummet</p>
        {totalFixtures(room) > 0 && <span className="text-sm text-ink-soft">{fmt(totalFixtures(room))} armaturer i alt</span>}
      </div>
      {room.plan && project.fixtureTypes.length > 0 && (
        <p className="hint mt-1">Armaturer, der sættes på plantegningen, tælles automatisk med her.</p>
      )}
      {project.fixtureTypes.length === 0 ? (
        <p className="hint mt-2">
          Der er ingen armaturtyper i projektet endnu. Tilføj dem på <Link to={`/projekt/${project.id}`} className="underline">projektsiden</Link>.
        </p>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {project.fixtureTypes.map((f, i) => (
            <Field key={f.id} label={`${fixtureLetter(i)} · ${f.name || "Uden navn"}`}>
              <NumberInput
                value={room.fixtureCounts[f.id] ?? null}
                onChange={(v) => {
                  const counts = { ...room.fixtureCounts };
                  if (v == null || v <= 0) delete counts[f.id];
                  else counts[f.id] = Math.round(v);
                  setRoom({ fixtureCounts: counts });
                }}
                suffix="stk."
              />
            </Field>
          ))}
        </div>
      )}

      <p className="label mt-5 block">Yderligere information</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Check checked={room.install.lb} onChange={(lb) => setInstall({ lb })}>
          LB · Lysberegning findes i materialet
        </Check>
        <Check checked={room.install.oneToOne} onChange={(oneToOne) => setInstall({ oneToOne })}>
          1/1 · En-til-en-udskiftning
        </Check>
        <Check checked={room.install.switchBlanked} onChange={(switchBlanked) => setInstall({ switchBlanked })}>
          Afbr · Afbryder afblændes
        </Check>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <span className="label">Mont · Montage</span>
          <div className="flex flex-wrap gap-1.5">
            {MOUNTING_OPTIONS.map((o) => {
              const active = room.install.mounting.includes(o.key);
              return (
                <button
                  key={o.key}
                  type="button"
                  title={o.label}
                  onClick={() => toggleMount(o.key)}
                  className={`rounded-xl border px-3 py-2 text-sm font-semibold ${active ? "border-brand-500 bg-brand-50 text-ink" : "border-surface-line bg-white text-ink-mute"}`}
                >
                  {o.key} <span className="font-normal">{o.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Oph · Antal ophæng (sæt)">
          <NumberInput value={room.install.suspensions} onChange={(suspensions) => setInstall({ suspensions })} />
        </Field>
        <Field label="Tryk · Antal tryk/paneler">
          <NumberInput value={room.install.pushButtons} onChange={(pushButtons) => setInstall({ pushButtons })} />
        </Field>
      </div>
    </section>
  );
}
