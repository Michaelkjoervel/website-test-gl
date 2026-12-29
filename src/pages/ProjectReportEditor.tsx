import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../components/AuthProvider";
import {
  MATERIALS,
  MAX_INSTALLERS,
  MAX_ROWS,
  TEMPLATE_LINES,
  TEMPLATE_LINE_WIDTH,
  diffFields,
  fieldsOf,
  initialsFromEmail,
  newReport,
  normalizeFields,
  normalizeReport,
  reportTitle,
  wrapLines,
  type PrCompany,
  type PrFields,
  type ProjectReport,
  type YesNo,
} from "../lib/projektrapport/types";
import { checkReport, countLevels, reportSummary, type CheckItem } from "../lib/projektrapport/check";
import { primeSpeech, setSpeakEnabled, speak, speakEnabled, speechSupported, stopSpeaking } from "../lib/projektrapport/speech";
import { ApiError, fillReport, lookupCompany, proffUrl, transcribe } from "../lib/projektrapport/api";
import { pendingStore, type PendingRecording } from "../lib/projektrapport/pending";
import { projectReportStore } from "../lib/projektrapport/store";
import { MAX_SECONDS, formatSeconds, useRecorder, type RecordingInfo } from "../lib/projektrapport/recorder";
import { downloadReportXlsx } from "../lib/projektrapport/xlsx";
import { downloadReportPdf } from "../lib/projektrapport/pdf";

const SELLER_KEY = "gl.pr.seller";

type Phase = "idle" | "transcribing" | "filling" | "cvr";

const PHASE_TEXT: Record<Phase, string> = {
  idle: "",
  transcribing: "Omsætter tale til tekst …",
  filling: "Udfylder rapporten …",
  cvr: "Henter virksomhedsoplysninger fra CVR …",
};

const DRAFT_KEY = "gl.pr.draft.v1";
function readDraft(): ProjectReport | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? normalizeReport(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function writeDraft(r: ProjectReport) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(r));
  } catch {
    /* fuldt lager – kladden er kun en sikkerhedsnet */
  }
}
function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
}

const hasContent = (r: PrFields) => diffFields(r, { ...normalizeFields({}), seller: r.seller }).length > 0;

