// =============================================================================
// projektrapport/pending
// -----------------------------------------------------------------------------
// Optagelser, der venter på at blive sendt. Hver optagelse gemmes på enheden
// (IndexedDB), FØR den sendes til serveren, og slettes først, når rapporten er
// udfyldt. Er der ingen dækning (fx i bilen), går intet tabt: optagelsen sendes
// igen, når der er forbindelse. Lykkes tale til tekst, men ikke udfyldningen,
// gemmes teksten i stedet for lyden, så kun udfyldningen skal gentages.
// =============================================================================

export interface PendingRecording {
  id: string;
  reportId: string;
  createdAt: string;
  /** Lyden (indtil den er omsat til tekst). */
  blob?: Blob;
  /** Teksten (når tale til tekst er lykkedes, men udfyldningen mangler). */
  text?: string;
  source: "tale" | "tekst";
  attempts: number;
  lastError?: string;
}

const DB_NAME = "gl-projektrapport";
const STORE = "pending";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("Enheden kan ikke gemme optagelser lokalt."));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("reportId", "reportId");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Kunne ikke åbne det lokale lager."));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      let result: T;
      req.onsuccess = () => {
        result = req.result;
      };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error ?? req.error ?? new Error("Lokal lagring fejlede."));
      t.onabort = () => reject(t.error ?? new Error("Lokal lagring blev afbrudt (er telefonen fuld?)."));
    });
  } finally {
    db.close();
  }
}

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const pendingStore = {
  async add(p: Omit<PendingRecording, "id" | "createdAt" | "attempts">): Promise<PendingRecording> {
    const rec: PendingRecording = { ...p, id: uid(), createdAt: new Date().toISOString(), attempts: 0 };
    await tx("readwrite", (s) => s.put(rec));
    return rec;
  },

  async put(rec: PendingRecording): Promise<void> {
    await tx("readwrite", (s) => s.put(rec));
  },

  async get(id: string): Promise<PendingRecording | undefined> {
    return tx("readonly", (s) => s.get(id) as IDBRequest<PendingRecording | undefined>);
  },

  async list(): Promise<PendingRecording[]> {
    const all = await tx("readonly", (s) => s.getAll() as IDBRequest<PendingRecording[]>);
    return (all ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  async forReport(reportId: string): Promise<PendingRecording[]> {
    return (await this.list()).filter((p) => p.reportId === reportId);
  },

  async remove(id: string): Promise<void> {
    await tx("readwrite", (s) => s.delete(id));
  },
};
