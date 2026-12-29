// =============================================================================
// projektrapport/recorder
// -----------------------------------------------------------------------------
// Lille React-hook til at optage sælgerens tale i browseren (MediaRecorder).
// Lav bitrate (32 kbit/s mono) giver ca. 10 minutters tale under serverens
// grænse; optagelsen stopper automatisk ved MAX_SECONDS.
//
// Til brug i bilen:
//   - Skærmen holdes tændt under optagelsen (Wake Lock), så telefonen ikke låser
//     og afbryder mikrofonen.
//   - Låser skærmen alligevel, eller skifter man app, stoppes optagelsen pænt,
//     så det, der allerede er sagt, bevares og sendes (interrupted = true).
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_SECONDS = 10 * 60;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((m) => MediaRecorder.isTypeSupported?.(m));
}

export type RecorderState = "idle" | "recording" | "stopping";
export type WakeLockState = "unknown" | "on" | "unsupported";

export interface RecordingInfo {
  /** Optagelsen stoppede af sig selv (skærmlås, app-skift, opkald), ikke ved tryk. */
  interrupted: boolean;
  seconds: number;
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: "release", cb: () => void) => void;
}

export function useRecorder(onDone: (blob: Blob, info: RecordingInfo) => void) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [wakeLock, setWakeLock] = useState<WakeLockState>("unknown");
  const wakeRef = useRef<WakeLockSentinelLike | null>(null);
  const interruptedRef = useRef(false);
  const secondsRef = useRef(0);

  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const requestWakeLock = useCallback(async () => {
    const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinelLike> } }).wakeLock;
    if (!wl) {
      setWakeLock("unsupported");
      return;
    }
    try {
      const sentinel = await wl.request("screen");
      wakeRef.current = sentinel;
      setWakeLock("on");
      sentinel.addEventListener("release", () => {
        if (wakeRef.current === sentinel) wakeRef.current = null;
      });
    } catch {
      setWakeLock("unsupported");
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const s = wakeRef.current;
    wakeRef.current = null;
    if (s && !s.released) s.release().catch(() => undefined);
  }, []);

  const cleanup = useCallback(() => {
    releaseWakeLock();
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    timerRef.current = null;
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
    setLevel(0);
  }, [releaseWakeLock]);

  useEffect(() => () => {
    try {
      recRef.current?.stop();
    } catch {
      /* allerede stoppet */
    }
    cleanup();
  }, [cleanup]);

  const stop = useCallback((interrupted = false) => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") {
      interruptedRef.current = interrupted;
      setState("stopping");
      try {
        rec.requestData?.();
      } catch {
        /* ikke alle browsere */
      }
      rec.stop();
    }
  }, []);

  // Skærmlås eller app-skift under optagelse: stop pænt, så intet går tabt.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && recRef.current?.state === "recording") stop(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onVisibility);
    };
  }, [stop]);

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Din browser kan ikke optage lyd. Brug en nyere Chrome, Edge eller Safari, eller skriv i stedet.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = (e as DOMException)?.name;
      setError(
        name === "NotAllowedError"
          ? "Appen har ikke adgang til mikrofonen. Tillad mikrofonen i browserens adresselinje, og prøv igen."
          : "Kunne ikke starte mikrofonen. Tjek, at en mikrofon er tilsluttet.",
      );
      return;
    }
    streamRef.current = stream;
    interruptedRef.current = false;
    // Mister vi mikrofonen (fx et indgående opkald), stoppes optagelsen pænt.
    stream.getAudioTracks().forEach((t) => {
      t.onended = () => stop(true);
    });
    const mimeType = pickMime();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
    } catch {
      rec = new MediaRecorder(stream);
    }
    chunksRef.current = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || "audio/webm" });
      chunksRef.current = [];
      cleanup();
      setState("idle");
      if (blob.size > 0) onDoneRef.current(blob, { interrupted: interruptedRef.current, seconds: secondsRef.current });
    };
    recRef.current = rec;
    rec.start(1000);
    setSeconds(0);
    secondsRef.current = 0;
    setState("recording");
    requestWakeLock();

    const startedAt = Date.now();
    timerRef.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(s);
      secondsRef.current = s;
      if (s >= MAX_SECONDS) stop();
    }, 250);

    // Lydniveau, så sælgeren kan se, at mikrofonen hører noget.
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      /* niveaumåler er kun pynt */
    }
  }, [cleanup, stop, requestWakeLock]);

  return { state, seconds, level, error, wakeLock, start, stop: () => stop(false), setError };
}

export function formatSeconds(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
