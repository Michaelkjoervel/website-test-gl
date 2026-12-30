import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { fileToDataUrl } from "../../lib/image";
import { cutOut, prepareImage, prepareProduct, restoreBackground, slotKind } from "../../lib/datasheet/images";
import type { DsImage, ImageSlot } from "../../lib/datasheet/types";

// Ét billedfelt: upload, træk-og-slip, indsæt (Ctrl+V) eller klip fra
// leverandørens PDF. Produktbilleder renses, forstørres og får automatisk
// fjernet baggrunden, så kun armaturet står tilbage.

interface Props {
  slot: ImageSlot;
  label: string;
  hint?: string;
  image?: DsImage;
  canCrop: boolean;
  onChange: (img: DsImage | undefined) => void;
  onRequestCrop: () => void;
}

export function ImageSlotField({ slot, label, hint, image, canCrop, onChange, onRequestCrop }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const kind = slotKind(slot);

  const ingest = async (src: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      if (kind === "product") {
        const r = await prepareProduct(src);
        if (!r.bgRemoved) setNote("Baggrunden er for urolig til at fjerne automatisk. Prøv et billede med ensfarvet baggrund.");
        onChange(r.img);
      } else onChange(await prepareImage(src, kind));
    } catch {
      setError("Billedet kunne ikke læses. Prøv en JPG eller PNG.");
    } finally {
      setBusy(false);
    }
  };

  const fromFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Vælg en billedfil (JPG eller PNG).");
      return;
    }
    ingest(await fileToDataUrl(file));
  };

  const onPaste = (e: ClipboardEvent) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.type.startsWith("image/"));
    if (item) {
      e.preventDefault();
      fromFile(item.getAsFile());
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    fromFile(e.dataTransfer.files?.[0]);
  };

  const toggleBg = async () => {
    if (!image) return;
    setBusy(true);
    try {
      if (image.bgRemoved) onChange(await restoreBackground(image));
      else {
        const r = await cutOut(image);
        setNote(r.bgRemoved ? null : "Baggrunden er for urolig til at fjerne automatisk.");
        onChange(r.img);
      }
    } finally {
      setBusy(false);
    }
  };

  // Ternet baggrund viser gennemsigtighed; produktbilleder vises på grønt som i PDF'en.
  const previewBg =
    kind === "product"
      ? "linear-gradient(180deg,#B3D06C,#E2EDCB)"
      : "repeating-conic-gradient(#f1f4ec 0% 25%, #fff 0% 50%) 50% / 14px 14px";

  return (
    <div
      tabIndex={0}
      onPaste={onPaste}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`rounded-xl border bg-white p-3 outline-none focus:ring-2 focus:ring-brand-300 transition-colors ${
        over ? "border-brand-500 bg-brand-50" : "border-surface-line"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink">{label}</div>
          {hint && <div className="text-[11px] text-ink-mute leading-snug">{hint}</div>}
        </div>
        {image && (
          <button className="text-xs text-ink-mute hover:text-red-600 shrink-0" onClick={() => onChange(undefined)} title="Fjern billedet">
            Fjern
          </button>
        )}
      </div>

      <div
        className="mt-2 h-32 rounded-lg flex items-center justify-center overflow-hidden border border-surface-line"
        style={{ background: image ? previewBg : undefined }}
      >
        {busy ? (
          <span className="text-xs text-ink-mute">Behandler …</span>
        ) : image ? (
          <img
            src={image.src}
            alt=""
            className={kind === "photo" ? "w-full h-full object-cover" : "max-h-full max-w-full object-contain"}
            style={kind === "photo" ? { objectPosition: `50% ${(image.focusY ?? 0.5) * 100}%` } : undefined}
          />
        ) : (
          <span className="text-[11px] text-ink-mute text-center px-3">
            Træk et billede hertil, eller klik her og tryk Ctrl+V
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button className="btn-outline text-xs px-2.5 py-1.5" onClick={() => inputRef.current?.click()}>
          {image ? "Skift" : "Upload"}
        </button>
        {canCrop && (
          <button className="btn-outline text-xs px-2.5 py-1.5" onClick={onRequestCrop}>
            Klip fra PDF
          </button>
        )}
        {image && kind === "product" && (
          <button className="btn-ghost text-xs px-2 py-1.5" onClick={toggleBg}>
            {image.bgRemoved ? "Gendan baggrund" : "Fjern baggrund"}
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            fromFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {image && kind === "photo" && (
        <label className="mt-2 flex items-center gap-2 text-[11px] text-ink-mute">
          Udsnit
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={image.focusY ?? 0.5}
            onChange={(e) => onChange({ ...image, focusY: Number(e.target.value) })}
            className="brand-range flex-1"
          />
          <span className="w-10 text-right">{(image.focusY ?? 0.5) < 0.34 ? "top" : (image.focusY ?? 0.5) > 0.66 ? "bund" : "midt"}</span>
        </label>
      )}
      {note && !error && <div className="mt-2 text-xs text-amber-700">{note}</div>}
      {error && <div className="mt-2 text-xs text-red-600">{error}</div>}
    </div>
  );
}

