"use client";

import {
  BookOpen, Calculator, CheckCircle2, Clock3, FlaskConical, Globe2,
  Leaf, Lightbulb, ArrowRight, RotateCw,
} from "lucide-react";
import type {
  ComparisonVisual, MindMapVisual, ProcessCycleVisual, StatCardsVisual,
} from "@/lib/visual-schema";

type Infographic = ComparisonVisual | StatCardsVisual | ProcessCycleVisual | MindMapVisual;
const palette = ["border-sky-400/40 bg-sky-400/10", "border-amber-400/40 bg-amber-400/10", "border-emerald-400/40 bg-emerald-400/10", "border-violet-400/40 bg-violet-400/10"];
const icons = { book: BookOpen, calculator: Calculator, flask: FlaskConical, leaf: Leaf, globe: Globe2, clock: Clock3, lightbulb: Lightbulb, check: CheckCircle2 };

function Caption({ text }: { text?: string }) {
  return text ? <p className="mt-3 text-center text-xs text-chalkdim">{text}</p> : null;
}

function Comparison({ visual }: { visual: ComparisonVisual }) {
  return <div>
    {visual.title && <h4 className="mb-3 text-center font-display text-lg text-chalk">{visual.title}</h4>}
    <div className="grid gap-3 md:grid-cols-2">
      {[visual.left, visual.right].map((side, index) => <section key={side.title} className={`rounded-xl border p-4 ${palette[index]}`}>
        <h5 className="mb-2 font-bold text-chalk">{side.title}</h5>
        <ul className="space-y-2 text-sm text-chalkdim">{side.items.slice(0, 8).map((item, i) => <li key={i} className="flex gap-2"><CheckCircle2 className="mt-0.5 shrink-0 text-emerald-300" size={15}/><span>{item}</span></li>)}</ul>
      </section>)}
    </div>
    {!!visual.shared?.length && <div className="mx-auto mt-3 max-w-2xl rounded-xl border border-board3 bg-board2 p-3 text-sm"><b>Shared:</b> {visual.shared.slice(0, 6).join(" • ")}</div>}
    <Caption text={visual.caption}/>
  </div>;
}

function StatCards({ visual }: { visual: StatCardsVisual }) {
  return <div>
    {visual.title && <h4 className="mb-3 text-center font-display text-lg">{visual.title}</h4>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{visual.stats.slice(0, 8).map((stat, index) => {
      const Icon = icons[stat.icon || "book"] || BookOpen;
      return <section key={index} className={`rounded-xl border p-4 ${palette[index % palette.length]}`}>
        <Icon size={20} className="mb-2 text-amber"/><div className="break-words text-xl font-bold text-chalk">{stat.value}</div><div className="mt-1 text-xs leading-5 text-chalkdim">{stat.label}</div>
      </section>;
    })}</div>
    <Caption text={visual.caption}/>
  </div>;
}

function ProcessCycle({ visual }: { visual: ProcessCycleVisual }) {
  const cycle = visual.layout === "cycle";
  return <div>
    {visual.title && <h4 className="mb-3 text-center font-display text-lg">{visual.title}</h4>}
    <div className="flex flex-wrap items-stretch justify-center gap-2">{visual.steps.slice(0, 10).map((step, index) => <div key={index} className="contents">
      <section className={`min-w-[140px] max-w-[220px] flex-1 rounded-xl border p-3 ${palette[index % palette.length]}`}>
        <span className="mb-2 inline-grid h-7 w-7 place-items-center rounded-full bg-amber font-bold text-board">{index + 1}</span>
        <h5 className="font-semibold text-chalk">{step.label}</h5>{step.detail && <p className="mt-1 text-xs leading-5 text-chalkdim">{step.detail}</p>}
      </section>
      {index < visual.steps.length - 1 && <ArrowRight className="self-center text-amber" size={18}/>}
    </div>)}</div>
    {cycle && <div className="mt-3 flex items-center justify-center gap-2 text-xs text-amber"><RotateCw size={16}/> The final stage returns to the first.</div>}
    <Caption text={visual.caption}/>
  </div>;
}

function MindMap({ visual }: { visual: MindMapVisual }) {
  return <div>
    {visual.title && <h4 className="mb-3 text-center font-display text-lg">{visual.title}</h4>}
    <div className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr]">
      <div className="grid gap-3">{visual.branches.filter((_, i) => i % 2 === 0).map((branch, index) => <Branch key={index} branch={branch} index={index}/>)}</div>
      <div className="grid min-h-24 min-w-36 place-items-center self-center rounded-full border-2 border-amber bg-amber/15 p-5 text-center font-bold text-chalk">{visual.center}</div>
      <div className="grid gap-3">{visual.branches.filter((_, i) => i % 2 === 1).map((branch, index) => <Branch key={index} branch={branch} index={index + 1}/>)}</div>
    </div>
    <Caption text={visual.caption}/>
  </div>;
}

function Branch({ branch, index }: { branch: MindMapVisual["branches"][number]; index: number }) {
  return <section className={`rounded-xl border p-3 ${palette[index % palette.length]}`}><h5 className="font-semibold">{branch.label}</h5>{branch.details?.length ? <p className="mt-1 text-xs leading-5 text-chalkdim">{branch.details.slice(0, 5).join(" • ")}</p> : null}</section>;
}

export function InfographicVisual({ visual }: { visual: Infographic }) {
  return <div className="rounded-xl border border-board3 bg-board p-4 text-chalk shadow-sm">
    {visual.type === "comparison" ? <Comparison visual={visual}/> :
     visual.type === "stat-cards" ? <StatCards visual={visual}/> :
     visual.type === "process-cycle" ? <ProcessCycle visual={visual}/> :
     <MindMap visual={visual}/>}
  </div>;
}
