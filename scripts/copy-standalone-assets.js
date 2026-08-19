/**
 * next.config.mjs sets `output: 'standalone'` so `next build` also emits a
 * slim, self-contained server at .next/standalone/server.js — the form most
 * container platforms (including Google Cloud Run, which this app's preview
 * deploys to) auto-detect and run directly instead of `npm start`.
 *
 * Next.js does NOT copy public/ or .next/static/ into that standalone output
 * on its own — this is documented, expected behaviour, not a bug in Next.js,
 * but it's an easy thing to miss. Skipping this step means every static file
 * (including pdf.worker.min.mjs, needed for PDF upload/OCR to work at all)
 * silently 404s in any deployment that runs the standalone server, even
 * though the exact same build works fine locally with `next start` — which
 * ignores .next/standalone entirely and serves public/ directly, so the gap
 * doesn't show up until you deploy to a platform that uses the standalone
 * output.
 *
 * Runs automatically after every `next build` via the "postbuild" script in
 * package.json. Safe to run even if .next/standalone doesn't exist (e.g.
 * output: 'standalone' gets removed later) — it just no-ops.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const standaloneDir = path.join(root, ".next", "standalone");

if (!fs.existsSync(standaloneDir)) {
  console.log("ℹ No .next/standalone directory — skipping standalone asset copy.");
  process.exit(0);
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  return true;
}

const publicOk = copyDir(path.join(root, "public"), path.join(standaloneDir, "public"));
const staticOk = copyDir(path.join(root, ".next", "static"), path.join(standaloneDir, ".next", "static"));

console.log(
  publicOk ? "✓ Copied public/ into .next/standalone/public/" : "⚠ No public/ directory found to copy.",
);
console.log(
  staticOk
    ? "✓ Copied .next/static/ into .next/standalone/.next/static/"
    : "⚠ No .next/static directory found to copy — did the build run first?",
);
