"use client";

import { useMemo } from "react";
import { BookOpen, CheckCircle2, FileText, Lightbulb, PlayCircle } from "lucide-react";
import { AntvInfographicVisual } from "@/components/visuals/AntvInfographicVisual";
import type { Visual } from "@/lib/visual-schema";
import { isValidVisual } from "@/lib/visual-schema";

type MaterialSection = {
  heading?: string;
  content?: string;
  sourceText?: string;
  sourceTranslation?: string;
  activity?: string;
  answer?: string;
  explanation?: string;
  sourceIds?: string[];
  visual?: unknown;
};

type Material = {
  materialType?: string;
  title?: string;
  overview?: string;
  sections?: MaterialSection[];
  _provider?: string;
  engine?: string;
};

function text(value: unknown, max = 180) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

const COMPARE_WORDS = /\b(vs\.?|versus|compared to|difference between|similarit(?:y|ies)|on the other hand|whereas|unlike|in contrast)\b/i;
const YEAR = /\b(1[5-9]\d{2}|20\d{2})\b/g;

/**
 * Chooses a visual TYPE (not a render skin — that variety lives in
 * lib/antv-infographic.ts) from the section's own text. Previously every
 * section without an explicit AI-supplied visual fell back to the same
 * "process-cycle / steps" shape regardless of content — a chapter of
 * dates rendered identically to a chapter of definitions. These are
 * ordered, cheapest/most-specific signal first: a section either clearly
 * IS one of these shapes or it falls through to the next check.
 */
function inferVisual(heading: string, content: string, index: number): Visual {
  // Multiple years/dates present -> this content is inherently chronological.
  const years = content.match(YEAR);
  if (years && years.length >= 2) {
    const sentences = content.split(/[.!?]+/).map(text).filter(Boolean);
    const events = years.slice(0, 6).map((year, i) => ({
      year,
      label: text(sentences.find((s) => s.includes(year)) || sentences[i] || heading, 90),
    }));
    return { type: "timeline", title: heading, events };
  }

  // Explicit comparison language -> split the content roughly in half
  // around the trigger word into two labeled sides.
  const compareMatch = content.match(COMPARE_WORDS);
  if (compareMatch && compareMatch.index !== undefined) {
    const before = text(content.slice(0, compareMatch.index), 220);
    const after = text(content.slice(compareMatch.index + compareMatch[0].length), 220);
    if (before && after) {
      return {
        type: "comparison",
        title: heading,
        left: { title: "Before / One side", items: before.split(/[,;]+/).map(text).filter(Boolean).slice(0, 4) },
        right: { title: "After / Other side", items: after.split(/[,;]+/).map(text).filter(Boolean).slice(0, 4) },
      };
    }
  }

  // Several standalone numbers/percentages -> stat cards read better than
  // a wall of prose (exam weightage, populations, measurements, etc.).
  const numbers = content.match(/\b\d+(\.\d+)?\s?%?\b/g) || [];
  if (numbers.length >= 3) {
    const sentences = content.split(/[.!?]+/).map(text).filter(Boolean);
    const stats = numbers.slice(0, 6).map((value, i) => ({
      value,
      label: text((sentences.find((s) => s.includes(value)) || sentences[i] || heading).replace(value, "").trim(), 60) || `Point ${i + 1}`,
    }));
    return { type: "stat-cards", title: heading, stats };
  }

  // Multiple colon-led or semicolon-separated sub-ideas -> a branching
  // concept map communicates that structure better than linear steps.
  const branchCandidates = content.split(/[;]+|(?<=\.)\s+(?=[A-Z])/).map(text).filter((s) => s.length > 8);
  if (branchCandidates.length >= 4) {
    return {
      type: "mind-map",
      title: heading,
      center: heading,
      branches: branchCandidates.slice(0, 6).map((b) => ({ label: text(b, 70) })),
    };
  }

  // Default: an ordered sequence, rotating the layout by position in the
  // deck so a run of default-case sections doesn't all look identical.
  const bullets = [heading, ...content.split(/[.!?]+/).map(text).filter(Boolean).slice(0, 5)];
  const layouts: Array<"steps" | "cycle" | "pyramid"> = ["steps", "cycle", "pyramid"];
  return {
    type: "process-cycle",
    title: heading,
    layout: layouts[index % layouts.length],
    steps: bullets.map((label, i) => ({ label: text(label, 90), detail: i === 0 ? "Textbook-grounded concept" : undefined })),
  };
}

