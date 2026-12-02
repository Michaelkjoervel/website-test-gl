import type { Room, Settings } from "../types";
import { TEST_KEYS } from "../types";
import { effectiveStatus, isRequired, STATUS_TEXT } from "../lib/tests";

/** Små felter A–F som i FA-skemaet. Farve = status, tomt = ikke krævet. */
export default function StatusBadges({ room, settings }: { room: Room; settings: Settings }) {
  return (
    <span className="inline-flex gap-1">
      {TEST_KEYS.map((k) => {
        const req = isRequired(room, k, settings);
        const s = effectiveStatus(room, k);
        const cls =
          s === "ok"
            ? "bg-ok text-white"
            : s === "fixed"
              ? "bg-warn text-white"
              : s === "fail"
                ? "bg-danger text-white"
                : s === "na"
                  ? "bg-surface-line text-ink-mute"
                  : req
                    ? "border border-dashed border-ink-mute text-ink-mute"
                    : "text-surface-line";
        const title = `${k}: ${s ? STATUS_TEXT[s] : req ? "Mangler" : "Ikke krævet"}`;
        return (
          <span key={k} title={title} className={`flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold ${cls}`}>
            {k}
          </span>
        );
      })}
    </span>
  );
}
