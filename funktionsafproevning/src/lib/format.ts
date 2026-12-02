const nf = (decimals: number) =>
  new Intl.NumberFormat("da-DK", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

export function fmt(n: number | null | undefined, decimals = 0, fallback = "–"): string {
  if (n == null || !Number.isFinite(n)) return fallback;
  return nf(decimals).format(n);
}

/** Læser et tal skrevet med komma eller punktum. Tom streng → null. */
export function parseNum(s: string): number | null {
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Viser et tal i et inputfelt med dansk komma. */
export function toInput(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  return String(n).replace(".", ",");
}

export function fmtDateTime(s: string): string {
  if (!s) return "";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString("da-DK", { dateStyle: "short", timeStyle: "short" });
}

export function fmtDate(s: string): string {
  if (!s) return "";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("da-DK", { day: "numeric", month: "short", year: "numeric" });
}

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "projekt"
  );
}
