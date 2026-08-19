"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, CheckCircle2, Download, FileText, HardDrive, Layers3, Loader2, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
import { textbookContext } from "@/lib/textbook-context";
import { AntvStudyMaterialDeck } from "@/components/materials/AntvStudyMaterialDeck";
import { fetchGrounding, generateMaterialClient } from "@/lib/client-material-generation";
import type { AgentProgress } from "@/lib/multi-agent-materials";
import { getSelectedAIMode } from "@/lib/client-ai-router";
import { listOfflineMaterials, saveStudioMaterial } from "@/lib/offline-materials";
import { saveStudioMaterialWithDriveFallback } from "@/lib/client/save-with-drive-fallback";
import { checkDeviceStorage } from "@/lib/storage-check";
import { studentSession } from "@/lib/student-session";
import { SUPPORTED_LANGUAGES } from "@/lib/languages";
import type { TeachingStyle } from "@/lib/language-preferences";
import { extractDocumentPages } from "@/lib/client/pdf-text";
import { savePdf } from "@/lib/client/pdf-store";
import { callGeminiClient, studentKey, validateGeminiKey, orderedUsableKeys } from "@/lib/student-key";
import { parseAiJson } from "@/lib/safe-json";
import { normalizeWhiteboardPlan, WHITEBOARD_COMMAND_JSON_INSTRUCTION } from "@/lib/whiteboard-commands";
import { withGenerationRetry } from "@/lib/generation-retry";
import { runWithConcurrency } from "@/lib/client/run-with-concurrency";
import { safeStorage, safeStringify } from "@/lib/safe-storage";
import { fallbackVisual, normalizeMaterialVisuals, subjectVisualGuidance, VISUAL_SCHEMA_LIST } from "@/lib/visual-generation";
import { offlineAI } from "@/lib/offline-ai";
import { CANONICAL_STUDY_MATERIAL_PACK } from "@/lib/study-material-registry";

type Doc={id:string;name:string;pages:number;chunks:number;subject?:string;grade?:string;syllabus?:string;sourceLanguage?:string;learningLanguage?:string};
const UPLOAD_SUBJECTS=["Mathematics","Physics","Chemistry","Biology","Science","English","Social Science","Computer Science"];
const UPLOAD_LANGUAGES=[{id:"english",label:"English"},{id:"malayalam",label:"Malayalam"}];
const LEARNING_LANGUAGES=[{id:"english",label:"English"},{id:"hindi",label:"Hindi"},{id:"malayalam",label:"Malayalam"},{id:"tamil",label:"Tamil"}];
const TYPES=[
 ["classroom","Classroom teaching","OpenMAIC"],["ppt","PPT slides","OpenMAIC"],["web_lesson","Interactive web lesson","OpenMAIC"],["simulation","Simulation","OpenMAIC"],["whiteboard","Whiteboard teaching","OpenMAIC"],["discussion","AI classroom discussion","OpenMAIC"],
 ["interactive_book","Interactive book","DeepTutor"],["flashcards","Flashcards","DeepTutor"],["revision_notes","Revision notes","DeepTutor"],["knowledge_base","Knowledge base","DeepTutor"],["research","Research material","DeepTutor"],["personalized","Personalized study","DeepTutor"],["quiz_bank","Quiz bank","DeepTutor"],["memory","Long-term learning memory","DeepTutor"]
];
// "AI notes" and "whiteboard notes" used to be 3 separately-generated
// material types (classroom, discussion, whiteboard) that all got merged
// back together anyway by buildPreparedTeachingPack() for classroom
// playback — 3 AI calls producing content that only ever gets read as
// one combined whiteboard note. Generating just "classroom" (renamed
// "Whiteboard Note" here) now covers narration AND whiteboard commands
// in one material, same as it always did as the primary source; "memory"
// (a separate plain-text Notes document) is dropped for the same reason
// — the combined whiteboard note IS the notes now. Previously-generated
// "discussion"/"whiteboard"/"memory" materials for existing textbooks
// are left alone and still read fine (buildPreparedTeachingPack keeps
// its old fallback lookups for them) — this only changes what NEW
// generation runs create.
const BATCH_MATERIALS = CANONICAL_STUDY_MATERIAL_PACK;

function hasFullBilingualCoverage(material:any,sources:any[],language:string){
 const sections=Array.isArray(material?.sections)?material.sections:[];
 if(!sections.length||!sources.length)return false;
 const sourceIds=new Set(sources.map(source=>String(source.id)));
 const sectionTexts=sections.map((section:any)=>String(section.sourceTranslation||section.content||section.explanation||section.answer||"").trim());
 const narration=sectionTexts.join(" ");
 const narrationLength=narration.replace(/\s+/g,"").length;
 const validCitations=new Set(sections.flatMap((section:any)=>Array.isArray(section.sourceIds)?section.sourceIds:[]).filter((id:any)=>sourceIds.has(String(id))));
 const sourceById=new Map(sources.map(source=>[String(source.id),String(source.text||"")]));
 const pairedSections=sections.filter((section:any)=>{
  const sourceText=String(section.sourceText||"").replace(/\s+/g," ").trim();
  const translation=String(section.sourceTranslation||"").replace(/\s+/g," ").trim();
  const citedTexts=(Array.isArray(section.sourceIds)?section.sourceIds:[]).map((id:any)=>sourceById.get(String(id))||"").filter(Boolean);
  const sourceMatches=sourceText.length>=30&&citedTexts.some((text:string)=>{
   const normalized=text.replace(/\s+/g," ").trim();
   return normalized.includes(sourceText)||sourceText.includes(normalized);
  });
  const translationLength=translation.replace(/\s+/g,"").length;
  const sourceLength=sourceText.replace(/\s+/g,"").length;
  const languageMatches=language!=="malayalam"||/[\u0D00-\u0D7F]/.test(translation);
  return sourceMatches&&languageMatches&&translationLength>=Math.max(40,Math.floor(sourceLength*.35));
 }).length;
 // Validate the generated teaching units themselves. Retrieval often
 // returns dozens of overlapping chunks from the same page, so requiring
 // 80% of chunk IDs created a false failure even when the lesson covered
 // the page fully in a smaller number of coherent sections.
 const substantialSections=sectionTexts.filter((text:string)=>text.replace(/\s+/g,"").length>=90).length;
 const requiredCitations=Math.min(sources.length,Math.max(1,Math.ceil(sections.length*.5)));
 if(validCitations.size<requiredCitations)return false;
 if(pairedSections<Math.ceil(sections.length*.75))return false;
 if(substantialSections<Math.ceil(sections.length*.75))return false;
 if(narrationLength<Math.max(180,sections.length*90))return false;
 if(language==="malayalam"){
  const malayalamChars=(narration.match(/[\u0D00-\u0D7F]/g)||[]).length;
  if(malayalamChars<Math.max(80,Math.floor(narrationLength*.3)))return false;
 }
 return true;
}

function hasSpecialMaterialCoverage(material:any,materialType:string){
 const sections=Array.isArray(material?.sections)?material.sections:[];
 if(!sections.length)return false;
 if(materialType==="worksheet"){
   const valid=sections.filter((section:any)=>String(section.question||section.content||"").trim().length>=20 &&
     String(section.answer||"").trim().length>=2 &&
     Array.isArray(section.sourceIds)&&section.sourceIds.length);
   return valid.length>=Math.min(4,sections.length) && valid.length/sections.length>=0.75;
 }
 if(materialType==="mind_map"){
   const nodeSections=sections.filter((section:any)=>String(section.centralConcept||section.heading||"").trim() &&
     Array.isArray(section.nodes)&&section.nodes.length>=2 &&
     section.nodes.every((n:any)=>String(n?.label||"").trim()));
   const relationships=sections.some((section:any)=>Array.isArray(section.relationships)&&section.relationships.length>=1);
   return nodeSections.length>=Math.min(1,sections.length) && relationships;
 }
 if(materialType==="revision_notes"){
   const valid=sections.filter((section:any)=>String(section.content||"").trim().length>=60 &&
     Array.isArray(section.sourceIds)&&section.sourceIds.length);
   return valid.length>=Math.min(3,sections.length) && valid.length/sections.length>=0.75;
 }
 return true;
}

