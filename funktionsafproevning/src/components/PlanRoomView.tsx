import { useEffect, useState } from "react";
import type { Plan, Room } from "../types";
import { renderPlanPage } from "../lib/pdfRender";
import { pointsOnPlan } from "../lib/plan";
import { pointLabel } from "../lib/grid";
import { fmt } from "../lib/format";

/** Udsnit af plantegningen med rummet og dets målepunkter. */
export default function PlanRoomView({
  plan,
  room,
  values,
  onPointClick,
}: {
  plan: Plan;
  room: Room;
  values: (number | null)[][];
  onPointClick?: (row: number, col: number) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    renderPlanPage(plan.id, plan.pageIndex)
      .then((p) => alive && setUrl(p.url))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [plan.id, plan.pageIndex]);

  const poly = room.plan!.polygon;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const pad = Math.max(w, h) * 0.12;
  const vb = [Math.min(...xs) - pad, Math.min(...ys) - pad, w + 2 * pad, h + 2 * pad];
  const pts = pointsOnPlan(room, plan);
  const k = vb[2] / 600; // enheder pr. "skærmpixel" ved ca. 600 px bredde
  let cell = Infinity;
  if (pts && pts.pts.length > 0 && pts.pts[0].length > 1) cell = Math.hypot(pts.pts[0][1][0] - pts.pts[0][0][0], pts.pts[0][1][1] - pts.pts[0][0][1]);
  if (pts && pts.pts.length > 1) cell = Math.min(cell, Math.hypot(pts.pts[1][0][0] - pts.pts[0][0][0], pts.pts[1][0][1] - pts.pts[0][0][1]));
  const font = Math.min(11 * k, cell * 0.32);

  if (error) return <p className="p-3 text-sm text-danger-700">Tegningen findes ikke på denne enhed.</p>;
  return (
    <svg viewBox={vb.join(" ")} className="h-auto w-full max-h-[460px]" role="img" aria-label="Rummet på plantegningen">
      {url && <image href={url} x={0} y={0} width={plan.width} height={plan.height} preserveAspectRatio="none" />}
      <polygon points={poly.map((q) => q.join(",")).join(" ")} fill="rgba(159,195,74,0.12)" stroke="#65802A" strokeWidth={2.2 * k} />
      {pts?.pts.map((row, r) =>
        row.map((q, c) => {
          if (!pts.mask[r][c]) return null;
          const v = values[r]?.[c];
          const has = typeof v === "number";
          return (
            <g key={`${r}-${c}`} onClick={() => onPointClick?.(r, c)} className={onPointClick ? "cursor-pointer" : ""}>
              <circle cx={q[0]} cy={q[1]} r={Math.max(2.5 * k, font * 0.35)} fill={has ? "#84A538" : "#1E323C"} />
              <text
                x={q[0]}
                y={q[1] + (has ? font * 1.25 : -font * 0.55)}
                fontSize={has ? font : font * 0.75}
                textAnchor="middle"
                fill={has ? "#0F1A0A" : "#6B7466"}
                fontWeight={has ? 700 : 400}
                stroke="#fff"
                strokeWidth={font * 0.25}
                paintOrder="stroke"
              >
                {has ? fmt(v) : pointLabel(r, c)}
              </text>
            </g>
          );
        }),
      )}
    </svg>
  );
}
