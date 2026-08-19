"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useScroll, useSpring, useTransform } from "motion/react";
import { ArrowDown, BookOpen, CheckCircle2, Languages, Play, Sparkles } from "lucide-react";
import { DiagramRenderer } from "@/components/visuals/DiagramRenderer";
import { AntvInfographicVisual } from "@/components/visuals/AntvInfographicVisual";
import VisualAnimationPlayer, { type VisualAnimationSpec } from "@/components/visual/VisualAnimationPlayer";
import { getOrRenderManimLesson, type ManimLessonAsset } from "@/lib/manim-lesson-pipeline";
import { findSceneIndexForPage } from "@/lib/scene-page-sync";
import { TextbookPageView } from "@/components/TextbookPageView";
import { PhetSimulation } from "@/components/visuals/PhetSimulation";
import { BabylonVisual } from "@/components/visuals/BabylonVisual";



export type CinematicChapter = {
  id: string;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  body?: string;
  type?: "hero" | "equation" | "graph" | "visual" | "explanation" | "practice" | "leap" | "manim" | "antv";
  equation?: string;
  bullets?: string[];
  narration?: string;
  malayalam?: string;
  sourcePage?: number;
  sourceUnit?: string;
  sourceExcerpt?: string;
  spotlight?: string;
  visualEngine?: string;
  visualConfig?: any;
  visual?: any;
  visualScene?: any;
  manim?: ManimLessonAsset | null;
};

export type CinematicLesson = {
  title: string;
  subject?: string;
  grade?: string;
  language?: string;
  sourceLabel?: string;
  chapters: CinematicChapter[];
  animationSpec?: VisualAnimationSpec | null;
  textbookFile?: File | null;
  initialPage?: number;
};

function EquationVisual({ equation }: { equation?: string }) {
  return (
    <div className="relative flex min-h-[330px] items-center justify-center overflow-hidden rounded-[2rem] bg-[#f7f7f5]">
      <motion.div initial={{ opacity: 0, scale: .72 }} whileInView={{ opacity: 1, scale: 1 }}
        viewport={{ once: true, amount: .5 }} transition={{ duration: .9, ease: [.16, 1, .3, 1] }}
        className="px-6 text-center font-mono text-4xl font-semibold tracking-tight text-[#171717] sm:text-6xl">
        {equation || "ax² + bx + c = 0"}
      </motion.div>
      <motion.div initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }}
        transition={{ delay: .45, duration: 1.1 }}
        className="absolute bottom-16 left-[16%] right-[16%] h-px origin-left bg-black/15" />
      <div className="absolute bottom-7 text-xs uppercase tracking-[.22em] text-black/40">mathematical structure</div>
    </div>
  );
}

function AntVScene({ chapter }: { chapter: CinematicChapter }) {
  const cfg = chapter.visualConfig || {};
  const candidate = cfg.visual || cfg.data || chapter.visual;
  if (candidate?.type) return <AntvInfographicVisual visual={candidate} />;
  const labels = [
    ...(chapter.visualScene?.objects || [])
      .map((o: any) => o?.text || o?.latex || o?.id)
      .filter(Boolean)
      .slice(0, 6)
      .map((label: string) => String(label).slice(0, 60)),
    ...(chapter.bullets || []).slice(0, 4),
  ];
  const synthetic: any = {
    type: "stat-cards",
    title: chapter.title,
    stats: (labels.length ? labels : [chapter.narration || chapter.title]).map((label: string, i: number) => ({
      label,
      value: i + 1,
      detail: i === 0 ? "VLE scene concept" : "teaching element"
    }))
  };
  return <AntvInfographicVisual visual={synthetic} />;
}

function LeapSceneVisual({ chapter, animationSpec }: { chapter: CinematicChapter; animationSpec?: VisualAnimationSpec | null }) {
  if (!chapter.visualScene || !animationSpec) {
    return <div className="flex min-h-[330px] items-center justify-center rounded-[2rem] bg-[#f7f7f5] p-8 text-center text-black/45">VLE scene is not available for this chapter.</div>;
  }
  const spec: VisualAnimationSpec = {
    ...animationSpec,
    scenes: [chapter.visualScene],
  };
  return <VisualAnimationPlayer spec={spec} autoplay width={820} height={430} />;
}

function ManimScene({ chapter }: { chapter: CinematicChapter }) {
  if (chapter.manim?.videoUrl) {
    return (
      <div className="overflow-hidden rounded-[2rem] bg-black">
        <video className="aspect-video w-full" controls playsInline preload="metadata" src={chapter.manim.videoUrl} />
        <div className="border-t border-white/10 px-5 py-3 text-xs text-white/60">Manim render · synchronized with this teaching scene</div>
      </div>
    );
  }
  return (
    <div className="flex min-h-[330px] items-center justify-center rounded-[2rem] bg-[#111] p-8 text-center text-white/60">
      <div><Sparkles className="mx-auto mb-4" /><div>Manim render is being prepared.</div><div className="mt-2 text-xs text-white/35">The VLE scene remains available while rendering.</div></div>
    </div>
  );
}

