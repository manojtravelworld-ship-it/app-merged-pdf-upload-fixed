"use client";
import { useEffect,useState } from "react";
import { Pause,Play,RotateCcw,SkipBack,SkipForward } from "lucide-react";
import { DiagramRenderer } from "@/components/visuals/DiagramRenderer";
import type { BrowserMathAnimation } from "@/lib/browser-math-animator";

export function BrowserMathAnimator({animation}:{animation:BrowserMathAnimation}){
  const [index,setIndex]=useState(0);const [playing,setPlaying]=useState(false);
  const frame=animation.frames[index];
  useEffect(()=>{if(!playing||!frame)return;const timer=setTimeout(()=>{if(index<animation.frames.length-1)setIndex(i=>i+1);else setPlaying(false);},frame.durationMs);return()=>clearTimeout(timer);},[playing,index,frame,animation.frames.length]);
  if(!frame)return null;
  return <section className="mt-3 overflow-hidden rounded-xl border border-sky-400/30 bg-slate-950 text-white">
    <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
      <div><p className="text-[10px] font-black uppercase tracking-widest text-sky-300">Math animator</p><p className="text-[9px] text-slate-400">{animation.sourceLabel}</p></div>
      <span className="text-[10px] text-slate-300">{index+1}/{animation.frames.length}</span>
    </div>
    {frame.visual&&<div className="bg-white p-2 text-slate-900"><DiagramRenderer visual={frame.visual}/></div>}
    <div className="p-3"><p className="text-xs font-bold text-sky-200">{frame.title}</p><p className="mt-1 text-xs leading-relaxed text-slate-100">{frame.explanation}</p></div>
    <div className="flex items-center justify-center gap-2 border-t border-white/10 p-2">
      <button aria-label="First frame" onClick={()=>{setPlaying(false);setIndex(0)}} className="rounded p-1.5 hover:bg-white/10"><RotateCcw size={14}/></button>
      <button aria-label="Previous frame" onClick={()=>setIndex(i=>Math.max(0,i-1))} className="rounded p-1.5 hover:bg-white/10"><SkipBack size={14}/></button>
      <button aria-label={playing?"Pause animation":"Play animation"} onClick={()=>setPlaying(v=>!v)} className="rounded-full bg-sky-500 p-2 text-slate-950">{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <button aria-label="Next frame" onClick={()=>setIndex(i=>Math.min(animation.frames.length-1,i+1))} className="rounded p-1.5 hover:bg-white/10"><SkipForward size={14}/></button>
    </div>
    <div className="h-1 bg-white/10"><div className="h-full bg-sky-400 transition-all" style={{width:`${((index+1)/animation.frames.length)*100}%`}}/></div>
  </section>;
}
