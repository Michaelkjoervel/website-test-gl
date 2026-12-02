/**
 * Lagring på enheden (localStorage). Alt ligger lokalt i browseren på den
 * tablet/computer, man bruger – der er intet login og ingen server endnu.
 *
 * Lageret er bygget som et lille "repository", så det senere kan skiftes ud
 * med en database (f.eks. Supabase), når login kommer, uden at røre UI'et.
 */
import { useSyncExternalStore } from "react";
import type { Project, Settings } from "../types";
import { DEFAULT_SETTINGS } from "./defaults";
import { normalizeProject } from "./room";
import { blobToDataUrl, dataUrlToBlob, deletePlanFile, getPlanFile, putPlanFile } from "./planStore";

const PROJECTS_KEY = "gl-fa:v1:projects";
const SETTINGS_KEY = "gl-fa:v1:settings";
const BACKUP_FORMAT = "green-light-funktionsafproevning";

function createStore<T>(key: string, parse: (raw: unknown) => T, fallback: () => T) {
  const listeners = new Set<() => void>();
  let cache: T | null = null;

  const read = (): T => {
    if (cache !== null) return cache;
    try {
      const raw = localStorage.getItem(key);
      cache = raw ? parse(JSON.parse(raw)) : fallback();
    } catch {
      cache = fallback();
    }
    return cache;
  };

  const write = (value: T) => {
    cache = value;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      alert("Kunne ikke gemme på enheden. Lageret kan være fuldt. Tag en backup, og slet gamle projekter.");
      throw e;
    }
    listeners.forEach((l) => l());
  };

  const subscribe = (l: () => void) => {
    listeners.add(l);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) {
        cache = null;
        l();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(l);
      window.removeEventListener("storage", onStorage);
    };
  };

  return { read, write, subscribe };
}

const projects = createStore<Project[]>(
  PROJECTS_KEY,
  (raw) => (Array.isArray(raw) ? raw.map((p) => normalizeProject(p as Partial<Project>)) : []),
  () => [],
);

export function normalizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const s = raw ?? {};
  return {
    company: { ...DEFAULT_SETTINGS.company, ...(s.company ?? {}) },
    tests: DEFAULT_SETTINGS.tests.map((d) => ({ ...d, ...(s.tests?.find((t) => t.key === d.key) ?? {}) })),
    roomTypes: Array.isArray(s.roomTypes) ? s.roomTypes : DEFAULT_SETTINGS.roomTypes,
    samplePercent: typeof s.samplePercent === "number" && s.samplePercent > 0 ? s.samplePercent : DEFAULT_SETTINGS.samplePercent,
    methodText: s.methodText ?? DEFAULT_SETTINGS.methodText,
    disclaimer: s.disclaimer ?? DEFAULT_SETTINGS.disclaimer,
  };
}

const settings = createStore<Settings>(
  SETTINGS_KEY,
  (raw) => normalizeSettings(raw as Partial<Settings>),
  () => normalizeSettings(null),
);

// ---------------------------------------------------------------------------

export function useProjects(): Project[] {
  return useSyncExternalStore(projects.subscribe, projects.read, projects.read);
}

export function useProject(id: string | undefined): Project | undefined {
  return useProjects().find((p) => p.id === id);
}

export function useSettings(): Settings {
  return useSyncExternalStore(settings.subscribe, settings.read, settings.read);
}

export function getSettings(): Settings {
  return settings.read();
}

export function saveSettings(s: Settings) {
  settings.write(s);
}

export function saveProject(project: Project) {
  const updated = { ...project, updatedAt: new Date().toISOString() };
  const all = projects.read();
  const i = all.findIndex((p) => p.id === project.id);
  projects.write(i >= 0 ? all.map((p, j) => (j === i ? updated : p)) : [updated, ...all]);
}

export function deleteProject(id: string) {
  const p = projects.read().find((x) => x.id === id);
  projects.write(projects.read().filter((x) => x.id !== id));
  for (const plan of p?.plans ?? []) deletePlanFile(plan.id).catch(() => {});
}

/** Backup som én JSON-fil – med projekter, indstillinger og plantegningsfiler. */
export async function exportBackup(): Promise<string> {
  const all = projects.read();
  const planFiles: Record<string, string> = {};
  for (const p of all) {
    for (const plan of p.plans) {
      const f = await getPlanFile(plan.id);
      if (f) planFiles[plan.id] = await blobToDataUrl(f);
    }
  }
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: 3,
    exportedAt: new Date().toISOString(),
    settings: settings.read(),
    projects: all,
    planFiles,
  });
}

/**
 * Importerer en backupfil. Projekter med samme id overskrives.
 * Indstillinger i filen overtages kun, hvis brugeren siger ja.
 */
export async function importBackup(text: string, includeSettings: () => boolean): Promise<number> {
  const data = JSON.parse(text);
  if (data?.format !== BACKUP_FORMAT || !Array.isArray(data.projects)) {
    throw new Error("Filen er ikke en backup fra Funktionsafprøvning.");
  }
  for (const [id, url] of Object.entries((data.planFiles ?? {}) as Record<string, string>)) {
    await putPlanFile(id, await dataUrlToBlob(url));
  }
  const incoming = (data.projects as Partial<Project>[]).map(normalizeProject);
  const byId = new Map(projects.read().map((p) => [p.id, p]));
  for (const p of incoming) byId.set(p.id, p);
  projects.write([...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  if (data.settings && includeSettings()) settings.write(normalizeSettings(data.settings));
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
