import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseNum, toInput } from "../lib/format";

export function Field({ label, hint, children, className = "" }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="hint block">{hint}</span>}
    </label>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  list,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  list?: string;
}) {
  return (
    <input className="input" value={value} placeholder={placeholder} list={list} onChange={(e) => onChange(e.target.value)} />
  );
}

/**
 * Talfelt, der accepterer komma. Holder sin egen tekst, mens man skriver,
 * så "7," ikke bliver ryddet midt i indtastningen.
 */
export function NumberInput({
  value,
  onChange,
  placeholder,
  suffix,
  list,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  suffix?: string;
  list?: string;
}) {
  const [text, setText] = useState(toInput(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(toInput(value));
  }, [value]);
  return (
    <div className="relative">
      <input
        className={`input ${suffix ? "pr-10" : ""}`}
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        list={list}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          setText(toInput(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseNum(e.target.value));
        }}
      />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-mute">{suffix}</span>}
    </div>
  );
}
