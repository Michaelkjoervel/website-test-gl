// Lydbehandling i browseren med FFmpeg (WebAssembly). Filen læses direkte fra
// disken via WORKERFS, så selv store filer ikke kopieres ind i hukommelsen.
import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";

export const MAX_DURATION_SECONDS = 2 * 60 * 60;
export const MAX_FILE_MB = 500;
// 32 kbit/s mono = 4 KB/s → 15 min ≈ 3,6 MB, sikkert under Vercels 4,5 MB-grænse pr. kald.
const BITRATE = "32k";
export const CHUNK_SECONDS = 900;
export const OVERLAP_SECONDS = 3;

export const ACCEPTED_EXTENSIONS = [".mp3", ".wav", ".m4a", ".mp4", ".mpeg", ".mpga", ".webm", ".aac", ".ogg", ".oga"];

export class AudioError extends Error {}

let ffmpegPromise: Promise<FFmpeg> | null = null;

export function loadFFmpeg(): Promise<FFmpeg> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const ff = new FFmpeg();
      const base = new URL(`${import.meta.env.BASE_URL}ffmpeg/`, window.location.href).href;
      await ff.load({ coreURL: `${base}ffmpeg-core.js`, wasmURL: `${base}ffmpeg-core.wasm` });
      return ff;
    })().catch((err) => {
      ffmpegPromise = null;
      throw new AudioError(`Lydværktøjet kunne ikke indlæses. Genindlæs siden og prøv igen. (${err?.message ?? err})`);
    });
  }
  return ffmpegPromise;
}

export function checkFileBasics(file: File): void {
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!ACCEPTED_EXTENSIONS.includes(ext)) throw new AudioError("Filtypen understøttes ikke.");
  if (file.size === 0) throw new AudioError("Filen kunne ikke læses. Prøv en anden fil.");
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new AudioError(`Filen er for stor. Maksimal størrelse er ${MAX_FILE_MB} MB.`);
  }
}

export function planChunks(duration: number, chunk = CHUNK_SECONDS, overlap = OVERLAP_SECONDS): Array<[number, number]> {
  if (duration <= chunk) return [[0, duration]];
  const out: Array<[number, number]> = [];
  let start = 0;
  while (start < duration) {
    const end = Math.min(start + chunk, duration);
    out.push([start, end]);
    if (end >= duration) break;
    start = end - overlap;
  }
  return out;
}

export interface PreparedAudio {
  durationSeconds: number;
  chunks: Array<{ start: number; end: number }>;
  /** Konvertér én bid til MP3. Kald dem i rækkefølge — FFmpeg kan kun én ting ad gangen. */
  extract: (index: number) => Promise<Blob>;
  dispose: () => Promise<void>;
  onProgress: (fn: (ratio: number) => void) => void;
}

const MOUNT = "/input";

function parseDuration(log: string): number | null {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(log);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function runCollectingLog(ff: FFmpeg, args: string[]): Promise<{ code: number; log: string }> {
  const lines: string[] = [];
  const onLog = ({ message }: { message: string }) => lines.push(message);
  ff.on("log", onLog);
  try {
    const code = await ff.exec(args);
    return { code, log: lines.join("\n") };
  } finally {
    ff.off("log", onLog);
  }
}

export async function prepareAudio(file: File): Promise<PreparedAudio> {
  checkFileBasics(file);
  const ff = await loadFFmpeg();

  try {
    await ff.unmount(MOUNT);
  } catch {
    /* intet monteret */
  }
  try {
    await ff.createDir(MOUNT);
  } catch {
    /* findes allerede */
  }
  await ff.mount(FFFSType.WORKERFS, { files: [file] }, MOUNT);
  const input = `${MOUNT}/${file.name}`;
  const created: string[] = [];

  let progressFn: (ratio: number) => void = () => undefined;
  let currentSpan = 1;
  const onProgress = ({ time }: { time: number }) => {
    if (time > 0) progressFn(Math.min(1, time / 1_000_000 / currentSpan));
  };
  ff.on("progress", onProgress);

  const dispose = async () => {
    ff.off("progress", onProgress);
    for (const f of created) {
      try {
        await ff.deleteFile(f);
      } catch {
        /* allerede slettet */
      }
    }
    try {
      await ff.unmount(MOUNT);
      await ff.deleteDir(MOUNT);
    } catch {
      /* ignorér */
    }
  };

  try {
    // "ffmpeg -i" uden output fejler altid, men skriver varighed og streams i loggen.
    const probe = await runCollectingLog(ff, ["-hide_banner", "-i", input]);
    if (/Invalid data found|could not find codec parameters|moov atom not found/i.test(probe.log)) {
      throw new AudioError("Filen kunne ikke læses. Prøv en anden fil.");
    }
    if (!/Stream #\d+:\d+.*Audio:/.test(probe.log)) {
      throw new AudioError("Der blev ikke fundet noget lydspor i filen.");
    }

    let duration = parseDuration(probe.log);
    let source = input;
    let sourceIsConverted = false;

    if (duration === null) {
      // Fx WebM fra browser-optagere mangler ofte varighed: konvertér hele filen først og mål den.
      currentSpan = 3600;
      const full = "/full.mp3";
      const res = await runCollectingLog(ff, ["-i", input, "-vn", "-ac", "1", "-ar", "16000", "-b:a", BITRATE, full]);
      created.push(full);
      if (res.code !== 0) throw new AudioError("Filen kunne ikke læses. Prøv en anden fil.");
      const again = await runCollectingLog(ff, ["-hide_banner", "-i", full]);
      duration = parseDuration(again.log);
      source = full;
      sourceIsConverted = true;
    }

    if (!duration || duration <= 0) throw new AudioError("Filen kunne ikke læses. Prøv en anden fil.");
    if (duration > MAX_DURATION_SECONDS + 1) throw new AudioError("Lydoptagelsen må maksimalt være 2 timer.");

    const chunks = planChunks(duration).map(([start, end]) => ({ start, end }));

    const extract = async (index: number): Promise<Blob> => {
      const { start, end } = chunks[index];
      const out = `/chunk_${index}.mp3`;
      currentSpan = Math.max(1, end - start);
      const codecArgs = sourceIsConverted ? ["-c", "copy"] : ["-vn", "-ac", "1", "-ar", "16000", "-b:a", BITRATE];
      const res = await runCollectingLog(ff, [
        "-ss", start.toFixed(3), "-t", (end - start).toFixed(3), "-i", source, ...codecArgs, "-f", "mp3", out,
      ]);
      if (res.code !== 0) throw new AudioError(`Lyddel ${index + 1} kunne ikke klargøres.`);
      const data = (await ff.readFile(out)) as Uint8Array;
      await ff.deleteFile(out);
      if (!data.length) throw new AudioError(`Lyddel ${index + 1} blev tom.`);
      return new Blob([data as Uint8Array<ArrayBuffer>], { type: "audio/mpeg" });
    };

    return { durationSeconds: duration, chunks, extract, dispose, onProgress: (fn) => (progressFn = fn) };
  } catch (err) {
    await dispose();
    throw err;
  }
}
