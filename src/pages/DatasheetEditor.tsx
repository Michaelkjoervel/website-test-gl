import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { DatasheetPreview, type PreviewFormat, type PreviewHandle } from "../components/datasheet/DatasheetPreview";
import { ImageSlotField } from "../components/datasheet/ImageSlotField";
import { PdfCropper } from "../components/datasheet/PdfCropper";
import { applyExtracted, extractFromSupplierPdf } from "../lib/datasheet/extract";
import { autoExtractImages } from "../lib/datasheet/autoImages";
import { canvasThumb, prepareImage, prepareProduct, slotKind } from "../lib/datasheet/images";
import { openPdf, type PDFDocumentProxy } from "../lib/datasheet/pdfjs";
import { applyAllFixes, proofread } from "../lib/datasheet/proofread";
import { datasheetFileName, renderDatasheet } from "../lib/datasheet/render";
import { renderShortDatasheet, shortDatasheetFileName } from "../lib/datasheet/renderShort";
import { SHORT_FIELDS, autoShortData } from "../lib/datasheet/shortData";
import { datasheetStore } from "../lib/datasheet/store";
import {
  emptyDatasheet,
  SPEC_LABELS,
  todayDk,
  type Datasheet,
  type DsImage,
  type DsVariant,
  type ImageSlot,
} from "../lib/datasheet/types";

const IMAGE_SLOTS: { slot: ImageSlot; label: string; hint: string }[] = [
  { slot: "hero", label: "Produktbillede", hint: "Det store billede på side 1. Baggrunden fjernes automatisk." },
  { slot: "detail1", label: "Detaljebillede 1", hint: "Side 1 nederst, fx montage eller set fra siden." },
  { slot: "detail2", label: "Detaljebillede 2", hint: "Side 1 nederst." },
  { slot: "ambience1", label: "Miljøbillede", hint: "Øverst på side 2 – armaturet i brug." },
  { slot: "ambience2", label: "Miljøbillede 2", hint: "Valgfrit – vises ved siden af det første." },
  { slot: "curve1", label: "Lysfordelingskurve", hint: "Klip den ud af leverandørens PDF." },
  { slot: "curve2", label: "Lysfordelingskurve 2", hint: "Valgfri, fx en anden optik." },
  { slot: "drawing1", label: "Teknisk tegning", hint: "Målskitse fra leverandørens PDF." },
  { slot: "drawing2", label: "Teknisk tegning 2", hint: "Valgfri." },
];

const VARIANT_COLS: { key: keyof DsVariant; label: string; ph: string }[] = [
  { key: "sku", label: "Varenr.", ph: "GL-1234" },
  { key: "size", label: "Størrelse", ph: "Ø190 mm" },
  { key: "watt", label: "Watt", ph: "18" },
  { key: "lumen", label: "Lumen", ph: "2.100" },
  { key: "efficacy", label: "lm/W", ph: "117" },
  { key: "kelvin", label: "Kelvin", ph: "3000/4000 K" },
  { key: "cri", label: "Ra", ph: ">80" },
];

