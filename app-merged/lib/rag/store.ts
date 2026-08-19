import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { upstashConfigured } from "../upstash-store";
import { compileTextbookDocument } from "../textbook-source-units";

export type Chunk = { id:string; sourceId?:string; sourceUnit?:number; documentId:string; documentName:string; page:number; pageEnd?:number; text:string; terms:Record<string,number>; math?:any };
export type DocumentRecord = { id:string; name:string; createdAt:string; pages:number; chunks:number; subject?:string; grade?:string; syllabus?:string; sourceLanguage?:string; learningLanguage?:string; mathDiagnostics?:any };
type Store = { documents:DocumentRecord[]; chunks:Chunk[] };
const DATA_DIR = process.env.RAG_DATA_DIR || path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "rag-store.json");
const STOP = new Set("the a an and or of to in is are was were for with on at from by as it this that these those be been being you your we they their can will would should could about into than then also very".split(" "));

// This is a SEPARATE local-file store from lib/firestore-collection.ts's
// students/parents/materials/etc. — it was hitting the exact same
// Vercel read-only-filesystem problem (see upstash-store.ts for the
// full explanation) for anything that touches textbook ingestion/RAG:
// uploading a textbook page, asking a question grounded in one,
// Material Studio generation, and the live doubt session's textbook
// grounding all go through this file.
//
// FIXED a real production freeze: this used to keep EVERY document's
// chunks in ONE Redis key ("rag:store"), rewritten in full on every
// single ingest(). A 141-page textbook alone chunks into thousands of
// paragraph-level records; once a school's library has more than a
// couple of documents, that one JSON blob easily crosses a few MB —
// at which point Upstash's per-request payload ceiling turns every
// upload's final `redis.set(...)` into either a rejected oversized
// request or a very slow one, which is exactly what an "Indexing
// textbook and saving its details…" spinner that never completes
// looks like from the browser. The one-key shape also meant a single
// upload had to read AND rewrite every OTHER document's chunks too,
// so the write only got bigger as the library grew.
//
// Fixed by splitting storage: a small `rag:documents` index (just
// metadata — no chunk text) plus one `rag:chunks:{documentId}` key per
// document. Ingesting a new textbook now only ever writes that ONE
// document's chunks plus the (tiny) index — proportional to the PDF
// just uploaded, never to the whole accumulated library. Local-disk
// mode (no Redis configured) is untouched — still one file, fine for a
// laptop. Every exported function below has the exact same signature
// and return shape as before, so nothing calling this module changes.
const DOCS_KEY = "rag:documents";
const chunksKey = (documentId: string) => `rag:chunks:${documentId}`;

let redisClient: import("@upstash/redis").Redis | null = null;
async function getRedis() {
  if (redisClient) return redisClient;
  const { Redis } = await import("@upstash/redis");
  const url   = process.env.UPSTASH_REDIS_REST_URL   || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  redisClient = new Redis({ url: url!, token: token! });
  return redisClient;
}

