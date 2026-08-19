import type { Visual } from "@/lib/visual-schema";

export type BrowserMathFrame={id:string;title:string;explanation:string;durationMs:number;visual?:Visual};
export type BrowserMathAnimation={version:1;title:string;sourceLabel:string;frames:BrowserMathFrame[]};

function sentences(text:string){
  return String(text||"").replace(/\s+/g," ").trim().split(/(?<=[.!?])\s+/).filter(Boolean);
}

/** Builds a deterministic, code-free storyboard from an already-grounded answer. */
export function animationFromGroundedAnswer(answer:string,visual?:Visual,sourceLabel="Current textbook evidence"):BrowserMathAnimation{
  const parts=sentences(answer).slice(0,6);
  const usable=parts.length?parts:["Review the grounded diagram and the stated relationship."];
  return {
    version:1,title:"Grounded visual explanation",sourceLabel,
    frames:usable.map((explanation,index)=>({
      id:`frame-${index+1}`,title:`Step ${index+1} of ${usable.length}`,explanation,
      durationMs:Math.max(1800,Math.min(7000,explanation.length*55)),visual,
    })),
  };
}
