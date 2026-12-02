/**
 * Lagring på enheden (localStorage). Alt ligger lokalt i browseren på den
 * tablet/computer, man bruger – der er intet login og ingen server endnu.
 *
 * Lageret er bygget som et lille "repository", så det senere kan skiftes ud
 * med en database (f.eks. Supabase), når login kommer, uden at røre UI'et.
 */
import { useSyncExternalStore } from "react";
import type { Project } from "../types";

const KEY = "gl-fa:v1:projects";
const BACKUP_FORMAT = "green-light-funktionsafproevning";

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: Project[] | null = null;

function read(): Project[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as Project[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(projects: Project[]) {
  cache = projects;
  try {
    localStorage.setItem(KEY, JSON.stringify(projects));
  } catch (e) {
    alert("Kunne ikke gemme på enheden. Lageret kan være fuldt – tag en backup og slet gamle projekter.");
    throw e;
  }
  listeners.forEach((l) => l());
}

function subscribe(l: Listener) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useProjects(): Project[] {
  return useSyncExternalStore(subscribe, read, read);
}

export function useProject(id: string | undefined): Project | undefined {
  const all = useProjects();
  return all.find((p) => p.id === id);
}

export function saveProject(project: Project) {
  const updated = { ...project, updatedAt: new Date().toISOString() };
  const all = read();
  const i = all.findIndex((p) => p.id === project.id);
  write(i >= 0 ? all.map((p, j) => (j === i ? updated : p)) : [updated, ...all]);
}

export function deleteProject(id: string) {
  write(read().filter((p) => p.id !== id));
}

export function exportBackup(projects: Project[] = read()): string {
  return JSON.stringify(
    { format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), projects },
    null,
    2,
  );
}

/** Importerer en backupfil. Projekter med samme id overskrives. Returnerer antal importerede. */
export function importBackup(text: string): number {
  const data = JSON.parse(text);
  if (data?.format !== BACKUP_FORMAT || !Array.isArray(data.projects)) {
    throw new Error("Filen er ikke en backup fra Funktionsafprøvning.");
  }
  const incoming = data.projects as Project[];
  const byId = new Map(read().map((p) => [p.id, p]));
  for (const p of incoming) byId.set(p.id, p);
  write([...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  return incoming.length;
}

/** Beder browseren om ikke at rydde data automatisk (understøttes ikke alle steder). */
export function requestPersistentStorage() {
  navigator.storage?.persist?.().catch(() => {});
}

export function download(filename: string, content: Blob | string, type = "application/json") {
  const blob = typeof content === "string" ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