// The Upstash REST client has no built-in request timeout — a slow or
// hung network call would otherwise leave a serverless function (and
// the browser spinner waiting on it) hanging until the platform's own
// execution ceiling silently kills it. Wrapping every Redis call here
// means a genuine network problem surfaces as a clear, catchable error
// within a bounded time instead of an indefinite "frozen" upload.
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out ${label} after ${ms / 1000}s. This is usually a temporary network problem — please try again.`)), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

async function loadLocal(): Promise<Store> {
  try { return JSON.parse(await fs.readFile(DB_FILE, "utf8")); } catch { return { documents: [], chunks: [] }; }
}
async function saveLocal(store: Store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DB_FILE, JSON.stringify(store, null, 2));
}

async function loadDocuments(): Promise<DocumentRecord[]> {
  if (upstashConfigured()) {
    const redis = await getRedis();
    return (await withTimeout(redis.get<DocumentRecord[]>(DOCS_KEY), 15000, "loading the textbook list")) || [];
  }
  return (await loadLocal()).documents;
}
async function saveDocuments(documents: DocumentRecord[]) {
  if (upstashConfigured()) {
    const redis = await getRedis();
    await withTimeout(redis.set(DOCS_KEY, documents), 15000, "saving the textbook list");
    return;
  }
  const store = await loadLocal();
  store.documents = documents;
  await saveLocal(store);
}
async function loadChunks(documentId: string): Promise<Chunk[]> {
  if (upstashConfigured()) {
    const redis = await getRedis();
    return (await withTimeout(redis.get<Chunk[]>(chunksKey(documentId)), 15000, "loading this textbook's content")) || [];
  }
  return (await loadLocal()).chunks.filter(c => c.documentId === documentId);
}
async function saveChunks(documentId: string, chunks: Chunk[]) {
  if (upstashConfigured()) {
    const redis = await getRedis();
    await withTimeout(redis.set(chunksKey(documentId), chunks), 30000, "saving this textbook's content");
    return;
  }
  const store = await loadLocal();
  store.chunks = [...store.chunks.filter(c => c.documentId !== documentId), ...chunks];
  await saveLocal(store);
}
async function deleteChunks(documentId: string) {
  if (upstashConfigured()) {
    const redis = await getRedis();
    await withTimeout(redis.del(chunksKey(documentId)), 15000, "deleting this textbook's content");
    return;
  }
  const store = await loadLocal();
  store.chunks = store.chunks.filter(c => c.documentId !== documentId);
  await saveLocal(store);
}
// Only used when a caller genuinely needs every document's chunks at
// once (search() with no documentId). Each document's chunks are still
// fetched as their own small request rather than one giant one — a
// slower fan-out beats a single request too large to succeed.
async function loadAllChunks(): Promise<Chunk[]> {
  if (upstashConfigured()) {
    const docs = await loadDocuments();
    const perDocument = await Promise.all(docs.map(d => loadChunks(d.id)));
    return perDocument.flat();
  }
  return (await loadLocal()).chunks;
}

function tokens(s:string){ return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(x=>x.length>1&&!STOP.has(x)); }
function termMap(s:string){ const m:Record<string,number>={}; for(const t of tokens(s)) m[t]=(m[t]||0)+1; return m; }

export async function ingest(name:string,pages:{page:number;text:string;math?:any}[],metadata:{subject?:string;grade?:string;syllabus?:string;sourceLanguage?:string;learningLanguage?:string}={},mathDiagnostics?:any){
  const id=crypto.randomUUID();
  // Compile the WHOLE document at once (not page-by-page) so a paragraph
  // that a PDF happens to split across a page break is captured as one
  // continuous unit instead of being torn into two unrelated chunks — see
  // compileTextbookDocument()'s doc-comment for the full rationale.
  const mathByPage=new Map(pages.map(p=>[p.page,p.math]));
  const chunks:Chunk[]=compileTextbookDocument(pages).map(unit=>({
    id:crypto.randomUUID(),
    sourceId:unit.sourceId,
    sourceUnit:unit.unit,
    documentId:id,
    documentName:name,
    page:unit.page,
    ...(unit.pageEnd?{pageEnd:unit.pageEnd}:{}),
    text:unit.text,
    terms:termMap(unit.text),
    math:mathByPage.get(unit.page),
  }));
  const doc:DocumentRecord={id,name,createdAt:new Date().toISOString(),pages:pages.length,chunks:chunks.length,subject:metadata.subject||undefined,grade:metadata.grade||undefined,syllabus:metadata.syllabus||undefined,sourceLanguage:metadata.sourceLanguage||undefined,learningLanguage:metadata.learningLanguage||undefined,mathDiagnostics};
  // Write this document's own chunks FIRST, then add it to the index —
  // so a crash/timeout partway through never leaves the index pointing
  // at a document whose chunks were never saved.
  await saveChunks(id, chunks);
  const documents=await loadDocuments();
  documents.unshift(doc);
  await saveDocuments(documents);
  return doc;
}
export async function listDocuments(){ return loadDocuments(); }
export async function deleteDocument(documentId:string){
  const documents=await loadDocuments();
  const exists=documents.some(document=>document.id===documentId);
  if(!exists)return false;
  await saveDocuments(documents.filter(document=>document.id!==documentId));
  await deleteChunks(documentId);
  return true;
}
// Plain first-N chunks for a document, no query scoring — used when a
// caller (e.g. the live doubt session grounding) has a documentId but no
// specific topic yet, so search()'s term-matching would return nothing.
export async function firstChunks(documentId:string,k=6){ return (await loadChunks(documentId)).slice(0,k); }
export async function rangeChunks(documentId:string,pageStart:number,pageEnd:number,k=40){ return (await loadChunks(documentId)).filter(c=>c.page>=pageStart&&c.page<=pageEnd).sort((a,b)=>a.page-b.page).slice(0,k); }
export async function exactParagraph(documentId:string,page:number,paragraph:number){
  // Sorted by page then sourceUnit so "previous"/"next" can cross a page
  // boundary — the first paragraph on a page can have a `previous` that
  // actually lives on the page before it, and the last paragraph on a page
  // can have a `next` that lives on the page after it. Without this, every
  // page edge looked like a hard stop even when the underlying text (via
  // compileTextbookDocument) already treats it as one continuous paragraph
  // flow.
  const all=(await loadChunks(documentId)).sort((a,b)=>a.page-b.page||(a.sourceUnit||0)-(b.sourceUnit||0));
  const units=all.filter(c=>c.page===page);
  const index=paragraph-1;
  if(index<0||index>=units.length)return {found:false as const,page,paragraph,paragraphCount:units.length};
  const exact=units[index];
  const globalIndex=all.indexOf(exact);
  return {found:true as const,page,paragraph,paragraphCount:units.length,exact,previous:all[globalIndex-1],next:all[globalIndex+1]};
}
export async function search(query:string,k=6,documentId?:string){
  const chunks=documentId?await loadChunks(documentId):await loadAllChunks();
  const q=termMap(query); const qterms=Object.keys(q);
  return chunks.map(c=>{ let score=0; for(const t of qterms){ if(c.terms[t]) score+=(1+Math.log(c.terms[t]))*(1+Math.log(q[t])); } const phrase=query.toLowerCase(); if(phrase.length>4&&c.text.toLowerCase().includes(phrase)) score+=8; return {...c,score}; }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,k);
}
