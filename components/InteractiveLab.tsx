"use client";

import { useMemo, useState } from "react";

interface Props { subject: string; experimentName: string; }

/**
 * First Virtual-Lab interactive layer: a deterministic linked-representation
 * model. The control, macroscopic meter and symbolic equation all update
 * together. Experiment-specific models can plug into this same contract.
 */
export function InteractiveLab({ subject, experimentName }: Props) {
  const [control, setControl] = useState(5);
  const lower = experimentName.toLowerCase();
  const ohms = lower.includes("ohm") || lower.includes("resistance");
  const concentration = lower.includes("concentration") || lower.includes("dilution");
  const [label, unit, equation, result] = useMemo(() => {
    if (ohms) return ["Voltage", "V", "I = V / R", control / 2];
    if (concentration) return ["Solute amount", "units", "C = amount / volume", control / 10];
    return ["Applied variable", "units", "Result ∝ variable", control];
  }, [control, ohms, concentration]);
  const ratio = Math.max(0, Math.min(1, control / 10));

  return <div className="mb-4 rounded-xl border border-board3 bg-board2 p-4" data-testid="interactive-lab">
    <div className="mb-3 flex items-center justify-between">
      <div><div className="font-mono text-[10px] uppercase tracking-wider text-marigold">Interactive lab</div>
        <div className="text-sm font-semibold text-chalk">Change a variable and watch linked views update</div></div>
      <span className="rounded-full border border-board3 px-2 py-1 text-[10px] text-chalkdim">{subject}</span>
    </div>
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <label className="mb-2 block text-xs text-chalkdim">{label}: <strong className="text-chalk">{control.toFixed(1)} {unit}</strong></label>
        <input type="range" min="0" max="10" step="0.1" value={control} onChange={e => setControl(Number(e.target.value))} className="w-full" aria-label={label}/>
        <div className="mt-3 rounded-lg border border-board3 bg-board px-3 py-2">
          <div className="font-mono text-[10px] uppercase text-chalkdim">Symbolic view</div>
          <div className="mt-1 text-lg text-chalk">{equation}</div>
          <div className="text-xs text-chalkdim">Calculated result: {result.toFixed(2)}</div>
        </div>
      </div>
      <div className="rounded-lg border border-board3 bg-board p-4">
        <div className="mb-2 font-mono text-[10px] uppercase text-chalkdim">Macroscopic view</div>
        <div className="flex h-28 items-end gap-3">
          <div className="w-12 rounded-t bg-marigold/70 transition-all" style={{height:`${20 + ratio * 80}%`}}/>
          <div className="flex-1"><div className="mb-2 text-xs text-chalkdim">Response</div>
            <div className="h-3 overflow-hidden rounded-full bg-board3"><div className="h-full rounded-full bg-marigold transition-all" style={{width:`${ratio*100}%`}}/></div>
            <div className="mt-2 text-xs text-chalk">Control, meter and equation remain linked.</div>
          </div>
        </div>
      </div>
    </div>
  </div>;
}
