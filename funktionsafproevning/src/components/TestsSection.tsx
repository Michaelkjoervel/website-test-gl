import type { Project, Room, Settings, TestKey, TestResult, TestStatus } from "../types";
import { METHOD_TEXT } from "../lib/defaults";
import { effectiveStatus, isRelevant, isRequired, STATUS_CLASS, STATUS_TEXT } from "../lib/tests";
import { Check, Field, NumberInput, Segmented, TextInput } from "./Fields";

const RELEVANCE_HINT: Record<TestKey, string> = {
  A: "",
  B: "Vælg en sensortype under Rum, hvis rummet har en sensor.",
  C: "Markér \"Tryk/betjeningspanel\" under Rum, hvis rummet har det.",
  D: "Markér \"Dagslysregulering\" under Rum, hvis rummet har det.",
  E: "Markér \"Flere zoner\" under Rum, hvis rummet har det.",
  F: "",
};

const STATUS_OPTIONS: { value: TestStatus; label: string; activeClass: string }[] = (
  ["ok", "fail", "fixed", "na"] as TestStatus[]
).map((s) => ({ value: s, label: STATUS_TEXT[s], activeClass: STATUS_CLASS[s] }));

export default function TestsSection({
  room,
  settings,
  setRoom,
}: {
  project: Project;
  room: Room;
  settings: Settings;
  setRoom: (patch: Partial<Room>) => void;
}) {
  const setTest = (key: TestKey, patch: Partial<TestResult>) => {
    const cur: TestResult = room.tests[key] ?? { status: null, note: "", fix: "" };
    setRoom({ tests: { ...room.tests, [key]: { ...cur, ...patch } } });
  };

  return (
    <section className="card p-5">
      <p className="section-title">2 · Kontroller</p>
      <p className="hint mt-0.5">Vælg OK, Fejl, Udbedret eller Ikke relevant. Ved fejl skrives, hvad der er fundet, og hvad der er rettet.</p>
      <div className="mt-4 space-y-3">
        {settings.tests.map((t) => {
          const relevant = isRelevant(room, t.key);
          const required = isRequired(room, t.key, settings);
          const result = room.tests[t.key] ?? { status: null, note: "", fix: "" };
          const status = effectiveStatus(room, t.key);
          const dim = !required && !result.status;
          return (
            <div key={t.key} className={`rounded-2xl border p-4 ${required ? "border-surface-line bg-white" : "border-dashed border-surface-line bg-surface-soft"}`}>
              <div className="flex flex-wrap items-start gap-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-bold ${status ? STATUS_CLASS[status] + " border" : "bg-brand-50 text-brand-800"}`}>
                  {t.key}
                </span>
                <div className="min-w-[12rem] flex-1">
                  <p className={`font-semibold ${dim ? "text-ink-mute" : "text-ink"}`}>{t.name}</p>
                  <p className="text-xs text-ink-mute">
                    {METHOD_TEXT[t.method]} ·{" "}
                    {required ? (
                      <span className="font-medium text-ink-soft">Skal udføres i dette rum</span>
                    ) : t.method === "sample" && relevant ? (
                      "Ikke udvalgt til stikprøven"
                    ) : (
                      "Ikke relevant i dette rum"
                    )}
                  </p>
                </div>
                {t.method === "sample" && relevant && (
                  <Check checked={!!room.sampled[t.key]} onChange={(v) => setRoom({ sampled: { ...room.sampled, [t.key]: v } })}>
                    Udvalgt til stikprøve
                  </Check>
                )}
              </div>

              {!relevant && t.method !== "all" && RELEVANCE_HINT[t.key] && <p className="hint mt-2">{RELEVANCE_HINT[t.key]}</p>}

              {(required || result.status) && (
                <div className="mt-3 space-y-3">
                  <p className="rounded-xl bg-surface-soft p-2.5 text-xs text-ink-soft">
                    <span className="font-semibold">Kriterium: </span>
                    {t.criteria}
                  </p>
                  {t.key === "F" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={`chip border ${status ? STATUS_CLASS[status] : "bg-surface-soft text-ink-mute"}`}>
                        {status ? STATUS_TEXT[status] : "Afventer luxmåling"}
                      </span>
                      <span className="hint">Afgøres automatisk af luxmålingen nedenfor.</span>
                      <button
                        className="btn-ghost ml-auto text-xs"
                        onClick={() => setTest("F", { status: result.status === "na" ? null : "na" })}
                      >
                        {result.status === "na" ? "Fortryd \"Ikke relevant\"" : "Markér som ikke relevant"}
                      </button>
                    </div>
                  ) : (
                    <Segmented value={result.status} options={STATUS_OPTIONS} allowNone onChange={(s) => setTest(t.key, { status: s })} />
                  )}
                  {t.key === "B" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Efterløbstid på sensoren">
                        <NumberInput value={room.sensorDelayMin} onChange={(sensorDelayMin) => setRoom({ sensorDelayMin })} suffix="min" />
                      </Field>
                      <Field label="Luxtærskel på sensoren">
                        <NumberInput value={room.sensorThresholdLux} onChange={(sensorThresholdLux) => setRoom({ sensorThresholdLux })} suffix="lx" />
                      </Field>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={result.status === "fail" || result.status === "fixed" ? "Hvad er fundet?" : "Note"}>
                      <TextInput value={result.note} onChange={(note) => setTest(t.key, { note })} />
                    </Field>
                    {(result.status === "fail" || result.status === "fixed" || (t.key === "F" && status === "fail")) && (
                      <Field label="Hvad er rettet?" hint={result.status === "fail" ? "Vælg \"Udbedret\", når fejlen er rettet og testet igen." : undefined}>
                        <TextInput value={result.fix} onChange={(fix) => setTest(t.key, { fix })} />
                      </Field>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
