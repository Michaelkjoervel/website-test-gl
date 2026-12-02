import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Plan, PlanMarker, Project, Room } from "../types";
import { saveProject, useProject, useSettings } from "../lib/storage";
import { renderPlanPage, readPdfInfo, forgetPlan, type RenderedPage } from "../lib/pdfRender";
import { getPlanFile } from "../lib/planStore";
import {
  addMarker,
  applyScale,
  detachRoom,
  fixturesInRoom,
  pointsOnPlan,
  removeMarker,
  roomsOnPlan,
  scaleFromLine,
  scaleFromRatio,
  toMeters,
  UNIT_PAPER_METERS,
} from "../lib/plan";
import { polygonCentroid, pointInPolygon, polygonLayout, type Pt } from "../lib/geometry";
import { layoutOf, newId, newRoom } from "../lib/room";
import { fixtureLetter } from "../lib/defaults";
import { fmt, parseNum } from "../lib/format";
import { Field, TextInput } from "../components/Fields";

type Tool = "pan" | "select" | "scale" | "rect" | "poly" | "sensor" | "fixture";
type Selection = { kind: "marker"; id: string } | { kind: "room"; id: string } | null;

const TOOLS: { key: Tool; label: string; needsScale?: boolean }[] = [
  { key: "pan", label: "Flyt" },
  { key: "select", label: "Vælg" },
  { key: "scale", label: "Målestok" },
  { key: "rect", label: "Rum: firkant", needsScale: true },
  { key: "poly", label: "Rum: fri form", needsScale: true },
  { key: "sensor", label: "Sensor" },
  { key: "fixture", label: "Armatur" },
];

const ZOOMS = [1, 1.5, 2, 3, 4, 6];

