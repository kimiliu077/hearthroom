// Regenerates PWA icons from their committed base64 sources.
//
// Why: the push path rejects binary files, so the repo carries only
// `public/icons/*.png.b64` (text). This script decodes them back to PNGs
// before the build. It runs automatically as `prebuild` (npm runs the
// `prebuild` script before `build`), so CI and the production Dockerfile
// (both run `npm run build`) get the icons without any extra step.
// For local dev, run `node scripts/generate-icons.mjs` once by hand;
// `next dev` does not trigger `prebuild`.
//
// Idempotent: re-running overwrites the same bytes.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(here, "..", "public", "icons");

const icons = [
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-192.png",
  "icon-maskable-512.png",
];

mkdirSync(iconsDir, { recursive: true });
for (const name of icons) {
  const b64 = readFileSync(join(iconsDir, `${name}.b64`), "utf8").replace(/\s+/g, "");
  writeFileSync(join(iconsDir, name), Buffer.from(b64, "base64"));
  console.log(`generate-icons: wrote ${name}`);
}
