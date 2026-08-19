import { studyMaterialsStore } from "@/lib/study-materials-store";
import { evaluateStudyMaterial } from "@/lib/study-material-qa";
import { isValidSegments } from "@/lib/study-material-schema";
import { downloadFromGCS } from "@/lib/storage/gcs";
import { callGeminiWithImage } from "@/lib/teacher-prompts";
import { parseAiJson } from "@/lib/safe-json";
import { nanoid } from "nanoid";

export async function repairStudyMaterial(id: string) {
  const material = await studyMaterialsStore.byId(id);
  if (!material || !material.textbookImageRef) return { material, repaired: false };
  const report = material.qaReport || evaluateStudyMaterial(material);
  if (report.overallScore >= report.passThreshold && report.status === "passed") return { material, repaired: false };

  const { bytes, contentType } = await downloadFromGCS(material.textbookImageRef);
  const raw = await callGeminiWithImage(
    `You are AI Guru's targeted study-material repair agent. Use ONLY the supplied textbook.
Repair the draft according to the QA findings. Preserve correct facts, source order, formulas and
language. Return raw JSON only: {"segments":[{"heading":"","points":[],"example":null,"quiz":null}]}.
Never invent unsupported claims.
QA FINDINGS: ${JSON.stringify(report.findings)}
DRAFT: ${JSON.stringify(material.segments)}`,
    "Perform one targeted repair pass.",
    bytes.toString("base64"),
    (material.textbookMimeType || contentType || "image/jpeg") as any,
  );
  const parsed = parseAiJson(raw);
  if (!isValidSegments(parsed?.segments)) return { material, repaired: false, report, error: "invalid-repair" };

  const repairedSegments = parsed.segments.map((s: any) => ({ ...s, id: s.id || nanoid(8) }));
  const artifacts = {
    ...(material.generationArtifacts || {}),
    qa: report,
    repair: { segments: repairedSegments, findings: report.findings },
    updatedAt: new Date().toISOString(),
  };
  let updated = await studyMaterialsStore.replaceSegments(id, repairedSegments, artifacts);
  if (!updated) return { material: null, repaired: false };
  const repairedReport = evaluateStudyMaterial(updated);
  updated = await studyMaterialsStore.saveQaReport(id, repairedReport);
  return { material: updated, repaired: true, report: repairedReport };
}
