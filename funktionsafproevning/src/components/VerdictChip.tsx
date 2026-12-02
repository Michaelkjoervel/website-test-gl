import type { Verdict } from "../lib/grid";
import { VERDICT_CLASS, VERDICT_SHORT } from "../lib/verdict";

export default function VerdictChip({ verdict }: { verdict: Verdict }) {
  return <span className={`chip ${VERDICT_CLASS[verdict]}`}>{VERDICT_SHORT[verdict]}</span>;
}
