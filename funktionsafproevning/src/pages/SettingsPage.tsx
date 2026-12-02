import { Link } from "react-router-dom";
import type { Company, RoomTypeReq, Settings, TestDef, TestMethod } from "../types";
import { saveSettings, useSettings } from "../lib/storage";
import { DEFAULT_SETTINGS, METHOD_TEXT } from "../lib/defaults";
import { Field, NumberInput, TextInput } from "../components/Fields";

export default function SettingsPage() {
  const s = useSettings();
  const set = (patch: Partial<Settings>) => saveSettings({ ...s, ...patch });
  const setCompany = (patch: Partial<Company>) => set({ company: { ...s.company, ...patch } });
  const setTest = (key: TestDef["key"], patch: Partial<TestDef>) =>
    set({ tests: s.tests.map((t) => (t.key === key ? { ...t, ...patch } : t)) });
  const setType = (i: number, patch: Partial<RoomTypeReq>) =>
    set({ roomTypes: s.roomTypes.map((t, j) => (j === i ? { ...t, ...patch } : t)) });

  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm text-ink-mute hover:text-ink">
          ← Alle projekter
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">Indstillinger</h1>
        <p className="mt-1 text-sm text-ink-soft">Gælder alle projekter på denne enhed. Indstillingerne kommer med i backupfilen.</p>
      </div>

      <p className="rounded-xl bg-warn-50 p-4 text-sm text-warn-700">
        Kriterierne og teksterne til rapporten er forslag. Få dem gennemgået af en fagperson, før rapporterne sælges til kunder.
      </p>

      <section className="card p-5">
        <p className="section-title">Kontroller</p>
        <p className="hint mt-1">Navn, metode og kriterium for hver kontrol. Kriteriet står i rapporten og vises for den, der tester.</p>
        <div className="mt-4 space-y-5">
          {s.tests.map((t) => (
            <div key={t.key} className="grid gap-3 border-t border-surface-line pt-4 sm:grid-cols-[3rem_1fr_14rem]">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-lg font-bold text-brand-800">{t.key}</span>
              <Field label="Navn">
                <TextInput value={t.name} onChange={(name) => setTest(t.key, { name })} />
              </Field>
              <Field label="Metode">
                <select className="select" value={t.method} onChange={(e) => setTest(t.key, { method: e.target.value as TestMethod })}>
                  {(Object.keys(METHOD_TEXT) as TestMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {METHOD_TEXT[m]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Kriterium (hvornår er kontrollen OK?)" className="sm:col-span-2 sm:col-start-2">
                <textarea className="textarea min-h-[70px]" value={t.criteria} onChange={(e) => setTest(t.key, { criteria: e.target.value })} />
              </Field>
            </div>
          ))}
        </div>
        <div className="mt-5 max-w-xs">
          <Field label="Mindste stikprøve" hint="BR18-vejledningen: mindst 25 % af hver sensortype.">
            <NumberInput value={s.samplePercent} onChange={(v) => set({ samplePercent: v && v > 0 ? Math.min(100, v) : 25 })} suffix="%" />
          </Field>
        </div>
      </section>

      <section className="card p-5">
        <p className="section-title">Luxkrav pr. rumtype</p>
        <p className="hint mt-1">
          Når man vælger en rumtype i et rum, udfyldes kravene automatisk. Tallene er hentet fra jeres egne skemaer. Tilføj gerne flere.
        </p>
        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-[1fr_7rem_6rem_2.5rem] gap-2 text-xs font-medium text-ink-mute">
            <span>Rumtype</span>
            <span>Middel (lx)</span>
            <span>U0</span>
            <span />
          </div>
          {s.roomTypes.map((t, i) => (
            <div key={i} className="grid grid-cols-[1fr_7rem_6rem_2.5rem] gap-2">
              <TextInput value={t.name} onChange={(name) => setType(i, { name })} />
              <NumberInput value={t.lux} onChange={(lux) => setType(i, { lux })} />
              <NumberInput value={t.u0} onChange={(u0) => setType(i, { u0 })} />
              <button className="btn-ghost px-0 text-danger-700" title="Fjern" onClick={() => set({ roomTypes: s.roomTypes.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <button className="btn-outline mt-2" onClick={() => set({ roomTypes: [...s.roomTypes, { name: "", lux: null, u0: null }] })}>
            + Tilføj rumtype
          </button>
        </div>
      </section>

      <section className="card p-5">
        <p className="section-title">Tekster i rapporten</p>
        <div className="mt-4 space-y-4">
          <Field label="Metode">
            <textarea className="textarea min-h-[140px]" value={s.methodText} onChange={(e) => set({ methodText: e.target.value })} />
          </Field>
          <Field label="Ansvarsfraskrivelse">
            <textarea className="textarea min-h-[70px]" value={s.disclaimer} onChange={(e) => set({ disclaimer: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="card p-5">
        <p className="section-title">Firmaoplysninger i rapporten</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Firmanavn">
            <TextInput value={s.company.name} onChange={(name) => setCompany({ name })} />
          </Field>
          <Field label="Adresse">
            <TextInput value={s.company.address} onChange={(address) => setCompany({ address })} />
          </Field>
          <Field label="Postnummer og by">
            <TextInput value={s.company.city} onChange={(city) => setCompany({ city })} />
          </Field>
          <Field label="Telefon">
            <TextInput value={s.company.phone} onChange={(phone) => setCompany({ phone })} />
          </Field>
          <Field label="E-mail">
            <TextInput value={s.company.email} onChange={(email) => setCompany({ email })} />
          </Field>
          <Field label="Hjemmeside">
            <TextInput value={s.company.web} onChange={(web) => setCompany({ web })} />
          </Field>
        </div>
      </section>

      <div className="flex justify-end">
        <button
          className="btn-ghost text-danger-700"
          onClick={() => {
            if (confirm("Vil du nulstille alle indstillinger til standard? Dine projekter bliver ikke rørt.")) saveSettings(DEFAULT_SETTINGS);
          }}
        >
          Nulstil til standard
        </button>
      </div>
    </div>
  );
}