export function ProjectReportEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isNew = !id || id === "ny";

  const [report, setReport] = useState<ProjectReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const [lastChangeCount, setLastChangeCount] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [showTyping, setShowTyping] = useState(false);
  const [cvrUndo, setCvrUndo] = useState<Partial<PrFields> | null>(null);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [summary, setSummary] = useState<{ screen: string; spoken: string } | null>(null);
  const [summaryDue, setSummaryDue] = useState(false);
  const [speakOn, setSpeakOn] = useState(() => speakEnabled());

  const reportRef = useRef<ProjectReport | null>(null);
  reportRef.current = report;
  const savedOnce = useRef(!isNew);

  // ── Indlæsning ──
  useEffect(() => {
    let alive = true;
    setLoadError(null);
    if (isNew) {
      const seller = localStorage.getItem(SELLER_KEY) || initialsFromEmail(user?.email);
      setReport(newReport(seller));
      savedOnce.current = false;
      // Er en ny rapport aldrig blevet gemt (fx ingen dækning), men har den en
      // ventende optagelse, så gendan den, så optagelsen ikke bliver forældreløs.
      const draft = readDraft();
      if (draft) {
        pendingStore
          .forReport(draft.id)
          .then((list) => {
            if (!alive) return;
            if (list.length) {
              setReport(draft);
              setNotice("Din ikke-gemte rapport er gendannet, og den ventende optagelse sendes, så snart der er forbindelse.");
            } else clearDraft();
          })
          .catch(() => undefined);
      }
      return () => {
        alive = false;
      };
    }
    projectReportStore
      .get(id!)
      .then((r) => {
        if (!alive) return;
        if (!r) setLoadError("Projektrapporten blev ikke fundet. Den kan være slettet.");
        else setReport(r);
      })
      .catch((e) => alive && setLoadError(e instanceof Error ? e.message : "Kunne ikke hente rapporten."));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ── Gem ──
  const save = useCallback(async () => {
    const r = reportRef.current;
    if (!r) return;
    setSaveState("saving");
    try {
      await projectReportStore.save(r);
      if (r.seller.trim()) localStorage.setItem(SELLER_KEY, r.seller.trim());
      setSaveState("saved");
      setSaveError(null);
      if (!savedOnce.current) {
        savedOnce.current = true;
        navigate(`/projektrapport/${r.id}`, { replace: true });
      }
    } catch (e) {
      setSaveState("error");
      setSaveError(e instanceof Error ? e.message : "Kunne ikke gemme.");
    }
  }, [navigate]);

  // En ny rapport, der endnu ikke er gemt, holdes som kladde på enheden.
  useEffect(() => {
    if (!report) return;
    if (savedOnce.current) clearDraft();
    else writeDraft(report);
  }, [report, saveState]);

  // Autogem kort efter hver ændring (kun når rapporten har indhold).
  useEffect(() => {
    if (!report || saveState !== "dirty") return;
    if (!savedOnce.current && !hasContent(report)) return;
    const t = window.setTimeout(save, 1200);
    return () => window.clearTimeout(t);
  }, [report, saveState, save]);

  const update = useCallback((patch: Partial<ProjectReport>) => {
    setReport((r) => (r ? { ...r, ...patch } : r));
    setSaveState("dirty");
  }, []);

  const setField = useCallback(
    <K extends keyof PrFields>(key: K, value: PrFields[K]) => {
      update({ [key]: value } as Partial<ProjectReport>);
      setHighlight((h) => {
        if (!h.has(key)) return h;
        const n = new Set(h);
        n.delete(key);
        return n;
      });
    },
    [update],
  );

  // ── CVR ──
  const applyCompany = useCallback(
    (c: PrCompany, base: ProjectReport, overwrite: boolean) => {
      const patch: Partial<PrFields> = {};
      const zipCity = `${c.zip} ${c.city}`.trim();
      if (!base.customerName.trim() && c.name) patch.customerName = c.name;
      if ((overwrite || !base.cvr.trim()) && c.cvr && c.cvr !== base.cvr.trim()) patch.cvr = c.cvr;
      if ((overwrite || !base.address.trim()) && c.address && c.address !== base.address) patch.address = c.address;
      if ((overwrite || !base.zipCity.trim()) && zipCity && zipCity !== base.zipCity) patch.zipCity = zipCity;
      const undo: Partial<PrFields> = {};
      for (const k of Object.keys(patch) as (keyof PrFields)[]) (undo as Record<string, unknown>)[k] = base[k];
      setCvrUndo(Object.keys(undo).length ? undo : null);
      update({ ...patch, company: c });
      setHighlight((h) => new Set([...h, ...Object.keys(patch)]));
    },
    [update],
  );

  const runCvr = useCallback(
    async (query: string, base: ProjectReport, overwrite = false) => {
      setPhase("cvr");
      try {
        const c = await lookupCompany(query);
        applyCompany(c, base, overwrite);
      } catch (e) {
        setError(`CVR-opslag: ${e instanceof Error ? e.message : "fejlede."}`);
      } finally {
        setPhase("idle");
      }
    },
    [applyCompany],
  );

  const manualCvr = () => {
    const r = reportRef.current;
    if (!r) return;
    const q = /^\d{8}$/.test(r.cvr.trim()) ? r.cvr.trim() : r.customerName.trim();
    if (!q) {
      setError("Skriv et CVR-nummer eller et kundenavn først.");
      return;
    }
    setError(null);
    // Manuelt opslag må gerne overskrive CVR, adresse og postnr./by.
    runCvr(q, r, true);
  };

  const undoCvr = () => {
    if (cvrUndo) update({ ...cvrUndo, company: null });
    else update({ company: null });
    setCvrUndo(null);
  };

  // ── Tekst → rapport ──
  // Kaster fejlen videre, så køen af ventende optagelser kan afgøre, om der
  // skal prøves igen (ingen dækning) eller gives op (fx ingen tale hørt).
  const applyText = useCallback(
    async (text: string, source: "tale" | "tekst") => {
      const snapshot = reportRef.current;
      if (!snapshot) return;
      setPhase("filling");
      const before = fieldsOf(snapshot);
      const open = checkReport(snapshot).filter((i) => i.level === "mangler").map((i) => ({ id: i.id, text: i.text }));
      const res = await fillReport(text, before, open, snapshot.deferred);
      const after = normalizeFields(res.report as Partial<Record<keyof PrFields, unknown>>, before);
      const changed = diffFields(before, after);
      const current = reportRef.current ?? snapshot;
      const patch: Partial<ProjectReport> = {};
      for (const k of changed) (patch as Record<string, unknown>)[k] = after[k];
      const next: ProjectReport = {
        ...current,
        ...patch,
        transcript: [...current.transcript, { at: new Date().toISOString(), text, source }],
        aiNotes: res.notes ?? [],
        followUps: res.followUps ?? [],
        deferred: Array.isArray(res.deferred) ? res.deferred : current.deferred,
      };
      reportRef.current = next;
      setReport(next);
      setSaveState("dirty");
      setHighlight(new Set(changed));
      setLastChangeCount(changed.length);

      // Hent de gængse virksomhedsoplysninger automatisk.
      const needsCompany = !next.address.trim() || !next.zipCity.trim() || !next.cvr.trim();
      const query = /^\d{8}$/.test(next.cvr.trim()) ? next.cvr.trim() : next.customerName.trim();
      const alreadyLooked = next.company && (next.company.cvr === next.cvr.trim() || next.company.name === next.customerName.trim());
      if (needsCompany && query && !alreadyLooked) await runCvr(query, next);
    },
    [runCvr],
  );

  // ── Ventende optagelser (gemt på enheden, indtil de er sendt) ──
  const [pending, setPending] = useState<PendingRecording[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const processingRef = useRef(false);

  const refreshPending = useCallback(async () => {
    const r = reportRef.current;
    if (!r) return;
    try {
      setPending(await pendingStore.forReport(r.id));
    } catch {
      /* intet lokalt lager – så er der heller intet i kø */
    }
  }, []);


  /** Send én optagelse: tale → tekst → udfyldning. Fejler det, bliver den liggende. */
  const processOne = useCallback(
    async (p: PendingRecording, persisted: boolean) => {
      setError(null);
      try {
        let text = p.text;
        if (!text && p.blob) {
          setPhase("transcribing");
          text = await transcribe(p.blob);
          // Teksten er nu sikret: gem den i stedet for lyden.
          p = { ...p, text, blob: undefined };
          if (persisted) await pendingStore.put(p).catch(() => undefined);
        }
        if (text) await applyText(text, p.source);
        if (persisted) await pendingStore.remove(p.id).catch(() => undefined);
        setNotice(null);
        setSummaryDue(true);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Det kunne ikke sendes.";
        const retry = e instanceof ApiError ? e.retryable : !(e instanceof ApiError);
        if (retry && persisted) {
          await pendingStore.put({ ...p, attempts: p.attempts + 1, lastError: msg }).catch(() => undefined);
          speak(
            e instanceof ApiError && e.offline
              ? "Ingen dækning. Det, du har sagt, er gemt og sendes, når der er forbindelse igen."
              : "Det kunne ikke sendes endnu. Det er gemt, og der prøves igen automatisk.",
          );
          setNotice(
            e instanceof ApiError && e.offline
              ? "Ingen dækning lige nu. Det, du har sagt, er gemt på enheden og sendes automatisk, når der er forbindelse igen."
              : `Det kunne ikke sendes endnu (${msg}). Det er gemt på enheden, og der prøves igen automatisk.`,
          );
        } else {
          if (persisted) await pendingStore.remove(p.id).catch(() => undefined);
          setError(msg);
          speak(`Der skete en fejl. ${msg}`);
          // Teksten må ikke gå tabt: læg den i tekstfeltet, så den kan rettes og sendes igen.
          if (p.text) {
            setTyped((t) => (t ? `${t}\n\n${p.text}` : p.text!));
            setShowTyping(true);
          }
        }
        return false;
      } finally {
        setPhase("idle");
      }
    },
    [applyText],
  );

  /** Send alle ventende optagelser i rækkefølge. */
  const flushPending = useCallback(async () => {
    const r = reportRef.current;
    if (!r || processingRef.current) return;
    processingRef.current = true;
    try {
      // Tag én ad gangen, så optagelser, der kommer til undervejs, også sendes.
      for (let guard = 0; guard < 50; guard++) {
        const list = await pendingStore.forReport(r.id).catch(() => [] as PendingRecording[]);
        if (!list.length) break;
        const ok = await processOne(list[0], true);
        await refreshPending();
        if (!ok) break;
      }
    } finally {
      processingRef.current = false;
      refreshPending();
    }
  }, [processOne, refreshPending]);

  // Når rapporten åbnes: send det, der venter, med det samme.
  useEffect(() => {
    if (!report?.id) return;
    refreshPending().then(() => flushPending());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report?.id]);

  /** Ny optagelse eller tekst: gem den på enheden FØRST, og send den så. */
  const enqueue = useCallback(
    async (item: { blob?: Blob; text?: string; source: "tale" | "tekst" }) => {
      const r = reportRef.current;
      if (!r) return;
      let rec: PendingRecording | null = null;
      try {
        rec = await pendingStore.add({ reportId: r.id, ...item });
      } catch {
        rec = null; // Intet lokalt lager (fx privat browsing): send direkte.
      }
      if (!rec) {
        await processOne({ id: "direkte", reportId: r.id, createdAt: new Date().toISOString(), attempts: 0, ...item }, false);
        return;
      }
      await refreshPending();
      await flushPending();
    },
    [processOne, flushPending, refreshPending],
  );

  const onRecorded = useCallback(
    (blob: Blob, info: RecordingInfo) => {
      if (info.interrupted) {
        setNotice(
          `Optagelsen stoppede, fordi skærmen låste, telefonen ringede, eller du skiftede app. Det, du nåede at sige (${formatSeconds(info.seconds)}), er gemt og bliver sendt.`,
        );
      }
      enqueue({ blob, source: "tale" });
    },
    [enqueue],
  );

  const rec = useRecorder(onRecorded);
  const busy = phase !== "idle" || rec.state === "stopping";

  // Prøv igen automatisk: når forbindelsen kommer tilbage, og hvert 30. sekund.
  useEffect(() => {
    if (!pending.length) return;
    const tryNow = () => {
      if (document.visibilityState === "visible" && rec.state === "idle" && phase === "idle") flushPending();
    };
    window.addEventListener("online", tryNow);
    document.addEventListener("visibilitychange", tryNow);
    const t = window.setInterval(tryNow, 30_000);
    return () => {
      window.removeEventListener("online", tryNow);
      document.removeEventListener("visibilitychange", tryNow);
      window.clearInterval(t);
    };
  }, [pending.length, rec.state, phase, flushPending]);

  // Gem igen, når forbindelsen kommer tilbage (fx efter en tur uden dækning).
  useEffect(() => {
    const retrySave = () => {
      if (saveState === "error") save();
    };
    window.addEventListener("online", retrySave);
    const t = saveState === "error" ? window.setInterval(retrySave, 30_000) : undefined;
    return () => {
      window.removeEventListener("online", retrySave);
      if (t) window.clearInterval(t);
    };
  }, [saveState, save]);

  // Advar, hvis man lukker siden midt i en optagelse.
  useEffect(() => {
    if (rec.state !== "recording") return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [rec.state]);

  const discardPending = async (p: PendingRecording) => {
    if (!window.confirm("Slet den ventende optagelse? Det, du sagde i den, går tabt.")) return;
    await pendingStore.remove(p.id).catch(() => undefined);
    refreshPending();
  };

  const submitTyped = async () => {
    const t = typed.trim();
    if (!t) return;
    setTyped("");
    await enqueue({ text: t, source: "tekst" });
  };

  // ── Mangler ──
  const checks = useMemo(() => (report ? checkReport(report) : []), [report]);
  const counts = countLevels(checks);

  // ── Opsummering og oplæsning efter hver optagelse ──
  useEffect(() => {
    if (!summaryDue || !report || phase !== "idle") return;
    const text = reportSummary(checkReport(report));
    setSummary(text);
    setSummaryDue(false);
    speak(text.spoken);
  }, [summaryDue, report, phase]);

  const setDeferred = (id: string, on: boolean) => {
    const cur = reportRef.current?.deferred ?? [];
    update({ deferred: on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id) });
  };

  const deferAll = () => {
    const ids = checks.filter((c) => c.level === "mangler").map((c) => c.id);
    const cur = reportRef.current?.deferred ?? [];
    update({ deferred: [...new Set([...cur, ...ids])] });
    setSummaryDue(true);
  };

  const focusField = (field: string) => {
    const el = document.getElementById(`pr-${field}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const input = el.querySelector("input, textarea, button") as HTMLElement | null;
    window.setTimeout(() => input?.focus({ preventScroll: true }), 350);
  };

  const applyFix = (item: CheckItem) => {
    if (!item.fix) return;
    update(item.fix.patch as Partial<ProjectReport>);
    setHighlight((h) => new Set([...h, ...Object.keys(item.fix!.patch)]));
  };

  // ── Eksport ──
  const exportAs = async (kind: "xlsx" | "pdf") => {
    if (!report) return;
    if (counts.mangler > 0 && !window.confirm(`Der mangler stadig ${counts.mangler} ${counts.mangler === 1 ? "oplysning" : "oplysninger"}. Vil du hente rapporten alligevel?`)) return;
    setExporting(kind);
    try {
      if (saveState !== "saved") await save();
      if (kind === "xlsx") await downloadReportXlsx(report);
      else downloadReportPdf(report);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Eksporten fejlede.");
    } finally {
      setExporting(null);
    }
  };

  const remove = async () => {
    if (!report) return;
    if (!window.confirm("Slet denne projektrapport? Det kan ikke fortrydes.")) return;
    try {
      if (savedOnce.current) await projectReportStore.remove(report.id);
      navigate("/projektrapporter");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kunne ikke slette.");
    }
  };

  if (loadError) {
    return (
      <div className="card p-8 text-center space-y-3">
        <div className="font-semibold text-ink">{loadError}</div>
        <Link to="/projektrapporter" className="btn-outline">
          Tilbage til projektrapporter
        </Link>
      </div>
    );
  }
  if (!report) return <div className="text-sm text-ink-mute">Henter projektrapport …</div>;

  // Små hjælpere, der binder felterne til rapporten.
  const hl = (k: string) => highlight.has(k);
  const T = (k: keyof PrFields, label: string, opts: { placeholder?: string; className?: string; type?: string } = {}) => (
    <TextInput
      id={k}
      label={label}
      value={report[k] as string}
      onChange={(v) => setField(k, v as never)}
      highlighted={hl(k)}
      placeholder={opts.placeholder}
      className={opts.className}
      type={opts.type}
    />
  );
  const YN = (k: keyof PrFields, label: string, hint?: string) => (
    <YesNoInput id={k} label={label} hint={hint} value={report[k] as YesNo} onChange={(v) => setField(k, v as never)} highlighted={hl(k)} />
  );

  return (
    <div className="space-y-6">
      {/* ── Topbjælke ── */}
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/projektrapporter" className="btn-ghost px-2 py-1 text-xs">
          ← Alle rapporter
        </Link>
        <h2 className="text-lg font-semibold text-ink truncate min-w-0">{reportTitle(report)}</h2>
        <span className="text-[11px] text-ink-mute">
          {saveState === "saving"
            ? "Gemmer …"
            : saveState === "dirty"
              ? "Ikke gemt endnu"
              : saveState === "error"
                ? "Kunne ikke gemme"
                : savedOnce.current
                  ? "Gemt"
                  : "Ikke gemt"}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="btn-outline" onClick={save} disabled={saveState === "saving"}>
            Gem
          </button>
          <button className="btn-outline" onClick={() => exportAs("pdf")} disabled={exporting !== null}>
            {exporting === "pdf" ? "Laver PDF …" : "Hent PDF"}
          </button>
          <button className="btn-primary" onClick={() => exportAs("xlsx")} disabled={exporting !== null}>
            {exporting === "xlsx" ? "Laver Excel …" : "Hent Excel"}
          </button>
        </div>
      </div>
      {saveError && <Alert tone="error">{saveError}</Alert>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
        <div className="space-y-6 min-w-0">
          {/* ── Indtal ── */}
          <div className="card p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5">
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  primeSpeech();
                  if (rec.state === "recording") rec.stop();
                  else {
                    setSummary(null);
                    rec.start();
                  }
                }}
                disabled={busy && rec.state !== "recording"}
                className={`relative shrink-0 w-20 h-20 rounded-full flex items-center justify-center text-white transition-all focus:outline-none focus:ring-4 focus:ring-brand-200 disabled:opacity-50 ${
                  rec.state === "recording" ? "bg-red-500 hover:bg-red-600" : "bg-brand-500 hover:bg-brand-600"
                }`}
                aria-label={rec.state === "recording" ? "Stop optagelsen" : "Start optagelse"}
                style={rec.state === "recording" ? { boxShadow: `0 0 0 ${4 + rec.level * 14}px rgba(239,68,68,0.18)` } : undefined}
              >
                {rec.state === "recording" ? <StopIcon /> : <MicIcon />}
              </button>
              <div className="min-w-0 flex-1">
                {rec.state === "recording" ? (
                  <>
                    <div className="font-semibold text-ink">Optager … {formatSeconds(rec.seconds)}</div>
                    <p className="text-sm text-ink-soft mt-1">
                      Fortæl frit om projektet. Tryk igen, når du er færdig. Optagelsen stopper automatisk efter {MAX_SECONDS / 60} minutter.
                    </p>
                  </>
                ) : busy ? (
                  <div className="flex items-center gap-2 font-semibold text-ink">
                    <Spinner /> {PHASE_TEXT[phase] || "Afslutter optagelsen …"}
                  </div>
                ) : (
                  <>
                    <div className="font-semibold text-ink">{report.transcript.length ? "Indtal mere" : "Fortæl om projektet"}</div>
                    <p className="text-sm text-ink-soft mt-1">
                      {report.transcript.length
                        ? "Indtal det, der mangler, eller ret noget: “Kontaktpersonen hedder Mette Hansen, og DG skal være 40.”"
                        : "Tryk på mikrofonen, og fortæl om kunden, projektet, installatøren, ønskerne og det materiale, der skal udføres. Virksomhedsoplysninger hentes automatisk fra CVR."}
                    </p>
                  </>
                )}
                {lastChangeCount !== null && !busy && rec.state === "idle" && (
                  <div className="mt-2 text-xs text-brand-700">
                    {lastChangeCount === 0
                      ? "AI'en fandt ingen nye oplysninger i det, du sagde."
                      : `AI'en har udfyldt eller rettet ${lastChangeCount} ${lastChangeCount === 1 ? "felt" : "felter"}. De er markeret med grønt.`}
                  </div>
                )}
              </div>
              <button className="btn-ghost text-xs self-start sm:self-center" onClick={() => setShowTyping((s) => !s)} disabled={busy}>
                {showTyping ? "Skjul tekstfelt" : "Skriv i stedet"}
              </button>
            </div>

            {showTyping && (
              <div className="mt-4 space-y-2">
                <textarea
                  className="textarea min-h-[90px]"
                  placeholder="Skriv eller indsæt noter om projektet, fx fra en mail eller et mødereferat …"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  disabled={busy}
                />
                <div className="flex justify-end">
                  <button className="btn-primary" onClick={submitTyped} disabled={busy || !typed.trim()}>
                    Udfyld rapporten
                  </button>
                </div>
              </div>
            )}

            {rec.state === "recording" && (
              <div className="mt-3 text-[11px] text-ink-mute">
                {rec.wakeLock === "on"
                  ? "Skærmen holdes tændt, mens du optager. Lad appen være åben, indtil du trykker stop."
                  : rec.wakeLock === "unsupported"
                    ? "Din telefon kan ikke holde skærmen tændt automatisk. Slå automatisk skærmlås fra, mens du optager, ellers stopper optagelsen, når skærmen låser."
                    : null}
              </div>
            )}

            {summary && rec.state === "idle" && !busy && (
              <div
                className={`mt-4 rounded-xl border px-4 py-3 text-sm ${counts.mangler ? "border-amber-200 bg-amber-50 text-amber-900" : "border-brand-200 bg-brand-50 text-ink"}`}
                aria-live="polite"
              >
                <div>{summary.screen}</div>
                <div className="mt-2 flex flex-wrap gap-3 text-xs">
                  {speechSupported() && (
                    <button className="underline" onClick={() => speak(summary.spoken)}>
                      Læs op igen
                    </button>
                  )}
                  {counts.mangler > 0 && (
                    <button className="underline" onClick={deferAll}>
                      Resten udfyldes senere
                    </button>
                  )}
                  <button className="underline lg:hidden" onClick={() => document.getElementById("pr-missing")?.scrollIntoView({ behavior: "smooth" })}>
                    Vis listen
                  </button>
                </div>
              </div>
            )}

            {notice && (
              <div className="mt-4">
                <Alert tone="info">{notice}</Alert>
              </div>
            )}

            {pending.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-amber-900">
                      {pending.length === 1 ? "1 optagelse venter på at blive sendt" : `${pending.length} optagelser venter på at blive sendt`}
                    </div>
                    <div className="text-xs text-amber-800 mt-0.5">
                      Den er gemt på enheden og sendes automatisk, når der er dækning. Lukker du siden, sendes den, næste gang du åbner rapporten.
                    </div>
                  </div>
                  <button className="btn-outline text-xs px-2.5 py-1.5" onClick={() => {
                      primeSpeech();
                      flushPending();
                    }} disabled={busy || rec.state === "recording"}>
                    Send nu
                  </button>
                </div>
                <ul className="mt-2 space-y-1">
                  {pending.map((p) => (
                    <li key={p.id} className="flex items-center gap-2 text-xs text-amber-900">
                      <span className="min-w-0 flex-1 truncate">
                        {new Date(p.createdAt).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })} ·{" "}
                        {p.text ? "omsat til tekst, mangler udfyldning" : p.source === "tale" ? "lydoptagelse" : "tekst"}
                        {p.attempts > 0 ? ` · forsøgt ${p.attempts} ${p.attempts === 1 ? "gang" : "gange"}` : ""}
                      </span>
                      <button className="hover:text-red-600 underline" onClick={() => discardPending(p)}>
                        Slet
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(rec.error || error) && (
              <div className="mt-4">
                <Alert tone="error">{rec.error || error}</Alert>
              </div>
            )}

            {report.company && (
              <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-ink">Fundet i CVR: {report.company.name}</div>
                    <div className="text-ink-soft text-xs mt-0.5">
                      {[
                        `CVR ${report.company.cvr}`,
                        [report.company.address, `${report.company.zip} ${report.company.city}`.trim()].filter(Boolean).join(", "),
                        report.company.industry,
                        report.company.employees ? `${report.company.employees} ansatte` : "",
                        report.company.phone ? `tlf. ${report.company.phone}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    {report.company.ended && <div className="text-xs text-red-600 mt-1">Bemærk: Virksomheden er ophørt ifølge CVR.</div>}
                    <div className="text-[11px] text-ink-mute mt-1">Tjek, at det er den rigtige virksomhed. Kun tomme felter er udfyldt.</div>
                  </div>
                  <div className="flex gap-1.5">
                    <a className="btn-outline text-xs px-2.5 py-1.5" href={proffUrl(report.company.cvr || report.company.name)} target="_blank" rel="noreferrer">
                      Åbn på Proff
                    </a>
                    <button className="btn-ghost text-xs px-2.5 py-1.5" onClick={undoCvr}>
                      Forkert virksomhed
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(report.aiNotes.length > 0 || report.followUps.length > 0) && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {report.followUps.length > 0 && (
                  <div className="rounded-xl bg-surface-soft border border-surface-line px-4 py-3">
                    <div className="text-xs font-semibold text-ink-soft uppercase tracking-wider">Gode spørgsmål at afklare</div>
                    <ul className="mt-1.5 space-y-1 text-sm text-ink list-disc pl-4">
                      {report.followUps.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {report.aiNotes.length > 0 && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3">
                    <div className="text-xs font-semibold text-amber-800 uppercase tracking-wider">AI'en er i tvivl om</div>
                    <ul className="mt-1.5 space-y-1 text-sm text-amber-900 list-disc pl-4">
                      {report.aiNotes.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {report.transcript.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-ink-soft text-xs font-medium">Det, du har indtalt ({report.transcript.length})</summary>
                <div className="mt-2 space-y-2">
                  {report.transcript.map((t, i) => (
                    <div key={i} className="rounded-lg bg-surface-soft px-3 py-2">
                      <div className="text-[11px] text-ink-mute">
                        {new Date(t.at).toLocaleString("da-DK", { dateStyle: "short", timeStyle: "short" })} · {t.source === "tale" ? "indtalt" : "skrevet"}
                      </div>
                      <div className="text-ink-soft whitespace-pre-wrap">{t.text}</div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          {/* ── Projektinformation ── */}
          <Section title="Projektinformation">
            <div className="grid gap-3 sm:grid-cols-2">
              {T("customerName", "Kundenavn")}
              {T("seller", "Sælger (initialer)", { placeholder: "Fx KMA" })}
              {T("projectName", "Projektnavn", { placeholder: "Fx Bygning DF, tankhaller" })}
              {T("deadline", "Kundedeadline", { type: "date" })}
              {T("projectPath", "Sti til projekt", { placeholder: "Fx G:\\Kunder\\Novo Nordisk" })}
              {T("desiredDg", "Ønsket DG %", { placeholder: "Fx 45 eller 30-35" })}
              {T("address", "Adresse")}
              {T("zipCity", "Postnr. og by", { placeholder: "Fx 4400 Kalundborg" })}
              <div id="pr-cvr" className="space-y-1">
                <div className="label">CVR-nummer</div>
                <div className="flex gap-2">
                  <input
                    className={`input ${hl("cvr") ? HL : ""}`}
                    value={report.cvr}
                    inputMode="numeric"
                    onChange={(e) => setField("cvr", e.target.value)}
                    placeholder="8 cifre"
                  />
                  <button className="btn-outline shrink-0 px-3" onClick={manualCvr} disabled={busy} title="Hent navn og adresse fra CVR">
                    Slå op
                  </button>
                </div>
              </div>
              {T("contactPerson", "Kontaktperson")}
              {T("contactInfo", "Kontaktpersonens telefon/e-mail")}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mt-4">
              {YN("newCustomer", "Ny kunde")}
              <div>
                {YN("proffChecked", "Kontrolleret på Proff")}
                {(report.cvr.trim() || report.customerName.trim()) && (
                  <a className="text-[11px] text-brand-700 hover:underline" href={proffUrl(report.cvr.trim() || report.customerName)} target="_blank" rel="noreferrer">
                    Åbn kunden på Proff ↗
                  </a>
                )}
              </div>
              {YN("crmCreated", "Oprettet i CRM")}
              {YN("crmContact", "Kontakt i CRM")}
            </div>
          </Section>

          {/* ── Installatører ── */}
          <Section title="Installatørinformation" hint="Installatør som kunde eller som interessent i projektet, fx montør.">
            <div id="pr-installers" className={`space-y-3 ${hl("installers") ? "rounded-xl ring-2 ring-brand-300 p-2 -m-2" : ""}`}>
              {report.installers.map((ins, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1.4fr_1fr_auto_110px_auto] items-end">
                  <TextInput id={`ins${i}name`} label="Navn" value={ins.name} onChange={(v) => setInstaller(i, { name: v })} />
                  <TextInput id={`ins${i}contact`} label="Kontaktperson" value={ins.contact} onChange={(v) => setInstaller(i, { contact: v })} />
                  <YesNoInput id={`ins${i}offer`} label="Tilbud projekt" value={ins.offer} onChange={(v) => setInstaller(i, { offer: v })} />
                  <TextInput id={`ins${i}discount`} label="Rabat %" value={ins.discount} onChange={(v) => setInstaller(i, { discount: v })} placeholder="Fx 20" />
                  <button className="btn-ghost px-2 py-2 text-xs hover:text-red-600" onClick={() => removeRow("installers", i)} aria-label="Fjern installatør">
                    Fjern
                  </button>
                </div>
              ))}
              {report.installers.length < MAX_INSTALLERS && (
                <button className="btn-outline text-xs" onClick={() => setField("installers", [...report.installers, { name: "", contact: "", offer: "", discount: "" }])}>
                  + Tilføj installatør
                </button>
              )}
            </div>
          </Section>

          {/* ── Opmåling ── */}
          <Section title="Opmåling">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {YN("surveyWanted", "Opmåling ønskes", "Ja = opmåling af intern ønskes")}
            </div>
            {report.surveyWanted === "Ja" && (
              <div className="grid gap-3 sm:grid-cols-2 mt-4">
                {T("surveyLocation", "Lokation", { placeholder: "Fx Novo Nordisk, bygning DF" })}
                {T("surveyAddress", "Adresse")}
                {T("surveyZip", "Postnr.")}
                {T("surveyCity", "By")}
                {T("surveyContact", "Kontaktperson (tlf. eller e-mail)", { className: "sm:col-span-2" })}
              </div>
            )}
            <div className="mt-4 label">Afleveret materiale</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mt-1.5">
              {YN("deliveredDwg", "DWG-tegninger")}
              {YN("deliveredSketches", "Skitser med armaturer")}
              {YN("deliveredPdf", "PDF-tegninger")}
              {YN("deliveredPhotos", "Billeder")}
            </div>
          </Section>

          {/* ── Beskrivelse ── */}
          <Section title="Beskrivelse af projekt" hint="Etaper, lokalernes brug, særlige hensyn (fx IP-klasse eller Atex) og prioriteringer.">
            <LongText id="description" value={report.description} onChange={(v) => setField("description", v)} highlighted={hl("description")} />
            <div className="grid gap-3 sm:grid-cols-2 mt-4">
              {T("wishPayback", "Ønsker/krav til tilbagebetaling")}
              {T("wishBudget", "Ønsker/krav til budget")}
              {T("wishIp", "Ønsker/krav til IP-klasse")}
              {T("wishReplacement", "Ønsker/krav til 1:1 eller reduktion")}
            </div>
          </Section>

          {/* ── Funktion ── */}
          <Section title="Funktionsbeskrivelse" hint="Sensorer, styring, tryk, montage, armaturdesign og eksisterende nødbelysning.">
            <LongText id="functionDescription" value={report.functionDescription} onChange={(v) => setField("functionDescription", v)} highlighted={hl("functionDescription")} />
            <div className="grid gap-3 sm:grid-cols-2 mt-4">
              {T("control", "Ønsker/krav til lysstyring", { placeholder: "Fx MasterConnect" })}
              {T("colorTemp", "Ønsker/krav til lysfarve", { placeholder: "Fx 4000K eller Tunable White" })}
              {T("otherFunctions", "Ønsker/krav til andre funktioner", { placeholder: "Fx dashboard" })}
              {T("switches", "Ønsker/krav til tryk")}
            </div>
          </Section>

          {/* ── Materiale ── */}
          <Section title="Materiale der udføres">
            <div className="divide-y divide-surface-line">
              {MATERIALS.map((m) => (
                <div key={m.key} className="grid gap-2 sm:grid-cols-[180px_auto_1fr] items-center py-2.5">
                  <div>
                    <div className="text-sm font-medium text-ink">{m.label}</div>
                    <div className="text-[11px] text-ink-mute leading-snug">{m.hint}</div>
                  </div>
                  <YesNoInput id={m.key} value={report[m.key]} onChange={(v) => setField(m.key, v)} highlighted={hl(m.key)} />
                  <input
                    className={`input ${hl(`${m.key}Note`) ? HL : ""}`}
                    placeholder="Evt. note"
                    value={report[`${m.key}Note` as keyof PrFields] as string}
                    onChange={(e) => setField(`${m.key}Note` as keyof PrFields, e.target.value as never)}
                  />
                </div>
              ))}
            </div>
          </Section>

          {(report.matEnergyCalc === "Ja" || report.energyRows.length > 0 || report.electricityPrice) && (
            <Section title="Energiberegning" hint="Driftstider, elpris og lokaletyper skal udfyldes.">
              <RowsEditor
                id="energyRows"
                highlighted={hl("energyRows")}
                rows={report.energyRows.map((r) => [r.area, r.burnHours])}
                labels={["Område/lokaletype", "Brændtid (timer/år)"]}
                onChange={(rows) => setField("energyRows", rows.map(([area, burnHours]) => ({ area, burnHours })))}
              />
              <div className="mt-3 max-w-xs">{T("electricityPrice", "Elpris (kr./kWh)", { placeholder: "Fx 1,20" })}</div>
            </Section>
          )}

          {(report.matEnergyMeasurement === "Ja" || report.loggerRows.length > 0 || report.loggerDate) && (
            <Section title="Energimåling" hint="Udfyldes, når der er opsat loggere.">
              <RowsEditor
                id="loggerRows"
                highlighted={hl("loggerRows")}
                rows={report.loggerRows.map((r) => [r.area, r.logger])}
                labels={["Område/lokaletype", "Logger"]}
                onChange={(rows) => setField("loggerRows", rows.map(([area, logger]) => ({ area, logger })))}
              />
              <div className="mt-3 max-w-xs">{T("loggerDate", "Dato opsat", { type: "date" })}</div>
            </Section>
          )}

          <div className="flex justify-end">
            <button className="btn-ghost text-xs hover:text-red-600" onClick={remove}>
              Slet rapporten
            </button>
          </div>
        </div>

        {/* ── Mangelliste ── */}
        <aside className="lg:sticky lg:top-6 space-y-4">
          <div id="pr-missing" className="card p-5">
            <div className="flex items-center gap-2">
              <div
                className={`w-2.5 h-2.5 rounded-full ${counts.mangler ? "bg-amber-500" : "bg-brand-500"}`}
                aria-hidden
              />
              <div className="font-semibold text-ink">
                {counts.mangler ? `Der mangler ${counts.mangler} ${counts.mangler === 1 ? "oplysning" : "oplysninger"}` : "Klar til intern afdeling"}
              </div>
            </div>
            {counts.mangler === 0 && (
              <p className="text-xs text-ink-mute mt-1">
                {counts.senere
                  ? `Alt obligatorisk er udfyldt eller markeret til senere (${counts.senere}). Hent Excel-filen, og send den.`
                  : "Alle obligatoriske felter er udfyldt. Hent Excel-filen, og send den."}
              </p>
            )}
            {speechSupported() && (
              <label className="mt-3 flex items-center gap-2 text-xs text-ink-soft cursor-pointer">
                <input
                  type="checkbox"
                  checked={speakOn}
                  onChange={(e) => {
                    setSpeakEnabled(e.target.checked);
                    setSpeakOn(e.target.checked);
                  }}
                />
                Læs op, hvad der mangler, efter hver optagelse
              </label>
            )}

            {checks.length > 0 && (
              <ul className="mt-3 space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
                {checks.map((c) => (
                  <li key={c.id} className="text-sm">
                    <button
                      className="w-full text-left flex gap-2 items-start rounded-lg px-2 py-1.5 hover:bg-surface-soft"
                      onClick={() => focusField(c.field)}
                    >
                      <span
                        className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                          c.level === "mangler" ? "bg-amber-500" : c.level === "senere" ? "bg-sky-400" : "bg-surface-line"
                        }`}
                      />
                      <span className={c.level === "mangler" ? "text-ink" : "text-ink-mute"}>
                        {c.text}
                        {c.level === "senere" && <span className="ml-1 text-[11px] text-sky-700">· udfyldes senere</span>}
                      </span>
                    </button>
                    <div className="ml-5 flex flex-wrap gap-3">
                      {c.fix && (
                        <button className="text-[11px] text-brand-700 hover:underline" onClick={() => applyFix(c)}>
                          {c.fix.label}
                        </button>
                      )}
                      {c.level === "mangler" && (
                        <button className="text-[11px] text-ink-mute hover:text-ink hover:underline" onClick={() => setDeferred(c.id, true)}>
                          Udfyldes senere
                        </button>
                      )}
                      {c.level === "senere" && (
                        <button className="text-[11px] text-ink-mute hover:text-ink hover:underline" onClick={() => setDeferred(c.id, false)}>
                          Fortryd
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {counts.overvej > 0 && (
              <p className="text-[11px] text-ink-mute mt-3">Grå punkter er gode at afklare, men ikke obligatoriske. Blå punkter udfyldes senere og står som “Følger senere” i rapporten.</p>
            )}
          </div>
          <div className="card p-4 text-[11px] text-ink-mute leading-relaxed">
            Tip: Du kan rette alle felter direkte. Indtaler du mere, bevarer AI'en dine rettelser og fletter det nye ind.
          </div>
        </aside>
      </div>
    </div>
  );

  function setInstaller(i: number, patch: Partial<ProjectReport["installers"][number]>) {
    const list = report!.installers.map((x, j) => (j === i ? { ...x, ...patch } : x));
    setField("installers", list);
  }

  function removeRow(key: "installers", i: number) {
    setField(key, report![key].filter((_, j) => j !== i));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Små komponenter
// ─────────────────────────────────────────────────────────────────────────────

const HL = "ring-2 ring-brand-300 border-brand-400 bg-brand-50/40";

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <h3 className="font-semibold text-ink">{title}</h3>
      {hint && <p className="text-xs text-ink-mute mt-0.5">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function TextInput({
  id,
  label,
  value,
  onChange,
  highlighted,
  placeholder,
  className,
  type,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  highlighted?: boolean;
  placeholder?: string;
  className?: string;
  type?: string;
}) {
  return (
    <label id={`pr-${id}`} className={`block space-y-1 ${className ?? ""}`}>
      <span className="label">{label}</span>
      <input className={`input ${highlighted ? HL : ""}`} type={type ?? "text"} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function YesNoInput({
  id,
  label,
  hint,
  value,
  onChange,
  highlighted,
}: {
  id: string;
  label?: string;
  hint?: string;
  value: YesNo;
  onChange: (v: YesNo) => void;
  highlighted?: boolean;
}) {
  const opt = (v: YesNo, text: string) => (
    <button
      type="button"
      onClick={() => onChange(value === v ? "" : v)}
      className={`px-3.5 py-2 text-sm font-medium transition-colors ${
        value === v ? (v === "Ja" ? "bg-brand-500 text-white" : "bg-ink-soft text-white") : "bg-white text-ink-soft hover:bg-surface-soft"
      }`}
      aria-pressed={value === v}
    >
      {text}
    </button>
  );
  return (
    <div id={`pr-${id}`} className="space-y-1">
      {label && <div className="label">{label}</div>}
      <div className={`inline-flex rounded-xl border border-surface-line overflow-hidden divide-x divide-surface-line ${highlighted ? "ring-2 ring-brand-300" : ""}`}>
        {opt("Ja", "Ja")}
        {opt("Nej", "Nej")}
      </div>
      {hint && <div className="text-[11px] text-ink-mute">{hint}</div>}
    </div>
  );
}

function LongText({ id, value, onChange, highlighted }: { id: string; value: string; onChange: (v: string) => void; highlighted?: boolean }) {
  const lines = wrapLines(value, TEMPLATE_LINE_WIDTH).length;
  return (
    <div id={`pr-${id}`} className="space-y-1">
      <textarea className={`textarea min-h-[140px] leading-relaxed ${highlighted ? HL : ""}`} value={value} onChange={(e) => onChange(e.target.value)} />
      <div className={`text-[11px] text-right ${lines > TEMPLATE_LINES ? "text-amber-600" : "text-ink-mute"}`}>
        {lines} af {TEMPLATE_LINES} linjer i skabelonen
      </div>
    </div>
  );
}

function RowsEditor({
  id,
  rows,
  labels,
  onChange,
  highlighted,
}: {
  id: string;
  rows: [string, string][];
  labels: [string, string];
  onChange: (rows: [string, string][]) => void;
  highlighted?: boolean;
}) {
  const set = (i: number, j: 0 | 1, v: string) => onChange(rows.map((r, k) => (k === i ? ((j === 0 ? [v, r[1]] : [r[0], v]) as [string, string]) : r)));
  return (
    <div id={`pr-${id}`} className={`space-y-2 ${highlighted ? "rounded-xl ring-2 ring-brand-300 p-2 -m-2" : ""}`}>
      {rows.length > 0 && (
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2 label">
          <span>{labels[0]}</span>
          <span>{labels[1]}</span>
          <span className="w-12" />
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <input className="input" value={r[0]} onChange={(e) => set(i, 0, e.target.value)} />
          <input className="input" value={r[1]} onChange={(e) => set(i, 1, e.target.value)} />
          <button className="btn-ghost px-2 text-xs hover:text-red-600 w-12" onClick={() => onChange(rows.filter((_, k) => k !== i))}>
            Fjern
          </button>
        </div>
      ))}
      {rows.length < MAX_ROWS && (
        <button className="btn-outline text-xs" onClick={() => onChange([...rows, ["", ""]])}>
          + Tilføj linje
        </button>
      )}
    </div>
  );
}

function Alert({ tone, children }: { tone: "error" | "info"; children: ReactNode }) {
  const cls = tone === "error" ? "bg-red-50 border-red-200 text-red-700" : "bg-surface-soft border-surface-line text-ink-soft";
  return <div className={`rounded-xl border text-sm px-4 py-2.5 ${cls}`}>{children}</div>;
}

function Spinner() {
  return <span className="inline-block w-4 h-4 rounded-full border-2 border-brand-200 border-t-brand-600 animate-spin" aria-hidden />;
}

function MicIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
      <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M8.5 21h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}
