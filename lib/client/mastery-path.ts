"use client";
import { engagementLedger } from "@/lib/client/learning-engagement";

export type MasteryState="new"|"learning"|"needs_review"|"mastered";
export type MasteryObjective={
  id:string;title:string;documentId?:string;page?:number;
  exposures:number;correct:number;incorrect:number;doubts:number;
  state:MasteryState;lastSeenAt:string;nextReviewAt:string;
  supportTier?:"guided"|"standard"|"challenge";supportEvidence?:number;lastTierChangeAt?:string;
};

const KEY="ai-guru-mastery-path-v1";
function read():MasteryObjective[]{
  if(typeof window==="undefined")return[];
  try{const value=JSON.parse(localStorage.getItem(KEY)||"[]");return Array.isArray(value)?value:[];}catch{return[];}
}
function write(items:MasteryObjective[]){try{localStorage.setItem(KEY,JSON.stringify(items.slice(-250)));}catch{}}
function reviewDate(state:MasteryState){
  const days=state==="mastered"?14:state==="needs_review"?1:3;
  const date=new Date();date.setDate(date.getDate()+days);return date.toISOString();
}
function derive(item:Pick<MasteryObjective,"exposures"|"correct"|"incorrect"|"doubts">):MasteryState{
  const assessed=item.correct+item.incorrect;
  if(assessed>=3&&item.correct/assessed>=.8&&item.incorrect<=1)return"mastered";
  if(item.incorrect>=2||item.doubts>=3)return"needs_review";
  return item.exposures>0?"learning":"new";
}

export const masteryPath={
  list:read,
  record(input:{id:string;title:string;documentId?:string;page?:number;event:"view"|"doubt"|"correct"|"incorrect"}){
    engagementLedger.record({objectiveId:input.id,kind:input.event,documentId:input.documentId,page:input.page,detail:input.title});
    const items=read();const index=items.findIndex(item=>item.id===input.id);
    const existing=index>=0?items[index]:{id:input.id,title:input.title,documentId:input.documentId,page:input.page,exposures:0,correct:0,incorrect:0,doubts:0,state:"new" as MasteryState,lastSeenAt:new Date(0).toISOString(),nextReviewAt:new Date().toISOString()};
    const next={...existing,title:input.title||existing.title,documentId:input.documentId||existing.documentId,page:input.page||existing.page,lastSeenAt:new Date().toISOString()};
    if(input.event==="view")next.exposures++;
    if(input.event==="doubt"){next.doubts++;next.exposures++;}
    if(input.event==="correct"){next.correct++;next.exposures++;}
    if(input.event==="incorrect"){next.incorrect++;next.exposures++;}
    next.state=derive(next);next.nextReviewAt=reviewDate(next.state);
    const assessed=next.correct+next.incorrect;
    const proposed=next.incorrect>=2||next.doubts>=3?"guided":assessed>=4&&next.correct/assessed>=.8?"challenge":"standard";
    const current=next.supportTier||"standard";
    const evidence=(next.supportEvidence||0)+(proposed===current?0:1);
    const lastChange=Date.parse(next.lastTierChangeAt||new Date(0).toISOString());
    if(proposed!==current&&evidence>=3&&Date.now()-lastChange>5*60_000){next.supportTier=proposed;next.supportEvidence=0;next.lastTierChangeAt=new Date().toISOString();}
    else{next.supportTier=current;next.supportEvidence=proposed===current?0:evidence;}
    if(index>=0)items[index]=next;else items.push(next);write(items);return next;
  },
  snapshot(documentId?:string){
    const items=read().filter(item=>!documentId||item.documentId===documentId);
    const priority={needs_review:0,learning:1,new:2,mastered:3};
    const ordered=[...items].sort((a,b)=>priority[a.state]-priority[b.state]||a.nextReviewAt.localeCompare(b.nextReviewAt));
    const next=ordered[0];
    return {next,items:ordered,summary:{mastered:items.filter(i=>i.state==="mastered").length,learning:items.filter(i=>i.state==="learning").length,needsReview:items.filter(i=>i.state==="needs_review").length,total:items.length}};
  }
};
