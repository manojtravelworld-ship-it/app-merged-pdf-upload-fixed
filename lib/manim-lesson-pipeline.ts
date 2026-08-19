"use client";
/**
 * Client-side helper for the Manim lesson pipeline. Call this when a
 * paragraph is uploaded/saved (NOT when Play is pressed) so the render is
 * already finished — or at least well underway — by the time the student
 * starts class. Falls back to null (caller should show
 * WhiteboardCommandEngine with fallbackLines) if the render isn't ready.
 */
import { studentKey } from "@/lib/student-key";
import type { ManimSegment } from "@/components/WhiteboardManimPlayer";

export interface ManimLessonAsset {
  videoUrl: string;
  segments: ManimSegment[];
}

const CACHE_PREFIX = "ai-guru-manim-lesson:";

async function hashParagraph(paragraph: string): Promise<string> {
  const enc = new TextEncoder().encode(paragraph.trim());
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

function readCache(key: string): ManimLessonAsset | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as ManimLessonAsset) : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, asset: ManimLessonAsset) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ ...asset, savedAt: Date.now() }));
  } catch {
    // storage full/unavailable — non-fatal, just means no client cache
  }
}

/** Kicks off (or resumes polling) a render for this paragraph. Resolves
 *  with the finished asset, or null if it's still rendering after
 *  `maxWaitMs`, if there's no usable Brain1 key yet, or if the request
 *  fails — in every "null" case the caller should fall straight through
 *  to the existing WhiteboardCommandEngine/Konva fallback, unchanged. */
export async function getOrRenderManimLesson(
  paragraphEnglish: string,
  opts: { maxWaitMs?: number; pollIntervalMs?: number } = {}
): Promise<ManimLessonAsset | null> {
  if (!paragraphEnglish?.trim()) return null;
  const apiKey = studentKey.get();
  if (!apiKey) return null; // no Brain1 key set up yet — Konva fallback carries the lesson

  const { maxWaitMs = 4000, pollIntervalMs = 1500 } = opts;
  const key = await hashParagraph(paragraphEnglish);
  const cached = readCache(key);
  if (cached) return cached;

  let jobId: string;
  try {
    const startRes = await fetch("/api/manim/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paragraphEnglish, apiKey }),
    });
    if (!startRes.ok) return null;
    ({ jobId } = await startRes.json());
  } catch {
    return null;
  }

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const statusRes = await fetch(`/api/manim/render?jobId=${jobId}`);
      if (statusRes.ok) {
        const status = await statusRes.json();
        if (status.status === "done") {
          const asset: ManimLessonAsset = { videoUrl: status.videoUrl, segments: status.segments };
          writeCache(key, asset);
          return asset;
        }
        if (status.status === "error") return null;
      }
    } catch {
      return null;
    }
    await new Promise(r => setTimeout(r, pollIntervalMs));
  }
  // Still rendering past maxWaitMs — caller shows the Konva fallback now;
  // the job keeps running server-side and will be cached for next time.
  return null;
}
