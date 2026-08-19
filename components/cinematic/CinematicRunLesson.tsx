"use client";

import { useEffect, useMemo, useState } from "react";
import CinematicLesson, { type CinematicChapter, type CinematicLesson as CinematicLessonData } from "./CinematicLesson";
import type { VisualAnimationSpec } from "@/components/visual/VisualAnimationPlayer";
import { getOrRenderManimLesson } from "@/lib/manim-lesson-pipeline";
import { getPdfFile } from "@/lib/client/pdf-store";

type Payload = {
  runId: string;
  storyboard: { title?: string; description?: string; scenes?: any[] };
  animationSpec?: VisualAnimationSpec | null;
  visualSpec?: { scenes?: any[]; primary_engine?: string } | null;
  curriculum?: { title?: string; steps?: any[] } | null;
  sourceMetadata?: { source_filename?: string; language?: string; document_id?: string; page_data?: any[] } | null;
};

function sceneVisual(scene: any, visualScene: any) {
  const config = visualScene?.config || {};
  if (config.visual?.type) return config.visual;
  if (config.data?.type) return config.data;
  // Some existing AI Guru visual plans can be attached to a VLE scene.
  if (scene?.visual?.type) return scene.visual;
  return undefined;
}

function chapterFromScene(scene: any, i: number, visualScene: any, curriculumStep: any): CinematicChapter {
  const engine = visualScene?.engine || "konva";
  const visual = sceneVisual(scene, visualScene);
  return {
    id: String(scene.scene_id || scene.id || `scene-${i + 1}`),
    eyebrow: engine.toUpperCase(),
    title: String(scene.title || curriculumStep?.title || `Scene ${i + 1}`),
    subtitle: String(scene.description || curriculumStep?.objective || ""),
    type: engine === "manim" ? "manim" : engine === "konva" ? "leap" : engine === "phet" ? "visual" : engine === "babylon" ? "visual" : visual ? "antv" : "visual",
    narration: scene.narration || curriculumStep?.narration || "",
    sourcePage: scene.source_page,
    sourceUnit: scene.source_unit,
    sourceExcerpt: scene.source_excerpt,
    spotlight: scene.spotlight,
    visualEngine: engine,
    visualConfig: visualScene?.config || {},
    visual,
    visualScene,
  };
}

export default function CinematicRunLesson({
  runId,
  textbookFile,
  initialPage,
  documentId,
}: {
  runId: string;
  textbookFile?: File | null;
  initialPage?: number;
  documentId?: string;
}) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [manimMap, setManimMap] = useState<Record<string, any>>({});
  const [storedTextbookFile, setStoredTextbookFile] = useState<File | null>(textbookFile || null);

  useEffect(() => {
    let cancelled = false;
    if (textbookFile) setStoredTextbookFile(textbookFile);
    else if (documentId) {
      getPdfFile(documentId).then(file => { if (!cancelled && file) setStoredTextbookFile(file); }).catch(() => {});
    }
    fetch(`/api/visual/cinematic?runId=${encodeURIComponent(runId)}`, { cache: "no-store" })
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Could not load cinematic lesson.");
        if (!cancelled) setPayload(data);
      })
      .catch(e => { if (!cancelled) setError(e.message || "Could not load cinematic lesson."); });
    return () => { cancelled = true; };
  }, [runId, documentId, textbookFile]);

  const chapters = useMemo(() => {
    if (!payload) return [];
    const scenes = payload.storyboard?.scenes || [];
    const visualScenes = payload.visualSpec?.scenes || [];
    const steps = payload.curriculum?.steps || [];
    return scenes.map((s, i) => chapterFromScene(s, i, visualScenes[i], steps[i]));
  }, [payload]);

  useEffect(() => {
    if (!chapters.length) return;
    let cancelled = false;
    // Pre-render only a few scenes up front. The existing Manim worker keeps
    // running after the short client wait, so the cinematic lesson never
    // blocks on video generation.
    const selected = chapters.filter(c => c.visualEngine === "manim" || /derive|proof|theorem|calculus/i.test(c.title + " " + c.narration)).slice(0, 3);
    (async () => {
      for (const c of selected) {
        if (cancelled || !c.narration) continue;
        const asset = await getOrRenderManimLesson(c.narration, { maxWaitMs: 2500, pollIntervalMs: 900 });
        if (!cancelled && asset) setManimMap(m => ({ ...m, [c.id]: asset }));
      }
    })();
    return () => { cancelled = true; };
  }, [chapters]);

  if (error) return <div className="mx-auto max-w-2xl p-10 text-center"><h1 className="text-2xl font-semibold">Cinematic lesson unavailable</h1><p className="mt-3 text-black/55">{error}</p></div>;
  if (!payload) return <div className="flex min-h-[50vh] items-center justify-center text-sm text-black/50">Loading VLE cinematic lesson…</div>;

  const hydrated: CinematicLessonData = {
    title: payload.storyboard?.title || payload.animationSpec?.title || "Interactive Textbook",
    subject: "AI Guru",
    language: payload.sourceMetadata?.language || payload.animationSpec?.learner?.language || "English",
    sourceLabel: payload.sourceMetadata?.source_filename || `VLE run ${runId}`,
    chapters: chapters.map(c => ({ ...c, visualScene: payload.animationSpec?.scenes?.find(s => s.id === c.id), manim: manimMap[c.id] || null })),
    animationSpec: payload.animationSpec || null,
    textbookFile: storedTextbookFile,
    initialPage,
  };
  return <CinematicLesson lesson={hydrated} />;
}