export default function PlanPage() {
  const { projectId, planId } = useParams();
  const project = useProject(projectId);
  const plan = project?.plans.find((p) => p.id === planId);
  const navigate = useNavigate();

  const [page, setPage] = useState<RenderedPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("pan");
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [pending, setPending] = useState<Pt[] | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [ortho, setOrtho] = useState(true);
  const [sensorTypeId, setSensorTypeId] = useState<string>("");
  const [fixtureTypeId, setFixtureTypeId] = useState<string>("");
  const [lineMeters, setLineMeters] = useState("");
  const [ratio, setRatio] = useState("");
  const [svgPx, setSvgPx] = useState(1000);
  const [assignTo, setAssignTo] = useState<string>("new");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("");
  const settings = useSettings();
  const pendingLayout = useMemo(
    () => (pending && plan?.scale ? polygonLayout(toMeters(pending, plan.scale), 0.5, "nearest") : null),
    [pending, plan?.scale],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (!plan) return;
    let alive = true;
    setPage(null);
    setError(null);
    renderPlanPage(plan.id, plan.pageIndex)
      .then((p) => alive && setPage(p))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Tegningen kunne ikke vises."));
    return () => {
      alive = false;
    };
  }, [plan?.id, plan?.pageIndex]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSvgPx(el.clientWidth || 1000));
    ro.observe(el);
    return () => ro.disconnect();
  }, [page]);

  useEffect(() => {
    if (project && !sensorTypeId && project.sensorTypes[0]) setSensorTypeId(project.sensorTypes[0].id);
    if (project && !fixtureTypeId && project.fixtureTypes[0]) setFixtureTypeId(project.fixtureTypes[0].id);
  }, [project, sensorTypeId, fixtureTypeId]);

  if (!project || !plan) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Tegningen findes ikke.</p>
        <Link to={project ? `/projekt/${project.id}` : "/"} className="btn-outline mt-4">
          Tilbage
        </Link>
      </div>
    );
  }
  const p: Project = project;
  const pl: Plan = plan;
  const u = pl.width / svgPx; // tegningsenheder pr. skærmpixel
  const rooms = roomsOnPlan(p, pl.id);
  const save = (next: Project) => saveProject(next);
  const setPlan = (patch: Partial<Plan>) => save({ ...p, plans: p.plans.map((x) => (x.id === pl.id ? { ...x, ...patch } : x)) });

  function chooseTool(t: Tool) {
    setTool(t);
    setDraft([]);
    setHover(null);
    setPending(null);
    if (t !== "select") setSelection(null);
  }

  function toUnits(e: { clientX: number; clientY: number }): Pt {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const r = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [r.x, r.y];
  }

  /** Lige vinkler: lås nyt punkt vandret/lodret i forhold til forrige, hvis det er tæt på. */
  function snap(pt: Pt): Pt {
    if (tool === "poly" && draft.length >= 3 && Math.hypot(pt[0] - draft[0][0], pt[1] - draft[0][1]) < 14 * u) return draft[0];
    if (!ortho || draft.length === 0 || (tool !== "poly" && tool !== "scale")) return pt;
    const prev = draft[draft.length - 1];
    const dx = pt[0] - prev[0];
    const dy = pt[1] - prev[1];
    const ang = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
    if (ang < 8 || ang > 172) return [pt[0], prev[1]];
    if (Math.abs(ang - 90) < 8) return [prev[0], pt[1]];
    return pt;
  }

  function handleClick(e: { clientX: number; clientY: number }) {
    const raw = toUnits(e);
    const pt = snap(raw);
    switch (tool) {
      case "scale":
        setDraft((d) => (d.length >= 2 ? [pt] : [...d, pt]));
        break;
      case "rect":
        if (draft.length === 0) setDraft([pt]);
        else {
          const [a] = draft;
          const poly: Pt[] = [a, [pt[0], a[1]], pt, [a[0], pt[1]]];
          setDraft([]);
          if (Math.abs(pt[0] - a[0]) > 2 && Math.abs(pt[1] - a[1]) > 2) setPending(poly);
        }
        break;
      case "poly":
        if (draft.length >= 3 && pt === draft[0]) {
          setPending(draft);
          setDraft([]);
        } else setDraft((d) => [...d, pt]);
        break;
      case "sensor":
      case "fixture": {
        const typeId = tool === "sensor" ? sensorTypeId : fixtureTypeId;
        if (!typeId) return;
        const m: PlanMarker = { id: newId(), kind: tool, typeId, x: raw[0], y: raw[1] };
        save(addMarker(p, pl.id, m));
        break;
      }
      case "select": {
        const hit = pl.markers.find((m) => Math.hypot(m.x - raw[0], m.y - raw[1]) < 12 * u);
        if (hit) return setSelection({ kind: "marker", id: hit.id });
        const room = rooms.find((r) => pointInPolygon(raw, r.plan!.polygon));
        setSelection(room ? { kind: "room", id: room.id } : null);
        break;
      }
    }
  }

  function onPointerDown(e: RPointerEvent<SVGSVGElement>) {
    if (tool === "pan" && e.pointerType === "touch") return; // fingeren scroller selv
    const sc = scroller.current!;
    dragRef.current = { x: e.clientX, y: e.clientY, sl: sc.scrollLeft, st: sc.scrollTop, moved: false };
  }
  function onPointerMove(e: RPointerEvent<SVGSVGElement>) {
    const d = dragRef.current;
    if (d && tool === "pan") {
      const sc = scroller.current!;
      sc.scrollLeft = d.sl - (e.clientX - d.x);
      sc.scrollTop = d.st - (e.clientY - d.y);
      if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true;
      return;
    }
    if (d && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 6) d.moved = true;
    if (tool === "rect" || tool === "poly" || tool === "scale") setHover(snap(toUnits(e)));
  }
  function onPointerUp(e: RPointerEvent<SVGSVGElement>) {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved || tool === "pan") return;
    handleClick(e);
  }

  function changeZoom(next: number) {
    const sc = scroller.current;
    if (!sc) return setZoom(next);
    const cx = (sc.scrollLeft + sc.clientWidth / 2) / zoom;
    const cy = (sc.scrollTop + sc.clientHeight / 2) / zoom;
    setZoom(next);
    requestAnimationFrame(() => {
      sc.scrollLeft = cx * next - sc.clientWidth / 2;
      sc.scrollTop = cy * next - sc.clientHeight / 2;
    });
  }

  async function changePage(idx: number) {
    if (rooms.length && !confirm("Rummene på tegningen passer ikke til en anden side. Vil du skifte side alligevel?")) return;
    const file = await getPlanFile(pl.id);
    if (!file) return;
    const info = await readPdfInfo(file);
    forgetPlan(pl.id);
    setPlan({ pageIndex: idx, width: info.pages[idx].width, height: info.pages[idx].height });
  }

  // --- Målestok ---
  const scaleText = pl.scale
    ? pl.scale.method === "ratio"
      ? `1:${fmt(pl.scale.ratio)} (indtastet)`
      : `streg på ${fmt(pl.scale.lineMeters, 2)} m · svarer til ca. 1:${fmt(pl.scale.metersPerUnit / UNIT_PAPER_METERS)}`
    : null;

  function saveLineScale() {
    const m = parseNum(lineMeters);
    if (draft.length !== 2 || !m) return;
    const s = scaleFromLine(draft[0], draft[1], m);
    if (!s) return;
    save(applyScale(p, pl.id, s));
    setDraft([]);
    setLineMeters("");
    chooseTool("rect");
  }
  function saveRatioScale() {
    const n = parseNum(ratio);
    if (!n || n <= 0) return;
    save(applyScale(p, pl.id, scaleFromRatio(n)));
    setRatio("");
    chooseTool("rect");
  }

  // --- Nyt rum ---
  const freeRooms = p.rooms.filter((r) => !r.plan);

  function savePendingRoom() {
    if (!pending || !pl.scale) return;
    const ref = { planId: pl.id, polygon: pending, polygonM: toMeters(pending, pl.scale) };
    const apply = (r: Room): Room => {
      const withPlan: Room = { ...r, plan: ref, luxMethod: "grid" };
      const layout = layoutOf(withPlan);
      const counts = fixturesInRoom(p, withPlan);
      const sensorHere = pl.markers.find((m) => m.kind === "sensor" && pointInPolygon([m.x, m.y], pending));
      return {
        ...withPlan,
        roomWidth: layout ? Math.round(layout.width * 100) / 100 : r.roomWidth,
        roomDepth: layout ? Math.round(layout.depth * 100) / 100 : r.roomDepth,
        fixtureCounts: Object.keys(counts).length ? counts : r.fixtureCounts,
        sensorTypeId: r.sensorTypeId ?? sensorHere?.typeId ?? null,
      };
    };
    if (assignTo === "new") {
      const base = newRoom(p);
      const type = settings.roomTypes.find((t) => t.name.trim().toLowerCase() === newType.trim().toLowerCase());
      const room = apply({
        ...base,
        name: newName.trim() || `Rum ${p.rooms.length + 1}`,
        roomType: newType.trim(),
        requiredMean: type?.lux ?? base.requiredMean,
        requiredU0: type?.u0 ?? base.requiredU0,
      });
      save({ ...p, rooms: [...p.rooms, room] });
      setSelection({ kind: "room", id: room.id });
    } else {
      save({ ...p, rooms: p.rooms.map((r) => (r.id === assignTo ? apply(r) : r)) });
      setSelection({ kind: "room", id: assignTo });
    }
    setPending(null);
    setNewName("");
    setNewType("");
    setAssignTo("new");
  }

  const selRoom = selection?.kind === "room" ? p.rooms.find((r) => r.id === selection.id) : undefined;
  const selMarker = selection?.kind === "marker" ? pl.markers.find((m) => m.id === selection.id) : undefined;
  const lineNo = (r: Room) => p.rooms.findIndex((x) => x.id === r.id) + 1;
  const sensorName = (id: string) => p.sensorTypes.find((s) => s.id === id)?.name || "Sensor";
  const fixtureIdx = (id: string) => p.fixtureTypes.findIndex((f) => f.id === id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/projekt/${p.id}`} className="text-sm text-ink-mute hover:text-ink">
            ← {p.name || "Projekt"}
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{pl.name || "Plantegning"}</h1>
          <p className="text-sm text-ink-mute">
            {pl.fileName}
            {scaleText ? ` · Målestok: ${scaleText}` : " · Målestok ikke sat"}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Navn">
            <TextInput value={pl.name} onChange={(name) => setPlan({ name })} />
          </Field>
          {pl.pageCount > 1 && (
            <Field label="Side i PDF'en">
              <select className="select" value={pl.pageIndex} onChange={(e) => changePage(Number(e.target.value))}>
                {Array.from({ length: pl.pageCount }, (_, i) => (
                  <option key={i} value={i}>
                    Side {i + 1}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      </div>

      {/* Værktøjer */}
      <div className="card sticky top-[57px] z-10 space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {TOOLS.map((t) => {
            const disabled = (t.needsScale && !pl.scale) || (t.key === "sensor" && !p.sensorTypes.length) || (t.key === "fixture" && !p.fixtureTypes.length);
            return (
              <button
                key={t.key}
                disabled={disabled}
                onClick={() => chooseTool(t.key)}
                className={`rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-40 ${
                  tool === t.key ? "border-brand-500 bg-brand-50 text-ink" : "border-surface-line bg-white text-ink-soft"
                }`}
              >
                {t.label}
              </button>
            );
          })}
          <span className="ml-auto flex items-center gap-1">
            <button className="btn-outline px-3" disabled={zoom <= ZOOMS[0]} onClick={() => changeZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])}>
              −
            </button>
            <span className="w-12 text-center text-sm tabular-nums text-ink-soft">{Math.round(zoom * 100)} %</span>
            <button className="btn-outline px-3" disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => changeZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])}>
              +
            </button>
          </span>
        </div>

        <ToolPanel
          tool={tool}
          hasScale={!!pl.scale}
          draftLen={draft.length}
          ortho={ortho}
          setOrtho={setOrtho}
          onUndo={() => setDraft((d) => d.slice(0, -1))}
          onFinishPoly={() => {
            if (draft.length >= 3) {
              setPending(draft);
              setDraft([]);
            }
          }}
          lineMeters={lineMeters}
          setLineMeters={setLineMeters}
          ratio={ratio}
          setRatio={setRatio}
          onSaveLine={saveLineScale}
          onSaveRatio={saveRatioScale}
          sensorTypeId={sensorTypeId}
          setSensorTypeId={setSensorTypeId}
          fixtureTypeId={fixtureTypeId}
          setFixtureTypeId={setFixtureTypeId}
          project={p}
          projectLink={`/projekt/${p.id}`}
        />

        {pending && (
          <div className="rounded-xl border border-brand-400 bg-brand-50 p-3">
            <p className="text-sm font-semibold text-ink">Hvilket rum er det?</p>
            {pendingLayout && (
              <p className="hint">
                Ca. {fmt(pendingLayout.width, 2)} × {fmt(pendingLayout.depth, 2)} m · {pendingLayout.active} målepunkter
                {pendingLayout.isRect ? "" : " (fri form)"}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <select className="select w-auto" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                <option value="new">Nyt rum</option>
                {freeRooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {lineNo(r)}. {r.name || "Rum uden navn"}
                  </option>
                ))}
              </select>
              {assignTo === "new" && (
                <>
                  <div className="w-56">
                    <TextInput value={newName} onChange={setNewName} placeholder="Navn, f.eks. Kontor 1" />
                  </div>
                  <div className="w-44">
                    <TextInput value={newType} onChange={setNewType} placeholder="Rumtype" list="plan-room-types" />
                    <datalist id="plan-room-types">
                      {settings.roomTypes.map((t) => (
                        <option key={t.name} value={t.name} />
                      ))}
                    </datalist>
                  </div>
                </>
              )}
              <button className="btn-primary" onClick={savePendingRoom}>
                Gem rum
              </button>
              <button className="btn-ghost" onClick={() => setPending(null)}>
                Annullér
              </button>
            </div>
          </div>
        )}

        {selRoom && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-soft p-3 text-sm">
            <span className="font-semibold text-ink">
              {lineNo(selRoom)}. {selRoom.name || "Rum uden navn"}
            </span>
            <span className="text-ink-mute">{layoutOf(selRoom)?.active ?? 0} målepunkter</span>
            <button className="btn-primary ml-auto" onClick={() => navigate(`/projekt/${p.id}/lokale/${selRoom.id}`)}>
              Åbn rum
            </button>
            <button
              className="btn-outline"
              onClick={() => {
                save({ ...p, rooms: p.rooms.map((r) => (r.id === selRoom.id ? detachRoom(r) : r)) });
                setSelection(null);
              }}
            >
              Fjern fra tegningen
            </button>
          </div>
        )}
        {selMarker && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-soft p-3 text-sm">
            <span className="font-semibold text-ink">
              {selMarker.kind === "sensor"
                ? `Sensor: ${sensorName(selMarker.typeId)}`
                : `Armatur ${fixtureLetter(fixtureIdx(selMarker.typeId))}: ${p.fixtureTypes[fixtureIdx(selMarker.typeId)]?.name ?? ""}`}
            </span>
            <button
              className="btn-ghost ml-auto text-danger-700"
              onClick={() => {
                save(removeMarker(p, pl.id, selMarker.id));
                setSelection(null);
              }}
            >
              Slet markering
            </button>
          </div>
        )}
      </div>

      {/* Tegningen */}
      <div ref={scroller} className="relative max-h-[75vh] overflow-auto rounded-2xl border border-surface-line bg-white">
        {error && <p className="p-6 text-sm text-danger-700">{error}</p>}
        {!page && !error && <p className="p-6 text-sm text-ink-mute">Tegningen indlæses …</p>}
        {page && (
          <div className="relative" style={{ width: `${zoom * 100}%` }}>
            <img src={page.url} alt="" className="block w-full select-none" draggable={false} />
            <svg
              ref={svgRef}
              viewBox={`0 0 ${pl.width} ${pl.height}`}
              className="absolute inset-0 h-full w-full"
              style={{ touchAction: tool === "pan" ? "pan-x pan-y" : "none", cursor: tool === "pan" ? "grab" : "crosshair" }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => setHover(null)}
            >
              {/* Målestreg */}
              {pl.scale?.method === "line" && pl.scale.line && (
                <g>
                  <line
                    x1={pl.scale.line[0][0]}
                    y1={pl.scale.line[0][1]}
                    x2={pl.scale.line[1][0]}
                    y2={pl.scale.line[1][1]}
                    stroke="#4C8FF5"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={(pl.scale.line[0][0] + pl.scale.line[1][0]) / 2}
                    y={(pl.scale.line[0][1] + pl.scale.line[1][1]) / 2 - 6 * u}
                    fontSize={11 * u}
                    textAnchor="middle"
                    fill="#2A5CAD"
                    fontWeight={700}
                  >
                    {fmt(pl.scale.lineMeters, 2)} m
                  </text>
                </g>
              )}

              {/* Rum og målepunkter */}
              {rooms.map((r) => {
                const poly = r.plan!.polygon;
                const [cx, cy] = polygonCentroid(poly);
                const pts = pointsOnPlan(r, pl);
                const sel = selection?.kind === "room" && selection.id === r.id;
                return (
                  <g key={r.id}>
                    <polygon
                      points={poly.map((q) => q.join(",")).join(" ")}
                      fill="rgba(159,195,74,0.16)"
                      stroke={sel ? "#2F3D14" : "#65802A"}
                      strokeWidth={sel ? 3 : 1.6}
                      vectorEffect="non-scaling-stroke"
                    />
                    {pts?.pts.map((row, ri) =>
                      row.map((q, ci) => {
                        if (!pts.mask[ri][ci]) return null;
                        const v = r.values[ri]?.[ci];
                        return (
                          <g key={`${ri}-${ci}`}>
                            <circle cx={q[0]} cy={q[1]} r={2.4 * u} fill={typeof v === "number" ? "#84A538" : "#1E323C"} />
                            {typeof v === "number" && (
                              <text x={q[0]} y={q[1] + 9 * u} fontSize={8 * u} textAnchor="middle" fill="#0F1A0A" fontWeight={700}>
                                {fmt(v)}
                              </text>
                            )}
                          </g>
                        );
                      }),
                    )}
                    <text x={cx} y={cy} fontSize={13 * u} textAnchor="middle" fill="#2F3D14" fontWeight={800} stroke="#fff" strokeWidth={3 * u} paintOrder="stroke">
                      {lineNo(r)}. {r.name}
                    </text>
                  </g>
                );
              })}

              {/* Markeringer */}
              {pl.markers.map((m) => {
                const sel = selection?.kind === "marker" && selection.id === m.id;
                if (m.kind === "sensor") {
                  return (
                    <g key={m.id}>
                      <circle cx={m.x} cy={m.y} r={7 * u} fill="#4C8FF5" stroke={sel ? "#0F1A0A" : "#fff"} strokeWidth={sel ? 2.5 : 1.5} vectorEffect="non-scaling-stroke" />
                      <text x={m.x} y={m.y + 3.5 * u} fontSize={9 * u} textAnchor="middle" fill="#fff" fontWeight={800}>
                        S
                      </text>
                    </g>
                  );
                }
                const i = fixtureIdx(m.typeId);
                return (
                  <g key={m.id}>
                    <rect x={m.x - 6.5 * u} y={m.y - 6.5 * u} width={13 * u} height={13 * u} rx={2.5 * u} fill="#9FC34A" stroke={sel ? "#0F1A0A" : "#fff"} strokeWidth={sel ? 2.5 : 1.5} vectorEffect="non-scaling-stroke" />
                    <text x={m.x} y={m.y + 3.5 * u} fontSize={9 * u} textAnchor="middle" fill="#fff" fontWeight={800}>
                      {i >= 0 ? fixtureLetter(i) : "?"}
                    </text>
                  </g>
                );
              })}

              {/* Kladde */}
              {pending && (
                <polygon points={pending.map((q) => q.join(",")).join(" ")} fill="rgba(76,143,245,0.15)" stroke="#2A5CAD" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              )}
              {tool === "rect" && draft.length === 1 && hover && (
                <rect
                  x={Math.min(draft[0][0], hover[0])}
                  y={Math.min(draft[0][1], hover[1])}
                  width={Math.abs(hover[0] - draft[0][0])}
                  height={Math.abs(hover[1] - draft[0][1])}
                  fill="rgba(76,143,245,0.12)"
                  stroke="#2A5CAD"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {(tool === "poly" || tool === "scale") && draft.length > 0 && (
                <polyline
                  points={[...draft, ...(hover ? [hover] : [])].map((q) => q.join(",")).join(" ")}
                  fill="none"
                  stroke={tool === "scale" ? "#4C8FF5" : "#2A5CAD"}
                  strokeWidth={2}
                  strokeDasharray={tool === "scale" ? "6 4" : undefined}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {draft.map((q, i) => (
                <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 && tool === "poly" ? 6 : 4) * u} fill={i === 0 ? "#2A5CAD" : "#fff"} stroke="#2A5CAD" strokeWidth={2} vectorEffect="non-scaling-stroke" />
              ))}
            </svg>
          </div>
        )}
      </div>

      <Legend project={p} plan={pl} />
    </div>
  );
}

function ToolPanel(props: {
  tool: Tool;
  hasScale: boolean;
  draftLen: number;
  ortho: boolean;
  setOrtho: (v: boolean) => void;
  onUndo: () => void;
  onFinishPoly: () => void;
  lineMeters: string;
  setLineMeters: (v: string) => void;
  ratio: string;
  setRatio: (v: string) => void;
  onSaveLine: () => void;
  onSaveRatio: () => void;
  sensorTypeId: string;
  setSensorTypeId: (v: string) => void;
  fixtureTypeId: string;
  setFixtureTypeId: (v: string) => void;
  project: Project;
  projectLink: string;
}) {
  const t = props.tool;
  const orthoBox = (
    <label className="flex items-center gap-2 text-sm text-ink-soft">
      <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={props.ortho} onChange={(e) => props.setOrtho(e.target.checked)} />
      Lige vinkler
    </label>
  );
  if (t === "pan") return <p className="hint">Træk i tegningen for at flytte rundt. Brug + og − for at zoome.</p>;
  if (t === "select") return <p className="hint">Tryk på et rum eller en markering for at åbne, fjerne eller slette den.</p>;
  if (t === "scale")
    return (
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl bg-surface-soft p-3">
          <p className="text-sm font-semibold text-ink">Træk en streg over et kendt mål (anbefalet)</p>
          <p className="hint">Tryk i begge ender af f.eks. en væg eller en målsat linje.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {orthoBox}
            {props.draftLen === 2 && (
              <>
                <div className="w-32">
                  <TextInput value={props.lineMeters} onChange={props.setLineMeters} placeholder="Længde i m" />
                </div>
                <button className="btn-primary" onClick={props.onSaveLine}>
                  Gem målestok
                </button>
              </>
            )}
          </div>
        </div>
        <div className="rounded-xl bg-surface-soft p-3">
          <p className="text-sm font-semibold text-ink">Eller tast målestokken</p>
          <p className="hint">Passer kun, hvis PDF'en har præcis den målestok i sin originale papirstørrelse.</p>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-sm font-semibold">1 :</span>
            <div className="w-28">
              <TextInput value={props.ratio} onChange={props.setRatio} placeholder="100" />
            </div>
            <button className="btn-outline" onClick={props.onSaveRatio}>
              Gem målestok
            </button>
          </div>
        </div>
      </div>
    );
  if (t === "rect") return <p className="hint">Tryk i ét hjørne af rummet og derefter i det modsatte hjørne. Målepunkterne lægges automatisk ind.</p>;
  if (t === "poly")
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="hint">Tryk i hvert hjørne. Afslut ved at trykke på det første punkt igen eller på "Afslut rum".</p>
        {orthoBox}
        <button className="btn-outline" disabled={props.draftLen === 0} onClick={props.onUndo}>
          Fortryd punkt
        </button>
        <button className="btn-primary" disabled={props.draftLen < 3} onClick={props.onFinishPoly}>
          Afslut rum
        </button>
      </div>
    );
  if (t === "sensor")
    return (
      <div className="flex flex-wrap items-center gap-3">
        <select className="select w-auto" value={props.sensorTypeId} onChange={(e) => props.setSensorTypeId(e.target.value)}>
          {props.project.sensorTypes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name || "Sensor uden navn"}
            </option>
          ))}
        </select>
        <p className="hint">Tryk der, hvor sensoren sidder. Rummet får automatisk sensortypen, hvis det ikke har en.</p>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <select className="select w-auto" value={props.fixtureTypeId} onChange={(e) => props.setFixtureTypeId(e.target.value)}>
        {props.project.fixtureTypes.map((f, i) => (
          <option key={f.id} value={f.id}>
            {fixtureLetter(i)} · {f.name || "Uden navn"}
          </option>
        ))}
      </select>
      <p className="hint">Tryk der, hvor armaturet sidder. Det tælles automatisk med i rummets antal.</p>
    </div>
  );
}

function Legend({ project, plan }: { project: Project; plan: Plan }) {
  const sensors = plan.markers.filter((m) => m.kind === "sensor").length;
  const fixtures = plan.markers.filter((m) => m.kind === "fixture").length;
  return (
    <div className="card flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm text-ink-soft">
      <span className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-full bg-[#1E323C]" /> Målepunkt
      </span>
      <span className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-full bg-brand-600" /> Målt
      </span>
      <span className="flex items-center gap-2">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#4C8FF5] text-[9px] font-bold text-white">S</span> Sensor ({sensors})
      </span>
      <span className="flex items-center gap-2">
        <span className="flex h-4 w-4 items-center justify-center rounded bg-brand-500 text-[9px] font-bold text-white">A</span> Armatur ({fixtures})
      </span>
      <span className="ml-auto text-ink-mute">{roomsOnPlan(project, plan.id).length} rum på tegningen</span>
    </div>
  );
}
