import { Link, Outlet } from "react-router-dom";

export default function Layout() {
  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-surface-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2.5">
            <img src="./favicon.svg" alt="" className="h-8 w-8" />
            <span className="leading-tight">
              <span className="block text-sm font-bold text-ink">green light</span>
              <span className="block text-xs text-ink-mute">Funktionsafprøvning</span>
            </span>
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 pb-24">
        <Outlet />
      </main>
    </div>
  );
}
