import type { VisualAnimationSpec } from "@/lib/visual-learning-types";

export async function generateVisualAnimationSpec(
  prompt: string,
  level: string,
  sourceText?: string,
  sourceMetadata?: unknown
): Promise<VisualAnimationSpec | null> {
  if (!prompt?.trim()) return null;
  try {
    const response = await fetch("/api/visual/spec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, level, source_text: sourceText, source_metadata: sourceMetadata }),
    });
    if (!response.ok) return null;
    const spec = await response.json();
    return spec?.version && Array.isArray(spec?.scenes) ? spec as VisualAnimationSpec : null;
  } catch { return null; }
}
