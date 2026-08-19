import { NextResponse } from "next/server";
import { generateVisualAnimationSpec } from "@/lib/visual-learning-engine";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const prompt = String(body?.prompt || "").trim();
    const pages = Array.isArray(body?.pages) ? body.pages : [];
    const sourceText = String(body?.source_text || pages.map((p: any) => `\n[Page ${p.page}]\n${p.text || ""}`).join("\n")).slice(0, 120000);
    if (!prompt) return NextResponse.json({ error: "Missing lesson prompt" }, { status: 400 });
    if (!sourceText.trim()) return NextResponse.json({ error: "No extracted textbook text was supplied" }, { status: 400 });
    const sourceMetadata = {
      ...(body?.source_metadata && typeof body.source_metadata === "object" ? body.source_metadata : {}),
      source_filename: String(body?.source_metadata?.source_filename || "textbook.pdf"),
      source_text: sourceText,
      page_data: pages.map((p: any) => ({ page: Number(p?.page || 0), text: String(p?.text || "") })).filter((p: any) => p.page > 0),
    };
    const spec = generateVisualAnimationSpec({
      prompt,
      level: String(body?.level || "normal"),
      learner: body?.learner,
      source_text: sourceText,
      source_metadata: sourceMetadata,
    });
    return NextResponse.json({ runId: spec.run_id, animationSpec: spec });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Could not create cinematic lesson" }, { status: 500 });
  }
}
