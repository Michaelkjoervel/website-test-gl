import { Link, NavLink, Outlet } from "react-router-dom";

export default function Layout() {
  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-surface-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-3">
            <img src="./logo.jpg" alt="green light" className="h-8 w-auto" />
            <span className="border-l border-surface-line pl-3 text-sm font-medium text-ink-soft">Funktionsafprøvning</span>
          </Link>
          <NavLink
            to="/indstillinger"
            className={({ isActive }) => `ml-auto rounded-xl px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-50 text-ink" : "text-ink-soft hover:bg-surface-soft"}`}
          >
            Indstillinger
          </NavLink>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 pb-24">
        <Outlet />
      </main>
    </div>
  );
}
