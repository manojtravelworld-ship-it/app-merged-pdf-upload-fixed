import { NextResponse } from "next/server";
import { requireStudent } from "@/lib/auth";
import { callGemini } from "@/lib/teacher-prompts";
import { serverAiEnabledOnServer } from "@/lib/ai-features";

export const runtime = "nodejs";

const roles = new Set(["pdf-reader", "pedagogy", "visual", "whiteboard", "english-voice", "malayalam", "visual-reuse", "qa"]);

export async function POST(req: Request) {
  if (!serverAiEnabledOnServer()) return NextResponse.json({ error: "Managed Server AI is temporarily disabled." }, { status: 503 });
  try {
    await requireStudent();
    const { role, system, prompt } = await req.json();
    if (!roles.has(role) || typeof system !== "string" || typeof prompt !== "string") return NextResponse.json({ error: "Invalid classroom agent request" }, { status: 400 });
    if (system.length > 16000 || prompt.length > 90000) return NextResponse.json({ error: "Classroom agent prompt is too large" }, { status: 413 });
    const text = await callGemini(system, prompt);
    return NextResponse.json({ text, role });
  } catch (error: any) {
    const message = typeof error?.message === "string" ? error.message : "Classroom agent execution failed";
    return NextResponse.json({ error: message }, { status: message.includes("Unauthorized") ? 401 : 500 });
  }
}
