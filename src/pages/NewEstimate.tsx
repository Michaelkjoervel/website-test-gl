import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Stepper } from "../components/Stepper";
import { Field } from "../components/Field";
import { ConfidenceMeter } from "../components/Confidence";
import { storage, newId } from "../lib/storage";
import {
  averageNewWatt,
  calculateConfidence,
  calculateEnergyComparison,
  calculatePricing,
  controlLabel,
  deriveEnergyFromComparison,
} from "../lib/estimateEngine";
import { suggestAdjustment } from "../lib/learningModel";
import {
  buildLiveBusinessCaseInput,
  computeBusinessCase,
  formatPayback,
  type BusinessCaseResult,
} from "../lib/businessCase";
import {
  areaOfProduct,
  areaOptions,
  pricingConfig,
  productGroupsForArea,
  productsForArea,
  resolveProduct,
  resolveUnitPrice,
  resolveVariantWatt,
} from "../lib/pricingConfig";
import type {
  AreaType,
  ControlType,
  CustomerEstimate,
  EnergyComparisonInput,
  InstallerInfo,
  KelvinValue,
  LuminaireLine,
  TechnicalInput,
} from "../lib/types";
import { dkkInt, num, pct } from "../lib/format";

// Områdevalg (Kontor, Industri og Kontor + Industri) læses via areaOptions()
// ved render, så cloud-konfigurationens fokusområder slår igennem.

// Styringssystemer – inkluderet i armaturprisen, vælg ét
const CONTROL_SYSTEMS: ControlType[] = [
  "Simpel on/off",
  "Trådløs styring",
  "DALI",
  "DALI-2",
  "DALI+",
  "Casambi",
  "MasterConnect",
  "SmartScan",
  "Andet",
];

// Tilvalg (kan kombineres, koster ekstra) udledes af config ved render,
// så prissatte tilvalg kan tilføjes senere via Prisdata uden kodeændringer.
function controlAddons(): ControlType[] {
  return Object.keys(pricingConfig.controlSurcharge).filter(
    (key) => !pricingConfig.controlSurcharge[key].exclusive,
  ) as ControlType[];
}

const KELVINS: KelvinValue[] = [
  3000,
  4000,
  5000,
  "Tunable White",
  "Tunable White + Gateway",
];

const LUX_PRESETS = [150, 200, 300, 500, 750];

const STEPS = [
  { id: 1, label: "Projekt" },
  { id: 2, label: "Installatør" },
  { id: 3, label: "Teknisk" },
  { id: 4, label: "Energi" },
  { id: 5, label: "Resultat" },
];

const LAST_STEP = STEPS.length;

// ---------------------------------------------------------------------------
// Kladde: alle indtastninger auto-gemmes lokalt, så sælgeren kan forlade
// siden (tjekke et dokument, skifte fane m.v.) og vende tilbage uden at
// miste noget. Kladden ryddes, når estimatet gemmes eller nulstilles.
// ---------------------------------------------------------------------------
const DRAFT_KEY = "gl.estimator.draft.v1";

interface EnergyExtraState {
  currentWattPerLuminaire: number;
  overrideCurrentCount?: number;
  newWattOverride?: number;
  oneToOne: boolean;
  overrideNewCount?: number;
  withControl: boolean;
  withDaylightControl: boolean;
}

interface WizardDraft {
  step?: number;
  projectName?: string;
  customerName?: string;
  installer?: InstallerInfo;
  technical?: Partial<TechnicalInput>;
  energyExtra?: Partial<EnergyExtraState>;
  customLux?: boolean;
  elprisText?: string;
  discountText?: string;
}

function defaultInstaller(): InstallerInfo {
  return { companyName: "", contactPerson: "", email: "", phone: "" };
}

function defaultLine(areaType: AreaType): LuminaireLine {
  const firstProduct = productsForArea(areaType)[0];
  return {
    productId: firstProduct?.id,
    variantLabel: firstProduct?.variants?.[0]?.label,
    count: 0,
    accessories: [],
  };
}

function defaultTechnical(): TechnicalInput {
  return {
    areaType: pricingConfig.defaults.areaType,
    luminaireCount: 0,
    luminaireLines: [defaultLine(pricingConfig.defaults.areaType)],
    controlTypes: pricingConfig.defaults.controlTypes,
    luxLevel: pricingConfig.defaults.luxLevel,
    kelvin: pricingConfig.defaults.kelvin,
    annualBurnHours: 0,
    electricityPrice: 0,
    budgetWish: undefined,
    discountPct: 0,
    includeInstallation: true,
    notes: "",
  };
}

function defaultEnergyExtra(): EnergyExtraState {
  return {
    currentWattPerLuminaire:
      pricingConfig.energyDefaults.currentWattPerLuminaire,
    overrideCurrentCount: undefined,
    newWattOverride: undefined,
    oneToOne: true,
    overrideNewCount: undefined,
    withControl: true,
    withDaylightControl: false,
  };
}

function loadDraft(key: string): WizardDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WizardDraft;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// Genåbn et gemt estimat: alle wizard-felter udledes af det gemte estimat,
// så det kan redigeres og gemmes tilbage på samme id.
function draftFromEstimate(est: CustomerEstimate): WizardDraft {
  const t = est.technical;
  const ci = est.energyComparisonInput;
  const avgWatt = averageNewWatt(t);
  const roundedAvg =
    avgWatt !== undefined ? Math.round(avgWatt * 10) / 10 : undefined;
  const energyExtra: Partial<EnergyExtraState> = ci
    ? {
        currentWattPerLuminaire: ci.current.wattPerLuminaire,
        overrideCurrentCount:
          ci.current.luminaireCount !== t.luminaireCount
            ? ci.current.luminaireCount
            : undefined,
        newWattOverride:
          roundedAvg !== undefined &&
          Math.abs(ci.replacement.wattPerLuminaire - roundedAvg) < 0.05
            ? undefined
            : ci.replacement.wattPerLuminaire,
        oneToOne: ci.replacement.luminaireCount === t.luminaireCount,
        overrideNewCount:
          ci.replacement.luminaireCount !== t.luminaireCount
            ? ci.replacement.luminaireCount
            : undefined,
        withControl: ci.withControl,
        withDaylightControl: ci.withDaylightControl,
      }
    : {};
  return {
    step: 1,
    projectName: est.projectName,
    customerName: est.customerName,
    installer: est.installer,
    technical: t,
    energyExtra,
    customLux:
      typeof t.luxLevel === "number" && !LUX_PRESETS.includes(t.luxLevel),
    elprisText: t.electricityPrice
      ? String(t.electricityPrice).replace(".", ",")
      : "",
    discountText: t.discountPct
      ? String(t.discountPct).replace(".", ",")
      : "",
  };
}