function move<T>(arr: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const next = arr.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function Section({ n, title, desc, children, right }: { n: number; title: string; desc?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="card p-5 md:p-6">
      <div className="flex items-start gap-3 mb-4">
        <div className="w-7 h-7 shrink-0 rounded-lg bg-brand-50 text-brand-700 text-sm font-bold flex items-center justify-center">{n}</div>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-ink">{title}</h2>
          {desc && <p className="text-xs text-ink-mute mt-0.5">{desc}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function RowTools({ onUp, onDown, onRemove }: { onUp: () => void; onDown: () => void; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <button className="btn-ghost px-1.5 py-1 text-xs" onClick={onUp} title="Flyt op" aria-label="Flyt op">
        ↑
      </button>
      <button className="btn-ghost px-1.5 py-1 text-xs" onClick={onDown} title="Flyt ned" aria-label="Flyt ned">
        ↓
      </button>
      <button className="btn-ghost px-1.5 py-1 text-xs hover:text-red-600" onClick={onRemove} title="Fjern" aria-label="Fjern">
        ✕
      </button>
    </div>
  );
}

export function DatasheetEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id || id === "ny";
  // Id'et, der allerede er indlæst – så skift fra /ny til /:id efter første gem ikke genindlæser.
  const loadedId = useRef<string | null>(null);

  const [ds, setDs] = useState<Datasheet>(() => emptyDatasheet());
  const [loading, setLoading] = useState(!isNew);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [format, setFormat] = useState<PreviewFormat>("full");
  const previewRef = useRef<PreviewHandle>(null);

  // Leverandørens PDF (kun i denne session – gemmes ikke)
  const [supplier, setSupplier] = useState<{ file: File; pdf: PDFDocumentProxy } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [imgBusy, setImgBusy] = useState<string | null>(null);
  const [imgMsg, setImgMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const working = aiBusy || Boolean(imgBusy);
  const [cropSlot, setCropSlot] = useState<ImageSlot | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  useEffect(() => {
    if (isNew || loadedId.current === id) return;
    loadedId.current = id!;
    let alive = true;
    datasheetStore
      .get(id!)
      .then((found) => {
        if (!alive) return;
        if (!found) {
          setStatus({ kind: "error", text: "Databladet findes ikke (længere)." });
        } else setDs(found);
      })
      .catch((e) => alive && setStatus({ kind: "error", text: e instanceof Error ? e.message : "Kunne ikke hente databladet." }))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, isNew]);

  // Advar ved lukning af fanen med ugemte ændringer
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const update = useCallback((fn: (d: Datasheet) => void) => {
    setDs((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  }, []);

  const setImage = (slot: ImageSlot, img: DsImage | undefined) =>
    update((d) => {
      if (img) d.images[slot] = img;
      else delete d.images[slot];
    });

  // ---- Leverandørens PDF + AI ------------------------------------------------
  const onSupplierFile = async (file?: File | null) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setAiMsg({ kind: "error", text: "Vælg en PDF-fil." });
      return;
    }
    setAiMsg(null);
    let pdf: PDFDocumentProxy;
    try {
      pdf = await openPdf(await file.arrayBuffer());
      setSupplier({ file, pdf });
    } catch {
      setAiMsg({ kind: "error", text: "PDF'en kunne ikke åbnes." });
      return;
    }
    runAll(file, pdf);
  };

  /** Hent ALT, hvad der kan hentes: tekster og billeder på én gang. */
  const runAll = async (file: File, pdf: PDFDocumentProxy) => {
    const hasContent = ds.name.trim() || ds.bullets.some((b) => b.title.trim()) || Object.keys(ds.images).length > 0;
    if (hasContent && !window.confirm("AI'en udfylder tekster og billeder på ny og overskriver det, der står nu. Fortsæt?")) return;
    await Promise.all([runText(file), runImages(pdf)]);
  };

  const runText = async (file: File) => {
    setAiBusy(true);
    setAiMsg(null);
    try {
      const x = await extractFromSupplierPdf(file);
      setDs((prev) => applyExtracted(prev, x));
      setDirty(true);
      setAiMsg({ kind: "ok", text: "Teksterne er udfyldt. Læs dem igennem – især tal og påstande." });
    } catch (e) {
      setAiMsg({ kind: "error", text: e instanceof Error ? e.message : "AI-læsningen mislykkedes." });
    } finally {
      setAiBusy(false);
    }
  };

  const runImages = async (pdf: PDFDocumentProxy) => {
    setImgBusy("Finder billeder …");
    setImgMsg(null);
    try {
      const r = await autoExtractImages(pdf, setImgBusy);
      if (Object.keys(r.images).length) {
        setDs((prev) => ({ ...prev, images: { ...prev.images, ...r.images } }));
        setDirty(true);
      }
      const parts = [];
      if (r.found.length) parts.push(`Billeder hentet: ${r.found.join(", ")}.`);
      if (r.missing.length) parts.push(`Ikke fundet: ${r.missing.join(", ")} – upload eller klip dem selv under trin 3.`);
      setImgMsg({ kind: r.found.length ? "ok" : "error", text: parts.join(" ") });
    } catch (e) {
      setImgMsg({
        kind: "error",
        text: `Billederne kunne ikke hentes automatisk (${e instanceof Error ? e.message : "ukendt fejl"}). Brug “Klip fra PDF” under trin 3.`,
      });
    } finally {
      setImgBusy(null);
    }
  };

  const onCropped = async (dataUrl: string) => {
    if (!cropSlot) return;
    const slot = cropSlot;
    setCropSlot(null);
    const kind = slotKind(slot);
    // Produktbilleder: rens, forstør og fjern baggrunden – som ved upload.
    const img = kind === "product" ? (await prepareProduct(dataUrl)).img : await prepareImage(dataUrl, kind);
    setImage(slot, img);
  };

  // ---- Gem / hent ------------------------------------------------------------
  const save = async () => {
    if (!ds.name.trim()) {
      setStatus({ kind: "error", text: "Giv databladet et produktnavn, før du gemmer." });
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const canvas = previewRef.current?.page1Canvas();
      const next = { ...ds, thumb: canvas && canvas.width > 10 ? canvasThumb(canvas) : ds.thumb };
      await datasheetStore.save(next);
      setDs(next);
      setDirty(false);
      setStatus({ kind: "ok", text: "Databladet er gemt i biblioteket." });
      if (isNew) {
        loadedId.current = next.id;
        navigate(`/datablad/${next.id}`, { replace: true });
      }
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : "Kunne ikke gemme." });
    } finally {
      setSaving(false);
    }
  };

  const download = async (f: PreviewFormat) => {
    try {
      if (f === "short") {
        const { doc } = await renderShortDatasheet(ds);
        doc.save(shortDatasheetFileName(ds));
      } else {
        const { doc } = await renderDatasheet(ds);
        doc.save(datasheetFileName(ds));
      }
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : "PDF'en kunne ikke laves." });
    }
  };

  const proofHits = useMemo(() => proofread(ds), [ds]);
  const autoShort = useMemo(() => autoShortData(ds), [ds]);

  const applyVariantPaste = () => {
    const rows = pasteText
      .split(/\r?\n/)
      .map((l) => l.split("\t").map((c) => c.trim()))
      .filter((r) => r.some(Boolean));
    if (!rows.length) return setPasteOpen(false);
    update((d) => {
      d.variants.push(
        ...rows.map((r) => ({
          sku: r[0] ?? "",
          size: r[1] ?? "",
          watt: r[2] ?? "",
          lumen: r[3] ?? "",
          efficacy: r[4] ?? "",
          kelvin: r[5] ?? "",
          cri: r[6] ?? "",
        })),
      );
    });
    setPasteText("");
    setPasteOpen(false);
  };

  if (loading) return <div className="text-sm text-ink-mute">Henter databladet …</div>;

  const tilesFilled = ds.tiles.filter((t) => t.label.trim() || t.value.trim()).length;
  const bulletCount = ds.bullets.filter((b) => b.title.trim()).length;

  return (
    <div className="space-y-5">
      {/* Topbjælke */}
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/datablade" className="btn-ghost px-2">
          ← Biblioteket
        </Link>
        <div className="min-w-0">
          <div className="font-semibold text-ink truncate">{ds.name.trim() || "Nyt datablad"}</div>
          <div className="text-[11px] text-ink-mute">{dirty ? "Ugemte ændringer" : isNew ? "Ikke gemt endnu" : "Alle ændringer er gemt"}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button className="btn-outline" onClick={() => download("full")} title="Hent det 2-sidede datablad som PDF">
            Hent 2-sidet
          </button>
          <button className="btn-outline" onClick={() => download("short")} title="Hent det korte 1-sidede datablad som PDF">
            Hent 1-sidet
          </button>
          <button className="btn-primary" onClick={save} disabled={saving}>
            {saving ? "Gemmer …" : "Gem"}
          </button>
        </div>
      </div>
      {status && (
        <div
          className={`rounded-xl text-sm px-4 py-2.5 border ${
            status.kind === "ok" ? "bg-brand-50 border-brand-100 text-brand-800" : status.kind === "error" ? "bg-red-50 border-red-200 text-red-700" : "bg-white border-surface-line"
          }`}
        >
          {status.text}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,500px)]">
        {/* ---------------- Formular ---------------- */}
        <div className="space-y-5 min-w-0">
          <Section n={1} title="Start med leverandørens datablad" desc="Upload producentens PDF. Generatoren henter selv tekster, tekniske data og billeder – du retter bagefter til.">
            <label
              className={`flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${
                working ? "opacity-60 pointer-events-none" : "border-surface-line hover:border-brand-400 hover:bg-brand-50/40"
              }`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onSupplierFile(e.dataTransfer.files?.[0]);
              }}
            >
              <span className="text-sm font-semibold text-ink">
                {working ? "AI læser databladet … (op til et minut)" : supplier ? supplier.file.name : "Træk leverandørens PDF hertil, eller klik for at vælge"}
              </span>
              <span className="text-[11px] text-ink-mute">
                {working
                  ? [aiBusy ? "Læser tekster og tekniske data …" : "Tekster: færdig", imgBusy ?? "Billeder: færdig"].join(" · ")
                  : "Tekster, tekniske data og billeder hentes automatisk. Tekst-læsning: maks. ca. 3 MB."}
              </span>
              <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => {
                onSupplierFile(e.target.files?.[0]);
                e.target.value = "";
              }} />
            </label>
            {supplier && !working && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn-outline text-xs" onClick={() => runAll(supplier.file, supplier.pdf)}>
                  Udfyld med AI igen
                </button>
                <span className="text-[11px] text-ink-mute self-center">PDF'en bruges kun nu og gemmes ikke.</span>
              </div>
            )}
            {[aiMsg, imgMsg].filter(Boolean).map((m, i) => (
              <div key={i} className={`mt-3 rounded-xl text-sm px-4 py-2.5 border ${m!.kind === "ok" ? "bg-brand-50 border-brand-100 text-brand-800" : "bg-red-50 border-red-200 text-red-700"}`}>
                {m!.text}
              </div>
            ))}
          </Section>

          <Section n={2} title="Produkt">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="sm:col-span-2 space-y-1">
                <span className="label">Produktnavn (overskrift)</span>
                <input className="input" value={ds.name} placeholder="fx Moon 2" onChange={(e) => update((d) => (d.name = e.target.value))} />
              </label>
              <label className="space-y-1">
                <span className="label">Internt varenr./serie (vises ikke)</span>
                <input className="input" value={ds.sku} onChange={(e) => update((d) => (d.sku = e.target.value))} />
              </label>
              <label className="space-y-1">
                <span className="label">Revisionsdato</span>
                <div className="flex gap-2">
                  <input className="input" value={ds.revision} onChange={(e) => update((d) => (d.revision = e.target.value))} />
                  <button className="btn-outline text-xs shrink-0" onClick={() => update((d) => (d.revision = todayDk()))}>
                    I dag
                  </button>
                </div>
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="label">Intern note (vises ikke), fx producent og kontaktperson</span>
                <input className="input" value={ds.internalNote} onChange={(e) => update((d) => (d.internalNote = e.target.value))} />
              </label>
            </div>
          </Section>

          <Section n={3} title="Billeder" desc={supplier ? "Billederne er hentet automatisk. Er et forkert, så brug “Skift” eller “Klip fra PDF”." : "Hentes automatisk, når du uploader leverandørens PDF i trin 1."}>
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {IMAGE_SLOTS.map((s) => (
                <ImageSlotField
                  key={s.slot}
                  slot={s.slot}
                  label={s.label}
                  hint={s.hint}
                  image={ds.images[s.slot]}
                  canCrop={Boolean(supplier)}
                  onChange={(img) => setImage(s.slot, img)}
                  onRequestCrop={() => setCropSlot(s.slot)}
                />
              ))}
            </div>
          </Section>

          <Section n={4} title="Fremhævet nøgletal" desc="Vises i et felt til højre for produktbilledet. Lad feltet stå tomt for at skjule det.">
            <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
              <label className="space-y-1">
                <span className="label">Tal</span>
                <input className="input" value={ds.highlightValue} placeholder="155" maxLength={9} onChange={(e) => update((d) => (d.highlightValue = e.target.value))} />
              </label>
              <label className="space-y-1">
                <span className="label">Tekst under tallet</span>
                <input className="input" value={ds.highlightUnit} placeholder="lumen/watt" maxLength={30} onChange={(e) => update((d) => (d.highlightUnit = e.target.value))} />
              </label>
            </div>
          </Section>

          <Section
            n={5}
            title="Salgspunkter"
            desc="Korte punkter i venstre side af side 1. Overskrift + evt. uddybning. 5-7 punkter er passende."
            right={<span className={`chip ${bulletCount > 8 ? "bg-red-50 text-red-700" : "bg-surface-soft text-ink-soft"}`}>{bulletCount} punkter</span>}
          >
            <div className="space-y-2">
              {ds.bullets.map((b, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="mt-3 w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0" />
                  <div className="grid gap-2 sm:grid-cols-2 flex-1 min-w-0">
                    <input className="input" value={b.title} placeholder="fx Høj effektivitet" onChange={(e) => update((d) => (d.bullets[i].title = e.target.value))} />
                    <input className="input" value={b.detail} placeholder="fx op til 155 lumen/watt (valgfri)" onChange={(e) => update((d) => (d.bullets[i].detail = e.target.value))} />
                  </div>
                  <RowTools
                    onUp={() => update((d) => (d.bullets = move(d.bullets, i, -1)))}
                    onDown={() => update((d) => (d.bullets = move(d.bullets, i, 1)))}
                    onRemove={() => update((d) => d.bullets.splice(i, 1))}
                  />
                </div>
              ))}
              <button className="btn-outline text-xs" onClick={() => update((d) => d.bullets.push({ title: "", detail: "" }))}>
                + Tilføj punkt
              </button>
            </div>
          </Section>

          <Section
            n={6}
            title="Nøgletal"
            desc="Seks felter i to rækker. Øverste linje er en kort etiket, nederste er tallet. Brug 3 eller 6 felter."
            right={<span className="chip bg-surface-soft text-ink-soft">{tilesFilled} af 6</span>}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              {ds.tiles.map((t, i) => (
                <div key={i} className={`rounded-xl p-2.5 space-y-1.5 ${i < 3 ? "bg-brand-500/90" : "bg-brand-200"}`}>
                  <input className="input py-1.5 text-xs" value={t.label} placeholder="Etiket, fx Levetid" onChange={(e) => update((d) => (d.tiles[i].label = e.target.value))} />
                  <input className="input py-1.5 text-xs font-semibold" value={t.value} placeholder="Værdi, fx 100.000 timer" onChange={(e) => update((d) => (d.tiles[i].value = e.target.value))} />
                </div>
              ))}
            </div>
          </Section>

          <Section n={7} title="Ikoner" desc="Vises under nøgletallene. Kun det, der er sat kryds ved eller udfyldt, kommer med.">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="label">Kapslingsklasse</span>
                <input className="input" value={ds.icons.ip} placeholder="IP44" onChange={(e) => update((d) => (d.icons.ip = e.target.value.toUpperCase()))} />
              </label>
              <label className="space-y-1">
                <span className="label">Slagfasthed</span>
                <input className="input" value={ds.icons.ik} placeholder="IK08" onChange={(e) => update((d) => (d.icons.ik = e.target.value.toUpperCase()))} />
              </label>
              <label className="space-y-1">
                <span className="label">Beskyttelsesklasse</span>
                <select className="select" value={ds.icons.protectionClass} onChange={(e) => update((d) => (d.icons.protectionClass = e.target.value as Datasheet["icons"]["protectionClass"]))}>
                  <option value="">Vises ikke</option>
                  <option value="I">Klasse I (jordforbundet)</option>
                  <option value="II">Klasse II (dobbeltisoleret)</option>
                  <option value="III">Klasse III (SELV)</option>
                </select>
              </label>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              {(
                [
                  ["led", "LED"],
                  ["ce", "CE-mærket"],
                  ["dimmable", "Dæmpbar"],
                  ["dali", "DALI"],
                  ["notCoverable", "Må ikke tildækkes med isolering"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-sm text-ink-soft">
                  <input type="checkbox" className="accent-[#9FC34A] w-4 h-4" checked={ds.icons[k]} onChange={(e) => update((d) => (d.icons[k] = e.target.checked))} />
                  {label}
                </label>
              ))}
            </div>
          </Section>

          <Section n={8} title="Tekniske data" desc="Side 2. Tomme linjer kommer ikke med. Flere værdier adskilles med komma.">
            <datalist id="spec-labels">
              {SPEC_LABELS.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <div className="space-y-2">
              {ds.specs.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input className="input w-40 shrink-0" list="spec-labels" value={p.label} placeholder="Betegnelse" onChange={(e) => update((d) => (d.specs[i].label = e.target.value))} />
                  <input className="input flex-1 min-w-0" value={p.value} placeholder="Værdi" onChange={(e) => update((d) => (d.specs[i].value = e.target.value))} />
                  <RowTools
                    onUp={() => update((d) => (d.specs = move(d.specs, i, -1)))}
                    onDown={() => update((d) => (d.specs = move(d.specs, i, 1)))}
                    onRemove={() => update((d) => d.specs.splice(i, 1))}
                  />
                </div>
              ))}
              <button className="btn-outline text-xs" onClick={() => update((d) => d.specs.push({ label: "", value: "" }))}>
                + Tilføj linje
              </button>
            </div>
            <label className="block mt-4 space-y-1">
              <span className="label">OBS-note under tabellen (tom = vises ikke)</span>
              <textarea className="textarea" rows={2} value={ds.specNote} onChange={(e) => update((d) => (d.specNote = e.target.value))} />
            </label>
          </Section>

          <Section
            n={9}
            title="Varianter"
            desc="Valgfrit. En række pr. størrelse eller effekt. Tomme kolonner skjules automatisk."
            right={
              <button className="btn-outline text-xs" onClick={() => setPasteOpen((v) => !v)}>
                Indsæt fra Excel
              </button>
            }
          >
            {pasteOpen && (
              <div className="mb-3 rounded-xl border border-surface-line p-3 bg-surface-soft space-y-2">
                <div className="text-xs text-ink-soft">
                  Kopiér rækker fra Excel med kolonnerne i denne rækkefølge: Varenr., Størrelse, Watt, Lumen, lm/W, Kelvin, Ra.
                </div>
                <textarea className="textarea font-mono text-xs" rows={4} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="Indsæt her (Ctrl+V)" />
                <div className="flex gap-2">
                  <button className="btn-primary text-xs" onClick={applyVariantPaste}>
                    Tilføj rækker
                  </button>
                  <button className="btn-ghost text-xs" onClick={() => setPasteOpen(false)}>
                    Annullér
                  </button>
                </div>
              </div>
            )}
            {ds.variants.length > 0 && (
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-ink-mute">
                      {VARIANT_COLS.map((c) => (
                        <th key={c.key} className="px-1 pb-1 font-medium">
                          {c.label}
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {ds.variants.map((v, i) => (
                      <tr key={i}>
                        {VARIANT_COLS.map((c) => (
                          <td key={c.key} className="px-1 py-0.5">
                            <input
                              className="input px-2 py-1.5 text-xs min-w-[70px]"
                              value={v[c.key]}
                              placeholder={c.ph}
                              onChange={(e) => update((d) => (d.variants[i][c.key] = e.target.value))}
                            />
                          </td>
                        ))}
                        <td>
                          <RowTools
                            onUp={() => update((d) => (d.variants = move(d.variants, i, -1)))}
                            onDown={() => update((d) => (d.variants = move(d.variants, i, 1)))}
                            onRemove={() => update((d) => d.variants.splice(i, 1))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button
              className="btn-outline text-xs mt-2"
              onClick={() => update((d) => d.variants.push({ sku: "", size: "", watt: "", lumen: "", efficacy: "", kelvin: "", cri: "" }))}
            >
              + Tilføj variant
            </button>
          </Section>

          <Section n={10} title="Tilbehør" desc="Valgfrit. Vises som tabel på side 2.">
            <div className="space-y-2">
              {ds.accessories.map((a, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input className="input w-44 shrink-0" value={a.sku} placeholder="Varenr." onChange={(e) => update((d) => (d.accessories[i].sku = e.target.value))} />
                  <input className="input flex-1 min-w-0" value={a.description} placeholder="Beskrivelse" onChange={(e) => update((d) => (d.accessories[i].description = e.target.value))} />
                  <RowTools
                    onUp={() => update((d) => (d.accessories = move(d.accessories, i, -1)))}
                    onDown={() => update((d) => (d.accessories = move(d.accessories, i, 1)))}
                    onRemove={() => update((d) => d.accessories.splice(i, 1))}
                  />
                </div>
              ))}
              <button className="btn-outline text-xs" onClick={() => update((d) => d.accessories.push({ sku: "", description: "" }))}>
                + Tilføj tilbehør
              </button>
            </div>
          </Section>

          <Section
            n={11}
            title="Kort datablad (1 side)"
            desc="Det korte datablad bruger de samme billeder, ikoner og tekniske data. Her er det, der kun står på det korte."
            right={
              <button className="btn-outline text-xs" onClick={() => setFormat("short")}>
                Vis 1-sidet
              </button>
            }
          >
            <div className="text-xs text-ink-soft mb-2">
              Lysdata i de grønne felter. Lad et felt stå tomt for at bruge spændet for alle varianter (vist med gråt).
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SHORT_FIELDS.map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="label">{f.label}</span>
                  <input
                    className="input"
                    value={ds.shortData[f.key]}
                    placeholder={autoShort[f.key] || f.ph}
                    onChange={(e) => update((d) => (d.shortData[f.key] = e.target.value))}
                  />
                </label>
              ))}
            </div>
            <label className="block mt-4 space-y-1">
              <span className="label">Ekstra noter (tom = vises ikke)</span>
              <textarea
                className="textarea"
                rows={2}
                value={ds.extraNote}
                placeholder="fx Leveres inkl. 2 meter netledning og 2 meter wireophæng."
                onChange={(e) => update((d) => (d.extraNote = e.target.value))}
              />
            </label>
            <div className="text-[11px] text-ink-mute mt-1">OBS-noten fra trin 8 vises under ekstra noter.</div>
          </Section>
        </div>

        {/* ---------------- Forhåndsvisning ---------------- */}
        <aside className="min-w-0">
          <div className="xl:sticky xl:top-24 space-y-4">
            <div className="card p-4">
              <DatasheetPreview ref={previewRef} ds={ds} onWarnings={setWarnings} format={format} onFormat={setFormat} />
            </div>

            {(warnings.length > 0 || proofHits.length > 0) && (
              <div className="card p-4 space-y-3">
                <div className="font-semibold text-ink text-sm">Tjek før du henter</div>
                {warnings.length > 0 && (
                  <ul className="space-y-1.5">
                    {warnings.map((w, i) => (
                      <li key={i} className="text-xs text-ink-soft flex gap-2">
                        <span className="text-amber-500">●</span>
                        {w}
                      </li>
                    ))}
                  </ul>
                )}
                {proofHits.length > 0 && (
                  <div className="border-t border-surface-line pt-3">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="text-xs font-semibold text-ink">Sprog og tegnsætning ({proofHits.length})</div>
                      <button className="btn-primary text-xs px-3 py-1.5" onClick={() => update((d) => Object.assign(d, applyAllFixes(d)))}>
                        Ret alle
                      </button>
                    </div>
                    <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                      {proofHits.map((h, i) => (
                        <li key={i} className="text-xs text-ink-soft">
                          <span className="font-medium text-ink">{h.field}:</span> “{h.text}” – {h.rule.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {cropSlot && supplier && (
        <PdfCropper
          pdf={supplier.pdf}
          title={IMAGE_SLOTS.find((s) => s.slot === cropSlot)?.label ?? ""}
          onCancel={() => setCropSlot(null)}
          onCrop={onCropped}
        />
      )}
    </div>
  );
}
