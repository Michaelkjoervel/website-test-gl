// Kopiér FFmpeg-kernen (WebAssembly) til public/, så den serveres fra vores eget domæne.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/@ffmpeg/core/dist/esm");
const dest = join(root, "public/ffmpeg");
mkdirSync(dest, { recursive: true });
for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) copyFileSync(join(src, f), join(dest, f));
