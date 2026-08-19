"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Stage, Layer, Rect, Text, Line, Circle, Arrow, Group } from "react-konva";

import type { VisualAnimationSpec, VisualScene as Scene, VisualObject as Obj, VisualAction as Action } from "@/lib/visual-learning-types";
export type { VisualAnimationSpec };

function initialOpacity(o:Obj){ return o.opacity ?? 1; }
function shape(o:Obj, highlighted:Set<string>) {
  const common:any={x:o.x??0,y:o.y??0,opacity:initialOpacity(o),rotation:o.rotation??0,scaleX:o.scale??1,scaleY:o.scale??1};
  const stroke=highlighted.has(o.id)?"#f59e0b":(o.stroke||"#17352a");
  const sw=highlighted.has(o.id)?Math.max(4,(o.strokeWidth||2)+2):(o.strokeWidth||2);
  if(o.type==="text"||o.type==="equation") return <Text {...common} text={o.text||o.latex||""} fontSize={o.fontSize||28} fill={o.fill||"#17352a"} width={o.width} />;
  if(o.type==="circle"||o.type==="point") return <Circle {...common} radius={o.radius||(o.type==="point"?7:30)} stroke={stroke} fill={o.fill} strokeWidth={sw} />;
  if(o.type==="rect") return <Rect {...common} width={o.width||80} height={o.height||60} stroke={stroke} fill={o.fill} strokeWidth={sw} />;
  if(o.type==="arrow") return <Arrow {...common} points={o.points||[]} pointerLength={10} pointerWidth={10} stroke={stroke} fill={o.fill||stroke} strokeWidth={sw} />;
  if(["line","polygon","path","axis","grid"].includes(o.type)) return <Line {...common} points={o.points||[40,260,820,260]} closed={o.type==="polygon"} stroke={stroke} fill={o.fill} strokeWidth={sw} />;
  if(o.type==="group") return <Group {...common}/>;
  return <Text {...common} text={o.text||""} fontSize={o.fontSize||24} fill={o.fill||"#17352a"}/>;
}

export default function VisualAnimationPlayer({ spec, autoplay=true, width=760, height=520, onComplete }:{spec:VisualAnimationSpec;autoplay?:boolean;width?:number;height?:number;onComplete?:()=>void}){
  const [sceneIndex,setSceneIndex]=useState(0); const [playing,setPlaying]=useState(autoplay); const [highlighted,setHighlighted]=useState<Set<string>>(new Set());
  const scene=spec.scenes?.[sceneIndex];
  const [visible,setVisible]=useState<Set<string>>(new Set(scene?.objects?.map(o=>o.id)||[]));
  const runToken=useRef(0);
  const quality=useMemo(()=>spec.scenes?.every(s=>s.objects?.every(o=>o.id))!==false,[spec]);

  useEffect(()=>{ setVisible(new Set(scene?.objects?.map(o=>o.id)||[])); setHighlighted(new Set()); },[sceneIndex,spec]);
  useEffect(()=>{
    if(!playing||!scene)return;
    const token=++runToken.current;
    const run=async()=>{
      for(const a of scene.actions||[]){
        if(token!==runToken.current)return;
        const ms=Math.max(60,(a.duration||0.5)*1000);
        if(a.type==="wait"){await new Promise(r=>setTimeout(r,ms));continue;}
        if(a.target){
          if(a.type==="fadeOut")setVisible(v=>{const n=new Set(v);n.delete(a.target!);return n;});
          if(["fadeIn","draw","write"].includes(a.type))setVisible(v=>{const n=new Set(v);n.add(a.target!);return n;});
          if(["highlight","indicate","flash","surround"].includes(a.type)){setHighlighted(new Set([a.target]));await new Promise(r=>setTimeout(r,ms));setHighlighted(new Set());continue;}
        }
        await new Promise(r=>setTimeout(r,ms));
      }
      if(token===runToken.current){setPlaying(false);if(sceneIndex<spec.scenes.length-1) onComplete?.();}
    };
    run(); return ()=>{runToken.current++};
  },[playing,sceneIndex,scene,onComplete,spec.scenes.length]);

  if(!scene||!quality)return <div className="rounded-xl border p-4 text-sm">Visual animation specification is invalid.</div>;
  return <div className="rounded-2xl border border-board3 bg-[#fffdf7] p-3 shadow-inner">
    <div className="mb-2 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-600"><span>{sceneIndex+1}/{spec.scenes.length} · {scene.title}</span><span>VLE · {spec.renderer||"auto"}</span></div>
    <Stage width={width} height={height} style={{maxWidth:"100%",height:"auto"}}>
      <Layer><Rect x={0} y={0} width={width} height={height} fill="#fffdf7" cornerRadius={16}/>{scene.objects.filter(o=>visible.has(o.id)).map(o=><Group key={o.id}>{shape(o,highlighted)}</Group>)}</Layer>
    </Stage>
    {scene.narration&&<div className="mt-2 rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-700"><b>Teacher:</b> {scene.narration}</div>}
    <div className="mt-2 flex flex-wrap gap-2"><button className="rounded-lg border px-3 py-1.5 text-xs" onClick={()=>{setPlaying(false);setSceneIndex(i=>Math.max(0,i-1))}}>← Previous</button><button className="rounded-lg border bg-amber-100 px-3 py-1.5 text-xs font-semibold" onClick={()=>setPlaying(v=>!v)}>{playing?"Pause":"Play"}</button><button className="rounded-lg border px-3 py-1.5 text-xs" onClick={()=>{setPlaying(false);setSceneIndex(i=>Math.min(spec.scenes.length-1,i+1))}}>Next →</button></div>
  </div>;
}
