import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { MeasurementConditions, Project, Room } from "../types";
import { download, saveProject, useProject } from "../lib/storage";
import { newId, summarize } from "../lib/room";
import { judgeMean, judgeU0, pointLabel, resizeValues, rowLabel, type Rounding } from "../lib/grid";
import { fmt, parseNum, slug, toInput } from "../lib/format";
import { VERDICT_CLASS, VERDICT_TEXT } from "../lib/verdict";
import { Field, NumberInput, TextInput } from "../components/Fields";
import RoomPlan from "../components/RoomPlan";
import VerdictChip from "../components/VerdictChip";

const ROOM_TYPES = [
  "Klasserum", "Faglokale", "Skolekøkken", "Kontor", "Mødelokale", "Gang", "Trappe",
  "Idrætshal", "Kantine", "Toilet", "Lager", "Værksted", "Produktion",
];

export default function RoomPage() {
  const { projectId, roomId } = useParams();
  const project = useProject(projectId);
  const navigate = useNavigate();
  const cellRefs = useRef(new Map<string, HTMLInputElement>());

  const room = project?.rooms.find((r) => r.id === roomId);
  if (!project || !room) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Lokalet findes ikke.</p>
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

  const setRoom = (patch: Partial<Room>) =>
    saveProject({ ...p, rooms: p.rooms.map((x) => (x.id === r.id ? { ...r, ...patch } : x)) });
  const setCond = (patch: Partial<MeasurementConditions>) => setRoom({ conditions: { ...r.conditions, ...patch } });

  const { grid, stats, verdict } = summarize(r);
  const values = grid ? resizeValues(r.values, grid.rows, grid.cols) : [];
  const hasData = r.values.some((row) => row.some((v) => v != null));
  const sizeChanged =
    grid && hasData && (r.values.length !== grid.rows || (r.values[0]?.length ?? 0) !== grid.cols);

  function setValue(row: number, col: number, v: number | null) {
    if (!grid) return;
    const nv = resizeValues(r.values, grid.rows, grid.cols);
    nv[row][col] = v;
    setRoom({ values: nv });
  }

  function focusCell(row: number, col: number) {
    const el = cellRefs.current.get(`${row}-${col}`);
    el?.focus();
    el?.select();
  }

  function focusNext(row: number, col: number) {
    if (!grid) return;
    let c = col + 1;
    let rr = row;
    if (c >= grid.cols) {
      c = 0;
      rr++;
    }
    if (rr < grid.rows) focusCell(rr, c);
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  function duplicate() {
    const copy: Room = { ...structuredClone(r), id: newId(), name: `${r.name || "Lokale"} (kopi)`, values: [], remark: "" };
    copy.conditions.dateTime = "";
    const rooms = [...p.rooms];
    rooms.splice(index + 1, 0, copy);
    saveProject({ ...p, rooms });
    navigate(`/projekt/${p.id}/lokale/${copy.id}`);
  }

  function remove() {
    if (!confirm(`Slet "${r.name || "lokale uden navn"}" og alle dets målinger?`)) return;
    saveProject({ ...p, rooms: p.rooms.filter((x) => x.id !== r.id) });
    navigate(`/projekt/${p.id}`);
  }

  async function blankSheet() {
    const { buildBlankSheets } = await import("../lib/pdf");
    download(`maaleark-${slug(r.name || "lokale")}.pdf`, (await buildBlankSheets(p, [r])).output("blob"));
  }

  const meanV = judgeMean(stats?.mean ?? null, r.requiredMean);
  const u0V = judgeU0(stats?.u0 ?? null, r.requiredU0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/projekt/${p.id}`} className="text-sm text-ink-mute hover:text-ink">
            ← {p.name || "Projekt"}
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">
            {r.name || "Nyt lokale"}
            {r.roomType && <span className="font-normal text-ink-mute"> | {r.roomType}</span>}
          </h1>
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

      {/* 1. Lokale og krav */}
      <section className="card p-5">
        <p className="section-title">1 · Lokale og krav</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Lokale">
            <TextInput value={r.name} onChange={(name) => setRoom({ name })} placeholder="F.eks. Lokale 27" />
          </Field>
          <Field label="Rumtype">
            <TextInput value={r.roomType} onChange={(roomType) => setRoom({ roomType })} list="room-types" placeholder="F.eks. Klasserum" />
            <datalist id="room-types">
              {ROOM_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </Field>
          <Field label="Krav: middelværdi">
            <NumberInput value={r.requiredMean} onChange={(requiredMean) => setRoom({ requiredMean })} suffix="lx" list="lux-levels" />
            <datalist id="lux-levels">
              {[100, 150, 200, 300, 500, 750, 1000].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </Field>
          <Field label="Krav: U0 (jævnhed)" hint="F.eks. 0,60. Tomt = vurderes ikke.">
            <NumberInput value={r.requiredU0} onChange={(requiredU0) => setRoom({ requiredU0 })} />
          </Field>
          <Field label="Rummets bredde (X)" hint="Venstre → højre væg">
            <NumberInput value={r.roomWidth} onChange={(roomWidth) => setRoom({ roomWidth })} suffix="m" />
          </Field>
          <Field label="Rummets dybde (Y)" hint="Øverste → nederste væg">
            <NumberInput value={r.roomDepth} onChange={(roomDepth) => setRoom({ roomDepth })} suffix="m" />
          </Field>
          <Field label="Randzone" hint="Standard 0,5 m">
            <NumberInput value={r.border} onChange={(border) => setRoom({ border: border ?? 0 })} suffix="m" />
          </Field>
          <Field label="Antal punkter afrundes">
            <select className="select" value={r.rounding} onChange={(e) => setRoom({ rounding: e.target.value as Rounding })}>
              <option value="nearest">Til nærmeste hele tal</option>
              <option value="up">Altid op (afstand højst p)</option>
            </select>
          </Field>
        </div>

        {grid ? (
          <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_1.2fr]">
            <dl className="grid grid-cols-2 content-start gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-mute">Aktivitetsområde</dt>
              <dd className="font-medium">{fmt(grid.areaWidth, 2)} × {fmt(grid.areaDepth, 2)} m</dd>
              <dt className="text-ink-mute">Største cellestørrelse p</dt>
              <dd className="font-medium">{fmt(grid.p, 3)} m</dd>
              <dt className="text-ink-mute">Målenet</dt>
              <dd className="font-medium">
                {grid.cols} kolonner × {grid.rows} rækker = {grid.cols * grid.rows} punkter
              </dd>
              <dt className="text-ink-mute">Punktafstand</dt>
              <dd className="font-medium">
                X: {fmt(grid.spacingX * 100, 1)} cm · Y: {fmt(grid.spacingY * 100, 1)} cm
              </dd>
              <dt className="text-ink-mute">Første punkt A1</dt>
              <dd className="font-medium">
                {fmt(grid.firstX * 100, 1)} cm fra venstre væg, {fmt(grid.firstY * 100, 1)} cm fra øverste væg
              </dd>
              {(grid.spacingX > grid.p + 1e-9 || grid.spacingY > grid.p + 1e-9) && (
                <dd className="col-span-2 rounded-xl bg-warn-50 p-3 text-xs text-warn-700">
                  Punktafstanden er lidt større end p, fordi antallet af punkter er rundet til nærmeste hele tal. Vælg
                  "Altid op", hvis afstanden aldrig må være større end p.
                </dd>
              )}
            </dl>
            <div className="rounded-xl border border-surface-line bg-surface-soft p-3">
              <RoomPlan
                width={r.roomWidth!}
                depth={r.roomDepth!}
                border={r.border}
                grid={grid}
                values={values}
                onPointClick={focusCell}
              />
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-surface-soft p-3 text-sm text-ink-soft">
            Udfyld rummets bredde og dybde, så beregnes målenettet automatisk. Rummet skal være større end randzonen.
          </p>
        )}
      </section>

      {/* 2. Måleforhold */}
      <section className="card p-5">
        <p className="section-title">2 · Måleforhold</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Dato og tid">
            <div className="flex gap-2">
              <input className="input" type="datetime-local" value={r.conditions.dateTime} onChange={(e) => setCond({ dateTime: e.target.value })} />
              <button
                type="button"
                className="btn-outline shrink-0 px-3"
                onClick={() => {
                  const d = new Date();
                  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                  setCond({ dateTime: d.toISOString().slice(0, 16) });
                }}
              >
                Nu
              </button>
            </div>
          </Field>
          <Field label="Målt af">
            <TextInput value={r.conditions.measuredBy} onChange={(measuredBy) => setCond({ measuredBy })} />
          </Field>
          <Field label="Luxmeter/ID">
            <TextInput value={r.conditions.meterId} onChange={(meterId) => setCond({ meterId })} />
          </Field>
          <Field label="Målehøjde">
            <NumberInput value={r.conditions.height} onChange={(height) => setCond({ height })} suffix="m" />
          </Field>
          <Field label="Dagslys">
            <TextInput value={r.conditions.daylight} onChange={(daylight) => setCond({ daylight })} list="daylight" placeholder="F.eks. mørkt udenfor" />
            <datalist id="daylight">
              <option value="Mørkt udenfor" />
              <option value="Gardiner/persienner trukket for" />
              <option value="Overskyet" />
              <option value="Sol" />
            </datalist>
          </Field>
          <Field label="Lysstyring/indstilling">
            <TextInput value={r.conditions.control} onChange={(control) => setCond({ control })} placeholder="F.eks. 100 %, dagslysstyring slået fra" />
          </Field>
          <label className="flex items-center gap-3 sm:col-span-2 lg:col-span-3">
            <input type="checkbox" className="h-5 w-5 accent-brand-500" checked={r.conditions.burnIn} onChange={(e) => setCond({ burnIn: e.target.checked })} />
            <span className="text-sm text-ink-soft">Lyskilderne har brændt i mindst 100 timer før målingen</span>
          </label>
        </div>
      </section>

      {/* 3. Målinger */}
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="section-title">3 · Målinger (lux)</p>
            <p className="hint mt-0.5">Tryk Enter for at gå videre til næste punkt. Mål i midten af hver celle.</p>
          </div>
          {grid && <span className="text-sm text-ink-soft">{stats?.count ?? 0} af {grid.cols * grid.rows} punkter målt</span>}
        </div>
        {sizeChanged && (
          <p className="mt-3 rounded-xl bg-warn-50 p-3 text-sm text-warn-700">
            Målenettet har ændret størrelse, efter der er indtastet målinger. Tjek, at værdierne stadig står i de rigtige punkter.
          </p>
        )}
        {grid ? (
          <div className="mt-4 overflow-x-auto">
            <table className="border-separate border-spacing-1">
              <thead>
                <tr>
                  <th />
                  {Array.from({ length: grid.cols }, (_, c) => (
                    <th key={c} className="text-xs font-semibold text-ink-mute">
                      {c + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {values.map((row, ri) => (
                  <tr key={ri}>
                    <th className="pr-1 text-xs font-semibold text-ink-mute">{rowLabel(ri)}</th>
                    {row.map((v, ci) => (
                      <td key={ci}>
                        <LuxCell
                          label={pointLabel(ri, ci)}
                          value={v}
                          isMin={stats?.count === stats?.total && v != null && v === stats?.min}
                          isMax={stats?.count === stats?.total && v != null && v === stats?.max}
                          inputRef={(el) => {
                            if (el) cellRefs.current.set(`${ri}-${ci}`, el);
                            else cellRefs.current.delete(`${ri}-${ci}`);
                          }}
                          onChange={(nv) => setValue(ri, ci, nv)}
                          onEnter={() => focusNext(ri, ci)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="hint mt-3">Målenettet vises, når rummålene er udfyldt.</p>
        )}
      </section>

      {/* 4. Resultat */}
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="section-title">4 · Resultat</p>
          <VerdictChip verdict={verdict} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Middel" value={`${fmt(stats?.mean)} lx`} tone={meanV} sub={r.requiredMean != null ? `Krav ${fmt(r.requiredMean)} lx` : "Intet krav"} />
          <Stat label="Min." value={`${fmt(stats?.min)} lx`} />
          <Stat label="Maks." value={`${fmt(stats?.max)} lx`} />
          <Stat label="U0 = min./middel" value={fmt(stats?.u0, 2)} tone={u0V} sub={r.requiredU0 != null ? `Krav ${fmt(r.requiredU0, 2)}` : "Intet krav"} />
        </div>
        <p className={`mt-4 rounded-xl p-3 text-sm font-medium ${VERDICT_CLASS[verdict]}`}>{VERDICT_TEXT[verdict]}</p>
        <Field label="Bemærkning" className="mt-4">
          <textarea className="textarea min-h-[70px]" value={r.remark} onChange={(e) => setRoom({ remark: e.target.value })} />
        </Field>
      </section>

      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button className="btn-outline" onClick={duplicate}>
            Kopiér lokale
          </button>
          <button className="btn-outline" disabled={!grid} onClick={blankSheet}>
            Tomt måleark (PDF)
          </button>
        </div>
        <button className="btn-ghost text-danger-700" onClick={remove}>
          Slet lokale
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  const color = tone === "pass" ? "text-ok-700" : tone === "tolerance" ? "text-warn-700" : tone === "fail" ? "text-danger-700" : "text-ink";
  return (
    <div className="rounded-xl bg-surface-soft p-3">
      <p className="text-xs uppercase tracking-wider text-ink-mute">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${color}`}>{value}</p>
      {sub && <p className="text-xs text-ink-mute">{sub}</p>}
    </div>
  );
}

function LuxCell({
  label,
  value,
  isMin,
  isMax,
  inputRef,
  onChange,
  onEnter,
}: {
  label: string;
  value: number | null;
  isMin: boolean;
  isMax: boolean;
  inputRef: (el: HTMLInputElement | null) => void;
  onChange: (v: number | null) => void;
  onEnter: () => void;
}) {
  const [text, setText] = useState(toInput(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(toInput(value));
  }, [value]);
  return (
    <input
      ref={inputRef}
      aria-label={`Punkt ${label}`}
      title={label}
      placeholder={label}
      inputMode="decimal"
      enterKeyHint="next"
      className={`lux-cell placeholder:text-xs placeholder:font-normal placeholder:text-ink-mute/60 ${isMin ? "is-min" : ""} ${isMax ? "is-max" : ""}`}
      value={text}
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(toInput(value));
      }}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseNum(e.target.value));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter();
        }
      }}
    />
  );
}
