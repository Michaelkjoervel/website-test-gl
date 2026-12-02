import type { Grid } from "../lib/grid";
import { pointLabel } from "../lib/grid";
import { fmt } from "../lib/format";

/**
 * Plantegning af rummet med randzone og målepunkter – samme opbygning som
 * det trykte måleark. Klik på et punkt for at hoppe til feltet i måletabellen.
 */
export default function RoomPlan({
  width,
  depth,
  border,
  grid,
  values,
  onPointClick,
}: {
  width: number;
  depth: number;
  border: number;
  grid: Grid;
  values: (number | null)[][];
  onPointClick?: (row: number, col: number) => void;
}) {
  const pad = 0.6; // plads til akser (i meter)
  const vbW = width + pad + 0.1;
  const vbH = depth + pad + 0.1;
  const cell = Math.min(grid.spacingX, grid.spacingY);
  const font = Math.min(0.32, cell * 0.32);
  return (
    <svg viewBox={`${-pad} ${-pad} ${vbW} ${vbH}`} className="h-auto w-full max-h-[460px]" role="img" aria-label="Plantegning med målepunkter">
      {Array.from({ length: grid.cols }, (_, c) => (
        <text key={`c${c}`} x={border + grid.spacingX * (c + 0.5)} y={-0.15} fontSize={Math.min(0.28, font)} textAnchor="middle" className="fill-ink-soft font-semibold">
          {c + 1}
        </text>
      ))}
      {Array.from({ length: grid.rows }, (_, r) => (
        <text key={`r${r}`} x={-0.15} y={border + grid.spacingY * (r + 0.5) + 0.09} fontSize={Math.min(0.28, font)} textAnchor="end" className="fill-ink-soft font-semibold">
          {pointLabel(r, 0).replace(/\d+$/, "")}
        </text>
      ))}
      <rect x={0} y={0} width={width} height={depth} fill="#ECF0E7" stroke="#1E323C" strokeWidth={0.05} />
      <rect x={border} y={border} width={width - 2 * border} height={depth - 2 * border} fill="#fff" stroke="#D6DECD" strokeWidth={0.015} />
      {Array.from({ length: grid.cols - 1 }, (_, i) => {
        const x = border + grid.spacingX * (i + 1);
        return <line key={`vx${i}`} x1={x} x2={x} y1={border} y2={depth - border} stroke="#E5EBDD" strokeWidth={0.01} />;
      })}
      {Array.from({ length: grid.rows - 1 }, (_, i) => {
        const y = border + grid.spacingY * (i + 1);
        return <line key={`hy${i}`} y1={y} y2={y} x1={border} x2={width - border} stroke="#E5EBDD" strokeWidth={0.01} />;
      })}
      {Array.from({ length: grid.rows }, (_, r) =>
        Array.from({ length: grid.cols }, (_, c) => {
          const cx = border + grid.spacingX * (c + 0.5);
          const cy = border + grid.spacingY * (r + 0.5);
          const v = values[r]?.[c];
          const has = typeof v === "number";
          return (
            <g key={`${r}-${c}`} onClick={() => onPointClick?.(r, c)} className={onPointClick ? "cursor-pointer" : ""}>
              <rect x={cx - grid.spacingX / 2} y={cy - grid.spacingY / 2} width={grid.spacingX} height={grid.spacingY} fill="transparent" />
              <circle cx={cx} cy={cy} r={Math.min(0.05, cell * 0.07)} fill={has ? "#84A538" : "#1E323C"} />
              {has ? (
                <text x={cx} y={cy + font * 1.25} fontSize={font} textAnchor="middle" className="fill-ink font-bold">
                  {fmt(v, 0)}
                </text>
              ) : (
                cell > 0.5 && (
                  <text x={cx} y={cy - font * 0.6} fontSize={font * 0.7} textAnchor="middle" className="fill-ink-mute">
                    {pointLabel(r, c)}
                  </text>
                )
              )}
            </g>
          );
        }),
      )}
    </svg>
  );
}
