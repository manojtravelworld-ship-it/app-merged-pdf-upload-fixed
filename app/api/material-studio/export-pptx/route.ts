import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { buildPptxBuffer } from "@/lib/pptx-render";
import { persistMaterialFile } from "@/lib/storage/persist-material";
import { signedDownloadUrl } from "@/lib/storage/gcs";
import { nanoid } from "nanoid";
import { THEME_PALETTES, type SlideDeck, type Slide } from "@/lib/slide-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toBullets(text: string): string[] {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  return (sentences.length > 1 ? sentences : [clean])
    .slice(0, 6)
    .map(s => s.length > 150 ? `${s.slice(0,147)}…` : s);
}

function materialToDeck(material: any, subject = "General", grade = "8"): SlideDeck {
  const sections = Array.isArray(material?.sections) ? material.sections : [];
  const slides: Slide[] = [{
    kind: "title",
    heading: String(material?.title || "Study Material"),
    emoji: "📚",
    bullets: [`Class ${grade} · ${subject}`],
    speakerNote: String(material?.overview || ""),
  }];

  for (const section of sections) {
    const heading = String(section?.heading || section?.chapter || "Concept");
    const content = String(section?.content || section?.answer || section?.question || "").trim();
    const question = String(section?.question || "").trim();
    const answer = String(section?.correctAnswer || section?.answer || "").trim();
    const bullets = toBullets(content);
    const slide: Slide = {
      kind: question ? "quiz" : "content",
      heading,
      bullets: bullets.length ? bullets : [heading],
      speakerNote: [
        String(section?.sourceText || ""),
        String(section?.sourceTranslation || ""),
        content,
        section?.sourceIds?.length ? `Sources: ${section.sourceIds.join(", ")}` : "",
      ].filter(Boolean).join("\n\n"),
    };
    if (question) {
      slide.quizQuestion = question;
      slide.quizAnswer = answer;
    }
    // Turn explicit mind-map/flow metadata into native PowerPoint shapes.
    const nodes = Array.isArray(section?.nodes) ? section.nodes : [];
    if (nodes.length >= 2) {
      slide.diagram = { type: "flow", items: nodes.slice(0, 5).map((n: any) => String(n?.label || "")) };
    } else if (Array.isArray(section?.relationships) && section.relationships.length) {
      slide.diagram = {
        type: "flow",
        items: section.relationships.slice(0, 5).map((r: any) => `${r?.from || ""} → ${r?.to || ""}`),
      };
    }
    slides.push(slide);
  }

  return {
    title: String(material?.title || "Study Material"),
    theme: "teal-white",
    slides,
  };
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Please log in to export a PPTX." }, { status: 401 });

  try {
    const body = await req.json();
    const material = body?.material;
    if (!material || !Array.isArray(material.sections) || !material.sections.length) {
      return NextResponse.json({ error: "A completed structured study material is required." }, { status: 400 });
    }

    const deck = materialToDeck(material, body?.subject || "General", body?.grade || "8");
    const bytes = await buildPptxBuffer(deck);
    const objectName = `generated-study-pptx/${nanoid(12)}.pptx`;
    const stored = await persistMaterialFile(
      objectName,
      bytes,
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    );

    let url: string | undefined;
    if (stored.backend === "gcs-or-db" && stored.objectName) {
      url = await signedDownloadUrl(stored.objectName);
    } else if (stored.backend === "drive") {
      url = stored.driveViewLink;
    }

    return NextResponse.json({
      pptxFile: {
        url,
        filename: `${String(material.title || "study-material").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.pptx`,
        sizeBytes: bytes.length,
        persisted: stored.persisted,
        storageBackend: stored.backend,
        driveFileId: stored.driveFileId,
        warning: stored.warning,
      },
    });
  } catch (error: any) {
    console.error("[/api/material-studio/export-pptx]", error?.message);
    return NextResponse.json({ error: "Could not build the real PowerPoint file." }, { status: 502 });
  }
}
