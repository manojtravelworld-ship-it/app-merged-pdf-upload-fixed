import { NextResponse } from "next/server";
import { getVisualRun } from "@/lib/visual-learning-engine";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const runId = new URL(req.url).searchParams.get("runId")?.trim();
  if (!runId) return NextResponse.json({ error: "Missing runId" }, { status: 400 });
  const spec = getVisualRun(runId);
  if (!spec) return NextResponse.json({ error: "Visual lesson run is unavailable. Recreate the lesson in this server session." }, { status: 404 });
  const pages = Array.isArray(spec.sourceMetadata?.page_data) ? spec.sourceMetadata?.page_data : [];
  return NextResponse.json({
    runId,
    storyboard: {
      title: spec.title,
      description: spec.description,
      scenes: spec.scenes.map(s => ({ ...s, scene_id: s.id })),
    },
    animationSpec: spec,
    visualSpec: { scenes: spec.scenes.map(s => ({ engine: s.engine || "konva", config: { objects: s.objects, actions: s.actions } })) },
    curriculum: { title: spec.title, steps: spec.scenes.map(s => ({ title: s.title, objective: s.source_excerpt, narration: s.narration })) },
    sourceMetadata: { ...(spec.sourceMetadata || {}), page_data: pages },
  });
}