function attachExactSourcePairs(material:any,sources:any[],language:string){
 if(!material||!Array.isArray(material.sections))return material;
 const sourceById=new Map(sources.map(source=>[String(source.id),source]));
 return {...material,sections:material.sections.map((section:any)=>{
  const cited=(Array.isArray(section.sourceIds)?section.sourceIds:[]).map((id:any)=>sourceById.get(String(id))).find(Boolean);
  const citedText=String(cited?.text||"").replace(/\s+/g," ").trim();
  const proposedSource=String(section.sourceText||"").replace(/\s+/g," ").trim();
  const exactSource=proposedSource.length>=30&&(citedText.includes(proposedSource)||proposedSource.includes(citedText))
   ?proposedSource
   :citedText.slice(0,Math.min(240,citedText.length)).replace(/\s+\S*$/,"").trim()||citedText;
  const content=String(section.content||section.explanation||section.answer||"").trim();
  const existingTranslation=String(section.sourceTranslation||"").trim();
  const contentIsTarget=language!=="malayalam"||/[\u0D00-\u0D7F]/.test(content);
  return {
   ...section,
   // Keep a valid verbatim model excerpt; otherwise attach a bounded exact
   // excerpt so its complete translation fits safely within the AI response.
   sourceText:exactSource||proposedSource,
   sourceTranslation:existingTranslation||(contentIsTarget?content:""),
  };
 })};
}