function VisualFor({ chapter, animationSpec }: { chapter: CinematicChapter; animationSpec?: VisualAnimationSpec | null }) {
  if (chapter.visualEngine === "manim" || chapter.type === "manim") return <ManimScene chapter={chapter} />;
  if (chapter.visualEngine === "phet") return <PhetSimulation simulation={chapter.visualConfig?.simulation} language="en" />;
  if (chapter.visualEngine === "babylon") return <BabylonVisual config={chapter.visualConfig || {}} />;
  if (chapter.visualEngine === "antv" || chapter.type === "antv") return <AntVScene chapter={chapter} />;
  if (chapter.visualScene || chapter.visualEngine === "konva" || chapter.type === "leap") return <LeapSceneVisual chapter={chapter} animationSpec={animationSpec} />;
  if (chapter.visual) return <DiagramRenderer visual={chapter.visual} />;
  if (chapter.type === "equation") return <EquationVisual equation={chapter.equation} />;
  if (chapter.type === "practice") {
    return <div className="flex min-h-[330px] flex-col justify-center rounded-[2rem] bg-[#f7f7f5] p-8">
      <div className="mb-5 text-xs uppercase tracking-[.2em] text-black/40">try it yourself</div>
      <div className="text-2xl font-semibold">{chapter.title}</div>
      <div className="mt-3 text-black/55">{chapter.body}</div>
      <button className="mt-7 inline-flex w-fit items-center gap-2 rounded-full bg-black px-5 py-3 text-sm font-semibold text-white"><Play size={15}/> Start practice</button>
    </div>;
  }
  return <div className="flex min-h-[330px] items-center justify-center rounded-[2rem] bg-[#f7f7f5] p-8 text-center">
    <div><Sparkles className="mx-auto mb-5"/><div className="text-3xl font-semibold">{chapter.title}</div>{chapter.body && <p className="mt-4 leading-7 text-black/55">{chapter.body}</p>}</div>
  </div>;
}

