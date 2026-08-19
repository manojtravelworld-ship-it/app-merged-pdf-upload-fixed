"use client";
import { extractDocumentPages } from "./pdf-text";
import { compileTextbookDocument, type TextbookSourceUnit } from "../textbook-source-units";

// v2: paragraphs are compiled from the WHOLE document at once (see
// compileTextbookDocument), not page-by-page, so a paragraph split across a
// PDF page break is stored — and numbered — as a single unit instead of two.
// Bumping the version means any v1 index cached in a returning user's
// browser is rebuilt rather than silently mismatching the server's
// (also-updated) numbering in lib/rag/store.ts's exactParagraph().
type StoredIndex = { documentId: string; version: 2; units: TextbookSourceUnit[]; createdAt: string };
const DB_NAME = "ai-guru-textbook-paragraphs";
const STORE = "indexes";

function database():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:"documentId"});};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
async function read(documentId:string):Promise<StoredIndex|null>{
  if(typeof indexedDB==="undefined")return null;
  const db=await database();
  return new Promise((resolve,reject)=>{const request=db.transaction(STORE,"readonly").objectStore(STORE).get(documentId);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);});
}
async function write(index:StoredIndex){
  const db=await database();
  await new Promise<void>((resolve,reject)=>{const request=db.transaction(STORE,"readwrite").objectStore(STORE).put(index);request.onsuccess=()=>resolve();request.onerror=()=>reject(request.error);});
}

export async function ensureTextbookParagraphIndex(documentId:string,file:File,onProgress?:(page:number,total:number)=>void){
  const existing=await read(documentId).catch(()=>null);if(existing?.version===2)return existing;

  const pages=await extractDocumentPages(file);
  // extractDocumentPages() reads the whole PDF in one pass, so we can't
  // report per-page progress the way the old page-by-page loop did — report
  // completion in one step instead.
  onProgress?.(pages.length,pages.length);

  const units=compileTextbookDocument(pages);
  const index:StoredIndex={documentId,version:2,units,createdAt:new Date().toISOString()};
  await write(index);
  return index;
}

export async function resolveLocalParagraph(documentId:string,page:number,paragraph:number){
  const index=await read(documentId).catch(()=>null);
  const units=index?.units||[];
  const onPage=units.filter(u=>u.page===page);
  const exact=onPage[paragraph-1];
  if(!exact)return {found:false as const,paragraphCount:onPage.length};
  // previous/next can cross a page boundary — the same fix as the server's
  // exactParagraph() in lib/rag/store.ts, and for the same reason: the
  // first/last paragraph on a page is often really a continuation of the
  // paragraph on the page next to it.
  const globalIndex=units.indexOf(exact);
  return {
    found:true as const,
    text:exact.text,
    previous:units[globalIndex-1]?.text,
    next:units[globalIndex+1]?.text,
    paragraphCount:onPage.length,
  };
}

export async function deleteTextbookParagraphIndex(documentId:string){
  if(typeof indexedDB==="undefined")return;
  const db=await database();
  await new Promise<void>((resolve,reject)=>{const request=db.transaction(STORE,"readwrite").objectStore(STORE).delete(documentId);request.onsuccess=()=>resolve();request.onerror=()=>reject(request.error);});
}