export default function MaterialStudio(){
  const router = useRouter();
 const [docs,setDocs]=useState<Doc[]>([]),[documentId,setDocumentId]=useState(""),[materialType,setMaterialType]=useState("classroom"),[topic,setTopic]=useState(""),[grade,setGrade]=useState("8"),[sourceLanguage,setSourceLanguage]=useState("english"),[teachingLanguage,setTeachingLanguage]=useState("malayalam"),[materialLanguage,setMaterialLanguage]=useState("english"),[teachingStyle,setTeachingStyle]=useState<TeachingStyle>("target_with_english_terms"),[profile,setProfile]=useState(""),[busy,setBusy]=useState(false),[result,setResult]=useState<any>(null),[error,setError]=useState(""),[agentProgress,setAgentProgress]=useState<AgentProgress|null>(null),[offlineSaved,setOfflineSaved]=useState(false);
 const [pdfFile,setPdfFile]=useState<File|null>(null),[uploadingPdf,setUploadingPdf]=useState(false),[uploadStatus,setUploadStatus]=useState("");
 const [selectedPdfName,setSelectedPdfName]=useState(""),[uploadOutcome,setUploadOutcome]=useState<"idle"|"success"|"error">("idle"),[pendingAutoUpload,setPendingAutoUpload]=useState(false);
 const [showUploadErrors,setShowUploadErrors]=useState(false);
 const [uploadSubject,setUploadSubject]=useState(""),[uploadSyllabus,setUploadSyllabus]=useState(""),[uploadLanguage,setUploadLanguage]=useState(""),[learningLanguage,setLearningLanguage]=useState("");
 const [batchRunning,setBatchRunning]=useState(false),[batchStatus,setBatchStatus]=useState<Record<string,{state:"not-created"|"waiting"|"running"|"complete"|"error";message:string}>>({}),[batchSummary,setBatchSummary]=useState("");
 const failedMaterialCount=Object.values(batchStatus).filter(item=>item.state==="error").length;
 const completedMaterialCount=Object.values(batchStatus).filter(item=>item.state==="complete").length;
 const [addingNew,setAddingNew]=useState(false);
 const [openingMaterial,setOpeningMaterial]=useState("");
 const missingUploadFields=[["subject",uploadSubject],["class",grade],["syllabus",uploadSyllabus],["PDF language",uploadLanguage],["learning language",learningLanguage]].filter(([,value])=>!value).map(([label])=>label);
 async function refreshDocs(preferredId?:string){const r=await fetch("/api/rag/ingest");const x=await r.json();const next=x.documents||[];setDocs(next);setDocumentId(preferredId||next[0]?.id||"");}
 // Resets the upload form and clears the active document so the student
 // can index a different textbook (different subject, class, or
 // language) without any leftover state from the previous one bleeding
 // into it. Does NOT delete the previous textbook or its already-created
 // materials — they're still indexed server-side and still listed once
 // the student picks a document again; this only clears what's showing
 // right now so a fresh upload starts from a genuinely blank form.
 function addAnotherPdf(){
  setAddingNew(true);
  setDocumentId("");
  setPdfFile(null);setSelectedPdfName("");setUploadOutcome("idle");setUploadStatus("");setPendingAutoUpload(false);setShowUploadErrors(false);
  setUploadSubject("");setUploadSyllabus("");setUploadLanguage("");setLearningLanguage("");
  setBatchStatus({});setBatchSummary("");
  setTopic("");
  if(typeof window!=="undefined")window.scrollTo({top:0,behavior:"smooth"});
 }
  useEffect(()=>{
    document.body.classList.add("material-studio-page");
    return()=>document.body.classList.remove("material-studio-page")
  },[]);
 useEffect(()=>{const p=studentSession.get(); if(p){setGrade(p.grade||"8");setSourceLanguage(p.sourceLanguage||"english");setTeachingLanguage(p.teachingLanguage||p.languageId||"malayalam");setMaterialLanguage(p.materialLanguage||"english");setTeachingStyle(p.teachingStyle||"target_with_english_terms");} refreshDocs()},[]);
 useEffect(()=>{if(!documentId)return;try{const saved=safeStorage.get(`ai-guru-material-batch:${documentId}`);setBatchStatus(saved?.statuses||{});setBatchSummary(saved?.summary||"");}catch{setBatchStatus({});setBatchSummary("");}},[documentId]);
 useEffect(()=>{if(!documentId&&docs[0]?.id&&!addingNew)setDocumentId(docs[0].id)},[docs,documentId,addingNew]);
 useEffect(()=>{const doc=docs.find(item=>item.id===documentId);if(!doc)return;if(doc.grade)setGrade(doc.grade);if(doc.sourceLanguage)setSourceLanguage(doc.sourceLanguage);if(doc.learningLanguage){setTeachingLanguage(doc.learningLanguage);setMaterialLanguage(doc.learningLanguage);}},[documentId,docs]);
 useEffect(()=>{if(pendingAutoUpload&&pdfFile&&uploadSubject&&grade&&uploadSyllabus&&uploadLanguage&&learningLanguage&&!uploadingPdf)uploadPdf(pdfFile);},[pendingAutoUpload,pdfFile,uploadSubject,grade,uploadSyllabus,uploadLanguage,learningLanguage,uploadingPdf]);
 const selected=useMemo(()=>TYPES.find(x=>x[0]===materialType),[materialType]);
 async function openCreatedMaterial(materialId:string){
  if(batchStatus[materialId]?.state!=="complete")return;
  setOpeningMaterial(materialId);setError("");
  try{const saved=await listOfflineMaterials();const record=saved.find(item=>item.kind==="material-studio"&&item.documentId===documentId&&item.materialType===materialId);if(!record)throw new Error("The saved content could not be found. Please create this material again.");setMaterialType(materialId==="flashcards"?"quiz_bank":materialId);setResult({...record.data,materialType:materialId});setOfflineSaved(true);setTimeout(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:"smooth"}),50);}catch(e:any){setError(e.message||"Could not open this material.");}finally{setOpeningMaterial("");}
 }

 async function createAllStudyMaterials(onlyFailed=false){
  if(batchRunning)return;
  if(pendingAutoUpload||uploadingPdf){setShowUploadErrors(missingUploadFields.length>0);setBatchSummary(missingUploadFields.length?`Complete the required ${missingUploadFields.join(", ")} field${missingUploadFields.length>1?"s":""} and wait for this PDF to finish uploading.`:"Please wait for the selected PDF to finish uploading and indexing.");return;}
  let availableDocs=docs;
  let activeDocumentId=documentId||availableDocs[0]?.id||"";
  if(!activeDocumentId){try{const response=await fetch("/api/rag/ingest",{cache:"no-store"});const payload=await response.json();availableDocs=payload.documents||[];setDocs(availableDocs);activeDocumentId=availableDocs[0]?.id||"";}catch{}}
  if(!activeDocumentId){setBatchSummary("No indexed textbook was found. Upload and index a PDF first.");return;}
  if(!documentId)setDocumentId(activeDocumentId);
  const selectedDoc=availableDocs.find(doc=>doc.id===activeDocumentId)||availableDocs[0];
  const usableKey = studentKey.get();
  if(!usableKey&&offlineAI.getStatus()!=="ready"){setBatchSummary("No usable Gemini key is connected and local Qwen is not downloaded. Add a Gemini key or download Qwen in Settings.");return;}
  const detectedTopic=topic.trim()||`Complete textbook: ${selectedDoc?.name||"Uploaded textbook"}`;
   const materialsToRun=onlyFailed?BATCH_MATERIALS.filter(([id])=>batchStatus[id]?.state==="error"):BATCH_MATERIALS;
   if(!materialsToRun.length){setBatchSummary("There are no failed study materials to retry.");return;}
   const previouslyCompleted=onlyFailed?BATCH_MATERIALS.filter(([id])=>batchStatus[id]?.state==="complete").length:0;
   setBatchRunning(true);setBatchSummary("Creating all 8 study materials at the same time…");
   const waitingStatuses=Object.fromEntries(materialsToRun.map(([id])=>[id,{state:"waiting" as const,message:"Waiting to retry"}]));
   setBatchStatus(current=>onlyFailed?{...current,...waitingStatuses}:waitingStatuses);
   setBatchSummary(onlyFailed?`Retrying only the ${materialsToRun.length} failed study material${materialsToRun.length===1?"":"s"}…`:"Creating all 8 study materials at the same time…");
   // Proactive, one-time heads-up (not per-material) — checks the
   // browser's storage estimate before a big batch of materials starts
   // saving. Materials always try the device FIRST regardless of this
   // check (that's what makes offline classroom teaching work); this
   // just warns honestly upfront if the device looks tight, rather than
   // students discovering a silent switch to Drive mid-batch with no
   // explanation. The actual permission step is Google's own sign-in
   // consent screen, triggered once, only if a save genuinely needs it.
   try {
     const storageStatus = await checkDeviceStorage(materialsToRun.length * 2);
     if (storageStatus.supported && storageStatus.isLow) {
       setBatchSummary(`Your device is low on storage space (about ${Math.max(0,Math.round(storageStatus.availableMB))} MB free). Materials that don't fit will be saved to your Google Drive instead — you may be asked to sign in and approve this once.`);
     }
   } catch { /* storage estimate is best-effort; never block creation over it */ }
  const totalPages=Math.max(1,Number(selectedDoc?.pages||1)),pagesPerPart=Math.ceil(totalPages/5);
  const accumulated:Record<string,any>={};const failed=new Map<string,string>();const savedToDrive=new Set<string>();
  let qwenFallbackUsed=false;
  // PPT receives its own full response budget. Mixing it with five other agents
  // caused long textbooks to be compressed into only a handful of slides.
   const pptGroup=materialsToRun.filter(([id])=>id==="ppt");
   const mcqGroup=materialsToRun.filter(([id])=>id==="quiz_bank");
   const flashcardGroup=materialsToRun.filter(([id])=>id==="flashcards");
   const otherMaterials=materialsToRun.filter(([id])=>id!=="ppt"&&id!=="quiz_bank"&&id!=="flashcards");
  const groups=[pptGroup,mcqGroup,flashcardGroup,otherMaterials.slice(0,5),otherMaterials.slice(5)].filter(group=>group.length>0);
  // Each group's own 5 textbook parts MUST stay sequential — part 2 reads
  // and appends onto part 1's already-saved result for the SAME material
  // (see `previous=accumulated[materialType]` below), so two parts for
  // one material finishing out of order would race and silently corrupt
  // or drop sections. But the groups themselves (ppt-only, mcq-only,
  // flashcards-only, and the two "other materials" halves) never touch
  // each other's data — nothing stops them running independently. This
  // is what "create all materials at the same time" actually means here:
  // every group's 5-part pipeline runs concurrently with every other
  // group's, while each individual pipeline stays correctly ordered.
  // Google's own error text ("...denied access. Please contact
  // support.") is a dead end for a student — they can't literally
  // contact Google support. This appends a concrete next step instead
  // of showing that raw text alone, for the error shapes that mean
  // "this key won't work right now, but the batch/retry system can
  // route around it" rather than "your input was invalid."
  function friendlyBatchError(raw: string): string {
    const looksLikeKeyIssue = /denied access|quota|exceeded|permission|rate limit|429/i.test(raw);
    return looksLikeKeyIssue
      ? `${raw} This is a Gemini account issue, not something in your textbook — try the Create all 8 study materials button again later, or add another key in Settings.`
      : raw;
  }

  // Each concurrently-running group is pinned to its OWN starting key
  // (assigned once in the runWithConcurrency call below) instead of every
  // group defaulting to whatever key student-key.ts currently calls
  // "active". Groups sharing one active key is exactly what turned "5
  // materials at once" into a single-key burst that tripped the free-tier
  // per-minute limit. callGeminiClient still calls withKeyRotation
  // underneath, so a group still automatically rotates to the NEXT
  // usable key in the pool if its own assigned key fails mid-batch —
  // this only changes which key each group tries FIRST.
  async function callStudyMaterialAI(systemPrompt:string,userPrompt:string,preferredKey?:string){
    try{return await withGenerationRetry(()=>callGeminiClient(systemPrompt,userPrompt,preferredKey),{attempts:3,onRetry:event=>setBatchSummary(`Gemini ${event.kind} error. Retrying safely (attempt ${event.attempt+1}/3)…`)});}
    catch(geminiError){
      if(offlineAI.getStatus()!=="ready")throw geminiError;
      qwenFallbackUsed=true;
      setBatchSummary("Gemini is unavailable. Downloaded Qwen is continuing the study-material job on this device.");
      return offlineAI.generate(`${systemPrompt}\nYou are the local Qwen fallback. Return one compact valid JSON result only. Preserve all sourceIds and grounding rules.`,userPrompt.slice(0,9000));
    }
  }

  async function exportRealPptx(material:any){
    if(!material?.sections?.length)return material;
    try{
      const response=await fetch("/api/material-studio/export-pptx",{
        method:"POST",headers:{"Content-Type":"application/json"},
        credentials:"include",
        body:JSON.stringify({material,topic:detectedTopic,grade,subject:selectedDoc?.subject||uploadSubject||"General"})
      });
      const payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"PPTX export failed");
      return {...material,pptxFile:payload.pptxFile};
    }catch(error:any){
      setBatchStatus(current=>({...current,ppt:{state:"running",message:`PPTX binary export warning: ${error.message||"unavailable"} · structured slides remain available`}}));
      return material;
    }
  }

  async function runGroup(group:(typeof BATCH_MATERIALS[number])[],preferredKey?:string){
   for(let part=1;part<=5;part++){
    const activeGroup=group.filter(([id])=>!failed.has(id));if(!activeGroup.length)return;
    const pageStart=(part-1)*pagesPerPart+1,pageEnd=Math.min(totalPages,part*pagesPerPart);
    const extracts=await fetchGrounding(activeDocumentId,"",40,pageStart,pageEnd);
    // Source IDs must remain unique across all five parts. Reusing S1 in
    // every part made later chapters resolve to part 1 / the cover page.
    // New textbooks carry canonical P{page}-U{unit} references from
    // ingestion. Preserve them across retries and material types so Notes,
    // translation, narration and whiteboard all point to the same unit.
    // Existing uploads without canonical IDs keep the previous unique form.
    const partSources=extracts.map((item:any,index:number)=>({...item,id:item.id||`P${part}-S${index+1}`}));
    const context=partSources.map((item:any)=>`[${item.id}] Page ${item.page}: ${item.text}`).join("\n\n").slice(0,26000);
    activeGroup.forEach(([id])=>setBatchStatus(current=>({...current,[id]:{state:"running",message:id==="ppt"?`Part ${part}/5 · detecting chapters and building 5 slides each`:id==="quiz_bank"?`Part ${part}/5 · building at least 5 MCQs per chapter`:id==="flashcards"?`Part ${part}/5 · building at least 5 visual cards per chapter`:`Part ${part}/5 · pages ${pageStart}-${pageEnd} · compact agent group`}})));
     const requested=activeGroup.map(([id,label])=>({materialType:id,label}));
     try{
     const pptInstruction=activeGroup.some(([id])=>id==="ppt")?`PPT REQUIREMENT: First detect every chapter represented in these extracts. For EACH detected chapter create EXACTLY 5 section objects, one object per presentation slide: (1) chapter opener and learning goals, (2) core concept with worked explanation, (3) visual/diagram or graph specification, (4) worked example or classroom activity, and (5) recap plus assessment. Prefix every heading with the chapter title. Never summarize multiple chapters into five total slides. Include a valid visual object whenever the topic supports graph, geometry, number-line, flowchart, fraction, bar-chart, circuit, molecule, biology-diagram, solid-3d, or geogebra rendering.`:"";
     const mcqInstruction=activeGroup.some(([id])=>id==="quiz_bank")?`MCQ REQUIREMENT: Detect every chapter represented in these extracts and create AT LEAST 5 section objects for EACH chapter. Each section is one question and must contain: "heading" as the chapter title, "question", "options" as exactly four plausible answer strings, "correctAnswer" as the full correct option, "explanation", and "sourceIds". Mix recall, understanding, application, and worked-problem difficulty. Never create only five questions for the whole textbook.`:"";
     const flashcardInstruction=activeGroup.some(([id])=>id==="flashcards")?`FLASHCARD REQUIREMENT: Detect every chapter represented in these extracts and create AT LEAST 5 section objects for EACH chapter. Each section is one flashcard with "heading" as a concise front-side question, "content" as the accurate back-side answer and memory explanation, "chapter", "sourceIds", and a valid "visual" whenever possible. Cover definitions, concepts, formulas, applications, and common misconceptions. Never create only five cards for the entire textbook.`:"";
       const worksheetInstruction=activeGroup.some(([id])=>id==="worksheet")?`WORKSHEET REQUIREMENT: Create a true printable student worksheet, not a study plan. Detect every chapter represented in these extracts and create at least 8 questions/tasks per chapter. Mix fill-in-the-blank, matching, short-answer, numerical/worked problems, application/HOTS, diagram labeling and one challenge task where supported by the textbook. Each section MUST contain question, optional options, answer, explanation, difficulty, chapter, and sourceIds. Preserve textbook numbers/formulas exactly; include an answer key through the answer field. Never substitute personalized-study-plan language.`:"";
       const mindMapInstruction=activeGroup.some(([id])=>id==="mind_map")?`MIND MAP REQUIREMENT: Create a real hierarchical mind-map data structure, not a knowledge-base prose list. Return sections whose content encodes one central concept and nested nodes using JSON fields centralConcept, nodes:[{id,label,parentId,description,sourceIds}], relationships:[{from,to,label,sourceIds}]. Cover every major concept/chapter in the supplied extracts. The central node must be connected to child concepts and important sub-concepts. Do not invent relationships not grounded in the textbook.`:"";
       const revisionInstruction=activeGroup.some(([id])=>id==="revision_notes")?`REVISION NOTES REQUIREMENT: Create dedicated exam-revision notes, NOT a research brief. For every chapter represented, include key ideas, definitions, formulas/facts, worked-example reminders, common mistakes, quick-recall bullets and a rapid recap. Use concise revision language while preserving every textbook formula/value/condition. Include sourceIds for every section and keep chapter/page order.`:"";
      const mathematicsContract=/math/i.test(selectedDoc?.subject||uploadSubject||"")?`MATHEMATICS GROUNDING CONTRACT: Exhaustively identify every formula, equation, identity, worked example, exercise problem, and calculation present in these extracts. For each one, preserve the textbook's symbols, values, conditions, and order exactly; cite the precise sourceIds; and create a line-by-line whiteboardCommands walkthrough. The source text is read first in its original language. Next, give the English whiteboard explanation and then the faithful Malayalam translation, while the same formula/problem/diagram remains visible through both teaching passes. Re-explanation may simplify wording or split an existing step, but MUST NOT introduce a theorem, principle, identity, formula, value, assumption, alternative example, or solution step that is absent from the cited extracts. Never silently repair or complete truncated source material. If the extracts do not contain enough information, write "Insufficient textbook source" and stop that item instead of guessing. Every mathematical claim and every whiteboard command must be traceable to its cited sourceIds.`:"";
       const bilingualCoverageContract=`VALIDATION-SAFE BILINGUAL CONTRACT — REQUIRED FOR "classroom":
1. Return 4–8 substantial sections for this part. Never return an empty sections array.
2. EVERY section must cite at least one supplied ID in sourceIds. Copy IDs exactly, including the P-part prefix.
3. EVERY section must include sourceText: one contiguous VERBATIM English excerpt from its cited source, 30–600 characters. Never paraphrase sourceText. Split long passages across consecutive sections.
4. EVERY section must include sourceTranslation: a faithful Malayalam-script translation of precisely that sourceText. Preserve every sentence, number, symbol, equation, condition, worked step and conclusion in order. It must contain at least 90 non-space characters and normally at least 40% as many non-space characters as sourceText. Never summarize or translate a different paragraph.
5. EVERY section must include content: a grounded ENGLISH teacher explanation of at least 90 non-space characters. It must explain the same source concept in textbook order and must NOT be Malayalam. This content is the English voice/whiteboard teaching script.
6. Whiteboard commands for classroom/whiteboard sections MUST use the same English words as the board script; command.narration must not contain a longer or different sentence than command.text.
7. At least 75% of sections must satisfy all pairing, language and length rules. Generate all sections correctly so none depend on repair.
8. Cover the supplied extracts in textbook order. Include definitions, statements, formulae, examples, problem data, solution steps and conclusions; combine only genuinely overlapping retrieval chunks.
9. Combined Malayalam translation must contain at least 90 non-space characters per section and at least 80 Malayalam characters overall.
Before returning raw JSON, silently validate every section against rules 1–9 and correct every violation.`;
      const systemPrompt=`You are a coordinated team of Indian-school study-material specialists. Create every requested material from ONLY the supplied textbook extracts. Return raw JSON only: {"materials":[{"materialType":"...","title":"...","overview":"...","sections":[{"heading":"...","question":"worksheet/quiz question when applicable","options":["..."],"correctAnswer":"...","difficulty":"easy|medium|hard","chapter":"...","centralConcept":"mind-map central concept when applicable","nodes":[{"id":"n1","label":"...","parentId":null,"description":"...","sourceIds":["P1-S1"]}],"relationships":[{"from":"n1","to":"n2","label":"...","sourceIds":["P1-S1"]}],"sourceText":"exact cited English extract","sourceTranslation":"complete paired translation","content":"grounded teaching explanation","activity":"...","answer":"...","sourceIds":["P1-S1"],"whiteboardCommands":{"version":1,"autoplay":true,"commands":[]}}]}]}. Add a valid "visual" object to every section where a picture, graph, diagram, model, or grounded process flow helps explain the concept; do not return "visual":null. This output is prepared ONCE and later taught by a browser without calling AI. For classroom, discussion, whiteboard, notes and worked examples, write a complete ENGLISH teacher explanation in content and a complete faithful Malayalam translation in sourceTranslation. Whiteboard command text must be English and must match the words the teacher voice speaks during the English explanation. Never put the Malayalam translation into content. Preserve formulas and technical terms exactly. Every section must cite the exact source IDs shown in the extracts (including their P-part prefix) and remain in textbook page order. ${bilingualCoverageContract} ${mathematicsContract} ${WHITEBOARD_COMMAND_JSON_INSTRUCTION}${subjectVisualGuidance(selectedDoc?.subject)} VISUAL OBJECTS: ${VISUAL_SCHEMA_LIST} ${pptInstruction} ${mcqInstruction} ${flashcardInstruction} ${worksheetInstruction} ${mindMapInstruction} ${revisionInstruction}`;
      const userPrompt=`Class: ${grade}\nTextbook: ${selectedDoc?.name}\nPart ${part} of 5, pages ${pageStart}-${pageEnd}\nRequested materials: ${safeStringify(requested)}\n\nTEXTBOOK EXTRACTS:\n${context}`;
      const raw=await callStudyMaterialAI(systemPrompt,userPrompt,preferredKey);
      const parsed=parseAiJson(raw);const outputs=Array.isArray(parsed?.materials)?parsed.materials:[];
      for(const [materialType,label] of activeGroup){
       let generated=outputs.find((item:any)=>item.materialType===materialType);
       // Combined requests occasionally omit one agent. Retry that one agent
       // immediately with its own response budget instead of failing the pack.
       if(!generated){
        setBatchStatus(current=>({...current,[materialType]:{state:"running",message:`Part ${part}/5 · combined response omitted this item · retrying separately`}}));
        try{const retryRaw=await callStudyMaterialAI(systemPrompt,`Class: ${grade}\nTextbook: ${selectedDoc?.name}\nPart ${part} of 5, pages ${pageStart}-${pageEnd}\nCreate ONLY this requested material: ${safeStringify({materialType,label})}\n\nTEXTBOOK EXTRACTS:\n${context}`,preferredKey);const retryParsed=parseAiJson(retryRaw);generated=(Array.isArray(retryParsed?.materials)?retryParsed.materials:[]).find((item:any)=>item.materialType===materialType)||((retryParsed?.materialType===materialType)?retryParsed:null);}catch{}
       }
       if(generated&&(materialType==="classroom")){
        generated=attachExactSourcePairs(generated,partSources,teachingLanguage);
       }
       if(generated&&(materialType==="classroom")&&!hasFullBilingualCoverage(generated,partSources,teachingLanguage)){
        setBatchStatus(current=>({...current,[materialType]:{state:"running",message:`Part ${part}/5 · Malayalam coverage was incomplete · rebuilding this part in full`}}));
         const validationAttempts=materialType==="classroom"?3:2;
         generated=null;
         for(let validationAttempt=1;validationAttempt<=validationAttempts&&!generated;validationAttempt++){
          setBatchStatus(current=>({...current,[materialType]:{state:"running",message:`Part ${part}/5 · complete Malayalam validation · attempt ${validationAttempt}/${validationAttempts}`}}));
          try{
           const repairRaw=await callStudyMaterialAI(systemPrompt,`REBUILD ONLY ${safeStringify({materialType,label})}; the previous draft failed deterministic validation.
Return raw JSON with exactly one material and 4–8 sections. For EACH section:
- sourceIds contains a valid supplied ID;
- sourceText is a 30–600 character contiguous verbatim excerpt from that cited source;
- sourceTranslation is the complete Malayalam-script translation of precisely that excerpt, at least 90 non-space characters and at least 40% of sourceText length;
- content is a grounded Malayalam explanation of at least 90 non-space characters.
Preserve every number, formula, symbol, condition, step and conclusion. Do not summarize. Do not pair text from different examples. Split long passages into consecutive sections. Before responding, count the lengths and repair every failing section. Never omit sections or the requested materialType.\n\nTEXTBOOK EXTRACTS:\n${context}`,preferredKey);
         const repairParsed=parseAiJson(repairRaw);
         const repaired=(Array.isArray(repairParsed?.materials)?repairParsed.materials:[]).find((item:any)=>item.materialType===materialType)||((repairParsed?.materialType===materialType)?repairParsed:null);
         const pairedRepair=repaired?attachExactSourcePairs(repaired,partSources,teachingLanguage):null;
         if(pairedRepair&&hasFullBilingualCoverage(pairedRepair,partSources,teachingLanguage))generated=pairedRepair;
          }catch{}
         }
       }
       if(generated && ["worksheet","mind_map","revision_notes"].includes(materialType) && !hasSpecialMaterialCoverage(generated,materialType)){
        setBatchStatus(current=>({...current,[materialType]:{state:"running",message:`Part ${part}/5 · ${label} structure was incomplete · rebuilding this part`}}));
        try{
          const repairRaw=await callStudyMaterialAI(systemPrompt,`REBUILD ONLY ${safeStringify({materialType,label})}. The previous draft failed the deterministic ${label} structure check. Return exactly one material grounded only in the supplied textbook extracts.
- Worksheet: every section must have a real student question/task, answer, explanation, difficulty and sourceIds.
- Mind Map: every section must have centralConcept, at least 2 nodes with parentId relationships, and at least 1 grounded relationship.
- Revision Notes: every section must contain concise exam-revision content, key ideas/definitions/formulas or facts/common errors/rapid recap as applicable, plus sourceIds.
Return raw JSON only and validate the structure before responding.

TEXTBOOK EXTRACTS:
${context}`,preferredKey);
          const repairParsed=parseAiJson(repairRaw);
          const repaired=(Array.isArray(repairParsed?.materials)?repairParsed.materials:[]).find((item:any)=>item.materialType===materialType)||((repairParsed?.materialType===materialType)?repairParsed:null);
          if(repaired && hasSpecialMaterialCoverage(repaired,materialType)) generated=repaired;
        }catch{}
       }
       if(!generated){failed.set(materialType,"Gemini output was missing or failed deterministic material validation");setBatchStatus(current=>({...current,[materialType]:{state:"error",message:`Failed at part ${part}/5 · missing output or incomplete Malayalam coverage after retry`}}));continue;}
      const previous=accumulated[materialType];
      generated=normalizeMaterialVisuals(generated);
      const newSections=(generated.sections||[]).map((section:any)=>({...section,visual:section.visual||fallbackVisual(section.heading||"Concept",[section.content||section.activity||section.answer||""]),sourcePart:part,sourcePageStart:pageStart,sourcePageEnd:pageEnd,whiteboardCommands:normalizeWhiteboardPlan(section.whiteboardCommands,[section.heading,section.content,section.activity,section.answer].filter(Boolean))}));
      const baseMaterial={...generated,title:previous?.title||generated.title,overview:[previous?.overview,generated.overview].filter(Boolean).join("\n\n"),sections:[...(previous?.sections||[]),...newSections],sources:[...(previous?.sources||[]),...partSources],offlineId:`batch-${activeDocumentId}-${materialType}`,processedParts:part,totalParts:5,_provider:qwenFallbackUsed?"qwen-local-fallback":"gemini-byok-prepared-once",batchLabel:label,batchSourceDocumentId:activeDocumentId,preparedForBrowserTeaching:true,languagePreferences:{sourceLanguage,teachingLanguage,materialLanguage,teachingStyle}};
      const material=materialType==="ppt" && part===5
        ? await exportRealPptx(baseMaterial)
        : baseMaterial;
      accumulated[materialType]=material;
      const saveOutcome=await saveStudioMaterialWithDriveFallback({
        material,materialType,topic:detectedTopic,documentId:activeDocumentId,
        onFallbackStarting:()=>setBatchStatus(current=>({...current,[materialType]:{state:"running",message:"Device storage is full — asking permission to save to your Google Drive…"}})),
      });
      if(saveOutcome.savedTo==="failed"){failed.set(materialType,saveOutcome.error);setBatchStatus(current=>({...current,[materialType]:{state:"error",message:`Failed at part ${part}/5 · ${friendlyBatchError(saveOutcome.error)}`}}));continue;}
      if(saveOutcome.savedTo==="drive")savedToDrive.add(materialType);
      setBatchStatus(current=>({...current,[materialType]:{state:part===5?"complete":"running",message:part===5?(saveOutcome.savedTo==="drive"?"Created · saved to Google Drive (device storage was full)":"Created · all 5 parts stored"):`Part ${part}/5 stored${saveOutcome.savedTo==="drive"?" to Google Drive":""} · waiting for part ${part+1}`}}));
     }
    }catch(error:any){const message=error.message||`Part ${part} failed`;activeGroup.forEach(([id])=>{failed.set(id,message);setBatchStatus(current=>({...current,[id]:{state:"error",message:`Failed at part ${part}/5 · ${friendlyBatchError(message)}`}}));});return;}
   }
  }
  // "Create all materials at the same time" was previously capped at 2
  // in-flight groups no matter what, because every group defaulted to
  // whichever key student-key.ts currently calls "active" — so raising
  // concurrency alone would just point more simultaneous requests at
  // that ONE key and reproduce the exact rate-limit burst this cap was
  // guarding against (that's why PPT and MCQ, the first two groups,
  // consistently started first and everything else waited).
  //
  // Now that each group is pinned to its own STARTING key (assigned
  // below, round-robined across every currently-usable saved BYOK key —
  // see student-key.ts's key-pool rotation), concurrent groups spread
  // load across different keys instead of piling onto one. So
  // concurrency can safely scale with how many usable keys the student
  // actually has: 1 key -> stays at the previous safe cap of 2; 3+ keys
  // -> every group (max 5: ppt, mcq, flashcards, two "other" halves)
  // can genuinely start at once, since they're not sharing a key.
  // callGeminiClient's own withKeyRotation still transparently falls
  // back to the next usable key if a group's assigned key gets rate-
  // limited mid-batch, so this never reduces resilience — it only
  // changes which key each group reaches for FIRST.
  const usableKeys = orderedUsableKeys();
  const concurrency = Math.min(groups.length || 1, Math.max(2, usableKeys.length || 1));
  if (concurrency < groups.length) {
    setBatchSummary(`Creating all ${materialsToRun.length} study materials · ${concurrency} in progress at once (add more Gemini keys in Settings to run all of them together)…`);
  }
  await runWithConcurrency({
    tasks: groups.map((group, index) => () => runGroup(group, usableKeys.length ? usableKeys[index % usableKeys.length].key : undefined)),
    concurrency,
  });
   const completed=materialsToRun.filter(([id])=>!failed.has(id)&&accumulated[id]?.processedParts===5).length;
  const totalReady=previouslyCompleted+completed;
  const driveNote=savedToDrive.size?` ${savedToDrive.size} material${savedToDrive.size>1?"s were":" was"} saved to your Google Drive instead of this device (storage was full) — ${savedToDrive.size>1?"these need":"this needs"} an internet connection to open, unlike materials saved on the device.`:"";
  const summary=`${totalReady} of ${BATCH_MATERIALS.length} study materials are validated, stored, and ready.${totalReady===BATCH_MATERIALS.length?" RAG Classroom is ready to teach.":" Use the separate retry button for any material still marked Failed."}${driveNote}`;
   setBatchStatus(current=>{const finalStatuses={...current};materialsToRun.forEach(([id])=>{if(!failed.has(id)&&accumulated[id]?.processedParts===5)finalStatuses[id]={state:"complete",message:"Created · all 5 parts validated and stored"};});try{safeStorage.set(`ai-guru-material-batch:${activeDocumentId}`,{statuses:finalStatuses,summary,savedAt:Date.now()});}catch{}return finalStatuses;});
  textbookContext.set({documentId:activeDocumentId,documentName:selectedDoc?.name||"Uploaded textbook",topic:detectedTopic});
  setBatchSummary(summary);setBatchRunning(false);
 }
 async function generate(){setBusy(true);setError("");setResult(null);setOfflineSaved(false);setAgentProgress(null);try{const x=await generateMaterialClient({materialType,topic,documentId,grade,languageId:materialLanguage,sourceLanguage,teachingLanguage,materialLanguage,teachingStyle,learnerProfile:profile},setAgentProgress);const completed={...x.material,_provider:x.provider,_warning:x.warning};setResult(completed);
  // Save the completed Gemini/Qwen output as structured data in IndexedDB.
  // Offline replay never calls Gemini, Firestore, or the RAG APIs again.
  try { await saveStudioMaterial({material:completed,materialType,topic,documentId}); setOfflineSaved(true); } catch { /* generation still succeeded; browser may block IndexedDB */ }
  // Same handoff as RAG Classroom: let the live voice doubt dock know
  // which textbook/topic this material came from (lib/textbook-context.ts).
  const docName=docs.find(d=>d.id===documentId)?.name||"Indexed textbook";
  textbookContext.set({documentId,documentName:docName,topic});
 }catch(e:any){setError(e.message)}finally{setBusy(false)}}
 function download(ext:"json"|"md"){if(!result)return;let text=safeStringify(result);if(ext==="md"){text=`# ${result.title}\n\n${result.overview||""}\n\n`+(result.sections||[]).map((s:any,i:number)=>`## ${i+1}. ${s.heading}\n\n${s.content||""}\n\n${s.activity?`**Activity:** ${s.activity}\n\n`:""}${s.answer?`**Answer:** ${s.answer}\n\n`:""}${s.sourceIds?.length?`Sources: ${s.sourceIds.join(", ")}\n`:s.source?`Source: ${s.source}\n`:""}`).join("\n")};const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/plain"}));a.download=`${(result.title||"study-material").replace(/[^a-z0-9]+/gi,"-").toLowerCase()}.${ext}`;a.click();URL.revokeObjectURL(a.href)}
 async function uploadPdf(selectedFile?:File){
   const activeFile=selectedFile||pdfFile;if(!activeFile)return;
   if(missingUploadFields.length){setShowUploadErrors(true);setUploadStatus(`Please fill the missing ${missingUploadFields.join(", ")} field${missingUploadFields.length>1?"s":""}. These details are required to create correct study materials.`);return;}
   const isPdf=activeFile.type.toLowerCase()==="application/pdf" || /\.pdf$/i.test(activeFile.name);
   if(!isPdf){setUploadOutcome("error");setUploadStatus("Upload failed — please choose a PDF textbook.");return;}
   if(activeFile.size>50*1024*1024){setUploadOutcome("error");setUploadStatus("Upload failed — the PDF is larger than 50 MB. Please choose a smaller textbook file.");return;}
   setShowUploadErrors(false);setPendingAutoUpload(false);setSelectedPdfName(activeFile.name);setUploadOutcome("idle");setPdfFile(activeFile);setUploadingPdf(true);setUploadStatus(`Uploading ${activeFile.name} — reading and indexing automatically…`);
   try{
     // Load the PDF once. If pdf.js cannot parse a malformed/scanned PDF, do
     // not abort the upload: fall through to the server OCR path instead.
     // The previous implementation called pdf.getDocument(...).promise
     // directly in this handler (unguarded) just to read doc.numPages —
     // any pdf.js internal exception (e.g. a "filter" error on a malformed
     // or scanned PDF) escaped straight to the outer catch and failed the
     // whole upload before OCR ever got a chance to run. extractDocumentPages()
     // wraps the same pdf.js load in a try/catch and returns [] on failure,
     // so a parse failure here now falls through to OCR like it should.
     let pages=await extractDocumentPages(activeFile);
     const readableChars=pages.reduce((sum,item)=>sum+item.text.trim().length,0);
     const needsOcr=!pages.length || readableChars<Math.max(80,pages.length*20);
     if(needsOcr){
       setUploadStatus("PDF text layer unavailable — running textbook OCR…");
       const form=new FormData();form.append("file",activeFile);
       const ocrResponse=await fetch("/api/rag/ocr",{method:"POST",body:form,credentials:"include"});
       const ocr=await ocrResponse.json().catch(()=>({}));
       if(!ocrResponse.ok)throw new Error(ocr.error||"OCR could not read this PDF. Check that Gemini/API access is configured.");
       pages=Array.isArray(ocr.pages)?ocr.pages:[];
     }
     if(!pages.length || !pages.some((p:any)=>String(p?.text||"").trim()))throw new Error("No readable text could be extracted from this PDF.");
     setUploadStatus("Indexing textbook and saving its details…");
     const response=await fetch("/api/rag/ingest",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:activeFile.name,pages,subject:uploadSubject,grade,syllabus:uploadSyllabus,sourceLanguage:uploadLanguage,learningLanguage}),credentials:"include"});
     const indexed=await response.json().catch(()=>({}));
     if(!response.ok)throw new Error(indexed.error||"Could not index this PDF");
     if(!indexed?.document?.id)throw new Error("The PDF was read, but the server did not return a document ID.");
     try{await savePdf(indexed.document.id,activeFile)}catch{}
     setSourceLanguage(uploadLanguage);setTeachingLanguage(learningLanguage);setMaterialLanguage(learningLanguage);await refreshDocs(indexed.document.id);setBatchStatus({});setBatchSummary("");setUploadOutcome("success");setAddingNew(false);setUploadStatus(`Upload successful — ${activeFile.name} is indexed and ready. Create its complete study-material pack below.`);setPdfFile(null);
   }catch(e:any){setUploadOutcome("error");setUploadStatus(`Upload failed — ${e?.message||"Please try again."}`);}finally{setUploadingPdf(false)}
  }
 return <main className="space-y-5"><header><p className="font-mono text-xs text-amber">OPENMAIC DELIVERY × DEEPTUTOR KNOWLEDGE</p><h1 className="font-display text-3xl text-chalk">Study Material Studio</h1><p className="text-sm text-chalkdim">Learn in your chosen teaching language while keeping notes, PPT, MCQs and exam practice in the selected material language. Generate each material grounded in your indexed textbook. Active AI mode: <b>{typeof window!=="undefined"?getSelectedAIMode():"byok"}</b>.</p></header>
 <section className="rounded-2xl border border-amber/40 bg-amber/10 p-4"><div className="flex flex-col gap-4"><div><div className="flex items-center gap-2"><Upload className="text-amber" size={20}/><h2 className="font-display text-xl text-chalk">Add a textbook</h2></div><p className="mt-1 text-sm text-chalkdim">Fill in the textbook details first, then choose the PDF. Uploading and indexing begin automatically.</p></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><label className="space-y-1"><span className="text-xs font-semibold text-chalkdim">Subject</span><select value={uploadSubject} onChange={e=>setUploadSubject(e.target.value)} className={`w-full rounded-lg border bg-board p-2.5 ${showUploadErrors&&!uploadSubject?"border-red-400 ring-2 ring-red-400/20":"border-board3"}`}><option value="">Select subject</option>{UPLOAD_SUBJECTS.map(item=><option key={item} value={item}>{item}</option>)}</select></label><label className="space-y-1"><span className="text-xs font-semibold text-chalkdim">Class</span><select value={grade} onChange={e=>setGrade(e.target.value)} className={`w-full rounded-lg border bg-board p-2.5 ${showUploadErrors&&!grade?"border-red-400 ring-2 ring-red-400/20":"border-board3"}`}><option value="">Select class</option>{Array.from({length:12},(_,index)=>String(index+1)).map(item=><option key={item} value={item}>Class {item}</option>)}</select></label><label className="space-y-1"><span className="text-xs font-semibold text-chalkdim">Syllabus</span><select value={uploadSyllabus} onChange={e=>setUploadSyllabus(e.target.value)} className={`w-full rounded-lg border bg-board p-2.5 ${showUploadErrors&&!uploadSyllabus?"border-red-400 ring-2 ring-red-400/20":"border-board3"}`}><option value="">Select syllabus</option><option value="cbse">CBSE</option><option value="kerala">Kerala State</option></select></label><label className="space-y-1"><span className="text-xs font-semibold text-chalkdim">PDF language</span><select value={uploadLanguage} onChange={e=>setUploadLanguage(e.target.value)} className={`w-full rounded-lg border bg-board p-2.5 ${showUploadErrors&&!uploadLanguage?"border-red-400 ring-2 ring-red-400/20":"border-board3"}`}><option value="">Select language</option>{UPLOAD_LANGUAGES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label className="space-y-1"><span className="text-xs font-semibold text-chalkdim">Learn in</span><select value={learningLanguage} onChange={e=>setLearningLanguage(e.target.value)} className={`w-full rounded-lg border bg-board p-2.5 ${showUploadErrors&&!learningLanguage?"border-red-400 ring-2 ring-red-400/20":"border-board3"}`}><option value="">Select language</option>{LEARNING_LANGUAGES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select>{showUploadErrors&&!learningLanguage&&<span className="text-[10px] font-semibold text-red-300">Required</span>}</label></div>{showUploadErrors&&missingUploadFields.length>0&&<div role="alert" className="rounded-xl border border-red-400/50 bg-red-900/20 px-4 py-3 text-sm text-red-100"><b>Complete the required textbook details:</b> Please select {missingUploadFields.join(", ")}. We need this information to create accurate study materials.</div>}<label className={`group relative flex min-h-24 w-full items-center gap-4 overflow-hidden rounded-2xl border-2 border-dashed border-amber bg-gradient-to-r from-amber/25 via-amber/10 to-leaf/10 px-5 py-4 text-chalk shadow-[0_10px_35px_rgba(232,166,38,0.16)] transition ${uploadingPdf||batchRunning?"cursor-not-allowed opacity-60":"cursor-pointer hover:-translate-y-0.5 hover:border-marigold hover:shadow-[0_14px_45px_rgba(232,166,38,0.28)]"}`}><input type="file" accept="application/pdf" className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" disabled={uploadingPdf||batchRunning} onChange={e=>{const selectedFile=e.target.files?.[0];if(selectedFile){setPdfFile(selectedFile);setSelectedPdfName(selectedFile.name);setUploadOutcome("idle");setShowUploadErrors(missingUploadFields.length>0);if(missingUploadFields.length===0){setPendingAutoUpload(false);setUploadStatus(`Starting upload — ${selectedFile.name}`);void uploadPdf(selectedFile);}else{setPendingAutoUpload(true);setUploadStatus(`PDF selected — ${selectedFile.name}. Please fill the missing ${missingUploadFields.join(", ")} field${missingUploadFields.length>1?"s":""}.`);}}e.currentTarget.value="";}}/><span className="pointer-events-none flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber text-board shadow-lg"><FileText size={27}/></span><span className="pointer-events-none min-w-0 flex-1"><span className="mb-1 inline-flex rounded-full bg-amber px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-board">Next step</span><span className="block truncate text-lg font-bold">{uploadingPdf?(selectedPdfName||"Indexing textbook…"):selectedPdfName||"Choose your textbook PDF"}</span><span className="block text-xs text-chalkdim">{uploadingPdf?"Please wait while the textbook is uploaded and indexed.":uploadOutcome==="success"?"Uploaded and indexed successfully.":uploadOutcome==="error"?"Upload failed. Tap here to choose the PDF and try again.":selectedPdfName?"PDF selected. Complete any missing details above.":"Tap here — upload and indexing start automatically."}</span></span><span className="pointer-events-none flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber/50 bg-board/60 text-amber transition group-hover:translate-x-1 group-hover:bg-amber group-hover:text-board">{uploadingPdf?<Loader2 size={19} className="animate-spin"/>:<ArrowRight size={19}/>}</span></label></div>{uploadStatus&&<p className={`mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${uploadOutcome==="success"?"border-leaf/40 bg-leaf/10 text-leaf":uploadOutcome==="error"?"border-red-400/40 bg-red-900/20 text-red-200":"border-board3 bg-board/50 text-chalkdim"}`}>{uploadOutcome==="success"&&<CheckCircle2 size={15}/>} {uploadStatus}</p>}</section>
 {documentId&&!addingNew?<section className="relative z-[1001] rounded-2xl border border-board3 bg-board2 p-4">
   <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
     <div>
       <h2 className="font-display text-xl text-chalk">Created study materials</h2>
       <p className="text-xs text-chalkdim">{(() => { const activeDocInfo=docs.find(d=>d.id===documentId); return activeDocInfo?`${activeDocInfo.name}${activeDocInfo.subject?` · ${activeDocInfo.subject}`:""} · `:""; })()}{Object.values(batchStatus).filter(item=>item.state==="complete").length}/{BATCH_MATERIALS.length} created</p>
     </div>
     <button type="button" onClick={addAnotherPdf} disabled={batchRunning||uploadingPdf} title="Start a new textbook — resets the form below so you can index a different subject or class" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-leaf/50 bg-leaf/10 px-5 py-2.5 font-semibold text-leaf hover:bg-leaf/20 disabled:opacity-50"><Upload size={16}/> Add Another PDF</button>
   </div>
   <button
     type="button"
     onClick={()=>void createAllStudyMaterials(false)}
     disabled={uploadingPdf||batchRunning}
     aria-describedby="create-materials-help"
     className="mb-2 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-2 border-[#ffd36a] bg-[#f3aa2d] px-6 py-3 text-base font-extrabold text-[#10271d] shadow-[0_8px_28px_rgba(243,170,45,0.35)] transition hover:bg-[#ffc04a] hover:shadow-[0_10px_34px_rgba(243,170,45,0.5)] disabled:cursor-wait disabled:border-[#ffd36a] disabled:bg-[#f3aa2d] disabled:text-[#10271d] disabled:opacity-100"
   >
     {batchRunning?<Loader2 size={18} className="animate-spin"/>:<Layers3 size={18}/>}
     {batchRunning?"Creating all 8 study materials…":completedMaterialCount>0?"Recreate all 8 with whiteboard explanations":"Create all 8 study materials"}
   </button>
   {failedMaterialCount>0&&<button type="button" onClick={()=>void createAllStudyMaterials(true)} disabled={uploadingPdf||batchRunning} className="mb-2 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-emerald-300 bg-emerald-600 px-6 py-3 text-sm font-extrabold text-white shadow-[0_7px_24px_rgba(16,185,129,0.3)] transition hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-70">{batchRunning?<Loader2 size={17} className="animate-spin"/>:<Layers3 size={17}/>} {batchRunning?"Retrying failed materials…":`Retry ${failedMaterialCount} failed study material${failedMaterialCount===1?"":"s"} only`}</button>}
   <p id="create-materials-help" className="mb-4 text-center text-xs text-chalkdim">{uploadingPdf?"This button stays visible and will be available as soon as PDF indexing finishes.":documentId&&completedMaterialCount>0?"Recreates and replaces the old pack so every textbook formula and problem has grounded English and Malayalam whiteboard steps.":documentId?"Ready — create the complete material pack for this PDF.":"Upload a PDF first; this button will remain here."}</p>
   <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{BATCH_MATERIALS.map(([id,label])=>{const item=batchStatus[id]||{state:"not-created",message:"Not created yet"};return <div key={`${id}-${label}`} className={`rounded-xl border p-3 ${item.state==="complete"?"border-leaf/40 bg-leaf/10":item.state==="error"?"border-red-400/40 bg-red-900/10":"border-board3 bg-board"}`}>
                {item.state==="complete" ? (
                  <button onClick={()=>openCreatedMaterial(id)} className="w-full text-left">
                    <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                      <span className="flex items-center gap-2"><CheckCircle2 size={14} className="text-leaf"/>{label}</span>
                      <span className="font-mono text-[10px] uppercase text-leaf">Created</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-chalkdim">{item.message}</p>
                  </button>
                ) : (
                  <div>
                    <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                      <span className="flex items-center gap-2">{item.state==="running"?<Loader2 size={14} className="animate-spin text-amber"/>:<FileText size={14} className="text-chalkdim"/>}{label}</span>
                      <span className={`font-mono text-[10px] uppercase ${item.state==="error"?"text-red-200":item.state==="running"||item.state==="waiting"?"text-amber":"text-chalkdim"}`}>{item.state==="error"?"Failed":item.state==="running"||item.state==="waiting"?"Creating":"Not created"}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-chalkdim">{item.message}</p>
                  </div>
                )}
              </div>})}</div>{batchSummary&&<div className="mt-4 flex flex-col gap-3 rounded-xl border border-leaf/40 bg-leaf/10 p-3 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm text-chalk">{batchSummary}</p><span className="text-white">Go to RAG Classroom for today's Class</span></div>}</section>
 :addingNew&&docs.length>0?<div className="flex items-center justify-between rounded-xl border border-dashed border-board3 bg-board2/60 p-3 text-sm text-chalkdim"><span>Adding a new textbook — fill in the details below, or</span><button type="button" onClick={()=>setAddingNew(false)} className="font-semibold text-amber hover:underline">cancel and go back</button></div>:null}
 {error&&<div className="rounded-lg border border-red-500 bg-red-950 p-4 text-center font-bold text-red-100"><p>Gemini is inactive.</p><p className="mt-1 text-sm font-normal">Enter a new API key in the Settings page.</p></div>}
 {result&&<div className="space-y-3"><div className="flex flex-wrap items-center justify-end gap-2">{offlineSaved&&<span className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-900/20 px-3 py-2 text-xs text-emerald-200"><HardDrive size={15}/> Saved offline</span>}{result.pptxFile?.url&&<a href={result.pptxFile.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"><Download size={16}/> Real PPTX</a>}<button onClick={()=>download("md")} className="flex items-center gap-1 rounded-lg border border-board3 px-3 py-2 text-xs"><FileText size={16}/> Markdown</button><button onClick={()=>download("json")} className="flex items-center gap-1 rounded-lg border border-board3 px-3 py-2 text-xs"><Download size={16}/> JSON</button></div><AntvStudyMaterialDeck material={result} /></div>}
 {!docs.length&&<section className="rounded-xl border border-amber/30 bg-amber/10 p-4"><BookOpen className="mb-2"/><b>Index a textbook first</b><p className="text-sm text-chalkdim">Open RAG Classroom, upload a text-based PDF, then return here.</p></section>}</main>
}