function antvVisual(section: MaterialSection, index: number): Visual {
  if (isValidVisual(section.visual)) return section.visual as Visual;
  const heading = text(section.heading || `Concept ${index + 1}`);
  const content = text(section.content || section.activity || section.answer || "", 600);
  return inferVisual(heading, content, index);
}

export function AntvStudyMaterialDeck({ material }: { material: Material }) {
  const sections = useMemo(() => material.sections || [], [material.sections]);
  const type = material.materialType || "study-material";
  const label = type === "quiz_bank" ? "AntV interactive quiz visual" : type === "ppt" ? "AntV presentation visual" : "AntV learning visual";

  return (
    <section className="rounded-2xl border border-board3 bg-board2 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-amber">ANTV MATERIAL ENGINE</p>
          <h2 className="mt-1 font-display text-2xl">{material.title || "Study material"}</h2>
          {material.overview && <p className="mt-2 max-w-3xl text-sm leading-6 text-chalkdim">{material.overview}</p>}
        </div>
        <div className="rounded-xl border border-violet-400/20 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
          {material.engine || type} · {material._provider || "prepared"}
        </div>
      </div>

      <div className="mt-6 space-y-6">
        {sections.map((section, index) => {
          const visual = antvVisual(section, index);
          return (
            <article key={`${section.heading || "section"}-${index}`} className="overflow-hidden rounded-2xl border border-board3 bg-board">
              <div className="grid gap-0 lg:grid-cols-[0.8fr_1.2fr]">
                <div className="p-5 lg:p-7">
                  <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-amber">
                    <span>{String(index + 1).padStart(2, "0")}</span>
                    <span>{label}</span>
                  </div>
                  <h3 className="mt-3 font-display text-2xl leading-tight">{section.heading || `Section ${index + 1}`}</h3>
                  {section.content && <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-chalkdim">{section.content}</p>}
                  {section.sourceTranslation && (
                    <div className="mt-4 rounded-xl border border-leaf/20 bg-leaf/5 p-4 text-sm leading-6 text-chalk">
                      <div className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-leaf"><BookOpen size={13}/> Malayalam translation</div>
                      {section.sourceTranslation}
                    </div>
                  )}
                  {section.sourceText && (
                    <details className="mt-4 rounded-xl border border-board3 bg-board2 p-3">
                      <summary className="cursor-pointer text-xs font-semibold text-chalk">View textbook source</summary>
                      <p className="mt-2 text-xs leading-5 text-chalkdim">{section.sourceText}</p>
                    </details>
                  )}
                  {section.activity && <div className="mt-4 flex gap-2 rounded-xl bg-amber/10 p-3 text-sm text-amber"><PlayCircle size={17} className="mt-0.5 shrink-0"/><span><b>Activity:</b> {section.activity}</span></div>}
                  {section.answer && <details className="mt-3"><summary className="cursor-pointer text-xs font-bold text-leaf">Show answer</summary><p className="mt-2 text-sm leading-6 text-chalkdim">{section.answer}</p></details>}
                  {section.explanation && <div className="mt-4 flex gap-2 text-sm text-chalkdim"><Lightbulb size={17} className="mt-0.5 shrink-0 text-amber"/>{section.explanation}</div>}
                  <div className="mt-5 flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase text-chalkdim">
                    <CheckCircle2 size={13} className="text-leaf"/>
                    {section.sourceIds?.join(" · ") || "Textbook grounded"}
                  </div>
                </div>
                <div className="min-h-[330px] border-t border-board3 bg-white p-3 lg:border-l lg:border-t-0">
                  <div className="mb-2 flex items-center gap-2 px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500"><FileText size={13}/> AntV visual story</div>
                  <AntvInfographicVisual visual={visual} />
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