export function NewEstimate() {
  const navigate = useNavigate();

  // Redigeringstilstand: /estimat/:id/rediger åbner et gemt estimat i
  // wizarden og gemmer tilbage på samme id. Kladden holdes adskilt pr. id.
  const { id: editId } = useParams<{ id: string }>();
  const [editing] = useState(() =>
    editId ? storage.getEstimate(editId) : undefined,
  );
  const draftKey = editId ? `${DRAFT_KEY}.${editId}` : DRAFT_KEY;

  // Gendan evt. kladde (én gang ved første render). I redigerings-
  // tilstand uden kladde udledes felterne af det gemte estimat.
  const [init] = useState(() => {
    const stored = loadDraft(draftKey);
    return {
      draft: stored ?? (editing ? draftFromEstimate(editing) : null),
      restored: !!stored,
    };
  });
  const draft = init.draft;

  const [step, setStep] = useState(() => {
    const s = draft?.step ?? 1;
    return s >= 1 && s <= LAST_STEP ? s : 1;
  });

  const [projectName, setProjectName] = useState(draft?.projectName ?? "");
  const [customerName, setCustomerName] = useState(draft?.customerName ?? "");

  const [installer, setInstaller] = useState<InstallerInfo>(() => ({
    ...defaultInstaller(),
    ...(draft?.installer ?? {}),
  }));

  const [technical, setTechnical] = useState<TechnicalInput>(() => {
    const base = { ...defaultTechnical(), ...(draft?.technical ?? {}) };
    // Migrér ældre kladder (ét produkt) til armaturlinjer.
    if (!base.luminaireLines || base.luminaireLines.length === 0) {
      base.luminaireLines = [
        {
          productId:
            base.luminaireProductId ??
            productsForArea(base.areaType)[0]?.id,
          variantLabel: base.luminaireVariant,
          count: base.luminaireCount || 0,
          accessories: base.accessories ?? [],
        },
      ];
    }
    return base;
  });

  // Armaturlinjer: samlet antal holdes synkroniseret i luminaireCount.
  const lines = technical.luminaireLines ?? [];
  const setLines = (next: LuminaireLine[]) =>
    setTechnical((t) => ({
      ...t,
      luminaireLines: next,
      luminaireCount: next.reduce((s, l) => s + Math.max(0, l.count || 0), 0),
    }));

  // Elprisen holdes som rå tekst, så man kan skrive naturligt ("0,77")
  // med både komma og punktum – tallet parses løbende til beregningen.
  const [elprisText, setElprisText] = useState<string>(() => {
    if (draft?.elprisText !== undefined) return draft.elprisText;
    const p = draft?.technical?.electricityPrice;
    return p ? String(p).replace(".", ",") : "";
  });

  // Tilbudsrabatten (procent) holdes ligeledes som rå tekst.
  const [discountText, setDiscountText] = useState<string>(() => {
    if (draft?.discountText !== undefined) return draft.discountText;
    const d = draft?.technical?.discountPct;
    return d ? String(d).replace(".", ",") : "";
  });

  const [draftRestored, setDraftRestored] = useState(
    () =>
      init.restored &&
      !!draft &&
      Boolean(
        draft.projectName ||
          draft.customerName ||
          (draft.technical?.luminaireCount ?? 0) > 0,
      ),
  );

  const startForfra = () => {
    localStorage.removeItem(draftKey);
    window.location.reload();
  };

  // Annullér redigering: kassér ugemte ændringer og gå tilbage til estimatet.
  const cancelEdit = () => {
    localStorage.removeItem(draftKey);
    navigate(editing ? `/estimat/${editing.id}` : "/historik");
  };

  // Skift styringsform til/fra. Systemer (exclusive) udelukker hinanden;
  // øvrige kan kombineres frit.
  const toggleControl = (c: ControlType) => {
    setTechnical((t) => {
      const selected = t.controlTypes ?? [];
      if (selected.includes(c)) {
        return { ...t, controlTypes: selected.filter((x) => x !== c) };
      }
      const isExclusive = pricingConfig.controlSurcharge[c]?.exclusive;
      const next = isExclusive
        ? selected.filter((x) => !pricingConfig.controlSurcharge[x]?.exclusive)
        : selected;
      return { ...t, controlTypes: [...next, c] };
    });
  };

  // Ved områdeskift: behold antal pr. linje, men skift til det nye områdes
  // produkter, hvor linjens produkt ikke findes dér.
  const setArea = (area: AreaType) => {
    setTechnical((t) => {
      const products = productsForArea(area);
      const remapped = (t.luminaireLines ?? [defaultLine(area)]).map((line) => {
        const keep = products.some((p) => p.id === line.productId);
        if (keep) return line;
        const product = products[0];
        return {
          ...line,
          productId: product?.id,
          variantLabel: product?.variants?.[0]?.label,
          accessories: [],
        };
      });
      return { ...t, areaType: area, luminaireLines: remapped };
    });
  };

  const [customLux, setCustomLux] = useState(draft?.customLux ?? false);

  // Energi-trinnet genbruger brændetimer og elpris fra Teknisk. Antal
  // armaturer forudfyldes fra Teknisk, men det NUVÆRENDE anlæg kan afvige
  // (fx 47 gamle armaturer erstattet af 41 nye) – derfor kan det rettes.
  // Nyt anlægs watt forudfyldes fra den valgte armaturvariant.
  const [energyExtra, setEnergyExtra] = useState<EnergyExtraState>(() => ({
    ...defaultEnergyExtra(),
    ...(draft?.energyExtra ?? {}),
  }));

  // Auto-gem kladden ved enhver ændring.
  useEffect(() => {
    try {
      const wizardDraft: WizardDraft = {
        step,
        projectName,
        customerName,
        installer,
        technical,
        energyExtra,
        customLux,
        elprisText,
        discountText,
      };
      localStorage.setItem(draftKey, JSON.stringify(wizardDraft));
    } catch {
      // Fuldt storage må ikke vælte appen – kladden springes blot over.
    }
  }, [
    step,
    projectName,
    customerName,
    installer,
    technical,
    energyExtra,
    customLux,
    elprisText,
    discountText,
    draftKey,
  ]);

  const pricing = useMemo(() => calculatePricing(technical), [technical]);

  // Nyt anlægs watt: brugerens indtastning > vægtet gennemsnit af de valgte
  // armaturlinjers nominelle watt > config-standard.
  const weightedWatt = averageNewWatt(technical);
  const variantWatt =
    weightedWatt !== undefined ? Math.round(weightedWatt * 10) / 10 : undefined;
  const newWatt =
    energyExtra.newWattOverride ??
    variantWatt ??
    pricingConfig.energyDefaults.newWattPerLuminaire;

  // Saml det fulde sammenlignings-input ud fra Teknisk + energi-specifikke felter.
  const energyInput: EnergyComparisonInput = useMemo(
    () => ({
      current: {
        luminaireCount:
          energyExtra.overrideCurrentCount ?? technical.luminaireCount,
        wattPerLuminaire: energyExtra.currentWattPerLuminaire,
        burnHours: technical.annualBurnHours,
      },
      replacement: {
        luminaireCount: energyExtra.oneToOne
          ? technical.luminaireCount
          : energyExtra.overrideNewCount ?? technical.luminaireCount,
        wattPerLuminaire: newWatt,
        burnHours: technical.annualBurnHours,
      },
      // 1:1 refererer til det NYE antal fra Teknisk – ikke det nuværende.
      oneToOne: false,
      withControl: energyExtra.withControl,
      withDaylightControl: energyExtra.withDaylightControl,
    }),
    [technical.luminaireCount, technical.annualBurnHours, energyExtra, newWatt],
  );

  const energyComparison = useMemo(
    () => calculateEnergyComparison(energyInput, technical.electricityPrice),
    [energyInput, technical.electricityPrice],
  );

  // Alle viste energital afledes af samme sammenligning (ét grundlag).
  const energy = useMemo(
    () => deriveEnergyFromComparison(energyInput, energyComparison),
    [energyInput, energyComparison],
  );

  // Live forretningscase: investering = det aktuelle prisoverslag, besparelse
  // = før/efter-sammenligningen. Opdateres ved hvert input i energitrinnet.
  const businessCase = useMemo(
    () =>
      computeBusinessCase(
        buildLiveBusinessCaseInput({
          // Montering indgår ikke i tilbagebetalingstiden (jf. green lights
          // beregningsmetode) – armaturer + styringstilvalg minus rabat.
          investment:
            pricing.materialCost + pricing.controlCost - pricing.discountAmount,
          comparison: energyComparison,
          luminaireCount: technical.luminaireCount,
          electricityPrice: technical.electricityPrice,
        }),
      ),
    [
      pricing.totalCost,
      energyComparison,
      technical.luminaireCount,
      technical.electricityPrice,
    ],
  );

  // Live overslaget starter tomt og vises først, når der er tastet et antal.
  const hasEstimate = technical.luminaireCount > 0;
  const confidence = useMemo(
    () =>
      calculateConfidence(
        technical,
        customerName,
        installer.companyName,
      ),
    [technical, customerName, installer.companyName],
  );

  const learning = useMemo(
    () =>
      suggestAdjustment(
        technical,
        storage.listHistorical(),
        storage.listEstimates(),
      ),
    [technical],
  );

  const next = () => setStep((s) => Math.min(LAST_STEP, s + 1));
  const prev = () => setStep((s) => Math.max(1, s - 1));

  // Hjælper til at opdatere et delfelt i energi-trinnet.
  const setEnergy = (patch: Partial<typeof energyExtra>) =>
    setEnergyExtra((e) => ({ ...e, ...patch }));

  const save = () => {
    const now = new Date().toISOString();

    // Redigering: opdatér det eksisterende estimat (id, oprettelsesdato,
    // status og faktisk resultat bevares).
    if (editing) {
      const updated: CustomerEstimate = {
        ...editing,
        updatedAt: now,
        projectName,
        customerName,
        installer,
        technical,
        pricing,
        energy,
        energyComparison,
        energyComparisonInput: energyInput,
        confidence,
        learningAdjustmentPct: learning.averageDeltaPct,
        learningNote: learning.message,
      };
      storage.saveEstimate(updated);
      localStorage.removeItem(draftKey);
      navigate(`/estimat/${updated.id}`);
      return;
    }

    const id = newId();
    const est: CustomerEstimate = {
      id,
      createdAt: now,
      updatedAt: now,
      projectName,
      customerName,
      installer,
      technical,
      pricing,
      energy,
      energyComparison,
      energyComparisonInput: energyInput,
      confidence,
      status: "Kladde",
      learningAdjustmentPct: learning.averageDeltaPct,
      learningNote: learning.message,
    };
    storage.saveEstimate(est);
    // Estimatet er gemt – ryd kladden, så næste estimat starter tomt.
    localStorage.removeItem(draftKey);
    navigate(`/estimat/${id}`);
  };

  if (editId && !editing) {
    return (
      <div className="card p-8 text-center text-ink-mute">
        Estimatet blev ikke fundet.{" "}
        <Link to="/historik" className="text-brand-700 underline">
          Tilbage til historik
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6">
      <div>
        {editing && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-sm text-amber-900">
            <span>
              Du redigerer <strong>{editing.projectName || "Uden navn"}</strong>
              {" "}– ændringer gemmes først, når du trykker “Gem ændringer”.
            </span>
            <button
              type="button"
              className="text-xs font-semibold hover:underline shrink-0"
              onClick={cancelEdit}
            >
              Annullér
            </button>
          </div>
        )}

        {draftRestored && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-brand-50 border border-brand-100 px-4 py-2.5 text-sm text-brand-800">
            <span>
              {editing
                ? "Dine ugemte ændringer er gendannet."
                : "Din kladde er gendannet – fortsæt hvor du slap."}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                className="text-xs font-semibold hover:underline"
                onClick={() => setDraftRestored(false)}
              >
                OK
              </button>
              <button
                type="button"
                className="text-xs font-semibold text-red-600 hover:underline"
                onClick={startForfra}
              >
                Start forfra
              </button>
            </div>
          </div>
        )}

        <Stepper current={step} steps={STEPS} />

        {step === 1 && (
          <section className="card p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Kundenavn" required>
                <input
                  className="input"
                  placeholder="Fx Acme Industries A/S"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </Field>
              <Field label="Projektnavn" required>
                <input
                  className="input"
                  placeholder="Fx Renovering lagerhal nord"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                />
              </Field>
            </div>
            <Field
              label="Område"
              required
              tooltip="Fokus i første version er kontor og industri. Med »Kontor + Industri« vises alle armaturer, og installationsfaktoren følger det enkelte armaturs område."
              hint="Vælg »Kontor + Industri«, når projektet rummer begge – så kan alle armaturer vælges. Flere områdetyper (lager, butik m.fl.) kommer senere."
            >
              <div className="flex flex-wrap gap-2">
                {areaOptions().map((a) => (
                  <button
                    type="button"
                    key={a}
                    onClick={() => setArea(a)}
                    className={`chip border ${
                      technical.areaType === a
                        ? "bg-brand-500 text-white border-brand-500"
                        : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </Field>
          </section>
        )}

        {step === 2 && (
          <section className="card p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Installatørfirma">
                <input
                  className="input"
                  value={installer.companyName}
                  onChange={(e) =>
                    setInstaller({ ...installer, companyName: e.target.value })
                  }
                  placeholder="El-Installation ApS"
                />
              </Field>
              <Field label="Kontaktperson">
                <input
                  className="input"
                  value={installer.contactPerson}
                  onChange={(e) =>
                    setInstaller({ ...installer, contactPerson: e.target.value })
                  }
                  placeholder="Navn på kontakt"
                />
              </Field>
              <Field label="Telefon">
                <input
                  className="input"
                  value={installer.phone}
                  onChange={(e) =>
                    setInstaller({ ...installer, phone: e.target.value })
                  }
                  placeholder="+45 ..."
                />
              </Field>
              <Field label="E-mail">
                <input
                  type="email"
                  className="input"
                  value={installer.email}
                  onChange={(e) =>
                    setInstaller({ ...installer, email: e.target.value })
                  }
                  placeholder="kontakt@firma.dk"
                />
              </Field>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="card p-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Armaturlinjer – flere armaturtyper i samme projekt */}
              <div className="md:col-span-2">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="label">
                    Armaturer i projektet
                    {technical.luminaireCount > 0 &&
                      ` · i alt ${num.format(technical.luminaireCount)} stk.`}
                  </span>
                  <button
                    type="button"
                    className="btn-outline text-xs px-3 py-1.5"
                    onClick={() =>
                      setLines([...lines, defaultLine(technical.areaType)])
                    }
                  >
                    + Tilføj armatur
                  </button>
                </div>
                <div className="space-y-3">
                  {lines.map((line, i) => (
                    <LuminaireLineRow
                      key={i}
                      line={line}
                      areaType={technical.areaType}
                      controlTypes={technical.controlTypes ?? []}
                      kelvin={technical.kelvin}
                      canRemove={lines.length > 1}
                      onChange={(patch) => {
                        const next = [...lines];
                        next[i] = { ...line, ...patch };
                        setLines(next);
                      }}
                      onRemove={() =>
                        setLines(lines.filter((_, idx) => idx !== i))
                      }
                    />
                  ))}
                </div>
              </div>

              <div className="md:col-span-2">
                <ControlSelector
                  selected={technical.controlTypes ?? []}
                  onToggle={toggleControl}
                />
              </div>

              <Field label="Ønske til lux" tooltip="Det ønskede belysningsniveau på arbejdsplanen.">
                <div className="flex flex-wrap gap-2">
                  {LUX_PRESETS.map((l) => (
                    <button
                      type="button"
                      key={l}
                      onClick={() => {
                        setCustomLux(false);
                        setTechnical({ ...technical, luxLevel: l });
                      }}
                      className={`chip border ${
                        !customLux && technical.luxLevel === l
                          ? "bg-brand-500 text-white border-brand-500"
                          : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                      }`}
                    >
                      {l} lux
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCustomLux(true)}
                    className={`chip border ${
                      customLux
                        ? "bg-brand-500 text-white border-brand-500"
                        : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                    }`}
                  >
                    Brugerdefineret
                  </button>
                </div>
                {customLux && (
                  <input
                    type="number"
                    className="input mt-2"
                    placeholder="lux"
                    value={
                      typeof technical.luxLevel === "number"
                        ? technical.luxLevel
                        : ""
                    }
                    onChange={(e) =>
                      setTechnical({
                        ...technical,
                        luxLevel: Number(e.target.value) || 0,
                      })
                    }
                  />
                )}
              </Field>

              <Field label="Kelvin">
                <div className="flex flex-wrap gap-2">
                  {KELVINS.map((k) => (
                    <button
                      type="button"
                      key={String(k)}
                      onClick={() => setTechnical({ ...technical, kelvin: k })}
                      className={`chip border ${
                        technical.kelvin === k
                          ? "bg-brand-500 text-white border-brand-500"
                          : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                      }`}
                    >
                      {String(k)}
                      {k !== "Tunable White" ? "K" : ""}
                    </button>
                  ))}
                </div>
              </Field>

              <Field
                label={`Årlig brændetid${
                  technical.annualBurnHours > 0
                    ? `: ${num.format(technical.annualBurnHours)} timer`
                    : ""
                }`}
                tooltip="Det antal timer armaturerne forventes at være tændt om året."
              >
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    className="brand-range flex-1"
                    min={0}
                    max={8760}
                    step={100}
                    value={technical.annualBurnHours}
                    onChange={(e) =>
                      setTechnical({
                        ...technical,
                        annualBurnHours: Number(e.target.value),
                      })
                    }
                  />
                  <input
                    type="number"
                    className="input w-24"
                    min={0}
                    placeholder="0"
                    value={technical.annualBurnHours || ""}
                    onChange={(e) =>
                      setTechnical({
                        ...technical,
                        annualBurnHours: Number(e.target.value) || 0,
                      })
                    }
                  />
                </div>
              </Field>

              <Field
                label="Elpris (kr/kWh)"
                tooltip="Den forventede elpris kunden betaler. Skriv med komma eller punktum, fx 0,77."
              >
                <input
                  type="text"
                  inputMode="decimal"
                  className="input"
                  placeholder="fx 0,77"
                  value={elprisText}
                  onChange={(e) => {
                    // Tillad kun tal og ét decimaltegn (komma eller punktum)
                    const raw = e.target.value
                      .replace(/[^0-9.,]/g, "")
                      .replace(/([.,].*)[.,]/g, "$1");
                    setElprisText(raw);
                    const n = Number(raw.replace(",", "."));
                    setTechnical({
                      ...technical,
                      electricityPrice:
                        Number.isFinite(n) && n >= 0 ? n : 0,
                    });
                  }}
                />
              </Field>

              <Field
                label="Budgetønske / krav (DKK)"
                tooltip="Valgfrit. Bruges til at vurdere om estimatet ligger inden for kundens budget."
              >
                <input
                  type="number"
                  className="input"
                  value={technical.budgetWish ?? ""}
                  placeholder="Valgfri"
                  onChange={(e) =>
                    setTechnical({
                      ...technical,
                      budgetWish: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                />
              </Field>

              <Field
                label="Tilbudsrabat (%)"
                tooltip="Valgfri procentvis rabat på armaturer og styringstilvalg (ikke installation). Vises som separat linje i estimatet og PDF'en."
              >
                <input
                  type="text"
                  inputMode="decimal"
                  className="input"
                  placeholder="fx 10"
                  value={discountText}
                  onChange={(e) => {
                    const raw = e.target.value
                      .replace(/[^0-9.,]/g, "")
                      .replace(/([.,].*)[.,]/g, "$1");
                    setDiscountText(raw);
                    const n = Number(raw.replace(",", "."));
                    setTechnical({
                      ...technical,
                      discountPct:
                        Number.isFinite(n) && n > 0 ? Math.min(100, n) : 0,
                    });
                  }}
                />
              </Field>

              <Field
                label="Installation (montage)"
                tooltip="Vælg om installationsomkostningen skal indgå i estimatet. Er den fra, vises installation ingen steder – heller ikke i PDF'en."
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTechnical({ ...technical, includeInstallation: true })
                    }
                    className={`chip border ${
                      technical.includeInstallation !== false
                        ? "bg-brand-500 text-white border-brand-500"
                        : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                    }`}
                  >
                    Medregnes i estimatet
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTechnical({ ...technical, includeInstallation: false })
                    }
                    className={`chip border ${
                      technical.includeInstallation === false
                        ? "bg-brand-500 text-white border-brand-500"
                        : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                    }`}
                  >
                    Uden installation
                  </button>
                </div>
              </Field>

              <Field label="Område (m²)" tooltip="Valgfrit. Forbedrer kvaliteten af lysberegningen.">
                <input
                  type="number"
                  className="input"
                  value={technical.areaSqm ?? ""}
                  placeholder="Valgfri"
                  onChange={(e) =>
                    setTechnical({
                      ...technical,
                      areaSqm: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                />
              </Field>
            </div>

            <Field label="Bemærkninger">
              <textarea
                className="textarea min-h-[80px]"
                value={technical.notes ?? ""}
                onChange={(e) =>
                  setTechnical({ ...technical, notes: e.target.value })
                }
                placeholder="Særlige forhold, installation, ønsker mv."
              />
            </Field>
          </section>
        )}

        {step === 4 && (
          <section className="card p-6 space-y-6">
            <div>
              <div className="kpi-label">Energibesparelse · overslag</div>
              <p className="text-sm text-ink-mute mt-1">
                Sammenlign den nuværende belysning med den nye løsning.
                Brændetimer og elpris hentes fra det tekniske trin; det nye
                anlægs watt forudfyldes fra det valgte armatur. Det nuværende
                antal armaturer kan rettes, hvis det afviger fra det nye.
              </p>
            </div>

            {/* Forudsætninger hentet fra Teknisk */}
            <div className="rounded-2xl bg-surface-soft border border-surface-line p-4">
              <div className="text-[11px] uppercase tracking-wider text-ink-mute mb-2">
                Hentet fra teknisk
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Row
                  label="Antal armaturer (nyt)"
                  value={num.format(technical.luminaireCount)}
                />
                <Row
                  label="Brændetimer/år"
                  value={num.format(technical.annualBurnHours)}
                />
                <Row
                  label="Elpris"
                  value={`${technical.electricityPrice.toFixed(2)} kr/kWh`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Nuværende */}
              <div className="rounded-2xl border border-surface-line p-4 space-y-4">
                <div className="text-sm font-semibold text-ink">
                  Nuværende anlæg
                </div>
                <Field
                  label="Antal armaturer (nuværende)"
                  hint="Forudfyldt fra teknisk – ret hvis det eksisterende antal er anderledes."
                >
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={
                      energyExtra.overrideCurrentCount ??
                      technical.luminaireCount
                    }
                    onChange={(e) =>
                      setEnergy({
                        overrideCurrentCount:
                          e.target.value === ""
                            ? undefined
                            : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </Field>
                <Field
                  label="Watt pr. armatur (gns.)"
                  tooltip="Gennemsnitligt effektforbrug pr. eksisterende armatur. Har anlægget flere typer, brug et vægtet gennemsnit."
                >
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={energyExtra.currentWattPerLuminaire}
                    onChange={(e) =>
                      setEnergy({
                        currentWattPerLuminaire: Number(e.target.value) || 0,
                      })
                    }
                  />
                </Field>
                <div className="text-[11px] text-ink-mute">
                  {num.format(energyComparison.currentAnnualKwh)} kWh/år ·{" "}
                  {num.format(technical.annualBurnHours)} timer/år
                </div>
              </div>

              {/* Nyt */}
              <div className="rounded-2xl border border-brand-200 bg-brand-50/40 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-semibold text-ink">
                    Ny løsning
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnergy({ oneToOne: !energyExtra.oneToOne })}
                    className={`chip border ${
                      energyExtra.oneToOne
                        ? "bg-brand-500 text-white border-brand-500"
                        : "bg-white text-ink-soft border-surface-line"
                    }`}
                  >
                    1:1 udskiftning
                  </button>
                </div>
                <Field
                  label="Antal armaturer"
                  hint={
                    energyExtra.oneToOne
                      ? "Følger antallet fra teknisk (1:1)."
                      : undefined
                  }
                >
                  <input
                    type="number"
                    min={0}
                    className="input disabled:opacity-50"
                    disabled={energyExtra.oneToOne}
                    value={
                      energyExtra.oneToOne
                        ? technical.luminaireCount
                        : energyExtra.overrideNewCount ?? technical.luminaireCount
                    }
                    onChange={(e) =>
                      setEnergy({
                        overrideNewCount:
                          e.target.value === ""
                            ? undefined
                            : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </Field>
                <Field
                  label="Watt pr. nyt armatur"
                  tooltip="Effektforbrug pr. nyt LED-armatur. Forudfyldt fra det valgte armatur – ryd feltet for at vende tilbage til den automatiske værdi."
                  hint={
                    energyExtra.newWattOverride === undefined
                      ? variantWatt !== undefined
                        ? `Automatisk fra valgt armatur: ${variantWatt} W.`
                        : undefined
                      : variantWatt !== undefined
                      ? `Rettet manuelt – valgt armatur er ${variantWatt} W (ryd feltet for automatisk).`
                      : "Rettet manuelt."
                  }
                >
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={newWatt}
                    onChange={(e) =>
                      setEnergy({
                        newWattOverride:
                          e.target.value === ""
                            ? undefined
                            : Math.max(0, Number(e.target.value)),
                      })
                    }
                  />
                </Field>
              </div>
            </div>

            {/* Styringsbesparelse */}
            <Field
              label="Tillæg af besparelse ved styring"
              tooltip={`Styring sparer ca. ${pct(
                pricingConfig.energySavings.control,
                0,
              )} af det nye anlægs forbrug. Dagslysstyring sparer yderligere ca. ${pct(
                pricingConfig.energySavings.daylightControl,
                0,
              )} af det resterende forbrug og vises separat.`}
            >
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setEnergy({
                      withControl: !energyExtra.withControl,
                      withDaylightControl: energyExtra.withControl
                        ? false
                        : energyExtra.withDaylightControl,
                    })
                  }
                  className={`chip border ${
                    energyExtra.withControl
                      ? "bg-brand-500 text-white border-brand-500"
                      : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                  }`}
                >
                  Styring −{pct(pricingConfig.energySavings.control, 0)}
                </button>
                <button
                  type="button"
                  disabled={!energyExtra.withControl}
                  onClick={() =>
                    setEnergy({
                      withDaylightControl: !energyExtra.withDaylightControl,
                    })
                  }
                  className={`chip border disabled:opacity-40 ${
                    energyExtra.withDaylightControl
                      ? "bg-brand-500 text-white border-brand-500"
                      : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                  }`}
                >
                  + Dagslys −{pct(pricingConfig.energySavings.daylightControl, 0)}{" "}
                  af resten
                </button>
              </div>
            </Field>

            {/* Live resultat */}
            <div className="rounded-2xl bg-surface-soft border border-surface-line p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SmallStat
                  label="Nuværende forbrug"
                  value={`${num.format(energyComparison.currentAnnualKwh)} kWh`}
                />
                <SmallStat
                  label="Nyt forbrug"
                  value={`${num.format(energyComparison.newAnnualKwh)} kWh`}
                />
                <SmallStat
                  label="Sparet pr. år"
                  value={`${num.format(energyComparison.savedKwh)} kWh`}
                />
                <SmallStat
                  label="Besparelse"
                  value={pct(energyComparison.savedPct, 0)}
                />
              </div>
              {energyComparison.daylightSavedKwh > 0 && (
                <div className="text-[11px] text-ink-mute">
                  Heraf anslået dagslysbesparelse:{" "}
                  {num.format(energyComparison.daylightSavedKwh)} kWh/år (
                  {pct(energyComparison.daylightSavingsPct, 0)} af det
                  resterende forbrug efter styring).
                </div>
              )}
            </div>

            {/* Live forretningscase */}
            <BusinessCasePanel businessCase={businessCase} />
          </section>
        )}

        {step === 5 && (
          <section className="card p-6 space-y-5">
            <div>
              <div className="kpi-label">Foreløbigt estimat</div>
              <div className="text-4xl font-bold text-ink mt-1">
                {dkkInt(pricing.totalCost)}
              </div>
              <div className="text-sm text-ink-mute mt-1">
                Forventet interval {dkkInt(pricing.budgetRange.low)} –{" "}
                {dkkInt(pricing.budgetRange.high)} · ekskl. moms
              </div>
            </div>

            <div
              className={`grid grid-cols-1 gap-3 ${
                pricing.installationIncluded ? "sm:grid-cols-3" : "sm:grid-cols-2"
              }`}
            >
              <SmallStat label="Materiale" value={dkkInt(pricing.materialCost)} />
              <SmallStat
                label="Styringstilvalg"
                value={dkkInt(pricing.controlCost)}
              />
              {pricing.installationIncluded && (
                <SmallStat
                  label="Installation (uden rabat)"
                  value={dkkInt(pricing.installationCost)}
                />
              )}
            </div>

            {pricing.discountAmount > 0 && (
              <div className="rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-sm text-brand-800">
                Tilbudsrabat ({num.format(pricing.discountPct)}%):{" "}
                <strong>−{dkkInt(pricing.discountAmount)}</strong> — fratrækkes
                kun armaturer og styringstilvalg
                {pricing.installationIncluded ? ", ikke installationen" : ""}.
                Armaturer og styring efter rabat:{" "}
                <strong>
                  {dkkInt(
                    pricing.materialCost +
                      pricing.controlCost -
                      pricing.discountAmount,
                  )}
                </strong>
                .
              </div>
            )}

            <div
              className={`grid grid-cols-2 gap-3 ${
                pricing.installationIncluded ? "sm:grid-cols-4" : "sm:grid-cols-3"
              }`}
            >
              <SmallStat
                label="Armaturpris pr. stk."
                value={dkkInt(pricing.materialPerLuminaire)}
              />
              {pricing.installationIncluded && (
                <SmallStat
                  label="Installation pr. armatur"
                  value={dkkInt(pricing.installationPerLuminaire)}
                />
              )}
              <SmallStat
                label="Årligt forbrug"
                value={`${num.format(energy.annualKwh)} kWh`}
              />
              <SmallStat
                label="Årlig el-omkostning"
                value={dkkInt(energy.annualEnergyCost)}
              />
            </div>

            {/* Energibesparelse (før/efter) */}
            <div className="rounded-2xl border border-brand-200 bg-brand-50/50 p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="text-sm font-semibold text-ink">
                  Energibesparelse · før/efter
                </div>
                <span className="chip bg-brand-500 text-white">
                  −{pct(energyComparison.savedPct, 0)} pr. år
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SmallStat
                  label="Nuværende"
                  value={`${num.format(energyComparison.currentAnnualKwh)} kWh`}
                />
                <SmallStat
                  label="Ny løsning"
                  value={`${num.format(energyComparison.newAnnualKwh)} kWh`}
                />
                <SmallStat
                  label="Sparet"
                  value={`${num.format(energyComparison.savedKwh)} kWh`}
                />
                <SmallStat
                  label="Sparet i kr./år"
                  value={dkkInt(energyComparison.savedAnnualCost)}
                />
              </div>
              {energyComparison.controlSavingsPct > 0 && (
                <div className="text-[11px] text-ink-mute mt-2">
                  Inkl. styringsbesparelse på{" "}
                  {pct(energyComparison.controlSavingsPct, 0)} af det nye
                  anlægs forbrug
                  {energyComparison.daylightSavedKwh > 0 && (
                    <>
                      {" "}
                      samt anslået dagslysbesparelse på{" "}
                      {num.format(energyComparison.daylightSavedKwh)} kWh/år (
                      {pct(energyComparison.daylightSavingsPct, 0)} af det
                      resterende)
                    </>
                  )}
                  .
                </div>
              )}
            </div>

            {businessCase.hasData && (
              <BusinessCasePanel businessCase={businessCase} compact />
            )}

            <LearningCard learning={learning} />

            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-900 leading-relaxed">
              <strong>Forbehold:</strong> Dette estimat er vejledende og baseret
              på de indtastede oplysninger samt green lights interne
              beregningsgrundlag. Estimatet er ikke et bindende tilbud og kan
              ændre sig efter nærmere gennemgang, lysberegning, teknisk
              afklaring og endelig projektering.
            </div>
          </section>
        )}

        <div className="flex items-center justify-between mt-5">
          <button
            type="button"
            className="btn-ghost"
            onClick={prev}
            disabled={step === 1}
            style={{ visibility: step === 1 ? "hidden" : "visible" }}
          >
            ← Tilbage
          </button>
          {step < LAST_STEP ? (
            <button type="button" className="btn-primary" onClick={next}>
              Næste →
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={save}>
              {editing ? "Gem ændringer" : "Gem estimat"}
            </button>
          )}
        </div>
      </div>

      {/* Live summary sidebar */}
      <aside className="space-y-4">
        <div className="card p-5 sticky top-24">
          <div className="kpi-label">Live overslag</div>

          {hasEstimate ? (
            <>
              <div className="text-3xl font-bold text-ink mt-1">
                {dkkInt(pricing.totalCost)}
              </div>
              <div className="text-xs text-ink-mute">
                {dkkInt(pricing.budgetRange.low)} –{" "}
                {dkkInt(pricing.budgetRange.high)} · ekskl. moms
              </div>

              {/* Opdeling: rabatten fratrækkes KUN armaturer/styring – ikke
                  installationen. Derfor vises mellemsum før installationen. */}
              <div className="mt-4 pt-4 border-t border-surface-line space-y-2">
                <Row label="Materiale" value={dkkInt(pricing.materialCost)} />
                {pricing.controlCost > 0 && (
                  <Row
                    label="Styringstilvalg"
                    value={dkkInt(pricing.controlCost)}
                  />
                )}
                {pricing.discountAmount > 0 && (
                  <>
                    <Row
                      label={`Rabat (${num.format(
                        pricing.discountPct,
                      )}%) på armaturer`}
                      value={`−${dkkInt(pricing.discountAmount)}`}
                    />
                    <Row
                      label="Armaturer efter rabat"
                      value={dkkInt(
                        pricing.materialCost +
                          pricing.controlCost -
                          pricing.discountAmount,
                      )}
                    />
                  </>
                )}
                {pricing.installationIncluded && (
                  <Row
                    label="Installation (uden rabat)"
                    value={dkkInt(pricing.installationCost)}
                  />
                )}
              </div>

              <div className="mt-4 pt-4 border-t border-surface-line space-y-2">
                <Row
                  label="Antal armaturer"
                  value={num.format(technical.luminaireCount)}
                />
                <Row label="Styring" value={controlLabel(technical)} />
                <Row
                  label="Lux / Kelvin"
                  value={`${technical.luxLevel} lux · ${String(
                    technical.kelvin,
                  )}`}
                />
                <Row
                  label="Armaturpris pr. stk."
                  value={dkkInt(pricing.materialPerLuminaire)}
                />
                {pricing.installationIncluded && (
                  <Row
                    label="Installation pr. armatur"
                    value={dkkInt(pricing.installationPerLuminaire)}
                  />
                )}
                <Row
                  label="Årligt forbrug"
                  value={`${num.format(energy.annualKwh)} kWh`}
                />
                <Row
                  label="Energibesparelse"
                  value={`${pct(energyComparison.savedPct, 0)} · ${dkkInt(
                    energyComparison.savedAnnualCost,
                  )}/år`}
                />
                {businessCase.hasData && (
                  <Row
                    label="Tilbagebetaling"
                    value={
                      businessCase.paybackYears === null
                        ? "—"
                        : formatPayback(businessCase.paybackYears)
                    }
                  />
                )}
              </div>
            </>
          ) : (
            <div className="mt-2">
              <div className="text-3xl font-bold text-ink-mute/40">—</div>
              <p className="text-xs text-ink-mute mt-2 leading-relaxed">
                Udfyld antal armaturer på det tekniske trin for at se
                overslaget.
              </p>
            </div>
          )}

          <div className="mt-5 pt-5 border-t border-surface-line">
            <ConfidenceMeter confidence={confidence} />
          </div>
        </div>
      </aside>
    </div>
  );
}

// Én armaturlinje: produkt + variant + antal + tilbehør med live-pris.
function LuminaireLineRow({
  line,
  areaType,
  controlTypes,
  kelvin,
  canRemove,
  onChange,
  onRemove,
}: {
  line: LuminaireLine;
  areaType: AreaType;
  controlTypes: ControlType[];
  kelvin: KelvinValue;
  canRemove: boolean;
  onChange: (patch: Partial<LuminaireLine>) => void;
  onRemove: () => void;
}) {
  // Ved "Kontor + Industri" grupperes listen pr. område, så alle armaturer
  // kan vælges og det er tydeligt, hvilket område hvert armatur hører til.
  const groups = productGroupsForArea(areaType);
  const grouped = groups.length > 1;
  const products = groups.flatMap((g) => g.products);
  const product =
    products.find((p) => p.id === line.productId) ?? products[0];
  const productArea = grouped ? areaOfProduct(areaType, product?.id) : undefined;
  const variants = product?.variants ?? [];
  const accessories = product?.accessories ?? [];
  const resolved = resolveUnitPrice(
    product,
    controlTypes,
    kelvin,
    line.variantLabel,
  );
  const watt = resolveVariantWatt(product, line.variantLabel);
  const count = Math.max(0, line.count || 0);
  const renderOption = (p: (typeof products)[number]) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  );

  return (
    <div className="rounded-2xl border border-surface-line p-4">
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_110px] gap-3">
        <div>
          <span className="label">Armatur</span>
          <select
            className="select mt-1"
            value={product?.id ?? ""}
            onChange={(e) => {
              const next = products.find((p) => p.id === e.target.value);
              onChange({
                productId: next?.id,
                variantLabel: next?.variants?.[0]?.label,
                accessories: [],
              });
            }}
          >
            {grouped
              ? groups.map((g) => (
                  <optgroup key={g.area} label={g.area}>
                    {g.products.map(renderOption)}
                  </optgroup>
                ))
              : products.map(renderOption)}
          </select>
        </div>
        <div>
          <span className="label">Variant</span>
          <select
            className="select mt-1 disabled:opacity-50"
            disabled={variants.length <= 1}
            value={line.variantLabel ?? variants[0]?.label ?? ""}
            onChange={(e) => onChange({ variantLabel: e.target.value })}
          >
            {variants.map((v) => (
              <option key={v.label} value={v.label}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className="label">Antal</span>
          <input
            type="number"
            min={0}
            className="input mt-1"
            placeholder="0"
            value={line.count || ""}
            onChange={(e) =>
              onChange({
                count:
                  e.target.value === ""
                    ? 0
                    : Math.max(0, Number(e.target.value)),
              })
            }
          />
        </div>
      </div>

      {accessories.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-3">
          {accessories.map((a) => {
            const on = (line.accessories ?? []).includes(a.name);
            return (
              <button
                type="button"
                key={a.name}
                onClick={() =>
                  onChange({
                    accessories: on
                      ? (line.accessories ?? []).filter((x) => x !== a.name)
                      : [...(line.accessories ?? []), a.name],
                  })
                }
                className={`chip border ${
                  on
                    ? "bg-brand-500 text-white border-brand-500"
                    : "bg-white text-ink-soft border-surface-line hover:border-brand-300"
                }`}
              >
                {on ? "✓ " : "+ "}
                {a.name} · {dkkInt(a.pricePerUnit)}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t border-surface-line">
        <span className="text-[11px] text-ink-mute">
          {dkkInt(resolved.price)}/stk.
          {watt !== undefined && ` · ${watt} W`}
          {productArea && ` · ${productArea}`}
          {count > 0 && (
            <>
              {" "}
              · <strong className="text-ink">{dkkInt(resolved.price * count)}</strong>
            </>
          )}
        </span>
        {canRemove && (
          <button
            type="button"
            className="text-xs font-semibold text-red-600 hover:underline"
            onClick={onRemove}
          >
            Fjern
          </button>
        )}
      </div>
    </div>
  );
}

// Grupperet styringsvælger: systemer (inkl. i armaturprisen, vælg ét)
// og tilvalg (koster ekstra, kan kombineres).
function ControlSelector({
  selected,
  onToggle,
}: {
  selected: ControlType[];
  onToggle: (c: ControlType) => void;
}) {
  return (
    <div className="rounded-2xl border border-surface-line overflow-hidden">
      <div className="px-4 py-3 bg-surface-soft border-b border-surface-line flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-sm font-semibold text-ink">Ønske til styring</div>
          <div className="text-[11px] text-ink-mute mt-0.5">
            {selected.length === 0
              ? "Intet valgt endnu – vælg system og eventuelle tilvalg."
              : `Valgt: ${selected.join(" + ")}`}
          </div>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Systemer */}
        <div>
          <div className="flex items-center gap-2 mb-2.5">
            <span className="text-xs font-semibold text-ink-soft uppercase tracking-wider">
              Styringssystem
            </span>
            <span className="chip bg-brand-50 text-brand-700 text-[10px]">
              Inkluderet i armaturprisen · vælg ét
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {CONTROL_SYSTEMS.map((c) => {
              const isSelected = selected.includes(c);
              return (
                <button
                  type="button"
                  key={c}
                  onClick={() => onToggle(c)}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm transition-all ${
                    isSelected
                      ? "border-brand-500 bg-brand-50 text-ink font-semibold shadow-glow"
                      : "border-surface-line bg-white text-ink-soft hover:border-brand-300"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      isSelected
                        ? "border-brand-500 bg-brand-500"
                        : "border-surface-line bg-white"
                    }`}
                  >
                    {isSelected && (
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    )}
                  </span>
                  <span className="truncate">{c}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tilvalg – vises kun hvis der findes prissatte tilvalg i config */}
        {controlAddons().length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2.5">
            <span className="text-xs font-semibold text-ink-soft uppercase tracking-wider">
              Tilvalg
            </span>
            <span className="chip bg-amber-50 text-amber-700 text-[10px]">
              Koster ekstra · kan kombineres
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {controlAddons().map((c) => {
              const isSelected = selected.includes(c);
              const price =
                pricingConfig.controlSurcharge[c]?.perLuminaire ?? 0;
              return (
                <button
                  type="button"
                  key={c}
                  onClick={() => onToggle(c)}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm transition-all ${
                    isSelected
                      ? "border-brand-500 bg-brand-50 text-ink font-semibold shadow-glow"
                      : "border-surface-line bg-white text-ink-soft hover:border-brand-300"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                      isSelected
                        ? "border-brand-500 bg-brand-500"
                        : "border-surface-line bg-white"
                    }`}
                  >
                    {isSelected && (
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M5 13l4 4L19 7"
                          stroke="#fff"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                  <span className="flex-1 truncate">{c}</span>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      isSelected ? "text-brand-700" : "text-ink-mute"
                    }`}
                  >
                    +{dkkInt(price)}/armatur
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        )}
        <p className="text-[11px] text-ink-mute">
          Styringssystemet er inkluderet i armaturets listepris. Gateway
          tilvælges under Kelvin (Tunable White + Gateway) og koster{" "}
          {dkkInt(pricingConfig.tunableWhiteGateway.pricePerGateway)} pr.
          påbegyndt {pricingConfig.tunableWhiteGateway.luminairesPerGateway}{" "}
          armaturer.
        </p>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-ink-mute">{label}</span>
      <span className="font-semibold text-ink">{value}</span>
    </div>
  );
}

function SmallStat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl bg-surface-soft border border-surface-line px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-ink-mute">
        {label}
      </div>
      <div className="font-bold text-ink mt-0.5">{value}</div>
      {sub && <div className="text-[11px] text-ink-mute mt-0.5">{sub}</div>}
    </div>
  );
}

// Live forretningscase i energitrinnet: tilbagebetaling, årlig besparelse,
// energi- og CO₂-besparelse beregnet ud fra det aktuelle prisoverslag og
// før/efter-sammenligningen.
function BusinessCasePanel({
  businessCase,
  compact,
}: {
  businessCase: BusinessCaseResult;
  compact?: boolean;
}) {
  const bc = businessCase;
  return (
    <div className="rounded-2xl border border-brand-200 bg-brand-50/40 p-4">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <div className="text-sm font-semibold text-ink">
          Forretningscase{compact ? "" : " · live"}
        </div>
        {bc.hasData && (
          <span className="chip bg-brand-500 text-white">
            {bc.paybackYears === null
              ? "Uden tilbagebetaling i perioden"
              : `Tilbagebetalt på ${formatPayback(bc.paybackYears)}`}
          </span>
        )}
      </div>

      {bc.hasData ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SmallStat
              label="Sparet pr. år"
              value={dkkInt(bc.firstYearTotalSavingsKr)}
            />
            <SmallStat
              label="Energibesparelse"
              value={`${num.format(Math.round(bc.annualKwhSaved))} kWh/år`}
              sub={
                bc.savedPct > 0
                  ? `${pct(bc.savedPct, 0)} mindre elforbrug end i dag`
                  : undefined
              }
            />
            <SmallStat
              label="CO₂-besparelse"
              value={`${num.format(Math.round(bc.co2.annualKg))} kg/år`}
              sub={`≈ ${(bc.co2.horizonKg / 1000).toLocaleString("da-DK", {
                maximumFractionDigits: 1,
              })} ton over ${bc.horizonYears} år`}
            />
          </div>
          <div className="text-[11px] text-ink-mute mt-2">
            Beregnet ud fra investeringen i armaturer og styringstilvalg (
            {dkkInt(bc.investment)}, ekskl. montering) og en el-prisstigning
            på {bc.escalationPct.toLocaleString("da-DK")}% pr. år.{" "}
            {compact
              ? "Den fulde kundevendte præsentation åbnes fra estimatet med knappen “Forretningscase”."
              : "Gem estimatet for at åbne den fulde kundevendte præsentation."}
          </div>
        </>
      ) : (
        <p className="text-sm text-ink-mute">
          Udfyld antal armaturer, brændetimer og elpris på det tekniske trin —
          så beregnes tilbagebetalingstid, energi- og CO₂-besparelse
          automatisk her.
        </p>
      )}
    </div>
  );
}

function LearningCard({
  learning,
}: {
  learning: ReturnType<typeof suggestAdjustment>;
}) {
  const colors = {
    Ingen: "bg-surface-soft text-ink-mute border-surface-line",
    Begrænset: "bg-amber-50 text-amber-800 border-amber-200",
    Brugbar: "bg-brand-50 text-brand-700 border-brand-100",
    Stærk: "bg-brand-500 text-white border-brand-500",
  };
  return (
    <div className={`rounded-xl px-4 py-3 border ${colors[learning.maturity]}`}>
      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider">
        <span>Læringsmodul</span>
        <span>{learning.maturity} grundlag</span>
      </div>
      <div className="text-sm font-medium mt-1.5">{learning.message}</div>
    </div>
  );
}
