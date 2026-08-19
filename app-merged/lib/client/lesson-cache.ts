"use client";

const CACHE_PREFIXES = [
  "ai-guru-manim-lesson:",
  "ai-guru-grounding:",
  "ai-guru-material:",
];

/** Removes oldest generated/temporary lesson caches first. Saved textbooks,
 * progress, keys, bookmarks and user settings are intentionally untouched. */
export function pruneLocalLessonCaches(maxItems = 80) {
  if (typeof window === "undefined") return;
  try {
    const rows: Array<{ key: string; at: number; bytes: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !CACHE_PREFIXES.some(prefix => key.startsWith(prefix))) continue;
      const raw = localStorage.getItem(key) || "";
      let at = 0;
      try { at = Number(JSON.parse(raw)?.savedAt || 0); } catch {}
      rows.push({ key, at, bytes: raw.length * 2 });
    }
    if (rows.length <= maxItems) return;
    rows.sort((a, b) => (a.at || 0) - (b.at || 0));
    for (const row of rows.slice(0, rows.length - maxItems)) localStorage.removeItem(row.key);
  } catch {}
}
