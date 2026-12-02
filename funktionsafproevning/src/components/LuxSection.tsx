import { useEffect, useRef, useState } from "react";
import type { MeasurementConditions, Project, Room } from "../types";
import { Link } from "react-router-dom";
import PlanRoomView from "./PlanRoomView";
import { judgeMean, judgeU0, pointLabel, resizeValues, rowLabel, type Rounding } from "../lib/grid";
import { fmt, parseNum, toInput } from "../lib/format";
import { summarize } from "../lib/room";
import { VERDICT_CLASS, VERDICT_TEXT } from "../lib/verdict";
import { Field, NumberInput, Segmented, TextInput } from "./Fields";
import RoomPlan from "./RoomPlan";
import VerdictChip from "./VerdictChip";

const MAX_POINTS = 12;

export default function LuxSection({ project, room: r, setRoom }: { project: Project; room: Room; setRoom: (patch: Partial<Room>) => void }) {
  const cellRefs = useRef(new Map<string, HTMLInputElement>());
  const setCond = (patch: Partial<MeasurementConditions>) => setRoom({ conditions: { ...r.conditions, ...patch } });
  const { grid, stats, verdict, method, layout } = summarize(r);
  const plan = r.plan ? project.plans.find((x) => x.id === r.plan!.planId) : undefined;
  const onPlan = !!(r.plan && plan);

  const values = grid ? resizeValues(r.values, grid.rows, grid.cols) : [];
  const hasData = r.values.some((row) => row.some((v) => v != null));
  const sizeChanged = grid && hasData && (r.values.length !== grid.rows || (r.values[0]?.length ?? 0) !== grid.cols);

  function setValue(row: number, col: number, v: number | null) {
    if (!grid) return;
    const nv = resizeValues(r.values, grid.rows, grid.cols);
    nv[row][col] = v;
    setRoom({ values: nv });
  }

  function focusCell(key: string) {
    const el = cellRefs.current.get(key);
    el?.focus();
    el?.select();
  }

  function focusNextGrid(row: number, col: number) {
    if (!grid) return;
    let c = col + 1;
    let rr = row;
    if (c >= grid.cols) {
      c = 0;
      rr++;
    }
    if (rr >= grid.rows) return (document.activeElement as HTMLElement | null)?.blur();
    if (layout && !layout.mask[rr][c]) return focusNextGrid(rr, c);
    focusCell(`${rr}-${c}`);
  }

  const setPoint = (i: number, v: number | null) => setRoom({ luxPoints: r.luxPoints.map((x, j) => (j === i ? v : x)) });
  const registerRef = (key: string) => (el: HTMLInputElement | null) => {
    if (el) cellRefs.current.set(key, el);
    else cellRefs.current.delete(key);
  };

  const meanV = judgeMean(stats?.mean ?? null, r.requiredMean);
  const u0V = judgeU0(stats?.u0 ?? null, r.requiredU0);
  const complete = stats != null && stats.count === stats.total;

  return (
    <section className="card p-5">
      <p className="section-title">3 · Luxmåling</p>
      <div className="mt-3">
        <Segmented<Room["luxMethod"]>
          value={r.luxMethod}
          onChange={(v) => v && setRoom({ luxMethod: v })}
          options={[
            { value: "points", label: "Stikprøvepunkter (vejledende)" },
            { value: "grid", label: "Fuldt målenet (DS/EN 12464-1)" },
          ]}
        />
      </div>

      {method === "points" ? (
        <div className="mt-4 space-y-3">
          <p className="rounded-xl bg-surface-soft p-3 text-xs text-ink-soft">
            Få målepunkter giver et fingerpeg, men dokumenterer ikke middelbelysningsstyrken efter DS/EN 12464-1. Brug fuldt målenet, hvor
            kravet skal dokumenteres over for bygherre eller rådgiver.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            {r.luxPoints.map((v, i) => (
              <label key={i} className="w-24 space-y-1">
                <span className="label">Punkt {i + 1}</span>
                <LuxCell
                  label={`${i + 1}`}
                  value={v}
                  isMin={false}
                  isMax={false}
                  inputRef={registerRef(`p${i}`)}
                  onChange={(nv) => setPoint(i, nv)}
                  onEnter={() => (i + 1 < r.luxPoints.length ? focusCell(`p${i + 1}`) : (document.activeElement as HTMLElement | null)?.blur())}
                />
              </label>
            ))}
            <button className="btn-outline" disabled={r.luxPoints.length >= MAX_POINTS} onClick={() => setRoom({ luxPoints: [...r.luxPoints, null] })}>
              + Punkt
            </button>
            <button className="btn-ghost" disabled={r.luxPoints.length <= 1} onClick={() => setRoom({ luxPoints: r.luxPoints.slice(0, -1) })}>
              − Punkt
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {onPlan ? (
            <p className="rounded-xl bg-brand-50 p-3 text-sm text-ink-soft">
              Rummet er tegnet på plantegningen <span className="font-semibold">{plan!.name}</span>. Målenettet beregnes ud fra
              tegningen.{" "}
              <Link to={`/projekt/${project.id}/tegning/${plan!.id}`} className="font-semibold underline">
                Vis på tegningen
              </Link>
            </p>
          ) : (
            project.plans.length > 0 && (
              <p className="hint">Tip: Tegn rummet op på en plantegning, så lægges målepunkterne automatisk ind.</p>
            )
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {!onPlan && (
              <>
                <Field label="Rummets bredde (X)" hint="Venstre → højre væg">
                  <NumberInput value={r.roomWidth} onChange={(roomWidth) => setRoom({ roomWidth })} suffix="m" />
                </Field>
                <Field label="Rummets dybde (Y)" hint="Øverste → nederste væg">
                  <NumberInput value={r.roomDepth} onChange={(roomDepth) => setRoom({ roomDepth })} suffix="m" />
                </Field>
              </>
            )}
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
            <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
              <dl className="grid grid-cols-2 content-start gap-x-4 gap-y-2 text-sm">
                {layout && (
                  <>
                    <dt className="text-ink-mute">Rummål (omskrevet)</dt>
                    <dd className="font-medium">
                      {fmt(layout.width, 2)} × {fmt(layout.depth, 2)} m{layout.isRect ? "" : " · fri form"}
                    </dd>
                  </>
                )}
                <dt className="text-ink-mute">Aktivitetsområde</dt>
                <dd className="font-medium">
                  {fmt(grid.areaWidth, 2)} × {fmt(grid.areaDepth, 2)} m
                </dd>
                <dt className="text-ink-mute">Største cellestørrelse p</dt>
                <dd className="font-medium">{fmt(grid.p, 3)} m</dd>
                <dt className="text-ink-mute">Målenet</dt>
                <dd className="font-medium">
                  {grid.cols} kolonner × {grid.rows} rækker = {grid.cols * grid.rows} punkter
                  {layout && layout.active < grid.cols * grid.rows ? ` (${layout.active} i rummet)` : ""}
                </dd>
                <dt className="text-ink-mute">Punktafstand</dt>
                <dd className="font-medium">
                  X: {fmt(grid.spacingX * 100, 1)} cm · Y: {fmt(grid.spacingY * 100, 1)} cm
                </dd>
                {!layout && (
                  <>
                    <dt className="text-ink-mute">Første punkt A1</dt>
                    <dd className="font-medium">
                      {fmt(grid.firstX * 100, 1)} cm fra venstre væg, {fmt(grid.firstY * 100, 1)} cm fra øverste væg
                    </dd>
                  </>
                )}
                {layout && !layout.isRect && (
                  <dd className="col-span-2 rounded-xl bg-surface-soft p-3 text-xs text-ink-soft">
                    Fri form: Nettet er beregnet ud fra den omskrevne firkant, og punkter uden for rummet eller i randzonen er udeladt.
                    Store L-formede rum bør deles i to rum.
                  </dd>
                )}
                {(grid.spacingX > grid.p + 1e-9 || grid.spacingY > grid.p + 1e-9) && (
                  <dd className="col-span-2 rounded-xl bg-warn-50 p-3 text-xs text-warn-700">
                    Punktafstanden er lidt større end p, fordi antallet af punkter er rundet til nærmeste hele tal. Vælg "Altid op", hvis
                    afstanden aldrig må være større end p.
                  </dd>
                )}
              </dl>
              <div className="rounded-xl border border-surface-line bg-surface-soft p-3">
                {onPlan ? (
                  <PlanRoomView plan={plan!} room={r} values={values} onPointClick={(row, col) => focusCell(`${row}-${col}`)} />
                ) : (
                <RoomPlan
                  width={r.roomWidth!}
                  depth={r.roomDepth!}
                  border={r.border}
                  grid={grid}
                  values={values}
                  onPointClick={(row, col) => focusCell(`${row}-${col}`)}
                />
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-xl bg-surface-soft p-3 text-sm text-ink-soft">
              {onPlan
                ? "Rummet er for lille til et målenet med den valgte randzone, eller tegningen mangler målestok."
                : "Udfyld rummets bredde og dybde, så beregnes målenettet automatisk. Rummet skal være større end randzonen."}
            </p>
          )}

          {grid && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="hint">Tryk Enter for at gå videre til næste punkt. Mål i midten af hver celle.</p>
                <span className="text-sm text-ink-soft">
                  {stats?.count ?? 0} af {stats?.total ?? grid.cols * grid.rows} punkter målt
                </span>
              </div>
              {sizeChanged && (
                <p className="mt-3 rounded-xl bg-warn-50 p-3 text-sm text-warn-700">
                  Målenettet har ændret størrelse, efter der er indtastet målinger. Tjek, at værdierne stadig står i de rigtige punkter.
                </p>
              )}
              <div className="mt-3 overflow-x-auto">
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
                            {layout && !layout.mask[ri][ci] ? (
                              <div className="min-w-[3.6rem] py-2 text-center text-xs text-surface-line" title="Uden for rummet">
                                –
                              </div>
                            ) : (
                            <LuxCell
                              label={pointLabel(ri, ci)}
                              value={v}
                              isMin={complete && v != null && v === stats?.min}
                              isMax={complete && v != null && v === stats?.max}
                              inputRef={registerRef(`${ri}-${ci}`)}
                              onChange={(nv) => setValue(ri, ci, nv)}
                              onEnter={() => focusNextGrid(ri, ci)}
                            />
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Måleforhold */}
      <p className="label mt-6 block">Måleforhold</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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

      {/* Resultat */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="label">Resultat{method === "points" ? " (vejledende)" : ""}</p>
        <VerdictChip verdict={verdict} />
      </div>
      <div className={`mt-2 grid grid-cols-2 gap-3 ${method === "grid" ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <Stat label="Middel" value={`${fmt(stats?.mean)} lx`} tone={meanV} sub={r.requiredMean != null ? `Krav ${fmt(r.requiredMean)} lx` : "Intet krav"} />
        <Stat label="Min." value={`${fmt(stats?.min)} lx`} />
        <Stat label="Maks." value={`${fmt(stats?.max)} lx`} />
        {method === "grid" && (
          <Stat label="U0 = min./middel" value={fmt(stats?.u0, 2)} tone={u0V} sub={r.requiredU0 != null ? `Krav ${fmt(r.requiredU0, 2)}` : "Intet krav"} />
        )}
      </div>
      <p className={`mt-3 rounded-xl p-3 text-sm font-medium ${VERDICT_CLASS[verdict]}`}>
        {verdict === "noreq" ? "Der er målt, men der er ikke angivet noget luxkrav. Angiv kravet under Rum for at få en vurdering." : VERDICT_TEXT[verdict]}
      </p>
      <Field label="Bemærkning til luxmålingen" className="mt-4">
        <textarea className="textarea min-h-[60px]" value={r.remark} onChange={(e) => setRoom({ remark: e.target.value })} />
      </Field>
    </section>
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
