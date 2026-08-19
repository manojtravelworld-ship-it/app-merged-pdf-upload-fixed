"use client";

export type OfflineLessonPackage={
  format:"ai-guru-offline-lesson";version:1;exportedAt:string;
  textbook:{id:string;name:string;subject?:string;grade?:string;pages?:number};
  materials:unknown[];paragraphIndex?:unknown;pdf?:{mimeType:string;base64:string};
};

function bytesToBase64(bytes:Uint8Array){let result="";for(let i=0;i<bytes.length;i+=0x8000)result+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(result);}
function base64ToBytes(value:string){const raw=atob(value),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return bytes;}

/** Self-contained, versioned classroom export. It deliberately contains no
 * API key, login token, or cloud credential. */
export async function buildOfflineLessonPackage(input:{textbook:OfflineLessonPackage["textbook"];materials:unknown[];paragraphIndex?:unknown;pdf?:Blob|null}):Promise<OfflineLessonPackage>{
  return{format:"ai-guru-offline-lesson",version:1,exportedAt:new Date().toISOString(),textbook:input.textbook,materials:input.materials,paragraphIndex:input.paragraphIndex,pdf:input.pdf?{mimeType:input.pdf.type||"application/pdf",base64:bytesToBase64(new Uint8Array(await input.pdf.arrayBuffer()))}:undefined};
}
export function downloadOfflineLessonPackage(pkg:OfflineLessonPackage){const safe=pkg.textbook.name.replace(/[^a-z0-9_-]+/gi,"-").replace(/^-|-$/g,"")||"lesson";const url=URL.createObjectURL(new Blob([JSON.stringify(pkg)],{type:"application/vnd.ai-guru.lesson+json"}));const a=document.createElement("a");a.href=url;a.download=`${safe}.ai-guru-lesson`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export async function readOfflineLessonPackage(file:File){const value=JSON.parse(await file.text()) as OfflineLessonPackage;if(value?.format!=="ai-guru-offline-lesson"||value.version!==1||!value.textbook?.id||!Array.isArray(value.materials))throw new Error("This is not a valid AI Guru offline lesson package.");return{...value,pdfBlob:value.pdf?new Blob([base64ToBytes(value.pdf.base64)],{type:value.pdf.mimeType}):undefined};}
