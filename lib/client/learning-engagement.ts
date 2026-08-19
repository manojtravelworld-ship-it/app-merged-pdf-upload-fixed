"use client";

export type EngagementKind="view"|"doubt"|"correct"|"incorrect"|"repeat"|"completed";
export type EngagementEvent={id:string;objectiveId:string;kind:EngagementKind;at:string;documentId?:string;page?:number;detail?:string};
const KEY="ai-guru-engagement-ledger-v1";
function read():EngagementEvent[]{if(typeof window==="undefined")return[];try{const value=JSON.parse(localStorage.getItem(KEY)||"[]");return Array.isArray(value)?value:[];}catch{return[];}}
export const engagementLedger={
  list:read,
  record(input:Omit<EngagementEvent,"id"|"at">){const items=read();const event={...input,id:crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`,at:new Date().toISOString()};items.push(event);try{localStorage.setItem(KEY,JSON.stringify(items.slice(-500)));}catch{}return event;},
  summary(objectiveId?:string){const items=read().filter(x=>!objectiveId||x.objectiveId===objectiveId);const count=(kind:EngagementKind)=>items.filter(x=>x.kind===kind).length;return{total:items.length,views:count("view"),doubts:count("doubt"),correct:count("correct"),incorrect:count("incorrect"),repeats:count("repeat"),completed:count("completed")};},
};
