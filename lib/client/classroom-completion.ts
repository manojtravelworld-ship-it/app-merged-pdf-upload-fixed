"use client";
import { engagementLedger } from "@/lib/client/learning-engagement";
export type ClassroomCompletion={documentId:string;title:string;completedAt:string;pagesCompleted:number;teachingUnits:number;repeats:number;doubts:number;correct:number;incorrect:number};
const KEY="ai-guru-classroom-completions-v1";
export function saveClassroomCompletion(input:Omit<ClassroomCompletion,"completedAt"|"repeats"|"doubts"|"correct"|"incorrect">){
  const evidence=engagementLedger.summary(input.documentId);const item={...input,completedAt:new Date().toISOString(),repeats:evidence.repeats,doubts:evidence.doubts,correct:evidence.correct,incorrect:evidence.incorrect};
  try{const old=JSON.parse(localStorage.getItem(KEY)||"[]");localStorage.setItem(KEY,JSON.stringify([...(Array.isArray(old)?old:[]).filter((x:any)=>x.documentId!==input.documentId),item].slice(-100)));}catch{}return item;
}
