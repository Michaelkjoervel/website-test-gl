import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { renderPage, renderRegion, type PDFDocumentProxy } from "../../lib/datasheet/pdfjs";

// Viser leverandørens PDF og lader brugeren trække en firkant om det, der skal
// bruges (fx lysfordelingskurven). Udsnittet klippes fra en skarp gengivelse.

interface Props {
  pdf: PDFDocumentProxy;
  title: string;
  onCancel: () => void;
  onCrop: (dataUrl: string) => void;
}

type Rect = { x: number; y: number; w: number; h: number };

const RENDER_W = 2200; // pixels – skarpt nok til tryk

export function PdfCropper({ pdf, title, onCancel, onCrop }: Props) {
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [rect, setRect] = useState<Rect | null>(null);
  const [zoom, setZoom] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setRect(null);
    renderPage(pdf, page, RENDER_W, canvasRef.current ?? undefined)
      .catch(() => null)
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [pdf, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const rel = (e: RPointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const down = (e: RPointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    start.current = rel(e);
    setRect({ ...start.current, w: 0, h: 0 });
  };
  const move = (e: RPointerEvent) => {
    if (!start.current) return;
    const p = rel(e);
    const s = start.current;
    setRect({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
  };
  const up = () => {
    start.current = null;
  };

  const [cropping, setCropping] = useState(false);
  const crop = async () => {
    const c = canvasRef.current;
    if (!c || !rect || rect.w < 0.01 || rect.h < 0.01) return;
    // Udsnittet gengives på ny i høj opløsning, så det bliver skarpt.
    setCropping(true);
    try {
      const hi = await renderRegion(pdf, page, rect, 2000);
      onCrop(hi.toDataURL("image/png"));
      return;
    } catch {
      // falder tilbage til visningen nedenfor
    } finally {
      setCropping(false);
    }
    const sx = Math.round(rect.x * c.width);
    const sy = Math.round(rect.y * c.height);
    const sw = Math.round(rect.w * c.width);
    const sh = Math.round(rect.h * c.height);
    const out = document.createElement("canvas");
    out.width = sw;
    out.height = sh;
    out.getContext("2d")!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
    onCrop(out.toDataURL("image/png"));
  };

  const valid = rect && rect.w > 0.01 && rect.h > 0.01;

  return (
    <div className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-sm flex items-center justify-center p-3 md:p-8" onClick={onCancel}>
      <div className="bg-white rounded-2xl shadow-card w-full max-w-5xl max-h-full flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-surface-line">
          <div className="min-w-0">
            <div className="font-semibold text-ink">Klip fra leverandørens PDF</div>
            <div className="text-xs text-ink-mute">
              Til: <span className="font-medium text-ink-soft">{title}</span> · Træk en firkant om det, du vil bruge.
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="inline-flex rounded-xl border border-surface-line p-0.5 text-xs font-semibold mr-2">
              {[1, 2, 3].map((z) => (
                <button
                  key={z}
                  onClick={() => setZoom(z)}
                  className={`px-2.5 py-1 rounded-lg ${zoom === z ? "bg-brand-500 text-white" : "text-ink-soft hover:bg-surface-soft"}`}
                >
                  {z * 100} %
                </button>
              ))}
            </div>
            <button className="btn-outline px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              ‹
            </button>
            <span className="text-sm text-ink-soft tabular-nums">
              Side {page} af {pdf.numPages}
            </span>
            <button className="btn-outline px-3 py-1.5" disabled={page >= pdf.numPages} onClick={() => setPage((p) => p + 1)}>
              ›
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-surface-soft p-4">
          <div
            ref={wrapRef}
            className="relative mx-auto select-none touch-none cursor-crosshair w-fit"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
          >
            <canvas
              ref={canvasRef}
              className="block shadow-card"
              style={zoom === 1 ? { maxHeight: "68vh", maxWidth: "100%", width: "auto", height: "auto" } : { height: `${68 * zoom}vh`, width: "auto", maxWidth: "none" }}
            />
            {loading && <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-mute bg-white/60">Indlæser side …</div>}
            {rect && (
              <div
                className="absolute border-2 border-brand-600 bg-brand-500/15 pointer-events-none"
                style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}
              />
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-surface-line">
          <button className="btn-ghost" onClick={onCancel}>
            Annullér
          </button>
          <button className="btn-primary" disabled={!valid || cropping} onClick={crop}>
            {cropping ? "Klipper ud …" : "Brug udsnittet"}
          </button>
        </div>
      </div>
    </div>
  );
}