export default function CinematicLesson({ lesson }: { lesson: CinematicLesson }) {
  const container = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [showMalayalam, setShowMalayalam] = useState(false);
  const [pageNumber, setPageNumber] = useState(lesson.initialPage || lesson.chapters[0]?.sourcePage || 1);
  const { scrollYProgress } = useScroll({ target: container, offset: ["start start", "end end"] });
  const progress = useSpring(scrollYProgress, { stiffness: 100, damping: 30 });
  const heroY = useTransform(progress, [0, .25], [0, -70]);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const sections = Array.from(root.querySelectorAll<HTMLElement>("[data-cinematic-chapter]"));
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const index = Number(entry.target.getAttribute("data-index"));
          if (!Number.isNaN(index)) {
            setActive(index);
            const p = lesson.chapters[index]?.sourcePage;
            if (p) setPageNumber(p);
          }
        }
      });
    }, { rootMargin: "-38% 0px -48% 0px", threshold: 0 });
    sections.forEach(s => observer.observe(s));
    return () => observer.disconnect();
  }, [lesson.chapters]);

  useEffect(() => {
    if (lesson.initialPage == null) return;
    const i = findSceneIndexForPage(lesson.chapters, lesson.initialPage);
    if (i >= 0) setActive(i);
  }, [lesson.initialPage, lesson.chapters]);

  const chapter = lesson.chapters[active];
  const chapterLabel = useMemo(() => `${String(active + 1).padStart(2, "0")} / ${String(lesson.chapters.length).padStart(2, "0")}`, [active, lesson.chapters.length]);

  return (
    <main ref={container} className="min-h-screen bg-white text-[#111]">
      <motion.div style={{ scaleX: progress }} className="fixed left-0 right-0 top-0 z-50 h-1 origin-left bg-black" />
      <header className="sticky top-0 z-40 border-b border-black/5 bg-white/80 px-5 py-4 backdrop-blur-xl sm:px-8">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold"><BookOpen size={17}/> AI Guru <span className="hidden text-black/30 sm:inline">/</span><span className="hidden text-black/50 sm:inline">{lesson.subject || "Interactive textbook"}</span></div>
          <button onClick={() => setShowMalayalam(v => !v)} className="inline-flex items-center gap-2 rounded-full border border-black/10 px-3 py-2 text-xs font-semibold transition hover:bg-black hover:text-white"><Languages size={14}/>{showMalayalam ? "English" : "മലയാളം"}</button>
        </div>
      </header>

      <section className="relative flex min-h-[86vh] items-center overflow-hidden px-6 py-24 sm:px-10">
        <motion.div style={{ y: heroY }} className="mx-auto w-full max-w-6xl text-center">
          <div className="mb-7 text-xs font-semibold uppercase tracking-[.3em] text-black/40">{lesson.grade || "Interactive lesson"} · {lesson.language || "English + Malayalam"}</div>
          <h1 className="text-[clamp(3.5rem,11vw,9rem)] font-semibold leading-[.86] tracking-[-.07em]">{lesson.title}</h1>
          <p className="mx-auto mt-9 max-w-2xl text-lg leading-8 text-black/55 sm:text-xl">{showMalayalam ? "പാഠപുസ്തകത്തിലെ ആശയം കാണുകയും മനസ്സിലാക്കുകയും പരീക്ഷിക്കുകയും ചെയ്യാം." : "Watch the textbook idea unfold — source page, VLE scene, Manim, AntV and teacher explanation stay connected."}</p>
          <div className="mt-12 flex items-center justify-center gap-3 text-xs uppercase tracking-[.22em] text-black/35"><ArrowDown size={15} className="animate-bounce"/> Scroll to learn</div>
        </motion.div>
      </section>

      <section className="mx-auto grid max-w-[1500px] grid-cols-1 gap-8 px-4 pb-28 lg:grid-cols-[.45fr_1fr_1fr] lg:px-8">
        <aside className="hidden lg:block">
          <div className="sticky top-28">
            <div className="text-xs uppercase tracking-[.2em] text-black/35">Lesson story · {chapterLabel}</div>
            <div className="mt-5 space-y-2">
              {lesson.chapters.map((item, i) => (
                <button key={item.id} onClick={() => document.getElementById(`cin-${item.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                  className={`flex w-full gap-3 rounded-xl px-3 py-2 text-left text-sm transition ${i === active ? "bg-black text-white" : "text-black/40 hover:bg-black/5"}`}>
                  <span className="font-mono text-xs">{String(i + 1).padStart(2, "0")}</span><span>{showMalayalam && item.malayalam ? item.malayalam : item.title}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className="min-w-0">
          {lesson.chapters.map((item, i) => (
            <article id={`cin-${item.id}`} key={item.id} data-cinematic-chapter data-index={i} className="grid min-h-[86vh] items-center border-b border-black/8 py-20 lg:grid-cols-[.85fr_1.15fr] lg:gap-10">
              <div className="mb-8 lg:mb-0">
                <div className="text-xs font-semibold uppercase tracking-[.2em] text-black/35">{String(i + 1).padStart(2, "0")} · {item.eyebrow || "Chapter"}</div>
                <h2 className="mt-5 text-4xl font-semibold leading-tight tracking-[-.035em] sm:text-5xl">{showMalayalam && item.malayalam ? item.malayalam : item.title}</h2>
                {item.subtitle && <p className="mt-5 text-lg leading-8 text-black/55">{item.subtitle}</p>}
                {item.bullets && <ul className="mt-6 space-y-3 text-sm leading-6 text-black/60">{item.bullets.map(b => <li key={b} className="flex gap-3"><CheckCircle2 size={17} className="mt-0.5 shrink-0"/>{b}</li>)}</ul>}
                {item.sourcePage && <div className="mt-6 rounded-2xl border border-black/10 p-4 text-xs leading-5 text-black/55"><b>Textbook page {item.sourcePage}</b>{item.sourceUnit && <span> · {item.sourceUnit}</span>}{item.spotlight && <div className="mt-2">Teacher focus: “{item.spotlight}”</div>}</div>}
                {item.narration && <div className="mt-6 rounded-2xl bg-black/[.035] p-5 text-sm leading-6 text-black/60"><span className="font-semibold text-black">AI Teacher:</span> {showMalayalam && item.malayalam ? item.malayalam : item.narration}</div>}
              </div>

              <div className="min-w-0">
                {lesson.textbookFile && item.sourcePage && <div className="mb-5 overflow-hidden rounded-[2rem] border border-black/10"><TextbookPageView file={lesson.textbookFile} pageNumber={item.sourcePage} spotlight={item.spotlight} laserPointer /></div>}
                <VisualFor chapter={item} animationSpec={lesson.animationSpec}/>
                {item.sourceExcerpt && !lesson.textbookFile && <div className="mt-4 rounded-2xl bg-black/[.035] p-5 text-sm leading-7 text-black/55"><span className="font-semibold text-black">Source excerpt:</span> {item.sourceExcerpt}</div>}
              </div>
            </article>
          ))}
        </div>
      </section>

      <footer className="border-t border-black/10 px-6 py-20 text-center"><div className="text-xs uppercase tracking-[.25em] text-black/35">End of lesson</div><div className="mt-4 text-3xl font-semibold tracking-tight">Now practice the idea.</div></footer>
    </main>
  );
}
