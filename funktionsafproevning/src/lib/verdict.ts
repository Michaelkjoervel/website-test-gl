import type { Verdict } from "./grid";

export const VERDICT_TEXT: Record<Verdict, string> = {
  pass: "Godkendt",
  tolerance: "Godkendt inden for 10 % måleusikkerhed",
  fail: "Ikke godkendt",
  incomplete: "Ikke færdigmålt",
  none: "Ikke målt",
};

export const VERDICT_SHORT: Record<Verdict, string> = {
  pass: "Godkendt",
  tolerance: "Godkendt (tolerance)",
  fail: "Ikke godkendt",
  incomplete: "Ikke færdig",
  none: "Ikke målt",
};

export const VERDICT_CLASS: Record<Verdict, string> = {
  pass: "bg-ok-50 text-ok-700",
  tolerance: "bg-warn-50 text-warn-700",
  fail: "bg-danger-50 text-danger-700",
  incomplete: "bg-surface-soft text-ink-soft",
  none: "bg-surface-soft text-ink-mute",
};
