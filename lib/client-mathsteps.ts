"use client";

import { extractMarkedFormula, looksLikeMathFormula } from "@/lib/math-tokenizer";

type WriteCommand = { id?: string; action: "write"; text: string; narration?: string; durationMs?: number; [key: string]: unknown };

export async function enrichWhiteboardWithMathsteps(plan: any, verification?:Record<string,unknown>): Promise<any> {
  const commands = Array.isArray(plan?.commands) ? plan.commands : [];
  const candidates = commands.filter((command: any): command is WriteCommand =>
    command?.action === "write" && Boolean(extractMarkedFormula(command.text))
  );
  for (const candidate of candidates) {
    const equation = extractMarkedFormula(candidate.text);
    if (!equation) continue;
    const variables = new Set((equation.match(/[A-Za-z]+/g) || []).map(value => value.toLowerCase()));
    if (variables.size !== 1 || !equation.includes("=")) continue;
    try {
      const response = await fetch("/api/mathsteps/solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equation }),
      });
      const data = await response.json();
      if (!response.ok || !data.supported || !Array.isArray(data.steps) || data.steps.length < 2) continue;
      const insertionIndex = commands.indexOf(candidate) + 1;
      const generated = data.steps.flatMap((step: any, index: number) => {
        const suffix = `${candidate.id || "equation"}-mathsteps-${index + 1}`;
        return [
          { id: `${suffix}-reason`, action: "write", text: String(step.reason), narration: String(step.reason), durationMs: 1400 },
          { id: `${suffix}-formula`, action: "write", text: `::${String(step.after)}::`, narration: String(step.after), durationMs: 1600 },
        ];
      });
      return { ...plan, commands: [...commands.slice(0, insertionIndex), ...generated, ...commands.slice(insertionIndex)].slice(0, 80), solver: "google/mathsteps@0.2.0" };
    } catch {
      // Unsupported or offline: preserve the already-grounded generated plan.
    }
  }
  const expression=String(verification?.expression||extractMarkedFormula(candidates[0]?.text||"")||"").trim();
  if(verification||expression){
    try{
      const evidence=commands.filter((command:any)=>command?.action==="write").map((command:any)=>command.text).join("\n");
      const response=await fetch("/api/math/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...verification,expression:expression||undefined,evidence})});
      const data=await response.json();
      if(response.ok&&data.supported&&Array.isArray(data.steps)&&data.steps.length){
        const generated=data.steps.flatMap((step:any,index:number)=>{
          const id=`verified-${data.branch}-${index+1}`;
          const text=String(step.text||"").trim();
          return [
            {id:`${id}-reason`,action:"write",text:String(step.reason||"Verified deterministic step."),narration:String(step.reason||"Verified deterministic step."),durationMs:1400},
            ...(text?[{id:`${id}-work`,action:"write",text:looksLikeMathFormula(text)?`::${text}::`:text,narration:text,durationMs:1600}]:[]),
          ];
        });
        return {...plan,commands:[...commands,...generated].slice(0,80),solver:data.certificate?.engine||"AI Guru deterministic router",verificationCertificate:data.certificate};
      }
    }catch{}
  }
  return plan;
}
