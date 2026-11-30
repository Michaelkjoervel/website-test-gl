import { useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "./AuthProvider";

/** Kræver login, når Supabase er sat op. Samme konti som visualiseringen. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { authEnabled, loading, session } = useAuth();
  if (!authEnabled) return <>{children}</>;
  if (loading) return <div className="py-24 text-center text-sm text-slate-500">Indlæser…</div>;
  if (!session) return <Login />;
  return <>{children}</>;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setError(/invalid login/i.test(error.message) ? "Forkert e-mail eller adgangskode." : error.message);
    }
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Log ind</h1>
          <p className="mt-1 text-sm text-slate-500">Brug samme login som i green lights øvrige værktøjer.</p>
        </div>
        <div>
          <label className="label" htmlFor="email">E-mail</label>
          <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="password">Adgangskode</label>
          <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">{error}</div>}
        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? "Logger ind…" : "Log ind"}
        </button>
        <p className="text-center text-xs text-slate-500">Mangler du login, så kontakt din administrator.</p>
      </form>
    </div>
  );
}
