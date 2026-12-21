import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { renderDatasheet } from "../../lib/datasheet/render";
import { openPdf, renderPage } from "../../lib/datasheet/pdfjs";
import type { Datasheet } from "../../lib/datasheet/types";

// Levende forhåndsvisning: genererer den RIGTIGE PDF (samme kode som "Hent PDF")
// og viser den med pdf.js. Det man ser, er altså præcis det, man får.

export interface PreviewHandle {
  /** Side 1 som lærred (til miniaturen i biblioteket). */
  page1Canvas: () => HTMLCanvasElement | null;
}

interface Props {
  ds: Datasheet;
  onWarnings: (w: string[]) => void;
}

export const DatasheetPreview = forwardRef<PreviewHandle, Props>(function DatasheetPreview({ ds, onWarnings }, ref) {
  const c1 = useRef<HTMLCanvasElement>(null);
  const c2 = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<1 | 2>(1);
  const boxRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({ page1Canvas: () => c1.current }));

  useEffect(() => {
    const my = ++seq.current;
    setBusy(true);
    const t = window.setTimeout(async () => {
      try {
        const { doc, warnings } = await renderDatasheet(ds);
        if (my !== seq.current) return;
        const pdf = await openPdf(doc.output("arraybuffer"));
        const width = Math.min(1400, Math.round((boxRef.current?.clientWidth ?? 520) * (window.devicePixelRatio || 1) * 1.1));
        const off1 = await renderPage(pdf, 1, width);
        const off2 = await renderPage(pdf, 2, width);
        if (my !== seq.current) return;
        for (const [src, dst] of [
          [off1, c1.current],
          [off2, c2.current],
        ] as const) {
          if (!dst) continue;
          dst.width = src.width;
          dst.height = src.height;
          dst.getContext("2d")!.drawImage(src, 0, 0);
        }
        pdf.destroy();
        setError(null);
        onWarnings(warnings);
      } catch (e) {
        if (my === seq.current) setError(e instanceof Error ? e.message : "Forhåndsvisningen kunne ikke laves.");
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 450);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ds]);

  return (
    <div ref={boxRef}>
      <div className="flex items-center gap-2 mb-2">
        <div className="inline-flex rounded-xl border border-surface-line bg-white p-0.5 text-xs font-semibold">
          {[1, 2].map((p) => (
            <button
              key={p}
              onClick={() => setPage(p as 1 | 2)}
              className={`px-3 py-1.5 rounded-lg ${page === p ? "bg-brand-500 text-white" : "text-ink-soft hover:bg-surface-soft"}`}
            >
              Side {p}
            </button>
          ))}
        </div>
        <span className={`text-[11px] ${busy ? "text-ink-mute" : "text-brand-700"}`}>{busy ? "Opdaterer …" : "Opdateret"}</span>
      </div>
      {error && <div className="mb-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2">{error}</div>}
      <div className="relative rounded-lg overflow-hidden shadow-card border border-surface-line bg-white" style={{ aspectRatio: "210 / 297" }}>
        <canvas ref={c1} className={`absolute inset-0 w-full h-full ${page === 1 ? "" : "invisible"}`} />
        <canvas ref={c2} className={`absolute inset-0 w-full h-full ${page === 2 ? "" : "invisible"}`} />
      </div>
    </div>
  );
});
