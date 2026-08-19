import { NextResponse } from "next/server";
import { studyMaterialsStore } from "@/lib/study-materials-store";
import { evaluateStudyMaterial } from "@/lib/study-material-qa";
import { isValidSegments } from "@/lib/study-material-schema";
import { downloadFromGCS } from "@/lib/storage/gcs";
import { callGeminiWithImage } from "@/lib/teacher-prompts";
import { parseAiJson } from "@/lib/safe-json";
import { nanoid } from "nanoid";
import { requireStudent } from "@/lib/auth";
import { withApiErrorHandling } from "@/lib/api-error";

export const dynamic = "force-dynamic";

/**
 * One targeted repair pass. QA findings are fed back to the same Gemini
 * generation path with the original textbook page, then the repaired draft
 * is re-scored. If it still fails, the material remains private/flagged.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  return withApiErrorHandling("POST /api/student/study-materials/[id]/qa-repair", async () => {
    const session = await requireStudent();
    const material = await studyMaterialsStore.byId(params.id);
    if (!material || material.studentId !== session.userId) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (!material.textbookImageRef) return NextResponse.json({ error: "Original textbook source is unavailable for repair." }, { status: 422 });

    const report = material.qaReport || evaluateStudyMaterial(material);
    if (report.overallScore >= report.passThreshold && report.status === "passed") {
      return NextResponse.json({ material, repaired: false, report });
    }

    const { bytes, contentType } = await downloadFromGCS(material.textbookImageRef);
    const raw = await callGeminiWithImage(
      `You are the repair agent for AI Guru study material. Use ONLY the supplied textbook page.
Repair the draft according to the QA findings. Preserve correct material, source order, facts,
formulas and language. Return raw JSON only: {"segments":[{"heading":"","points":[],"example":null,"quiz":null}]}.
Do not invent unsupported claims. QA FINDINGS: ${JSON.stringify(report.findings)}
DRAFT: ${JSON.stringify(material.segments)}`,
      "Repair the flagged study material now.",
      bytes.toString("base64"),
      (material.textbookMimeType || contentType || "image/jpeg") as any,
    );
    const parsed = parseAiJson(raw);
    if (!isValidSegments(parsed?.segments)) {
      return NextResponse.json({ error: "Repair agent returned invalid material.", report }, { status: 502 });
    }

    const repairedSegments = parsed.segments.map((s: any) => ({ ...s, id: s.id || nanoid(8) }));
    const artifacts = {
      ...(material.generationArtifacts || {}),
      qa: report,
      repair: { segments: repairedSegments, findings: report.findings },
      updatedAt: new Date().toISOString(),
    };
    let updated = await studyMaterialsStore.replaceSegments(params.id, repairedSegments, artifacts);
    if (!updated) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const repairedReport = evaluateStudyMaterial(updated);
    updated = await studyMaterialsStore.saveQaReport(params.id, repairedReport);
    return NextResponse.json({ material: updated, repaired: true, report: repairedReport });
  });
}
