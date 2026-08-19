import { createHash } from "node:crypto";

import type { VisualAnimationSpec, VisualObject, VisualAction, VisualScene } from "./visual-learning-types";

const runs = new Map<string, VisualAnimationSpec>();

function hashRun(input: string) {
  return createHash("sha256").update(input).digest("hex").slice(0, 20);
}

function esc(s: string) { return s.replace(/\s+/g, " ").trim().slice(0, 140); }

function makeScene(prompt: string, sourceText: string, page?: number, index = 0): VisualScene {
  const text = esc(sourceText || prompt);
  const isMath = /(\d|equation|formula|graph|algebra|geometry|triangle|linear|quadratic|fraction|ratio|slope|area|volume|angle)/i.test(`${prompt} ${sourceText}`);
  const objects: VisualObject[] = [
    { id: "title", type: "text", x: 42, y: 34, text: esc(prompt) || "Lesson concept", fontSize: 30 },
    { id: "source", type: "text", x: 42, y: 86, text, fontSize: 18 },
  ];
  if (isMath) {
    objects.push(
      { id: "axis-x", type: "axis", points: [80, 360, 760, 360], strokeWidth: 2 },
      { id: "axis-y", type: "axis", points: [120, 420, 120, 150], strokeWidth: 2 },
      { id: "trend", type: "line", points: [120, 350, 240, 320, 360, 285, 480, 245, 600, 205, 720, 170], strokeWidth: 4 },
      { id: "note", type: "equation", x: 150, y: 125, latex: "Mathematical relationship", text: "Mathematical relationship", fontSize: 24 }
    );
  } else {
    objects.push(
      { id: "concept", type: "rect", x: 150, y: 190, width: 560, height: 170, strokeWidth: 3 },
      { id: "arrow", type: "arrow", points: [300, 430, 560, 430], strokeWidth: 4 },
      { id: "label", type: "text", x: 220, y: 255, text: "Concept → explanation → example", fontSize: 24 }
    );
  }
  const actions: VisualAction[] = objects.map((o, i) => ({
    type: i === 0 ? "write" : "fadeIn",
    target: o.id,
    duration: i === 0 ? 0.45 : 0.35,
  }));
  return {
    id: `scene-${index + 1}`,
    title: esc(prompt) || `Concept ${index + 1}`,
    narration: text,
    duration: Math.max(4, objects.length * 0.7),
    engine: "konva",
    objects,
    actions,
    source_page: page,
    source_excerpt: text,
    spotlight: text.slice(0, 90),
  };
}

export function generateVisualAnimationSpec(input: {
  prompt: string;
  level?: string;
  source_text?: string;
  source_metadata?: any;
  learner?: any;
}): VisualAnimationSpec {
  const prompt = String(input.prompt || "").trim();
  const source = String(input.source_text || "").trim();
  const metadata = input.source_metadata && typeof input.source_metadata === "object" ? input.source_metadata : {};
  const pages = Array.isArray(metadata.page_data) ? metadata.page_data : [];
  const sceneSource = pages.length
    ? pages.slice(0, 8).map((p: any, i: number) => makeScene(prompt || `Concept ${i + 1}`, String(p?.text || source), Number(p?.page || 0) || undefined, i))
    : [makeScene(prompt || "Textbook concept", source || prompt, Number(metadata.page) || undefined, 0)];
  const seed = JSON.stringify({ prompt, source, metadata: { source_filename: metadata.source_filename, document_id: metadata.document_id }});
  const runId = `vle_${hashRun(seed)}`;
  const spec: VisualAnimationSpec = {
    version: "vle-1.0",
    title: prompt || "Interactive Textbook Lesson",
    description: "AI Guru Visual Learning Engine scene specification.",
    renderer: "konva",
    scenes: sceneSource,
    run_id: runId,
    learner: input.learner,
    sourceMetadata: metadata,
  };
  runs.set(runId, spec);
  return spec;
}

export function getVisualRun(runId: string) { return runs.get(runId) || null; }

export function saveVisualRun(spec: VisualAnimationSpec) {
  if (spec.run_id) runs.set(spec.run_id, spec);
  return spec.run_id;
}
