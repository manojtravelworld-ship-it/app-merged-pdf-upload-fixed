import { NextResponse } from "next/server";
import { generateVisualAnimationSpec } from "@/lib/visual-learning-engine";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const prompt = String(body?.prompt || "").trim();
    if (!prompt) return NextResponse.json({ error: "Missing lesson prompt" }, { status: 400 });
    const sourceText = String(body?.source_text || "");
    const spec = generateVisualAnimationSpec({
      prompt,
      level: String(body?.level || "normal"),
      source_text: sourceText,
      source_metadata: body?.source_metadata,
      learner: body?.learner,
    });
    return NextResponse.json(spec);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Could not create visual lesson" }, { status: 500 });
  }
}
