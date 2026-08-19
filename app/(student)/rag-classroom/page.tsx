"use client";
import { useEffect, useRef, useState, useCallback, useMemo, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Upload, Play, Pause, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Square, Send, Layers,
  HelpCircle, MessageCircleQuestion, MousePointer2, Pencil, Highlighter,
  Eraser, Undo2, Redo2, Trash2, Type, Shapes, ZoomIn, ZoomOut, Bookmark,
  Bell, Moon, Sun, Globe, LogOut, StickyNote, Presentation, Map as MapIcon, Maximize2,
  NotebookText, BookOpen, PenSquare, X, ChevronDown, ChevronUp,
  GripVertical, Video, Download,
} from "lucide-react";
import { ClassroomRecorder, downloadClassroomRecording, isClassroomRecordingSupported } from "@/lib/client/classroom-recorder";
import { extractPageText } from "@/lib/client/pdf-text";
import { textbookContext } from "@/lib/textbook-context";
import { classroomProgress } from "@/lib/classroom-progress";
import { pendingDoubt } from "@/lib/pending-doubt";
import { doubtAnswerPlan, subscribeDoubtWhiteboard } from "@/lib/doubt-whiteboard";
import { getOrRenderManimLesson, type ManimLessonAsset } from "@/lib/manim-lesson-pipeline";
import { generateVisualAnimationSpec } from "@/lib/visual-learning-engine-client";
import VisualAnimationPlayer, { type VisualAnimationSpec } from "@/components/visual/VisualAnimationPlayer";
import { savePdf, getPdfUrl, getPdfFile, deletePdf } from "@/lib/client/pdf-store";
import { renderPdfPagesToDataUrls } from "@/lib/client/pdf-page";
import { isDriveConfigured, requestStudentDriveAccess, uploadToStudentDrive } from "@/lib/student-drive";
import { fetchGrounding } from "@/lib/client-material-generation";
import { generateWithSelectedAI, compactTextbookContext } from "@/lib/client-ai-router";
import { studentSession } from "@/lib/student-session";
import { restoreStudentSession } from "@/lib/client/restore-student-session";
import { safeStringify } from "@/lib/safe-storage";
import { SUPPORTED_LANGUAGES } from "@/lib/languages";
import { getSpeechLang, loadSpeechVoices, selectFemaleVoice, primeSpeechEngine, speakChunked, hasVoiceFor, minDisplayDurationMs, type ChunkedSpeechHandle } from "@/lib/web-speech";
import { callGeminiTtsClient, studentKey } from "@/lib/student-key";
import { decodeBytes, decodeAudioData } from "@/lib/gemini-live";
import { getCachedTtsAudio, setCachedTtsAudio, hashCacheKey } from "@/lib/client/tts-cache";
import { teachingLanguageInstruction, type TeachingStyle } from "@/lib/language-preferences";
import { RagClassroomSidebar } from "@/components/RagClassroomSidebar";
import { deleteOfflineMaterial, listOfflineMaterials } from "@/lib/offline-materials";
import { buildPreparedTeachingPack } from "@/lib/prepared-teaching-pack";
import { DrawableCanvas, type DrawTool, type DrawableCanvasHandle } from "@/components/DrawableCanvas";
import { DiagramRenderer } from "@/components/visuals/DiagramRenderer";
import { LiveVisualizationPlayer } from "@/components/visuals/LiveVisualizationPlayer";
import { fallbackVisual } from "@/lib/visual-generation";
import { findSceneIndexForPage as findSceneIndexForPageImpl } from "@/lib/scene-page-sync";
import {
  defaultPanelLayout, clampRectToCanvas, bringToFront,
  loadPanelLayout, savePanelLayout, resetPanelLayout,
  type PanelLayout, type PanelRect,
} from "@/lib/client/panel-layout";
import { FloatingPanel } from "@/components/FloatingPanel";
import { ensureMathematicsWhiteboardPlan, normalizeWhiteboardPlan, planFromBoardLines, rightTriangleRootSolution, twoItemPriceSolution } from "@/lib/whiteboard-commands";
import { hasValidSession, redirectToLogin, isSessionExpiredResponse } from "@/lib/client/verify-session";
import { PptSlideDeck } from "@/components/materials/PptSlideDeck";
import { McqQuizDeck } from "@/components/materials/McqQuizDeck";
import { extractMarkedFormula, stripFormulaMarkers, tokenizeMathFormula } from "@/lib/math-tokenizer";
import { piperTTS } from "@/lib/client/piper-tts";
import { whiteboardContext } from "@/lib/whiteboard-context";
import { ensureTextbookParagraphIndex, deleteTextbookParagraphIndex } from "@/lib/client/textbook-paragraph-index";
import { audioSession } from "@/lib/client/audio-session";
import { ClassroomPlaybackEngine, type ClassroomPlaybackAction, type ClassroomPlaybackState } from "@/lib/classroom-playback-engine";
import {
  ClassroomPlaybackEngine as UnitTeachingEngine,
  type ClassroomParagraph as UnitTeachingParagraph,
  type HistoryEntry as UnitTeachingHistoryEntry,
} from "@/lib/playback/classroom-engine";
import { TeachingHistoryPanel } from "@/components/TeachingHistoryPanel";
import { useClassroomEngine } from "@/hooks/useClassroomEngine";

const WhiteboardCommandEngine = dynamic(() => import("@/components/WhiteboardCommandEngine"), { ssr: false });
// Pre-rendered Manim video for the paragraph-explanation phase only.
// Doubt-answering (doubtBoard) always stays on WhiteboardCommandEngine
// above — see MANIM_INTEGRATION_PLAN.md for why.
const WhiteboardManimPlayer = dynamic(() => import("@/components/WhiteboardManimPlayer"), { ssr: false });

type Doc = { id: string; name: string; pages: number; chunks: number; subject?: string; grade?: string; syllabus?: string; sourceLanguage?: string; learningLanguage?: string };
type ChapterQuestion = { id: string; question: string; options: string[]; correctIndex: number; explanation?: string; bloomsLevel?: string };
type Scene = { type: string; phase?: "read" | "explain" | "solve" | "unit"; title: string; narration: string; narrationLanguage?: string; sourceLanguage?: string; sourceNarration?: string; explanationNarration?: string; solveNarration?: string; board: string[]; question: string; sourcePage?: number; sourceIds?: string[]; spotlight?: string; visual?: unknown; visualizationPlan?: unknown; whiteboardCommands?: unknown; chapterEnd?: boolean; chapterId?: string; chapterTitle?: string; chapterQuestions?: ChapterQuestion[]; paragraphUnits?: { page:number; paragraph:number; sourceId:string; tag:string; source: string; explanation: string; solve: string }[] };
type BoardHistoryEntry={id:string;title:string;lines:string[];kind:"lesson"|"doubt";sourcePage?:number;completedLanguages?:Array<"english"|"malayalam">};
type BoardAreaSelection={id:string;x:number;y:number;width:number;height:number;lines:string[]};
type LanguagePass="english"|"malayalam"|"both";

type CenterTab = "teacher" | "doubts" | "notes" | "summary";
type ThreadMsg = { role: "student" | "ai"; text: string };
type RepeatLanguage = "english" | "malayalam" | "both";
type ClassroomActionPayload =
  | { kind:"source"; text:string; language:string; tag:string }
  | { kind:"board"; plan:any; language:"english"|"malayalam"; title:string }
  | { kind:"transition"; paragraph?:number };

// materialType values match the `specs` keys in
// app/api/material-studio/generate/route.ts. There is no dedicated
// "worksheet" or "mind map" spec in that route yet, so those two cards
// use the closest existing spec (web_lesson / knowledge_base) — noted
// honestly rather than silently invented.
const MATERIAL_CARDS = [
  { key: "notes", label: "Smart Notes", materialType: "memory", icon: StickyNote },
  { key: "ppt", label: "PPT Slides", materialType: "ppt", icon: Presentation },
  { key: "quiz", label: "MCQ Quiz", materialType: "quiz_bank", icon: HelpCircle },
  { key: "flashcards", label: "Flashcards", materialType: "flashcards", icon: Layers },
  { key: "worksheet", label: "Worksheet", materialType: "personalized", icon: NotebookText },
  { key: "mindmap", label: "Mind Map", materialType: "knowledge_base", icon: MapIcon },
  { key: "book", label: "Interactive Book", materialType: "interactive_book", icon: BookOpen },
  { key: "revision", label: "Revision Notes", materialType: "revision_notes", icon: StickyNote },
  { key: "lessonplan", label: "Lesson Plan", materialType: "classroom", icon: Presentation },
  { key: "script", label: "Teaching Script", materialType: "discussion", icon: MessageCircleQuestion },
  { key: "boardcommands", label: "Whiteboard Commands", materialType: "whiteboard", icon: PenSquare },
] as const;

const UI_STRINGS: Record<string, Record<string, string>> = {
  english: { liveClass: "Live Class", endClass: "End Class", textSize: "Text Size", boardStyle: "Board Style", teachingStyle: "Teaching Style" },
  malayalam: { liveClass: "തത്സമയ ക്ലാസ്", endClass: "ക്ലാസ് അവസാനിപ്പിക്കുക", textSize: "ടെക്സ്റ്റ് വലുപ്പം", boardStyle: "ബോർഡ് ശൈലി", teachingStyle: "അധ്യാപന ശൈലി" },
  hindi: { liveClass: "लाइव क्लास", endClass: "क्लास समाप्त करें", textSize: "टेक्स्ट आकार", boardStyle: "बोर्ड शैली", teachingStyle: "शिक्षण शैली" },
};
// Any language not in UI_STRINGS honestly falls back to English chrome
// text rather than showing untranslated placeholders.
function t(lang: string, key: string): string {
  return UI_STRINGS[lang]?.[key] || UI_STRINGS.english[key] || key;
}

function teachingUnitTag(unit: any, index: number, fallbackPage = 1): string {
  const existing = String(unit?.tag ?? "").trim();
  if (existing && !/^(?:undefined|null)(?:\b|\s|·)/i.test(existing)) return existing;
  const page = Math.max(1, Number(unit?.page || fallbackPage || 1));
  const paragraph = Math.max(1, Number(unit?.paragraph || index + 1));
  return `Page ${page} · Paragraph ${paragraph}`;
}

function safeBoardLine(value: unknown): string {
  const text = String(value ?? "").trim();
  return !text || /^(?:undefined|null)(?:\b|\s|·)/i.test(text) ? "" : text;
}

function compactPageRanges(pages:number[]){
  const sorted=[...new Set(pages.filter(page=>Number.isInteger(page)&&page>0))].sort((a,b)=>a-b);
  const ranges:string[]=[];
  for(let index=0;index<sorted.length;index++){
    const start=sorted[index];let end=start;
    while(index+1<sorted.length&&sorted[index+1]===end+1){end=sorted[++index];}
    ranges.push(start===end?String(start):`${start}–${end}`);
  }
  return ranges.join(", ");
}

function isBoardNavigationLabel(value: unknown): boolean {
  return /^Page\s+\d+\s*·\s*Paragraph\s+\d+\s*·\s*(?:English|Malayalam)$/i.test(String(value ?? "").trim());
}

function sourceGroundedWhiteboardPlan(plan: any, sourceText: string | undefined) {
  if (!plan || !sourceText) return plan;
  const commands = Array.isArray(plan?.commands) ? plan.commands : [];
  const boardText = commands.map((command:any) => [command?.text, command?.narration].filter(Boolean).join(" ")).join(" ");
  const sourceNumbers = new Set(String(sourceText).match(/-?\d+(?:\.\d+)?/g) || []);
  const boardNumbers = boardText.match(/-?\d+(?:\.\d+)?/g) || [];
  return boardNumbers.some((number:string) => !sourceNumbers.has(number)) ? undefined : plan;
}

function malayalamPlanForScene(scene:Scene){
  const grounded=[
    ...(scene.board||[]),
    scene.sourceNarration,
    scene.explanationNarration,
    ...(scene.paragraphUnits||[]).flatMap(unit=>[unit.source,unit.explanation,unit.solve]),
  ].filter((line):line is string=>Boolean(line));
  const verified=twoItemPriceSolution(grounded);
  if(verified)return planFromBoardLines(verified.malayalamLines);
  const verifiedTriangle=rightTriangleRootSolution(grounded);
  if(verifiedTriangle)return planFromBoardLines(verifiedTriangle.malayalamLines);
  const seen=new Set<string>();
  const translated=(scene.paragraphUnits||[])
    .flatMap((unit,index)=>[`${teachingUnitTag(unit,index,scene.sourcePage)} · Malayalam`,unit.explanation,unit.solve])
    .map(safeBoardLine)
    .filter((line):line is string=>Boolean(line)&&/[\u0D00-\u0D7F]/.test(line))
    .filter(line=>{const key=line.replace(/\s+/g," ").trim();if(seen.has(key))return false;seen.add(key);return true;});
  // Never use an English narration as the fallback for the Malayalam pass.
  // That previously caused the English lesson to be spoken a second/third
  // time while the state machine claimed it was teaching Malayalam.
  const malayalamNarration=[scene.explanationNarration,scene.narration]
    .map(safeBoardLine)
    .find(line=>/[\u0D00-\u0D7F]/.test(line));
  return planFromBoardLines(translated,malayalamNarration);
}

function sceneSourceFingerprint(scene:Scene|undefined){
  if(!scene)return "";
  const source=[
    scene.sourceNarration,
    ...(scene.paragraphUnits||[]).map(unit=>unit.source),
  ].filter(Boolean).join(" ")|| (scene.board||[]).filter(line=>!/[\u0D00-\u0D7F]/.test(line)).join(" ");
  return source.toLowerCase().replace(/[^a-z0-9=+\-*/]+/g," ").replace(/\s+/g," ").trim();
}

function isRepeatedTeachingScene(current:Scene,candidate:Scene|undefined){
  if(!candidate)return false;
  const currentText=sceneSourceFingerprint(current);
  const candidateText=sceneSourceFingerprint(candidate);
  if(!currentText||!candidateText)return false;
  // Only skip a genuinely identical source scene. A later formula/problem
  // often repeats the preceding paragraph as context and then adds the next
  // derivation. The old substring rule classified that legitimate extension
  // as a duplicate, causing Continue to jump over it (sometimes to lesson
  // completion). Identical fingerprints still remove true generated copies.
  return currentText===candidateText;
}

function whiteboardPlanLines(plan:any):string[]{
  return Array.isArray(plan?.commands)?plan.commands
    .filter((command:any)=>command?.action==="write"&&String(command?.text||"").trim())
    .map((command:any)=>String(command.text).replace(/::/g,"").trim()):[];
}
function pairedTeachingLines(englishPlan:any,malayalamPlan:any):string[]{
  const english=whiteboardPlanLines(englishPlan).filter(line=>!/[\u0D00-\u0D7F]/.test(line));
  const malayalam=whiteboardPlanLines(malayalamPlan).filter(line=>/[\u0D00-\u0D7F]/.test(line));
  return [
    ...(english.length?["ENGLISH",...english]:[]),
    ...(malayalam.length?["MALAYALAM TRANSLATION",...malayalam]:[]),
  ];
}
function singleLanguageTeachingLines(plan:any,language:"english"|"malayalam"):string[]{
  const lines=whiteboardPlanLines(plan).filter(line=>language==="malayalam"?/[ഀ-ൿ]/.test(line):!/[ഀ-ൿ]/.test(line));
  return lines.length?[language==="malayalam"?"MALAYALAM TRANSLATION":"ENGLISH",...lines]:[];
}
function recentBoardsFromLesson(activeLesson:any,throughScene:number):BoardHistoryEntry[]{
  const byId=new Map<string,BoardHistoryEntry>();
  const scenes=Array.isArray(activeLesson?.scenes)?activeLesson.scenes.slice(0,Math.max(0,throughScene)+1):[];
  for(const item of scenes){
    const plan=normalizeWhiteboardPlan(item?.whiteboardCommands,Array.isArray(item?.board)?item.board:[],item?.explanationNarration||item?.solveNarration||item?.narration);
    const englishLines=(item?.paragraphUnits||[]).flatMap((unit:any,index:number)=>[
      `${teachingUnitTag(unit,index,item?.sourcePage)} · English`,unit?.source,
    ]).map(safeBoardLine).filter(Boolean);
    const englishPlan=planFromBoardLines(englishLines.length?englishLines:[item?.sourceNarration||item?.title]);
    const lines=pairedTeachingLines(englishPlan,plan);if(!lines.length)continue;
    const id=`lesson-${Number(item?.sourcePage||0)}-${item?.title||"Lesson"}`;
    byId.set(id,{id,title:item?.title||"Solved problem",lines,kind:"lesson",sourcePage:Number(item?.sourcePage||0)||undefined});
  }
  return Array.from(byId.values()).slice(-5);
}

export default function RagClassroom() {
  const router = useRouter();
  const [profile, setProfile] = useState<any>(null);
  const [mounted, setMounted] = useState(false);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [doc, setDoc] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploadSubject, setUploadSubject] = useState("");
  const [uploadGrade, setUploadGrade] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [selectionNotice, setSelectionNotice] = useState<{
    kind: "loading" | "success" | "error";
    message: string;
  } | null>(null);
  // Separate from `status` (a small, easy-to-miss dim text line) —
  // this drives a prominent, dismissible banner shown BEFORE a class
  // starts if the teaching language has no voice on this device, so
  // the student knows upfront why narration will be silent instead of
  // discovering it scene-by-scene mid-class with no clear explanation.
  const [voiceWarning, setVoiceWarning] = useState<{ message: string; installUrl: string } | null>(null);
  const [topic, setTopic] = useState("");
  const [lesson, setLesson] = useState<any>(null);
  const [resumePrompt,setResumePrompt]=useState<{
    documentId:string;updatedAt:string;scene:number;page:number;unitIndex:number;
    stage:"source"|"translation"|"board";title:string;
  }|null>(null);

  const sanitize = (obj: any, visited = new WeakSet()): any => {
    if (typeof obj !== 'object' || obj === null) return obj;
    if (visited.has(obj)) return "[Circular]";
    visited.add(obj);
    if (Array.isArray(obj)) return obj.map(o => sanitize(o, visited));
    const newObj: any = {};
    for (const key in obj) {
      const value = obj[key];
      // Omit React elements
      if (value && typeof value === 'object' && value.$$typeof && typeof value.$$typeof === 'symbol') continue;
      // Omit DOM nodes
      if (value && typeof value === 'object' && value.nodeType && typeof value.nodeType === 'number') continue;
      // Recursively sanitize
      newObj[key] = sanitize(value, visited);
    }
    return newObj;
  };

  const setLessonSafe = (newLesson: any) => {
    setLesson(sanitize(newLesson));
  };
  const [scene, setScene] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [classStarted, setClassStarted] = useState(false);
  const [playbackState,setPlaybackState]=useState<ClassroomPlaybackState>("stopped");
  // Last 5 completed paragraphs (English read, whiteboard explanation,
  // Malayalam explanation) across the whole session, for the scroll-up
  // review panel. Accumulated across scene boundaries here rather than
  // trusted from any single engine instance's own internal buffer, since
  // a fresh UnitTeachingEngine is created per scene (see playSceneAt).
  const [teachingHistory,setTeachingHistory]=useState<UnitTeachingHistoryEntry[]>([]);
  const [chapterTest, setChapterTest] = useState<{ sceneIndex: number; chapterId: string; chapterTitle: string; questions: ChapterQuestion[] } | null>(null);
  const [chapterAnswers, setChapterAnswers] = useState<Record<string, number>>({});
  const [chapterResult, setChapterResult] = useState<{ score: number; total: number; percentage: number; passed: boolean } | null>(null);
  const [teachingSpeed, setTeachingSpeed] = useState(0.85);
  const [boardWritingSpeed, setBoardWritingSpeed] = useState(0.7);
  const playbackRunRef = useRef(0);
  const orderedPlaybackRef = useRef<ClassroomPlaybackEngine<ClassroomActionPayload> | UnitTeachingEngine | null>(null);
  const playbackActionIndexRef = useRef(0);
  const [playbackActionIndex,setPlaybackActionIndex]=useState(0);
  // The board must never start narrating merely because the page mounted.
  // Playback is enabled explicitly by the lesson state machine.
  const [boardPlaying, setBoardPlaying] = useState(false);
  const [boardSyncToken, setBoardSyncToken] = useState(0);
  const [boardLanguageMode,setBoardLanguageMode]=useState<"english"|"malayalam">("english");
  // Pre-rendered Manim asset for the CURRENT paragraph unit's explanation
  // phase, or null if it isn't ready yet (still rendering, no Brain1 key,
  // or render failed) — null means "fall through to WhiteboardCommandEngine
  // exactly as before", never a blank pane. Keyed loosely by paragraph text
  // itself (see manim-lesson-pipeline's own hash-based cache), so this only
  // needs to track "what's ready right now", not identity/versioning.
  const [manimAsset,setManimAsset]=useState<ManimLessonAsset|null>(null);
  const manimRequestRef=useRef<string|null>(null);
  // Optional browser-native Visual Learning Engine orchestration
  // it becomes the primary math visual path; the existing Manim/Konva pipeline
  // remains the automatic fallback so classroom playback never depends on it.
  const [visualAnimationSpec,setVisualAnimationSpec]=useState<VisualAnimationSpec|null>(null);
  const visualRequestRef=useRef<string|null>(null);
  // Bind the exact plan to the active playback pass. Deriving it indirectly
  // from boardLanguageMode allowed React state batching to restart the prior
  // English plan when the Malayalam pass began.
  const [playbackBoardPlan,setPlaybackBoardPlan]=useState<any|null>(null);
  // Permanent engine cursor; this ref only bridges it to the existing
  // WhiteboardCommandEngine completion callback.
  const boardCompleteRef = useRef<() => void>(() => {});
  const activeUnitIndexRef = useRef(0);
  const narrationStageRef = useRef<"source" | "translation" | "board">("source");
  // Free drag-and-drop repositioning for the three main panels
  // (textbook, notes, whiteboard). Deliberately only enabled above a
  // width threshold — free-floating windows are a genuinely poor fit
  // for the small touchscreens this app targets; below the threshold
  // this falls straight through to the original, proven static grid
  // layout (see FloatingPanel's floatingEnabled=false path), not a
  // worse or disabled version of the new one.
  const FLOATING_MIN_WIDTH = 1024;
  const hasParagraphLesson = Boolean(lesson?.scenes?.some((sc:any) => (sc.paragraphUnits || []).length));

  // Prepared paragraph lessons use one persistent engine for the WHOLE lesson.
  // Legacy scene playback remains available only for old lessons without
  // paragraphUnits, so the live prepared-class path no longer rebuilds an
  // engine at every scene boundary.
  const classroomEngine = useClassroomEngine({
    documentId: doc,
    scenes: lesson?.scenes ?? undefined,
    speak: async (text, phase, paragraph, signal) => {
      const owner = lesson?.scenes?.find((sc:any) =>
        (sc.paragraphUnits || []).some((u:any) => u.page === paragraph.page && u.paragraph === paragraph.paragraph)
      );
      const unitIndex = owner?.paragraphUnits?.findIndex((u:any) =>
        u.page === paragraph.page && u.paragraph === paragraph.paragraph
      ) ?? 0;
      activeUnitIndexRef.current = Math.max(0, unitIndex);
      setActiveUnitIndex(activeUnitIndexRef.current);
      narrationStageRef.current = phase === "source" ? "source" : "translation";
      setSpeaking(true);
      await new Promise<void>(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          setSpeaking(false);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        signal.addEventListener("abort", finish, { once: true });
        const language = phase === "source" ? (owner?.sourceLanguage || sourceLanguage) : teachingLanguage;
        if (phase === "malayalam") {
          // Human-teacher sequence: PDF read -> English whiteboard explanation
          // -> Malayalam translation. Keep the English board + its diagrams/charts
          // mounted while Malayalam is spoken; never swap in a second visual.
          setBoardPlaying(false);
          setBoardLanguageMode("english");
          setStatus(`${paragraph.page}:${paragraph.paragraph} · Malayalam translation — same diagram/chart remains on the board.`);
        }
        void narrate(text, finish, language, false, phase !== "source");
      });
    },
    writeBoard: async (text, paragraph, signal) => {
      const owner = lesson?.scenes?.find((sc:any) =>
        (sc.paragraphUnits || []).some((u:any) => u.page === paragraph.page && u.paragraph === paragraph.paragraph)
      );
      if (!owner) return;
      const unit = owner.paragraphUnits?.find((u:any) => u.page === paragraph.page && u.paragraph === paragraph.paragraph);
      // Whiteboard plans are structured objects. Re-derive the plan from the
      // paragraph's owning scene here instead of forcing a string through the
      // engine contract; shape/line commands therefore cannot be silently lost.
      const grounded = [unit?.source, unit?.englishExplanation, unit?.solve, unit?.explanation, ...(owner.board || [])].filter(Boolean);
      const candidatePlan = ensureMathematicsWhiteboardPlan(
        sourceGroundedWhiteboardPlan(owner.whiteboardCommands, unit?.source || owner.sourceNarration),
        grounded as string[],
        text,
      );
      // During the English explanation pass, every visible board word must be
      // the word the teacher voice speaks. Legacy/generated plans can contain
      // Malayalam command text, so reject those here and deterministically
      // rebuild the board from the English solve script. Diagrams/charts are
      // rendered by the paired visual panel and therefore remain unchanged.
      const candidateLines = whiteboardPlanLines(candidatePlan);
      const plan = /[\u0D00-\u0D7F]/.test(candidateLines.join(" "))
        ? planFromBoardLines([text].filter(Boolean), text)
        : candidatePlan;
      setPlaybackBoardPlan(plan);
      // English explanation is the authoritative board pass. The same board
      // remains visible during the following Malayalam translation; do not
      // rebuild it or switch it to an unrelated Malayalam plan.
      setBoardLanguageMode("english");
      setBoardPlaying(true);
      setSpeaking(true);
      setBoardSyncToken(v => v + 1);
      await new Promise<void>(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          setBoardPlaying(false);
          setSpeaking(false);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        boardCompleteRef.current = finish;
        signal.addEventListener("abort", finish, { once: true });
        window.setTimeout(finish, 180000);
      });
    },
    onPageChange: pageNumber => {
      setPageNum(Math.max(1, Number(pageNumber)));
      const matched = findSceneIndexForPageImpl(lesson?.scenes, pageNumber);
      if (matched >= 0) setScene(matched);
    },
  });

  // For prepared lessons the engine is the only playback state truth.
  useEffect(() => {
    if (!hasParagraphLesson) return;
    const playing = classroomEngine.mode === "playing";
    const paused = classroomEngine.mode === "paused";
    setPlaybackState(playing ? "playing" : paused ? "paused" : "stopped");
    setClassStarted(playing || paused);
    setSpeaking(playing);
    setBoardPlaying(playing && classroomEngine.currentPhase === "board");
  }, [hasParagraphLesson, classroomEngine.mode, classroomEngine.currentPhase]);

  const [panelCanvasSize, setPanelCanvasSize] = useState({ w: 1200, h: 700 });
  const [floatingEnabled, setFloatingEnabled] = useState(false);
  const [panelLayout, setPanelLayout] = useState<PanelLayout>(() => defaultPanelLayout({ w: 1200, h: 700 }));
  const [detachedPanel, setDetachedPanel] = useState<"notes" | "whiteboard" | null>(null);
  const panelCanvasRef = useRef<HTMLDivElement | null>(null);
  const whiteboardHostRef = useRef<HTMLDivElement | null>(null);
  const [whiteboardViewportWidth, setWhiteboardViewportWidth] = useState(520);
  const boardNarrationEnabledRef = useRef(false);
  // Exactly one audio path may own the classroom voice. Full paragraph
  // narration takes priority; whiteboard line TTS stays silent until it ends.
  const narrationActiveRef = useRef(false);
  const boardNarrationLanguageRef = useRef<string | null>(null);
  const pendingComprehensionAdvanceRef = useRef<(() => void) | null>(null);
  const [comprehensionPrompt, setComprehensionPrompt] = useState<{
    title: string;
    choosingLanguage: boolean;
    sceneIndex: number;
  } | null>(null);
  const [pageTransition, setPageTransition] = useState<{ from: number; to: number } | null>(null);
  const [languageTransition, setLanguageTransition] = useState<{ paragraph?: number } | null>(null);
  const [floatingControlsPosition,setFloatingControlsPosition]=useState<{x:number;y:number}|null>(null);
  const floatingControlsDragRef=useRef<{pointerId:number;offsetX:number;offsetY:number}|null>(null);

  const clampFloatingControls=(x:number,y:number)=>({
    x:Math.max(8,Math.min(x,Math.max(8,window.innerWidth-Math.min(430,window.innerWidth-16)))),
    y:Math.max(8,Math.min(y,Math.max(8,window.innerHeight-72))),
  });
  function beginFloatingControlsDrag(event:ReactPointerEvent<HTMLButtonElement>){
    const panel=event.currentTarget.parentElement;
    if(!panel)return;
    const rect=panel.getBoundingClientRect();
    floatingControlsDragRef.current={pointerId:event.pointerId,offsetX:event.clientX-rect.left,offsetY:event.clientY-rect.top};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveFloatingControls(event:ReactPointerEvent<HTMLButtonElement>){
    const drag=floatingControlsDragRef.current;
    if(!drag||drag.pointerId!==event.pointerId)return;
    setFloatingControlsPosition(clampFloatingControls(event.clientX-drag.offsetX,event.clientY-drag.offsetY));
  }
  function finishFloatingControlsDrag(event:ReactPointerEvent<HTMLButtonElement>){
    if(floatingControlsDragRef.current?.pointerId!==event.pointerId)return;
    floatingControlsDragRef.current=null;
    try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}
    setFloatingControlsPosition(position=>{
      if(position)try{localStorage.setItem("ai-guru-floating-class-controls",JSON.stringify(position));}catch{}
      return position;
    });
  }

  useEffect(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem("ai-guru-floating-class-controls")||"null");
      if(Number.isFinite(saved?.x)&&Number.isFinite(saved?.y))setFloatingControlsPosition(clampFloatingControls(saved.x,saved.y));
    }catch{}
  // Position is restored once; resize clamping is handled below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  useEffect(()=>{
    const keepVisible=()=>setFloatingControlsPosition(position=>position?clampFloatingControls(position.x,position.y):position);
    window.addEventListener("resize",keepVisible);
    return()=>window.removeEventListener("resize",keepVisible);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  useEffect(() => {
    function measure() {
      setFloatingEnabled(window.innerWidth >= FLOATING_MIN_WIDTH);
      const el = panelCanvasRef.current;
      const w = el?.clientWidth || Math.min(1400, window.innerWidth - 48);
      const h = Math.max(560, window.innerHeight - 260);
      setPanelCanvasSize({ w, h });
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    const host=whiteboardHostRef.current;
    if(!host)return;
    const measure=()=>setWhiteboardViewportWidth(Math.max(300,host.clientWidth));
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(host);
    return()=>observer.disconnect();
  }, [floatingEnabled]);

  useEffect(() => {
    setPanelLayout(current => Object.fromEntries(
      Object.entries(current).map(([id, rect]) => [id, clampRectToCanvas(rect, panelCanvasSize)])
    ));
  }, [panelCanvasSize]);

  useEffect(() => {
    const saved = loadPanelLayout();
    setPanelLayout(saved && saved.textbook && saved.notes && saved.whiteboard ? saved : defaultPanelLayout(panelCanvasSize));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updatePanelRect = useCallback((id: string, rect: PanelRect) => {
    setPanelLayout(prev => ({ ...prev, [id]: rect }));
  }, []);

  // Debounced persistence — a drag fires updatePanelRect on every
  // pointermove (potentially dozens of times a second); writing to
  // localStorage that often would be wasteful for no benefit, since
  // only the FINAL position after the student lets go actually matters.
  useEffect(() => {
    const timer = window.setTimeout(() => savePanelLayout(panelLayout), 400);
    return () => window.clearTimeout(timer);
  }, [panelLayout]);

  const focusPanel = useCallback((id: string) => {
    setPanelLayout(prev => bringToFront(prev, id));
  }, []);

  function resetPanels() {
    resetPanelLayout();
    setPanelLayout(defaultPanelLayout(panelCanvasSize));
  }

  function maximizeWhiteboard() {
    setPanelLayout(current => {
      const maxZ=Math.max(1,...Object.values(current).map(rect=>rect.z));
      return {...current,whiteboard:clampRectToCanvas({x:8,y:0,w:Math.max(320,panelCanvasSize.w-16),h:panelCanvasSize.h,z:maxZ+1},panelCanvasSize)};
    });
  }
  // Which paragraph unit (see lib/paragraph-units.ts) is currently
  // playing within the active scene — drives the on-screen split view
  // (English source above, Malayalam explanation below) so the text a
  // student sees follows the SAME paragraph the audio is currently on,
  // instead of showing the whole scene's text as one static block
  // while narration progresses through it underneath.
  const [activeUnitIndex, setActiveUnitIndex] = useState(0);
  const [pageNum, setPageNum] = useState(1);

  // NOTE: progress is now written by exactly one live source while a class
  // is playing — the playback engine's onCursor callback below, which has
  // the true, synchronous cursor position. A second effect used to also
  // write classroomProgress here from React *state* (activeUnitIndex,
  // playbackActionIndex), which settles a render tick later than the
  // engine's own ref-driven write. That let a stale snapshot overwrite a
  // newer one after the cursor had already moved on, which is what made
  // the class appear to "snap back" to an earlier paragraph/page. The
  // beforeunload handler below still captures a final checkpoint from the
  // live refs when the tab closes.

  useEffect(()=>{
    const saveBeforeExit=()=>{
      if(!doc||!lesson?.scenes?.length)return;
      classroomProgress.set(doc,{scene,page:pageNum,unitIndex:activeUnitIndexRef.current,narrationStage:narrationStageRef.current,playbackActionIndex:playbackActionIndexRef.current,boardLanguageMode,teachingSpeed,boardWritingSpeed,classWasActive:classStarted});
    };
    window.addEventListener("beforeunload",saveBeforeExit);
    return()=>window.removeEventListener("beforeunload",saveBeforeExit);
  },[doc,lesson,scene,pageNum,boardLanguageMode,teachingSpeed,boardWritingSpeed,classStarted]);
  const [question, setQuestion] = useState("");
  const [thread, setThread] = useState<ThreadMsg[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  // Replaces the rendered PDF page image in the "Textbook" panel — the
  // classroom now shows the same extracted text the teaching engine
  // itself reads from, instead of a picture of the page. Native browser
  // text selection (captureSelection() above) also works properly on
  // this, unlike on a rendered image.
  const [currentPageText, setCurrentPageText] = useState<string>("");
  const [currentPageTextLoading, setCurrentPageTextLoading] = useState(false);
  // Downloadable video recording — see lib/client/classroom-recorder.ts for
  // why this captures the tab (video + audio) instead of the whiteboard
  // canvas alone.
  const classroomRecorderRef = useRef<ClassroomRecorder | null>(null);
  const [recordingState, setRecordingState] = useState<"idle" | "requesting" | "recording" | "stopping" | "error">("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [notes, setNotes] = useState<any>(null);
  const notesLoading = false;
  const [centerTab, setCenterTab] = useState<CenterTab>("teacher");
  const [reviewNotesOpen, setReviewNotesOpen] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [driveStatus, setDriveStatus] = useState<Record<string, string>>({});
  const [sourceLanguage, setSourceLanguage] = useState("english");
  const [teachingLanguage, setTeachingLanguage] = useState("malayalam");
  const [materialLanguage, setMaterialLanguage] = useState("english");
  const [teachingStyle, setTeachingStyle] = useState<TeachingStyle>("target_with_english_terms");

  // Bottom "Study Materials Created" strip.
  const [materials, setMaterials] = useState<Record<string, { data?: any; loading?: boolean; error?: string; recordId?: string }>>({});
  const [selectedMaterialLabel, setSelectedMaterialLabel] = useState("");
  const [selectedMaterialKey, setSelectedMaterialKey] = useState("");
  const [materialsPaneCollapsed, setMaterialsPaneCollapsed] = useState(false);
  const materialReturnRef = useRef<{lesson:any;topic:string;scene:number;page:number;notes:any;centerTab:CenterTab}|null>(null);
  const [doubtBoard, setDoubtBoard] = useState<{question:string;answer:string;visual?:unknown}|null>(null);
  const doubtBoardRef = useRef<{question:string;answer:string;visual?:unknown}|null>(null);
  const [boardHistory,setBoardHistory]=useState<BoardHistoryEntry[]>([]);
  const [reviewBoardId,setReviewBoardId]=useState<string|null>(null);
  const boardHistoryEndRef=useRef<HTMLDivElement|null>(null);
  const liveBoardStartRef=useRef<HTMLDivElement|null>(null);
  const currentBoardWorkRef=useRef<HTMLDivElement|null>(null);
  const [boardAreaSelectionMode,setBoardAreaSelectionMode]=useState(false);
  const [boardAreaSelections,setBoardAreaSelections]=useState<BoardAreaSelection[]>([]);
  const [boardAreaDraft,setBoardAreaDraft]=useState<{startX:number;startY:number;x:number;y:number;width:number;height:number}|null>(null);

  useEffect(() => subscribeDoubtWhiteboard(detail => {
    if (detail.kind === "start") {
      setReviewNotesOpen(false);
      setDetachedPanel(current => current === "notes" ? null : current);
      doubtBoardRef.current=null;
      setDoubtBoard(null);
      setBoardPlaying(false);
      return;
    }
    if (detail.kind === "answer" && detail.answer) {
      const next={ question: detail.question || "Student doubt", answer: detail.answer, visual: detail.visual };
      if(doubtBoardRef.current?.answer===detail.answer){
        doubtBoardRef.current=next;setDoubtBoard(next);
        return;
      }
      const doubtLines=whiteboardPlanLines(doubtAnswerPlan(detail.answer));
      setBoardHistory(current=>[...current,{id:`doubt-${Date.now()}`,title:"Gemini Doubt Clearing",lines:doubtLines,kind:"doubt" as const}].slice(-6));
      doubtBoardRef.current=next;setDoubtBoard(next);
      setBoardSyncToken(value => value + 1);
      setBoardPlaying(true);
      setStatus("AI Guru is clearing the camera/mic doubt on the main whiteboard.");
      window.setTimeout(()=>boardHistoryEndRef.current?.scrollIntoView({behavior:"smooth",block:"end"}),100);
    }
  }), []);

  useEffect(() => {
    if (!classStarted) return;
    setReviewNotesOpen(false);
    setDetachedPanel(current => current === "notes" ? null : current);
  }, [classStarted]);

  useEffect(() => {
    if (reviewNotesOpen || !floatingEnabled) return;
    const gap = 12;
    const margin = 4;
    const width = Math.max(320, Math.floor((panelCanvasSize.w - gap - margin * 2) / 2));
    const height = Math.max(520, panelCanvasSize.h);
    setPanelLayout(current => ({
      ...current,
      textbook: clampRectToCanvas({
        x: margin, y: 0, w: width, h: height,
        z: current.textbook?.z || 1,
      }, panelCanvasSize),
      whiteboard: clampRectToCanvas({
        x: margin + width + gap, y: 0, w: width, h: height,
        z: Math.max(current.whiteboard?.z || 1, current.textbook?.z || 1) + 1,
      }, panelCanvasSize),
    }));
  }, [reviewNotesOpen, floatingEnabled, panelCanvasSize]);

  // Header chrome.
  const [uiLanguage, setUiLanguage] = useState("english");
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  // Control row: annotation tools + display prefs.
  const [tbTool, setTbTool] = useState<"pointer" | "pen" | "highlighter" | "eraser">("pointer");
  const [tbColor] = useState("#ef4444");
  const [textSize, setTextSize] = useState(100);
  const [boardStyle, setBoardStyle] = useState<"handwriting" | "print">("handwriting");

  // AI Whiteboard's own toolbar.
  const [bwTool, setBwTool] = useState<DrawTool>("select");
  const [bwColor, setBwColor] = useState("#111111");
  const [bwHistory, setBwHistory] = useState({ canUndo: false, canRedo: false });
  const bwCanvasRef = useRef<DrawableCanvasHandle>(null);
  const tbCanvasRef = useRef<DrawableCanvasHandle>(null);

  // Textbook page viewer state.
  const [zoom, setZoom] = useState(100);
  const [bookmarked, setBookmarked] = useState(false);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  useEffect(() => {
    async function initSession() {
      const p = await restoreStudentSession();
      if (!p) {
        router.push("/login");
        return;
      }
      setProfile(p);
      setSourceLanguage(p.sourceLanguage || "english");
      setTeachingLanguage(p.teachingLanguage || p.languageId || "malayalam");
      setMaterialLanguage(p.materialLanguage || "english");
      setTeachingStyle(p.teachingStyle || "target_with_english_terms");
      setMounted(true);

      const savedTheme = localStorage.getItem("ai-guru-theme") as "dark" | "light" | null;
      if (savedTheme) setTheme(savedTheme);

      // Offline or network error, proceed
      refresh();
    }
    initSession();
  }, []);

  useEffect(() => {
    localStorage.setItem("ai-guru-theme", theme);
  }, [theme]);

  const groups = docs.reduce<Record<string, Doc[]>>((acc, item) => {
    const key = item.subject || item.name.replace(/\.pdf$/i, "") || "Textbook";
    (acc[key] = acc[key] || []).push(item);
    return acc;
  }, {});

  async function refresh(preferredId?: string) {
    const response = await fetch("/api/rag/ingest", { cache: "no-store" });
    const payload = await response.json();
    const receivedDocs:Doc[] = payload.documents || [];
    const savedMaterials = await listOfflineMaterials().catch(() => []);
    const materialCounts = new Map<string, number>();
    for (const item of savedMaterials) {
      if (!item.documentId) continue;
      materialCounts.set(item.documentId, (materialCounts.get(item.documentId) || 0) + (item.data ? 1 : 0));
    }
    const duplicateKey = (item:Doc) => [
      item.name.trim().toLowerCase().replace(/\s+/g, " "),
      String(item.pages || 0),
      (item.subject || "").trim().toLowerCase(),
      (item.grade || "").trim().toLowerCase(),
      (item.syllabus || "").trim().toLowerCase(),
    ].join("|");
    const retainedByKey = new Map<string, Doc>();
    const replacementById = new Map<string, string>();
    for (const item of receivedDocs) {
      const key = duplicateKey(item);
      const retained = retainedByKey.get(key);
      if (!retained) {
        retainedByKey.set(key, item);
        continue;
      }
      const retainedCount = materialCounts.get(retained.id) || 0;
      const candidateCount = materialCounts.get(item.id) || 0;
      const candidatePreferred = item.id === preferredId || item.id === doc;
      const retainedPreferred = retained.id === preferredId || retained.id === doc;
      if (candidateCount > retainedCount || (candidateCount === retainedCount && candidatePreferred && !retainedPreferred)) {
        retainedByKey.set(key, item);
        replacementById.set(retained.id, item.id);
      } else {
        replacementById.set(item.id, retained.id);
      }
    }
    const nextDocs = Array.from(retainedByKey.values());
    setDocs(nextDocs);
    const requestedId = preferredId || doc;
    const targetId = (requestedId && (replacementById.get(requestedId) || requestedId)) || nextDocs[0]?.id;
    if (targetId && targetId !== doc) await selectDoc(targetId);
  }

  async function upload() {
    if (!file) return;
    setBusy(true); setStatus("Extracting PDF text…");
    try {
      const pdf = await import("pdfjs-dist");
      pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const ab = await file.arrayBuffer();
      const d = await pdf.getDocument({ data: ab }).promise;
      let pages: { page: number; text: string }[] = [];
      for (let p = 1; p <= d.numPages; p++) { setStatus(`Reading page ${p} of ${d.numPages}…`); pages.push({ page: p, text: await extractPageText(file, p) }); }
      const readableChars = pages.reduce((n, p) => n + p.text.trim().length, 0);
      if (readableChars < Math.max(80, d.numPages * 20)) {
        setStatus("Scanned PDF detected — running OCR…");
        const fd = new FormData(); fd.append("file", file);
        const or = await fetch("/api/rag/ocr", { method: "POST", body: fd });
        const ox = await or.json(); if (!or.ok) throw Error(ox.error || "OCR failed");
        pages = ox.pages;
      }
      const r = await fetch("/api/rag/ingest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, pages, subject: uploadSubject, grade: uploadGrade }) });
      const x = await r.json();
      if (!r.ok) throw Error(x.error);
      setStatus(`Indexed ${x.document.chunks} textbook chunks. ${x.mathNormalization?.message || ""}`.trim());
      try { await savePdf(x.document.id, file); } catch { }

      // The textbook-to-cinematic handoff is now a first-class upload path:
      // once the PDF is indexed and persisted locally, create one persistent
      // VLE run containing the extracted page text + page metadata, then
      // open CinematicRunLesson with the documentId so the original PDF is
      // restored from IndexedDB on the cinematic page.
      setStatus("Textbook indexed. Building the VLE cinematic lesson…");
      const sourceParts: string[] = [];
      const cinematicPages: { page: number; text: string }[] = [];
      let sourceLength = 0;
      for (const page of pages) {
        const pageText = String(page.text || "");
        const remaining = Math.max(0, 120000 - sourceLength);
        if (!remaining) break;
        const boundedText = pageText.slice(0, Math.min(remaining, 6000));
        const part = `\n[Page ${page.page}]\n${boundedText}`;
        sourceParts.push(part);
        cinematicPages.push({ page: page.page, text: boundedText });
        sourceLength += part.length;
        if (sourceLength >= 120000) break;
      }
      try {
        const cinematicResponse = await fetch("/api/visual/cinematic/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: `Teach the uploaded ${uploadSubject || "textbook"} faithfully, using the textbook as the primary source. Explain the concepts page by page and create synchronized visual teaching scenes. Grade: ${uploadGrade || profile?.grade || "school"}.`,
            level: uploadGrade || profile?.grade || "normal",
            learner: { language: teachingLanguage, grade: uploadGrade || profile?.grade },
            source_text: sourceParts.join("\n"),
            pages: cinematicPages,
            source_metadata: {
              document_id: x.document.id,
              source_filename: file.name,
              language: sourceLanguage,
              teaching_language: teachingLanguage,
              subject: uploadSubject,
              grade: uploadGrade,
            },
          }),
        });
        const cinematic = await cinematicResponse.json();
        if (!cinematicResponse.ok || !cinematic.runId) throw new Error(cinematic.error || "VLE cinematic generation failed");
        setFile(null); setUploadSubject(""); setUploadGrade("");
        await refresh(x.document.id);
        router.push(`/cinematic/run/${encodeURIComponent(cinematic.runId)}?documentId=${encodeURIComponent(x.document.id)}&page=1`);
        return;
      } catch (cinematicError: any) {
        console.warn("Automatic VLE cinematic handoff unavailable", cinematicError);
        setStatus(`Textbook indexed successfully, but cinematic generation is unavailable right now: ${cinematicError?.message || "check the Visual Learning Engine"}. You can still use the regular classroom.`);
      }
      setFile(null); setUploadSubject(""); setUploadGrade("");
      await refresh(x.document.id);
    } catch (e: any) { setStatus(e.message); } finally { setBusy(false); }
  }

  async function selectDoc(id: string) {
    const selectedDoc = docs.find(item => item.id === id);
    const selectedLabel = selectedDoc?.subject || selectedDoc?.name || "This textbook";
    setSelectionNotice({ kind: "loading", message: `Opening ${selectedLabel}…` });
    if (selectedDoc?.sourceLanguage) setSourceLanguage(selectedDoc.sourceLanguage);
    if (selectedDoc?.learningLanguage) {
      setTeachingLanguage(selectedDoc.learningLanguage);
      setMaterialLanguage(selectedDoc.learningLanguage);
      setTeachingStyle("target_with_english_terms");
      studentSession.update({ teachingLanguage: selectedDoc.learningLanguage, teachingStyle: "target_with_english_terms" });
    }
    setDoc(id);
    setLessonSafe(null); setScene(0); setCenterTab("teacher"); setMaterials({}); setNotes(null); setSelectedMaterialLabel(""); setSelectedMaterialKey("");
    let savedBoardHistory:BoardHistoryEntry[]=[];
    try{
      const saved=JSON.parse(localStorage.getItem(`ai-guru-board-history-${id}`)||"[]");
      // Legacy entries inferred both languages from prepared material even
      // when Malayalam was never played. Keep only completion-tracked lesson
      // entries (and genuine Gemini doubt entries).
      savedBoardHistory=Array.isArray(saved)?saved.filter((entry:BoardHistoryEntry)=>entry?.kind==="doubt"||Array.isArray(entry?.completedLanguages)).slice(-6):[];
    }catch{}
    setBoardHistory(savedBoardHistory);
    setReviewBoardId(null);
    setThread([]); setSources([]); setQuestion(""); setSelectedText(""); setPageNum(1); setThumbs({});
    const allSavedMaterials = await listOfflineMaterials().catch(() => []);
    const created = allSavedMaterials.filter(item => item.documentId === id);
    const restored: Record<string, { data?: any; recordId?: string }> = {};
    for (const card of MATERIAL_CARDS) {
      const match = created.find(item => item.materialType === card.materialType);
      if (match) restored[card.key] = { data: match.data, recordId: match.id };
    }
    setMaterials(restored);
    const progress = classroomProgress.get(id);
    setTopic(progress?.topic || "");
    setPageNum(Math.max(1,Number(progress?.page||1)));
    const expectedLanguage = selectedDoc?.learningLanguage || teachingLanguage;
    const prepared = buildPreparedTeachingPack(created, {
      documentId: id,
      grade: selectedDoc?.grade || profile?.grade || undefined,
      sourceLanguage: selectedDoc?.sourceLanguage || sourceLanguage,
      teachingLanguage: expectedLanguage,
      materialLanguage: expectedLanguage,
    });
    const resumable = progress?.lesson?.preparedOffline === true && progress.lesson.lessonWorkflowVersion === "prepared-browser-v9-coverage-report" && progress.lesson.documentId === id && progress.lesson.languagePreferences?.teachingLanguage === expectedLanguage;
    if (resumable) {
      const restoredScene=Math.min(Number(progress?.scene || 0), Math.max(0, progress!.lesson.scenes.length - 1));
      setLessonSafe(progress!.lesson); setScene(restoredScene);
      const unitCount=Number(progress!.lesson.scenes[restoredScene]?.paragraphUnits?.length||1);
      const restoredUnit=Math.max(0,Math.min(Number(progress?.unitIndex||0),Math.max(0,unitCount-1)));
      activeUnitIndexRef.current=restoredUnit;setActiveUnitIndex(restoredUnit);
      const restoredAction=Math.max(0,Number(progress?.playbackActionIndex||0));
      playbackActionIndexRef.current=restoredAction;setPlaybackActionIndex(restoredAction);
      // Resume at the beginning of the interrupted paragraph. This avoids
      // starting halfway through Malayalam or halfway through a formula.
      narrationStageRef.current="source";
      setBoardLanguageMode("english");
      if(Number.isFinite(progress?.teachingSpeed))setTeachingSpeed(Number(progress!.teachingSpeed));
      if(Number.isFinite(progress?.boardWritingSpeed))setBoardWritingSpeed(Number(progress!.boardWritingSpeed));
      if(Boolean(progress?.updatedAt)&&(Boolean(progress?.hasStarted)||restoredScene>0||restoredUnit>0||Number(progress?.page||1)>1)){
        setResumePrompt({documentId:id,updatedAt:progress?.updatedAt||new Date().toISOString(),scene:restoredScene,page:Math.max(1,Number(progress?.page||1)),unitIndex:restoredUnit,stage:progress?.narrationStage||"source",title:progress!.lesson.scenes[restoredScene]?.title||progress!.lesson.title||selectedLabel});
      }else setResumePrompt(null);
      // Never reconstruct playback history from available prepared text.
      // Prepared content is not proof that it was shown or narrated.
      setStatus("Previous class position restored. Press Continue, then Play when you are ready.");
    } else if (prepared) {
      setResumePrompt(null);
      setLessonSafe(prepared); setScene(0); setTopic(prepared.title);
      classroomProgress.set(id, { topic: prepared.title, scene: 0, page: prepared.scenes[0]?.sourcePage || 1, lesson: prepared });
      const dropped=Array.isArray(prepared.droppedSections)?prepared.droppedSections:[];
      setStatus(dropped.length
        ? `Prepared study pack loaded with ${prepared.scenes.length} teachable scenes, but ${dropped.length} of ${prepared.totalPreparedSections||prepared.scenes.length+dropped.length} prepared sections were skipped because their PDF source page could not be matched. Recreate those sections in Material Studio.`
        : `Prepared study pack loaded · ${prepared.scenes.length} browser-taught scenes · AI is reserved for live doubts.`);
    } else {
      setResumePrompt(null);
      setLessonSafe(null); setScene(0);
      setStatus("No prepared teaching pack exists for this textbook. Create Study Materials in Material Studio first.");
    }
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    const url = await getPdfUrl(id).catch(() => null);
    setPdfUrl(url);
    const f = await getPdfFile(id).catch(() => null);
    setPdfFile(f);
    if(f)void ensureTextbookParagraphIndex(id,f).catch(()=>{});
    const materialCount = Object.values(restored).filter(item => item.data).length;
    if (!url && materialCount === 0) {
      setSelectionNotice({
        kind: "error",
        message: `${selectedLabel} has no saved PDF and no study materials. Upload the PDF again, then create its materials in Material Studio.`,
      });
    } else if (materialCount === 0) {
      setSelectionNotice({
        kind: "error",
        message: `${selectedLabel} has a PDF, but no study materials have been created. Open Material Studio and create the study-material pack first.`,
      });
    } else if (!url) {
      setSelectionNotice({
        kind: "error",
        message: `${materialCount} study material${materialCount === 1 ? "" : "s"} found for ${selectedLabel}, but its original PDF is not saved on this device. Upload the PDF again to teach with the textbook view.`,
      });
    } else if (!prepared) {
      setSelectionNotice({
        kind: "error",
        message: `${materialCount} study material${materialCount === 1 ? "" : "s"} found, but they do not contain a complete prepared teaching pack for the selected language. Recreate the pack in Material Studio.`,
      });
    } else {
      setSelectionNotice({
        kind: "success",
        message: `${selectedLabel} loaded successfully with its PDF and ${materialCount} study material${materialCount === 1 ? "" : "s"}.`,
      });
    }
    setBookmarked(typeof window !== "undefined" && localStorage.getItem(`ai-guru-bookmark-${id}`) === "1");
    if (progress?.topic) {
      const d = docs.find(d => d.id === id);
      textbookContext.set({ documentId: id, documentName: d?.name || "Indexed textbook", topic: progress.topic });
    }
  }

  function acceptSavedClass(){
    setResumePrompt(null);setClassStarted(false);setSpeaking(false);setBoardPlaying(false);
    setStatus(`Ready at page ${pageNum}, paragraph ${activeUnitIndexRef.current+1}. Press Play to continue.`);
  }
  function restartSavedClass(){
    playbackRunRef.current++;orderedPlaybackRef.current?.stop();stopNarrationAudio();stopBoardLineAudio();
    activeUnitIndexRef.current=0;narrationStageRef.current="source";
    playbackActionIndexRef.current=0;setPlaybackActionIndex(0);
    setActiveUnitIndex(0);setBoardLanguageMode("english");setScene(0);
    const firstPage=Math.max(1,Number(lesson?.scenes?.[0]?.sourcePage||1));setPageNum(firstPage);
    setClassStarted(false);setSpeaking(false);setBoardPlaying(false);setComprehensionPrompt(null);setResumePrompt(null);
    if(doc)classroomProgress.set(doc,{scene:0,page:firstPage,unitIndex:0,narrationStage:"source",playbackActionIndex:0,playbackActionId:"",boardLanguageMode:"english",classWasActive:false,hasStarted:false});
    setStatus("Class reset to the beginning. Press Play when you are ready.");
  }

  async function confirmDeleteTextbook(documentId: string) {
    const textbook = docs.find(item => item.id === documentId);
    if (!textbook) return;
    const label = textbook.subject || textbook.name.replace(/\.pdf$/i, "");
    const confirmed = window.confirm(`Do you want to delete “${label}”?\n\nIts uploaded PDF, indexed textbook data, classroom progress, and all study materials created from it will be deleted together. This action cannot be undone.`);
    if (!confirmed) return;
    setBusy(true); setStatus(`Deleting ${label}…`);
    try {
      const response = await fetch(`/api/rag/ingest?id=${encodeURIComponent(documentId)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Delete failed");
      const savedMaterials = await listOfflineMaterials().catch(() => []);
      await Promise.all(savedMaterials.filter(item => item.documentId === documentId).map(item => deleteOfflineMaterial(item.id)));
      await deletePdf(documentId).catch(() => {});
      await deleteTextbookParagraphIndex(documentId).catch(()=>{});
      classroomProgress.remove(documentId);
      localStorage.removeItem(`ai-guru-board-history-${documentId}`);
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      const remaining = docs.filter(item => item.id !== documentId);
      setDocs(remaining); setMaterials({}); setNotes(null); setLessonSafe(null); setSelectedMaterialLabel(""); setSelectedMaterialKey(""); setScene(0); setPageNum(1); setPdfUrl(null); setPdfFile(null); setThumbs({});
      if (remaining.length) await selectDoc(remaining[0].id); else setDoc("");
      setStatus(`${label} and its study materials were deleted.`);
      setSelectionNotice({ kind: "success", message: `${label} was deleted from the classroom.` });
    } catch (error: any) {
      const message = `Could not delete ${label}: ${error?.message || "please try again."}`;
      setStatus(message);
      setSelectionNotice({ kind: "error", message });
    } finally { setBusy(false); }
  }

  async function createLesson(autoStart = false) {
    setBusy(true); setStatus("Loading the prepared teaching pack…");
    try {
      const selectedTextbook=docs.find(item=>item.id===doc);
      const records=(await listOfflineMaterials()).filter(item=>item.documentId===doc);
      const prepared=buildPreparedTeachingPack(records,{documentId:doc,grade:selectedTextbook?.grade||profile?.grade||undefined,sourceLanguage,teachingLanguage,materialLanguage});
      if(!prepared?.scenes?.length)throw new Error("Create this textbook's study materials in Material Studio before starting the class");
      setTopic(prepared.title);
      const dropped=Array.isArray(prepared.droppedSections)?prepared.droppedSections:[];
      setLessonSafe(prepared); setScene(0); setStatus(dropped.length
        ? `Prepared pack loaded with ${prepared.scenes.length} teachable scenes. ${dropped.length} of ${prepared.totalPreparedSections||prepared.scenes.length+dropped.length} sections could not be matched to a PDF page and were skipped; recreate them in Material Studio.`
        : `Prepared pack loaded · ${prepared.scenes.length} scenes. No live AI generation is needed.`);
      const docName = docs.find(d => d.id === doc)?.name || "Indexed textbook";
      textbookContext.set({ documentId: doc, documentName: docName, topic:prepared.title });
      if (autoStart && prepared.scenes[0]) {
        setClassStarted(true);
        const runId=++playbackRunRef.current;
        playSceneAt(0,prepared,runId);
      }
      classroomProgress.set(doc, { topic:prepared.title, scene: 0, page:prepared.scenes[0]?.sourcePage||1, lesson: prepared });
    } catch (e: any) { if(autoStart)setClassStarted(false);setSpeaking(false);setBoardPlaying(false);setStatus(`Could not start the prepared class: ${e.message || "prepared materials were not found"}.`); }
    setBusy(false);
  }

  function changeTeachingLanguage(value: string) {
    playbackRunRef.current++;
    window.speechSynthesis.cancel(); stopNarrationAudio();
    setSpeaking(false); setClassStarted(false);
    setTeachingLanguage(value);
    setTeachingStyle("target_with_english_terms");
    setVoiceWarning(null); // was for the previous language; startClass() re-checks fresh
    studentSession.update({ teachingLanguage: value, teachingStyle: "target_with_english_terms" });
    setLessonSafe(null); setScene(0);
    if (doc) classroomProgress.set(doc, { lesson: null, scene: 0 });
    setStatus(`${SUPPORTED_LANGUAGES.find(item => item.id === value)?.label || value} selected. Start Class will load the saved teaching pack in this language. Recreate the pack in Material Studio if it was prepared in another language.`);
  }

  useEffect(() => {
    // Only the whiteboard display resets here. The paragraph/stage cursor
    // (activeUnitIndexRef, narrationStageRef) must NOT be touched by this
    // effect: it used to force both back to 0 on every scene change,
    // which silently undid a restored resume position (set once by
    // selectDoc when reopening a textbook) and raced against the live
    // playback engine's own cursor updates for a freshly-started scene.
    // That combination is what made the class always snap back to the
    // same early paragraph instead of continuing from where it left off.
    // A genuinely fresh scene start already gets unit 0 naturally, because
    // its first action has unitIndex 0.
    setBoardPlaying(false);
    setBoardSyncToken(x => x + 1);
    const active=lesson?.scenes?.[scene] as Scene|undefined;
    if(active?.sourcePage)setPageNum(Math.max(1,Number(active.sourcePage)));
  }, [scene, lesson]);
  useEffect(() => () => { playbackRunRef.current++; orderedPlaybackRef.current?.stop(); window.speechSynthesis.cancel(); stopNarrationAudio(); }, []);
  function syncScene(next:number,activeLesson:any=lesson){const active=activeLesson?.scenes?.[next] as Scene|undefined;setScene(next);if(active?.sourcePage)setPageNum(Math.max(1,Number(active.sourcePage)));if(doc)classroomProgress.set(doc,{scene:next,page:active?.sourcePage});}
  function blockUnsafeAutomaticPageJump(currentPage:number,targetPage:number){
    if(targetPage<=currentPage+1)return false;
    playbackRunRef.current++;
    window.speechSynthesis.cancel();stopNarrationAudio();stopBoardLineAudio();
    setSpeaking(false);setBoardPlaying(false);setClassStarted(false);setPlaybackState("stopped");setPageTransition(null);
    setStatus(`Class paused safely: the prepared pack has no teaching scene for page ${currentPage+1}, so it will not jump from page ${currentPage} to page ${targetPage}. Recreate the study materials to fill the missing pages.`);
    return true;
  }
  function saveSolvedBoard(title:string,sourcePage:number|undefined,completedPass:"english"|"malayalam",englishPlan:any,malayalamPlan?:any){
    const id=`lesson-${sourcePage||0}-${title}`;
    setBoardHistory(current=>{
      const existing=current.find(entry=>entry.id===id);
      const completed=new Set(existing?.completedLanguages||[]);
      completed.add(completedPass);
      const lines=[
        ...(completed.has("english")?singleLanguageTeachingLines(englishPlan,"english"):[]),
        ...(completed.has("malayalam")&&malayalamPlan?singleLanguageTeachingLines(malayalamPlan,"malayalam"):[]),
      ];
      if(!lines.length)return current;
      const without=current.filter(entry=>entry.id!==id);
      const lessons=[...without.filter(entry=>entry.kind==="lesson"),{id,title,lines,kind:"lesson" as const,sourcePage,completedLanguages:[...completed]}].slice(-5);
      const doubts=without.filter(entry=>entry.kind==="doubt").slice(-1);
      return [...lessons,...doubts].slice(-6);
    });
  }
  useEffect(()=>{
    if(!doc||typeof window==="undefined")return;
    try{localStorage.setItem(`ai-guru-board-history-${doc}`,JSON.stringify(boardHistory.slice(-6)));}catch{}
  },[doc,boardHistory]);
  const chunkedSpeechRef = useRef<ChunkedSpeechHandle | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const geminiSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const boardLineSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const boardLineHtmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const narrationHtmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const narrationEdgeSequenceRef = useRef(0);
  const narrationCallSequenceRef = useRef(0);
  const boardLineUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const boardLineResolveRef = useRef<(() => void) | null>(null);
  const boardLineSequenceRef = useRef(0);
  function stopBoardLineAudio(){
    boardLineSequenceRef.current++;
    if(boardLineUtteranceRef.current){window.speechSynthesis.cancel();boardLineUtteranceRef.current=null;}
    if(boardLineSourceRef.current){try{boardLineSourceRef.current.onended=null;boardLineSourceRef.current.stop();}catch{}boardLineSourceRef.current=null;}
    if(boardLineHtmlAudioRef.current){boardLineHtmlAudioRef.current.pause();boardLineHtmlAudioRef.current.src="";boardLineHtmlAudioRef.current=null;}
    boardLineResolveRef.current?.();boardLineResolveRef.current=null;
  }
  function stopNarrationAudio(){
    // Invalidate the completion callback belonging to the narration being
    // stopped. Without this guard, the old "Have you understood?" watchdog
    // could finish after a repeat had begun and stop the NEW replay.
    narrationCallSequenceRef.current++;
    narrationEdgeSequenceRef.current++;
    narrationActiveRef.current=false;
    if(narrationHtmlAudioRef.current){narrationHtmlAudioRef.current.pause();narrationHtmlAudioRef.current.src="";narrationHtmlAudioRef.current=null;}
    chunkedSpeechRef.current?.cancel(); chunkedSpeechRef.current = null;
    if (geminiSourceRef.current) { try { geminiSourceRef.current.onended = null; geminiSourceRef.current.stop(); } catch {} geminiSourceRef.current = null; }
    stopBoardLineAudio();
  }
  useEffect(()=>audioSession.register("classroom",()=>{stopNarrationAudio();setSpeaking(false);setBoardPlaying(false);}),[]);
  /** Microsoft Edge neural TTS for full textbook paragraphs and teacher
   * explanations. The server endpoint already powers formula tokens; this
   * uses the same provider for normal narration so the PDF and whiteboard
   * no longer sound like two different teachers. */
  async function requestTtsPayload(body:Record<string,unknown>,timeoutMs=8000){
    const controller=new AbortController();
    const timeout=window.setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const response=await fetch("/api/tts/token",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify(body),signal:controller.signal,
      });
      const payload=await response.json().catch(()=>({}));
      return {response,payload};
    }finally{window.clearTimeout(timeout);}
  }
  async function tryEdgeNarration(text:string,language:string,onDone:()=>void):Promise<boolean>{
    const clean=String(text||"").trim();
    if(!clean)return false;
    const sequence=++narrationEdgeSequenceRef.current;
    const locale=getSpeechLang(language);
    let payload:any=null;
    let lastError="Edge narration unavailable";
    // One Edge request per teaching action. Retrying the same slow request
    // doubled the silent gap before every paragraph and made progression
    // appear stuck; the existing Piper/browser fallbacks are the retry path.
    for(let attempt=0;attempt<1;attempt++){
      const {response,payload:result}=await requestTtsPayload({text:clean,languageCode:locale,provider:"edge"});
      payload=result;
      if(response.ok&&payload.provider==="edge"&&payload.audio)break;
      lastError=payload.error||lastError;
      payload=null;
    }
    if(!payload?.audio)throw new Error(lastError);
    if(sequence!==narrationEdgeSequenceRef.current)return false;
    const audio=new Audio(`data:${payload.mimeType||"audio/mpeg"};base64,${payload.audio}`);
    narrationHtmlAudioRef.current=audio;
    let completionTimer=0;
    const armCompletionTimer=()=>{
      if(completionTimer)window.clearTimeout(completionTimer);
      if(Number.isFinite(audio.duration)&&audio.duration>0){
        completionTimer=window.setTimeout(finishEdge,Math.ceil((audio.duration/Math.max(.25,audio.playbackRate))*1000)+2000);
      }
    };
    const finishEdge=()=>{
      if(sequence!==narrationEdgeSequenceRef.current)return;
      if(completionTimer)window.clearTimeout(completionTimer);
      if(narrationHtmlAudioRef.current===audio)narrationHtmlAudioRef.current=null;
      onDone();
    };
    audio.onended=finishEdge;
    audio.onerror=finishEdge;
    audio.ontimeupdate=()=>{
      if(Number.isFinite(audio.duration)&&audio.duration>0&&audio.currentTime>=audio.duration-.12)finishEdge();
    };
    // Chromium occasionally omits `ended` for data-URL audio. Its decoded
    // duration is still reliable, so use it as a second completion signal.
    audio.onloadedmetadata=armCompletionTimer;
    audio.ondurationchange=armCompletionTimer;
    try{await audio.play();}catch(error){
      if(narrationHtmlAudioRef.current===audio)narrationHtmlAudioRef.current=null;
      audio.src="";
      throw error;
    }
    return true;
  }
  async function tryPiperNarration(text:string,language:string,onDone:()=>void):Promise<boolean>{
    if(piperTTS.getStatus()!=="ready")return false;
    const sequence=++narrationEdgeSequenceRef.current;
    const wav=await piperTTS.synthesize(text,getSpeechLang(language));
    if(sequence!==narrationEdgeSequenceRef.current)return false;
    const url=URL.createObjectURL(wav);
    const audio=new Audio(url);
    narrationHtmlAudioRef.current=audio;
    let completionTimer=0;
    const armCompletionTimer=()=>{
      if(completionTimer)window.clearTimeout(completionTimer);
      if(Number.isFinite(audio.duration)&&audio.duration>0){
        completionTimer=window.setTimeout(finishPiper,Math.ceil((audio.duration/Math.max(.25,audio.playbackRate))*1000)+2000);
      }
    };
    const finishPiper=()=>{
      if(completionTimer)window.clearTimeout(completionTimer);
      URL.revokeObjectURL(url);
      if(sequence!==narrationEdgeSequenceRef.current)return;
      if(narrationHtmlAudioRef.current===audio)narrationHtmlAudioRef.current=null;
      onDone();
    };
    audio.onended=finishPiper;audio.onerror=finishPiper;
    audio.onloadedmetadata=armCompletionTimer;
    audio.ondurationchange=armCompletionTimer;
    try{await audio.play();return true;}catch{finishPiper();return false;}
  }
  /** The one female-presenting voice used for every local-language step
   *  in the classroom (explain + whiteboard-solve). Google's own docs
   *  describe Gemini's 30 prebuilt voices by TONE (bright, upbeat,
   *  firm...), not by an explicit gender label — "Kore" is the voice
   *  most consistently used as the female-presenting option across
   *  Google's own paired multi-speaker examples, so it's the
   *  best-effort choice here, not an official gender designation.
   *  Kept as one named constant, not buried in logic, specifically so
   *  it's trivial to try a different voice name later if this one
   *  doesn't sound right on real classroom content. */
  const GEMINI_TEACHER_VOICE = "Kore";
  /** Plays `text` using a real Gemini-generated audio clip (cached by
   *  exact text in IndexedDB) instead of the browser's speechSynthesis.
   *  Returns true if playback actually started (caller should NOT also
   *  run the browser-speech fallback); returns false / throws on any
   *  failure so the caller falls through to that fallback instead. */
  async function tryGeminiVoice(text: string, onDone: () => void): Promise<boolean> {
    if (typeof window === "undefined" || !("AudioContext" in window || "webkitAudioContext" in window)) return false;
    // Paid, last-resort step of Edge → Piper → Gemini 2.5. Skip straight to
    // the free browser-voice fallback below unless the student has
    // explicitly turned this on in Settings — see
    // studentKey.getTtsOptIn()'s doc comment for why a saved key alone is
    // not treated as consent to spend it on audio generation.
    if (!studentKey.getTtsOptIn()) return false;
    const cacheKey = hashCacheKey(text, GEMINI_TEACHER_VOICE);

    let pcmBytes: Uint8Array | null = null;
    try { pcmBytes = await getCachedTtsAudio(cacheKey); } catch { /* cache miss/unavailable — fall through to generating */ }

    if (!pcmBytes) {
      const locale = getSpeechLang(teachingLanguage);
      const { data } = await callGeminiTtsClient(text, locale);
      pcmBytes = decodeBytes(data);
      // Fire-and-forget: today's narration must not wait on the cache
      // WRITE completing — only on Gemini's response, which already
      // happened by this point.
      void setCachedTtsAudio(cacheKey, pcmBytes).catch(() => {});
    }

    const AudioContextCtor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!audioCtxRef.current) audioCtxRef.current = new AudioContextCtor();
    const ctx = audioCtxRef.current!;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const buffer = await decodeAudioData(pcmBytes, ctx);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    geminiSourceRef.current = source;
    source.onended = () => { if (geminiSourceRef.current === source) geminiSourceRef.current = null; onDone(); };
    source.start();
    return true;
  }

  // A SEPARATE audio source ref from geminiSourceRef/tryGeminiVoice
  // above — that one belongs to the block-narration state machine
  // (speaking/boardPlaying, awaited via onComplete). This one is for
  // the whiteboard's own per-line narration (see toNarratedSegments in
  // lib/whiteboard-commands.ts): WhiteboardCommandEngine paces itself
  // off each command's own durationMs, not off when speech finishes,
  // so this is deliberately fire-and-forget rather than
  // narrate()-shaped. Kept isolated so a line's audio can be stopped
  // cleanly (see below) without touching an unrelated in-flight
  // narrate() call, and vice versa.
  // Timestamp of the last time a NEW (not cache-hit) Gemini TTS call
  // was actually made for a whiteboard line — see the throttle below.
  const lastGeminiBoardCallRef = useRef(0);
  // Holds "what to do once the whiteboard finishes playing its current
  // scene's commands" — set right before starting a combined explain-
  // while-write pass (see playSceneAt below) and read by the
  // <WhiteboardCommandEngine onComplete=...> wiring in the JSX, since
  // that JSX lives outside playSceneAt's own closure.
  /** Speaks ONE whiteboard line while it's being written — the
   *  "explain while writing" behaviour. Stops whatever board line was
   *  still playing first, since the engine advances to the next
   *  command on its own visual clock rather than waiting for speech to
   *  finish — an overrunning line's audio should cut off cleanly for
   *  the next one rather than overlap it.
   *
   *  PRIORITY ORDER — deliberately free-voice-first, Gemini as a
   *  fallback, not the other way around like narrate() above. That's
   *  the right call HERE specifically (not for narrate()'s single
   *  block-level Gemini call) because this fires once per whiteboard
   *  LINE — a page with many lines means many separate API calls if
   *  Gemini goes first, which is exactly what was risking rate limits
   *  and "breaking the class" during Malayalam explanation. Trying the
   *  free browser voice first (for BOTH English and Malayalam, not
   *  just English) means the common case costs zero API calls and can
   *  never be rate-limited at all — Gemini's better-but-costly voice
   *  only gets used as a safety net on devices with no browser voice
   *  for that language whatsoever. */
  async function speakBoardLine(text: string, language: string, onRevealProgress?: (progress:number)=>void, boardText=""): Promise<void> {
    // The audible words must be the words the student can see being
    // written. Generated command.narration may contain a longer teaching
    // explanation, but speaking that while revealing different board text
    // recreates the original sync bug even with perfect boundary timing.
    const spokenLine=stripFormulaMarkers(boardText||text).trim();
    if (!spokenLine) return;
    // Page/paragraph/language tags are visual navigation metadata. They
    // remain on the board but must never be spoken as teaching content.
    if(isBoardNavigationLabel(spokenLine)){
      onRevealProgress?.(1);
      return;
    }
    // A PDF paragraph/teacher narration may animate the board silently. Do
    // not start a second woman speaking from the per-line whiteboard path.
    if(narrationActiveRef.current)return;
    audioSession.claim("classroom");
    stopBoardLineAudio();
    let resolvePlayback!:()=>void;
    const playbackDone=new Promise<void>(resolve=>{resolvePlayback=resolve;});
    let settled=false;
    let revealRaf=0;
    const stopRevealTracking=()=>{ if(revealRaf){window.cancelAnimationFrame(revealRaf); revealRaf=0;} };
    // Drive handwriting from the actual audio playhead for HTMLAudioElement
    // providers. This makes Edge/Piper/Gemini clips use the same clock as the
    // board instead of letting a separate text-length timer drift ahead/behind.
    const trackAudioElement=(audio:HTMLAudioElement)=>{
      stopRevealTracking();
      const tick=()=>{
        if(settled)return;
        const duration=Number(audio.duration);
        if(Number.isFinite(duration)&&duration>0){
          onRevealProgress?.(Math.min(.995,Math.max(0,audio.currentTime/duration)));
        }
        revealRaf=window.requestAnimationFrame(tick);
      };
      revealRaf=window.requestAnimationFrame(tick);
    };
    // Same idea for decoded Gemini AudioBuffer playback, whose duration is
    // known before source.start() and whose AudioContext clock is precise.
    const trackAudioBuffer=(ctx:AudioContext,startAt:number,duration:number)=>{
      stopRevealTracking();
      const tick=()=>{
        if(settled)return;
        const elapsed=Math.max(0,ctx.currentTime-startAt);
        onRevealProgress?.(Math.min(.995,elapsed/Math.max(.001,duration)));
        revealRaf=window.requestAnimationFrame(tick);
      };
      revealRaf=window.requestAnimationFrame(tick);
    };
    // Some TTS engines occasionally fail to emit `ended`/`error` even
    // though playback has stopped. WhiteboardCommandEngine deliberately
    // waits for this promise before advancing, so one missed media event
    // otherwise strands the entire class on the same paragraph forever.
    // Keep the real audio event as the normal clock, but always release the
    // line after a length-aware upper bound. The next line begins by calling
    // stopBoardLineAudio(), preventing late audio from overlapping it.
    let linePlaybackWatchdog=0;
    const finish=()=>{
      if(settled)return;
      settled=true;
      if(linePlaybackWatchdog)window.clearTimeout(linePlaybackWatchdog);
      stopRevealTracking();
      boardLineResolveRef.current=null;
      resolvePlayback();
    };
    linePlaybackWatchdog=window.setTimeout(
      finish,
      Math.min(90000,Math.max(15000,spokenLine.length*220)),
    );
    boardLineResolveRef.current=finish;
    // Trust the script actually written on the board, not only the scene's
    // language flag. Chapter introductions can contain Malayalam commands
    // while the surrounding scene is still marked English.
    const detectedLanguage=/[\u0D00-\u0D7F]/.test(spokenLine)?"malayalam":language;
    const locale = getSpeechLang(detectedLanguage);

    // Formula lessons use a strict token queue. The board and audio are not
    // parallel clocks: reveal token -> speak token -> wait for ended -> next.
    const markedFormula=extractMarkedFormula(boardText);
    if(markedFormula){
      const sequenceId=++boardLineSequenceRef.current;
      const formulaTokens=tokenizeMathFormula(markedFormula);
      type TokenProvider = "edge" | "google" | "browser";
      let provider:TokenProvider|null=null;
      let browserVoice:SpeechSynthesisVoice|null=null;
      const speakInBrowser=async(phrase:string)=>{
        if(!("speechSynthesis" in window))return;
        if(!browserVoice)browserVoice=selectFemaleVoice(await loadSpeechVoices(),locale);
        await new Promise<void>(resolve=>{
          const part=new SpeechSynthesisUtterance(phrase);
          if(browserVoice)part.voice=browserVoice;
          part.lang=locale;
          part.rate=Math.max(.4,Math.min(.9,teachingSpeed*boardWritingSpeed*.85));
          boardLineUtteranceRef.current=part;
          part.onend=()=>{if(boardLineUtteranceRef.current===part)boardLineUtteranceRef.current=null;resolve();};
          part.onerror=()=>{if(boardLineUtteranceRef.current===part)boardLineUtteranceRef.current=null;resolve();};
          window.speechSynthesis.speak(part);
        });
      };
      const requestTokenAudio=async(phrase:string,requested:"auto"|"edge"|"google")=>{
        const {response,payload}=await requestTtsPayload({text:phrase,languageCode:locale,provider:requested});
        if(!response.ok||!payload.audio)throw new Error(payload.error||"Token voice unavailable");
        return payload as {provider:"edge"|"google";audio:string;mimeType?:string};
      };
      const playTokenClip=(payload:{audio:string;mimeType?:string})=>new Promise<void>(resolve=>{
        const audio=new Audio(`data:${payload.mimeType||"audio/mpeg"};base64,${payload.audio}`);
        boardLineHtmlAudioRef.current=audio;
        const done=()=>{if(boardLineHtmlAudioRef.current===audio)boardLineHtmlAudioRef.current=null;resolve();};
        audio.onended=done;audio.onerror=done;
        void audio.play().catch(done);
      });
      const runFormula=async()=>{
        let searchFrom=0;
        for(const token of formulaTokens){
          if(sequenceId!==boardLineSequenceRef.current){finish();return;}
          const found=markedFormula.indexOf(token.symbolText,searchFrom);
          const tokenStart=found>=0?found:searchFrom;
          const end=Math.min(markedFormula.length,tokenStart+token.symbolText.length);
          searchFrom=end;
          onRevealProgress?.(end/Math.max(1,markedFormula.length));
          await new Promise(resolve=>window.setTimeout(resolve,Math.max(90,180/boardWritingSpeed)));
          if(sequenceId!==boardLineSequenceRef.current){finish();return;}
          if(provider===null){
            try{
              // Keep formula tokens on the same Edge teacher voice as prose;
              // `auto` could silently choose Google and change the speaker.
              const clip=await requestTokenAudio(token.phrase,"edge");
              provider=clip.provider;
              await playTokenClip(clip);
            }catch{
              provider="browser";
              await speakInBrowser(token.phrase);
            }
          }else if(provider==="browser"){
            await speakInBrowser(token.phrase);
          }else{
            // Never mix voices mid-formula. A later failure remains silent.
            try{await playTokenClip(await requestTokenAudio(token.phrase,provider));}catch{}
          }
          await new Promise(resolve=>window.setTimeout(resolve,100));
        }
        if(sequenceId===boardLineSequenceRef.current)onRevealProgress?.(1);
        finish();
      };
      void runFormula();
      return playbackDone;
    }

    // ── Path 1: free browser voice (default) ──
    // Whiteboard prose now follows the same provider order as full lesson
    // narration: Edge, downloaded Piper, then the installed browser voice.
    // This removes the audible voice switch at chapter introductions.
    try{
      let payload:any=null;
      for(let attempt=0;attempt<1;attempt++){
        const {response,payload:candidate}=await requestTtsPayload({text:spokenLine,languageCode:locale,provider:"edge"});
        if(response.ok&&candidate.provider==="edge"&&candidate.audio){payload=candidate;break;}
      }
      if(payload?.audio){
        const audio=new Audio(`data:${payload.mimeType||"audio/mpeg"};base64,${payload.audio}`);
        boardLineHtmlAudioRef.current=audio;
        const done=()=>{if(boardLineHtmlAudioRef.current===audio)boardLineHtmlAudioRef.current=null;finish();};
        audio.onended=done;audio.onerror=done;
        trackAudioElement(audio);
        await audio.play();
        return playbackDone;
      }
    }catch{/* continue to the offline voice */}

    try{
      if(piperTTS.getStatus()==="ready"){
        const wav=await piperTTS.synthesize(spokenLine,locale);
        const url=URL.createObjectURL(wav);
        const audio=new Audio(url);
        boardLineHtmlAudioRef.current=audio;
        const done=()=>{URL.revokeObjectURL(url);if(boardLineHtmlAudioRef.current===audio)boardLineHtmlAudioRef.current=null;finish();};
        audio.onended=done;audio.onerror=done;
        trackAudioElement(audio);
        await audio.play();
        return playbackDone;
      }
    }catch{/* continue to the installed browser voice */}

    try {
      if ("speechSynthesis" in window) {
        const voices = await loadSpeechVoices();
        const voice = selectFemaleVoice(voices, locale);
        if (voice) {
          const formulaTokens=Array.from(boardText.matchAll(/[A-Za-z]+|\d+(?:\.\d+)?|<=|>=|!=|[=+\-×÷*/^()]/g));
          // Unmarked equations are ordinary narration. Only ::formula::
          // may enter token mode; this prevents prose from being fragmented.
          const isFormula=false;
          if(isFormula){
            const sequenceId=++boardLineSequenceRef.current;
            const spokenOperator:Record<string,string>={"+":"plus","-":"minus","×":"multiplied by","*":"multiplied by","÷":"divided by","/":"divided by","=":"is equal to","^":"to the power of","(":"open bracket",")":"close bracket","<=":"is less than or equal to",">=":"is greater than or equal to","!=":"is not equal to"};
             const localizedOperator:Record<string,string>=locale.toLowerCase().startsWith("ml")
               ?{"+":"പ്ലസ്","-":"മൈനസ്","*":"ഗുണിക്കുക","/":"ഹരിക്കുക","=":"തുല്യമാണ്","^":"ഘാതം","(":"തുറന്ന ബ്രാക്കറ്റ്",")":"അടച്ച ബ്രാക്കറ്റ്","<=":"ചെറുതോ തുല്യമോ",">=":"വലുതോ തുല്യമോ","!=":"തുല്യമല്ല"}
               :spokenOperator;
             const runFormula=async()=>{
              for(const match of formulaTokens){
                if(sequenceId!==boardLineSequenceRef.current){finish();return;}
                 const token=match[0],tokenStart=match.index||0,end=tokenStart+token.length;
                 const tokenCharacters=Array.from(token);
                 let characterIndex=0;
                 const writeToken=new Promise<void>(resolve=>{
                   const writeNextCharacter=()=>{
                     if(sequenceId!==boardLineSequenceRef.current){resolve();return;}
                     characterIndex++;
                     const visibleLength=tokenStart+tokenCharacters.slice(0,characterIndex).join("").length;
                     onRevealProgress?.(visibleLength/Math.max(1,boardText.length));
                     if(characterIndex<tokenCharacters.length)window.setTimeout(writeNextCharacter,Math.max(90,180/boardWritingSpeed));
                     else resolve();
                   };
                   writeNextCharacter();
                 });
                 const pronounceToken=new Promise<void>(resolve=>{
                   const part=new SpeechSynthesisUtterance(localizedOperator[token]||token);
                  part.voice=voice;part.lang=locale;part.rate=Math.max(.4,Math.min(.9,teachingSpeed*boardWritingSpeed*.85));
                  boardLineUtteranceRef.current=part;
                  part.onend=()=>{if(boardLineUtteranceRef.current===part)boardLineUtteranceRef.current=null;window.setTimeout(resolve,140);};
                  part.onerror=()=>{if(boardLineUtteranceRef.current===part)boardLineUtteranceRef.current=null;resolve();};
                  window.speechSynthesis.speak(part);
                 });
                 await Promise.all([writeToken,pronounceToken]);
                 onRevealProgress?.(end/Math.max(1,boardText.length));
              }
              if(sequenceId===boardLineSequenceRef.current)onRevealProgress?.(1);
              finish();
            };
            void runFormula();
            return playbackDone;
          }
            const utterance=Object.assign(new SpeechSynthesisUtterance(spokenLine), { voice, lang: locale });
           utterance.rate=Math.max(.4,Math.min(1.2,teachingSpeed*boardWritingSpeed));
           boardLineUtteranceRef.current=utterance;
           const proseSequenceId=++boardLineSequenceRef.current;
           let boundarySeen=false;
          // SpeechSynthesis boundary events expose the real character index
          // being spoken. Reveal through the end of that word, so Malayalam
          // glyphs appear with the teacher's voice rather than a timer.
          utterance.onboundary=(event:SpeechSynthesisEvent)=>{
             if(event.name&&event.name!=="word")return;
             boundarySeen=true;
             const start=Math.max(0,Number(event.charIndex)||0);
             const suppliedLength=Math.max(0,Number(event.charLength)||0);
             let end=suppliedLength?start+suppliedLength:start;
             if(!suppliedLength){
               while(end<spokenLine.length&&!/\s/.test(spokenLine[end]))end++;
             }
             if(proseSequenceId===boardLineSequenceRef.current){
               // Native word timing is the clock. Reveal through the word
               // the browser has actually begun speaking; the engine will
               // use its timer only if no boundary event arrives at all.
               onRevealProgress?.(Math.min(.995,Math.max(start,end)/Math.max(1,spokenLine.length)));
             }
          };
           utterance.onend=()=>{if(boardLineUtteranceRef.current===utterance)boardLineUtteranceRef.current=null;if(boundarySeen)onRevealProgress?.(1);finish();};
          utterance.onerror=()=>{if(boardLineUtteranceRef.current===utterance)boardLineUtteranceRef.current=null;finish();};
          window.speechSynthesis.speak(utterance);
          return playbackDone;
        }
        // No voice for this language at all on this device — fall
        // through to Gemini below rather than teach this line silently.
      }
    } catch {
      // An actual error trying the browser path (not just "no voice") —
      // still fall through to Gemini rather than give up on this line.
    }

    // ── Path 2: Gemini TTS (fallback only — no browser voice available) ──
    try {
      const cacheKey = hashCacheKey(spokenLine, GEMINI_TEACHER_VOICE);
      let pcmBytes: Uint8Array | null = null;
      try { pcmBytes = await getCachedTtsAudio(cacheKey); } catch {}
      if (!pcmBytes) {
        // Still throttled even as a fallback — a device with NO
        // browser voice for this language will hit this path for
        // EVERY line on the page, which is still a burst risk without
        // this guard, just a less common one now than before.
        const MIN_GEMINI_GAP_MS = 2500;
        const sinceLastCall = Date.now() - lastGeminiBoardCallRef.current;
        if (sinceLastCall < MIN_GEMINI_GAP_MS) { finish(); return playbackDone; } // stay silent for this one line rather than risk a rate-limit burst
        lastGeminiBoardCallRef.current = Date.now();
        const { data } = await callGeminiTtsClient(spokenLine, locale);
        pcmBytes = decodeBytes(data);
        void setCachedTtsAudio(cacheKey, pcmBytes).catch(() => {});
      }
      const AudioContextCtor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioContextCtor();
      const ctx = audioCtxRef.current!;
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      const buffer = await decodeAudioData(pcmBytes, ctx);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      boardLineSourceRef.current = source;
      source.onended = () => { if (boardLineSourceRef.current === source) boardLineSourceRef.current = null; onRevealProgress?.(1); finish(); };
      const revealStart = ctx.currentTime;
      trackAudioBuffer(ctx, revealStart, buffer.duration);
      source.start(revealStart);
    } catch {
      finish();
    }
    return playbackDone;
  }

  async function narrate(text: string,onComplete?:()=>void,narrationLanguage=teachingLanguage,playWhiteboard=true,useGeminiVoice=false) {
    // NOTE: this deliberately does NOT bump boardSyncToken here anymore.
    // It used to (`if (playWhiteboard) setBoardSyncToken(x => x + 1)`),
    // which reset-and-replayed the ENTIRE whiteboard from a blank
    // canvas every time a "solve" step ran — and with paragraph-unit
    // playback, that's once per PARAGRAPH, not once per page. The
    // board would finish drawing during paragraph 1's solve step, then
    // visibly wipe itself and restart the same full-page animation
    // from scratch on paragraph 2's solve step, and again on 3, 4...
    // The actual "this is a new page, start the board fresh" reset
    // already happens correctly and exactly once per page via the
    // scene-change effect above (`setBoardSyncToken(x => x + 1)` there,
    // keyed on [scene, lesson]) — this function only needs to toggle
    // whether the board is actively animating right now, not force a
    // fresh replay every time.
    audioSession.claim("classroom");
    stopNarrationAudio();
    const narrationCallId=++narrationCallSequenceRef.current;
    narrationActiveRef.current=true;
    setBoardPlaying(playWhiteboard); setSpeaking(true);
    let finished=false; let watchdog=0;
    const finish=()=>{if(finished||narrationCallId!==narrationCallSequenceRef.current)return;finished=true;narrationActiveRef.current=false;if(watchdog)window.clearTimeout(watchdog);setSpeaking(false);setBoardPlaying(false);stopNarrationAudio();onComplete?.();};
    // Minimum time this step stays on screen even with NO audio at all.
    // WHY: previously, when a device had no voice for the teaching
    // language (very common for Malayalam/regional languages on budget
    // Android — the voice pack often isn't pre-installed), finish() fired
    // synchronously, in under a millisecond. The whiteboard's play window
    // (set above) only lasts as long as that near-zero gap, so it never
    // got real time to animate — and since the "explain"/"solve" steps
    // carry the actual teaching content in the student's chosen language,
    // this is exactly why "Malayalam is not speaking" AND "whiteboard is
    // not using" were both true at once: both were being skipped in under
    // a millisecond, not genuinely playing and finishing quickly. Reuses
    // the same text-length/speed heuristic as the watchdog below.
    const minDisplayMs = minDisplayDurationMs(text.length, teachingSpeed);
    const minDisplayDeadline = Date.now() + minDisplayMs;
    const finishAfterMinDisplay = () => {
      const remaining = minDisplayDeadline - Date.now();
      if (remaining > 0) window.setTimeout(finish, remaining); else finish();
    };
    if (!text.trim()) { finishAfterMinDisplay(); return; }

    // Every TTS provider must eventually release the paragraph-completion
    // callback. Edge/Piper normally do that through HTMLAudioElement.onended,
    // but browsers can occasionally omit that event after an audio/device
    // interruption. Previously only the final browser-speech fallback had a
    // watchdog, so one missed Edge event left readSource() permanently parked
    // on the completed paragraph. This provider-independent watchdog advances
    // the same callback safely; finish() is idempotent, so a later onended
    // event cannot advance twice.
    watchdog=window.setTimeout(
      finishAfterMinDisplay,
      Math.min(180000,Math.max(20000,(text.length*140)/Math.max(teachingSpeed,0.5)))
    );

    // Edge-first for both the original PDF paragraph and the translated
    // explanation. A temporary network/provider failure never blocks class:
    // it simply continues into the existing Gemini/browser fallbacks below.
    try {
      const edgeStarted=await tryEdgeNarration(text,narrationLanguage,finish);
      if(edgeStarted)return;
    } catch { /* continue with the existing resilient fallback chain */ }

    // Downloadable offline fallback. Piper stays entirely on the device and
    // is tried before any metered/cloud fallback or installed browser voice.
    try {
      const piperStarted=await tryPiperNarration(text,narrationLanguage,finish);
      if(piperStarted)return;
    } catch { /* continue to Gemini/browser voice */ }

    // Gemini-generated voice for local-language steps (explain + the
    // whiteboard-solve step) — the browser still reads the ORIGINAL
    // textbook page itself (useGeminiVoice is only ever passed true by
    // callers narrating in the teaching language, never the source
    // reading). This exists specifically because a reliable local-
    // language voice often isn't installed on the device at all (see
    // the fallback below, which used to be the ONLY option) — a real
    // Gemini-generated clip works regardless of what's installed
    // locally, with one fixed teacher voice (GEMINI_TEACHER_VOICE)
    // every time, in every language. Cached in IndexedDB by exact text
    // (lib/client/tts-cache.ts) so the SAME paragraph is only ever
    // sent to Gemini once, then replayed instantly forever after —
    // matching this app's "prepared once, replayed forever" design.
    // Any failure here (no Gemini key connected, network error, quota
    // exhausted even after key rotation, decode failure) falls straight
    // through to the exact same browser-speech path used for the
    // source-reading step — a local-language class never goes fully
    // silent just because Gemini was unreachable.
    if (useGeminiVoice) {
      try {
        const played = await tryGeminiVoice(text, finish);
        if (played) return;
      } catch { /* fall through to browser speech below */ }
    }

    // WHY THE TRY/CATCH BELOW: everything from here down used to have
    // no error handling at all. Every single teaching step in the
    // whole class — every paragraph read, every explanation, the
    // combined explain-while-write pass — funnels through this one
    // function, chained via onComplete callbacks rather than a loop a
    // student could nudge forward again. If ANYTHING in this fallback
    // path threw (loadSpeechVoices() rejecting, speakChunked() hitting
    // one of the various known Android/Chrome speechSynthesis quirks,
    // literally any unexpected error) — finish() never got called,
    // onComplete never fired, and the ENTIRE REST OF THE CLASS silently
    // froze with no error shown and no way to recover except pausing
    // and restarting from a different point. This is very likely what
    // "breaking occasionally" actually was: not a total failure, but
    // one single narration step out of dozens per lesson hitting a
    // rare error with nothing catching it. Now, whatever goes wrong
    // here, the class still moves on to the next step instead of
    // stopping dead.
    try {
      if (!("speechSynthesis" in window)) { setStatus("This browser has no speech voice. Continuing the visual lesson."); finishAfterMinDisplay(); return; }
      // Instant after the first load — the voice list is cached module-wide,
      // so scene changes no longer stall on the voiceschanged timeout.
      const locale=getSpeechLang(narrationLanguage); const voices=await loadSpeechVoices();
      const localVoice=selectFemaleVoice(voices,locale);
      if (!localVoice) {
        const langLabel = SUPPORTED_LANGUAGES.find(item=>item.id===narrationLanguage)?.label||narrationLanguage;
        setStatus(`No ${langLabel} voice found on this device — teaching silently with the whiteboard and text. The free "Google Text-to-Speech" app (Play Store) usually adds this voice.`);
        finishAfterMinDisplay(); return;
      }
      // Chunked speech: the short first sentence starts almost instantly,
      // remaining chunks chain seamlessly; also sidesteps Chrome's known
      // long-utterance stall. The watchdog stays as the last safety net.
      // A provider-independent watchdog was installed before Edge/Piper were
      // attempted, so do not replace it here and lose the original timer id.
      chunkedSpeechRef.current = speakChunked({ text, locale, voice: localVoice, rate: teachingSpeed, onDone: finish });
    } catch (e) {
      console.error("[narrate] unexpected error in the speech fallback path — continuing the class regardless:", e);
      setStatus("A voice hiccup on this step — continuing the lesson.");
      finishAfterMinDisplay();
    }
  }
  async function continueClassFromNextPage(activeLesson:any,runId:number){
    if(playbackRunRef.current!==runId)return;
    setClassStarted(false);setSpeaking(false);setBoardPlaying(false);setPlaybackState("stopped");
    const dropped=Array.isArray(activeLesson?.droppedSections)?activeLesson.droppedSections:[];
    if(dropped.length){
      const details=dropped.map((section:any)=>section.sourcePage
        ? `${section.heading} (page ${section.sourcePage})`
        : `${section.heading} (source page unknown)`).join(", ");
      setStatus(`Class stopped because ${dropped.length} prepared section${dropped.length===1?" was":"s were"} not safely matched to the PDF: ${details}. Recreate these sections in Material Studio.`);
      return;
    }
    const taughtPages=new Set<number>((activeLesson?.scenes||[]).map((item:any)=>Number(item?.sourcePage||0)).filter((page:number)=>page>0));
    const missingPages=Array.from({length:Math.max(0,totalPages)},(_,index)=>index+1).filter(page=>!taughtPages.has(page));
    if(missingPages.length){
      setStatus(`Prepared teaching ended, but the PDF still has pages without prepared classroom material: ${compactPageRanges(missingPages)}. Prepare those pages in Material Studio to continue the class.`);
      return;
    }
    setStatus(`Prepared class genuinely complete · ${activeLesson?.scenes?.length || 0} scenes taught across all ${totalPages} PDF pages. AI was not called during playback.`);
  }
  function openChapterTest(active: Scene, sceneIndex: number) {
    const questions = active.chapterQuestions || [];
    if (!questions.length) return false;
    setSpeaking(false); setBoardPlaying(false); setClassStarted(false);
    setChapterAnswers({}); setChapterResult(null);
    setChapterTest({ sceneIndex, chapterId: active.chapterId || `chapter-${sceneIndex + 1}`, chapterTitle: active.chapterTitle || active.title, questions });
    setStatus(`Chapter complete. Take the 5-question test before the next chapter.`);
    return true;
  }
  async function submitChapterTest() {
    if (!chapterTest || Object.keys(chapterAnswers).length < chapterTest.questions.length) { setStatus("Answer every question before submitting the chapter test."); return; }
    const answers = chapterTest.questions.map(q => ({ question: q.question, selectedIndex: chapterAnswers[q.id], correctIndex: q.correctIndex, correct: chapterAnswers[q.id] === q.correctIndex, bloomsLevel: q.bloomsLevel }));
    const score = answers.filter(a => a.correct).length, total = answers.length, percentage = Math.round((score / total) * 100), passed = percentage >= 60;
    setChapterResult({ score, total, percentage, passed });
    try {
      const response = await fetch("/api/student/chapter-assessments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studentId: profile?.email || profile?.name || "local-student", documentId: doc, textbookTitle: docs.find(d => d.id === doc)?.name, subject: docs.find(d => d.id === doc)?.subject, chapterId: chapterTest.chapterId, chapterTitle: chapterTest.chapterTitle, answers }) });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        if (isSessionExpiredResponse(response.status, body?.error)) {
          // Distinct from every other failure below: the score is
          // genuinely calculated and shown, but it was NOT saved, which
          // means it will NOT reach Progress or the Parent Portal — the
          // student needs to know that plainly, not a vague "retry".
          setStatus(`Test scored ${score}/${total} (${percentage}%), but your login has expired so this result was NOT saved and will NOT reach the Parent Portal. Log in again, then retake this chapter's test to record it.`);
          return;
        }
        throw new Error(body?.error || "Could not save test result");
      }
      setStatus(`Chapter test saved · ${score}/${total} (${percentage}%). This result is now available in Progress and the Parent Portal.`);
    } catch { setStatus(`Test scored ${score}/${total}, but the parent report could not be saved. Please retry.`); }
  }
  function continueAfterChapterTest() {
    if (!chapterTest || !chapterResult) return;
    const following = chapterTest.sceneIndex + 1;
    setChapterTest(null); setChapterResult(null); setChapterAnswers({}); setClassStarted(true);
    const runId = ++playbackRunRef.current;
    if (following < (lesson?.scenes?.length || 0)) {
      const nextPage=Number(lesson?.scenes?.[following]?.sourcePage||0);
      const targetPage=nextPage>0?Math.max(1,Math.min(totalPages,nextPage)):pageNum;
      if(blockUnsafeAutomaticPageJump(pageNum,targetPage))return;
      if(targetPage!==pageNum){
        setPageTransition({from:pageNum,to:targetPage});
        setStatus(`Chapter complete. Moving the textbook and whiteboard together to page ${targetPage}.`);
        window.setTimeout(()=>{
          if(playbackRunRef.current!==runId)return;
          setPageNum(targetPage);
          window.setTimeout(()=>{
            if(playbackRunRef.current!==runId)return;
            setPageTransition(null);
            playSceneAt(following,lesson,runId);
          },450);
        },180);
      }else playSceneAt(following, lesson, runId);
    } else void continueClassFromNextPage(lesson, runId);
  }
  function playSceneAt(next:number,activeLesson:any=lesson,runId=playbackRunRef.current,startUnitIndex=0,resumeStage:"source"|"translation"|"board"="source",languagePass:RepeatLanguage="both"){
    if (hasParagraphLesson) {
      const targetScene = activeLesson?.scenes?.[next];
      const targetPage = Number(targetScene?.sourcePage || pageNum);
      classroomEngine.seekToPage(targetPage);
      classroomEngine.resume();
      return;
    }
    // A scene engine is only a worker owned by the class session. Detach the
    // old worker before stopping it so its final `stopped` notification cannot
    // overwrite the state of the next paragraph that is about to start.
    const previousPlayback=orderedPlaybackRef.current;
    orderedPlaybackRef.current=null;
    previousPlayback?.stop();
    if(resumeStage==="source"&&languagePass!=="malayalam")setBoardLanguageMode("english");
    if(playbackRunRef.current!==runId)return;
    const active=activeLesson?.scenes?.[next] as Scene;
    if(!active){setClassStarted(false);setPlaybackState("stopped");return;}
    // Every valid scene handoff remains part of the same live class. Keep the
    // header, main status card, and floating controls aligned with the worker
    // that is about to execute this paragraph.
    setClassStarted(true);
    setPlaybackState("playing");
    syncScene(next,activeLesson);
    let advanced=false;
    const advance=()=>{
      if(advanced||playbackRunRef.current!==runId)return;
      advanced=true;
      // Chapter assessments must not interrupt the live teaching sequence.
      // They remain available through Quizzes; Continue always advances.
      let following=next+1;
      while(following<(activeLesson?.scenes?.length||0)&&isRepeatedTeachingScene(active,activeLesson.scenes[following] as Scene|undefined))following++;
      if(following<(activeLesson?.scenes?.length||0)){
        const followingScene=activeLesson.scenes[following] as Scene|undefined;
        const followingPage=Number(followingScene?.sourcePage||0);
        const currentPage=Number(active.sourcePage||pageNum);
        const targetPage=followingPage>0?Math.max(1,Math.min(totalPages,followingPage)):currentPage;
        if(blockUnsafeAutomaticPageJump(currentPage,targetPage))return;
        // Do not turn the PDF merely because one scene ended: several
        // formulas/problems can belong to the same textbook page. Only the
        // final scene on that page initiates this transition. Fade the two
        // teaching surfaces together, render the target PDF page, and only
        // then start its matching whiteboard scene.
        if(targetPage!==currentPage){
          setBoardPlaying(false);
          setPageTransition({from:currentPage,to:targetPage});
          setStatus(`Page ${currentPage} complete. Moving the textbook and whiteboard together to page ${targetPage}.`);
          window.setTimeout(()=>{
            if(playbackRunRef.current!==runId)return;
            setPageNum(targetPage);
            window.setTimeout(()=>{
              if(playbackRunRef.current!==runId)return;
              setPageTransition(null);
              playSceneAt(following,activeLesson,runId);
            },450);
          },180);
        }else{
          window.setTimeout(()=>playSceneAt(following,activeLesson,runId),300);
        }
      }else{
        setSpeaking(false);setBoardPlaying(false);void continueClassFromNextPage(activeLesson,runId);
      }
    };
    // Playback is continuous: after the complete English + Malayalam pass,
    // move directly to the next prepared teaching portion. The former
    // comprehension gate paused here for most mathematics scenes and its
    // prompt could be hidden behind the detached/focused whiteboard, making
    // an intentional wait look exactly like a frozen class. Repeat remains
    // available through the visible playback controls without blocking the
    // automatic lesson sequence.
    const finishTeachingPortion=()=>advance();
    if(active.phase==="unit"){
      setBoardPlaying(false);
      const groundedBoardLines=[
        ...(active.board||[]),
        active.sourceNarration,
        active.explanationNarration,
        ...(active.paragraphUnits||[]).flatMap(unit=>[unit.source,unit.explanation]).filter(Boolean),
      ].filter((line):line is string=>Boolean(line));
      const teachingBoardPlan=ensureMathematicsWhiteboardPlan(sourceGroundedWhiteboardPlan(active.whiteboardCommands,active.sourceNarration),groundedBoardLines,active.narration);
      const savedBoardText=whiteboardPlanLines(teachingBoardPlan).join(" ");
      const englishSourceLines=(active.paragraphUnits||[])
        .flatMap((unit,index)=>[`${teachingUnitTag(unit,index,active.sourcePage)} · English`,unit.source])
        .map(safeBoardLine).filter(Boolean);
      const englishBoardPlan=/[\u0D00-\u0D7F]/.test(savedBoardText)
        ? ensureMathematicsWhiteboardPlan(planFromBoardLines(englishSourceLines.length?englishSourceLines:[active.sourceNarration||active.title]),englishSourceLines,active.sourceNarration)
        : teachingBoardPlan;
      // The combined "explain while writing" pass — replaces what used
      // to be two separate steps (a whole-block spoken explanation
      // with the board blank, THEN a separately-timed board animation
      // narrating its own "solve" script) with ONE pass where the
      // board writes and speaks line by line together, using each
      // write command's own .narration field (see
      // lib/whiteboard-commands.ts and the WHITEBOARD_COMMAND_JSON_
      // INSTRUCTION prompt that asks the model for exactly this).
      // Runs ONCE per page/scene, not once per paragraph — whiteboard-
      // Commands describes the whole page's board, not one paragraph
      // at a time, so replaying all of it after every paragraph would
      // just repeat the same walkthrough over and over.
      const explainWhileWriting=(afterBoard:()=>void,boardLanguagePass:LanguagePass=languagePass)=>{
        if(playbackRunRef.current!==runId)return;
        const passBoardPlan=boardLanguagePass==="english"?englishBoardPlan:malayalamPlanForScene(active);
        const passText=whiteboardPlanLines(passBoardPlan).join(" ");
        if(boardLanguagePass==="malayalam"&&!/[\u0D00-\u0D7F]/.test(passText)){
          setSpeaking(false);setBoardPlaying(false);
          setStatus("Malayalam translation is missing for this portion. Skipping only the missing translation and continuing automatically.");
          // A missing optional language pass must not strand the teaching
          // cursor on an otherwise completed paragraph. The old return left
          // readSource()/advance() with no callback at all, so the class could
          // never reach the next paragraph. Continue without substituting the
          // English narration as Malayalam.
          window.setTimeout(()=>{
            if(playbackRunRef.current===runId)afterBoard();
          },600);
          return;
        }
        const hasRealBoardContent = passBoardPlan.commands.some(command=>command.action==="write");
        if(!hasRealBoardContent){
          // No board content at all for this page — fall back to a
          // plain spoken explanation so the class still teaches
          // something instead of silently skipping to the next page.
          if(!active.narration){afterBoard();return;}
          setStatus(`Explaining ${active.title}.`);
          void narrate(active.narration,afterBoard,active.narrationLanguage||teachingLanguage,false,true);
          return;
        }
        // The same board was shown silently during the English PDF
        // reading. Replay it now with its Malayalam narration so both
        // language passes teach against a visible whiteboard.
        boardNarrationEnabledRef.current=true;
        setPlaybackBoardPlan(passBoardPlan);
        setBoardLanguageMode(boardLanguagePass==="malayalam"?"malayalam":"english");
        boardNarrationLanguageRef.current=boardLanguagePass==="english"
          ? (active.sourceLanguage||sourceLanguage)
          : "malayalam";
        setBoardSyncToken(token=>token+1);
        setStatus(`Explaining ${active.title} while writing it on the whiteboard.`);
        setSpeaking(true);
        // Same reasoning as narrate()'s fix above: this whole step
        // depends on WhiteboardCommandEngine's onComplete callback
        // actually firing (see the JSX below), with nothing else
        // driving it forward. If the board's own animation loop ever
        // gets stuck — a malformed AI-generated command, an unexpected
        // internal error — this would otherwise wait forever with the
        // class just silently stopped on this scene. A bounded timeout
        // guarantees the class always moves on eventually, exactly
        // like every other step in this file now does.
        let boardDone = false;
        const finishBoard = (actuallyCompleted=true) => {
          if (boardDone || playbackRunRef.current!==runId) return;
          boardDone = true;
          // A completed lesson is one bilingual teaching unit. Store the
          // grounded English board first and its matching Malayalam pass
          // second; never let the second pass replace the first in history.
          if(actuallyCompleted)saveSolvedBoard(active.title,active.sourcePage,boardLanguagePass==="malayalam"?"malayalam":"english",englishBoardPlan,malayalamPlanForScene(active));
          setSpeaking(false); setBoardPlaying(false); afterBoard();
        };
        const boardWatchdog = window.setTimeout(() => {
          console.error("[explainWhileWriting] whiteboard never signalled completion — continuing the class regardless");
          finishBoard(false);
        }, 3 * 60 * 1000);
        boardCompleteRef.current = () => { window.clearTimeout(boardWatchdog); finishBoard(); };
        setBoardPlaying(true);
      };
      let sourceBoardStarted=false;
      const startBoardForEnglishReading=()=>{
        if(sourceBoardStarted)return;
        const hasBoard=englishBoardPlan.commands.some(command=>command.action==="write");
        if(!hasBoard)return;
        sourceBoardStarted=true;
        setPlaybackBoardPlan(englishBoardPlan);
        setBoardLanguageMode("english");
        boardNarrationEnabledRef.current=false;
        boardCompleteRef.current=()=>{};
        setBoardSyncToken(token=>token+1);
        setBoardPlaying(true);
      };
      // ── Primary forward teaching (Play / Pause / Resume / auto-advance):
      // OpenMAIC-style single-cursor engine, fixed order per paragraph —
      // read the English PDF paragraph, explain it on the whiteboard in
      // English WITH narration, then explain it in Malayalam. Unlike the
      // engine below, nothing here is conditioned on `languagePass`, so a
      // paragraph can never silently collapse down to "only Malayalam" —
      // each of the three steps runs independently based purely on
      // whether that paragraph's own source/solve/explanation text
      // exists, never on a shared language-pass flag.
      if(active.paragraphUnits && active.paragraphUnits.length>0 && languagePass==="both"){
        const units=active.paragraphUnits!;
        const firstUnit=Math.max(0,Math.min(startUnitIndex,units.length));
        const teachParagraphs:UnitTeachingParagraph[]=units.slice(firstUnit).map((unit,offset)=>{
          const unitIndex=firstUnit+offset;
          return {
            id:`scene-${next}:unit-${unitIndex}`,
            page:Number(unit.page||active.sourcePage||pageNum),
            paragraph:unit.paragraph||unitIndex+1,
            tag:teachingUnitTag(unit,unitIndex,active.sourcePage),
            source:unit.source||"",
            solve:safeBoardLine(unit.solve)||"",
            explanation:unit.explanation||"",
          };
        });

        const waitForNarration=(text:string,language:string,signal:AbortSignal)=>new Promise<void>(resolve=>{
          let settled=false;
          const safetyMs=Math.min(30000,Math.max(8000,(text.length*90)/Math.max(teachingSpeed,.5)));
          const finish=()=>{if(settled)return;settled=true;window.clearTimeout(safetyTimer);signal.removeEventListener("abort",cancel);resolve();};
          const cancel=()=>{stopNarrationAudio();finish();};
          const safetyTimer=window.setTimeout(()=>{
            if(settled)return;
            setStatus("The voice did not report completion. Continuing automatically to the next teaching action.");
            stopNarrationAudio();
            finish();
          },safetyMs);
          signal.addEventListener("abort",cancel,{once:true});
          void narrate(text,finish,language,false,false);
        });

        const waitForBoard=(text:string,signal:AbortSignal)=>new Promise<void>(resolve=>{
          const plan=planFromBoardLines([text].filter(Boolean));
          const hasContent=plan.commands.some((command:any)=>command.action==="write");
          if(!hasContent){resolve();return;}
          setPlaybackBoardPlan(plan);
          setBoardLanguageMode("english");
          boardNarrationEnabledRef.current=true;
          boardNarrationLanguageRef.current=active.sourceLanguage||sourceLanguage;
          setStatus(`Explaining ${active.title} on the whiteboard.`);
          setSpeaking(true);setBoardSyncToken(token=>token+1);setBoardPlaying(true);
          let settled=false;
          const finish=(completed=true)=>{
            if(settled)return;settled=true;window.clearTimeout(watchdog);signal.removeEventListener("abort",cancel);
            if(completed&&playbackRunRef.current===runId)saveSolvedBoard(active.title,active.sourcePage,"english",plan);
            setSpeaking(false);setBoardPlaying(false);resolve();
          };
          const cancel=()=>finish(false);
          const watchdog=window.setTimeout(()=>finish(false),3*60*1000);
          signal.addEventListener("abort",cancel,{once:true});
          boardCompleteRef.current=()=>finish(true);
        });

        let engine:UnitTeachingEngine;
        engine=new UnitTeachingEngine({
          paragraphs:teachParagraphs,
          actionTimeoutMs:(action)=>action.phase==="board"
            ?150000
            :Math.min(90000,Math.max(20000,((action.phase==="source"?action.paragraph.source:action.paragraph.explanation).length*105)/Math.max(teachingSpeed,.5))),
          callbacks:{
            speak:(text,phase,_paragraph,signal)=>waitForNarration(text,phase==="malayalam"?"malayalam":(active.sourceLanguage||sourceLanguage),signal),
            writeBoard:(text,_paragraph,signal)=>waitForBoard(text,signal),
            onModeChange:(nextMode)=>{
              if(orderedPlaybackRef.current!==engine)return;
              setPlaybackState(nextMode==="playing"?"playing":nextMode==="paused"?"paused":"stopped");
            },
            onPhaseChange:(phase,paragraph)=>{
              const unitIndex=teachParagraphs.findIndex(p=>p.id===paragraph.id);
              activeUnitIndexRef.current=firstUnit+Math.max(0,unitIndex);
              setActiveUnitIndex(activeUnitIndexRef.current);
              narrationStageRef.current=phase==="board"?"board":phase==="malayalam"?"translation":"source";
              setStatus(
                phase==="source"?`${paragraph.tag}: reading the tagged English PDF paragraph.`
                :phase==="board"?`${paragraph.tag}: explaining on the whiteboard.`
                :`${paragraph.tag}: explaining in Malayalam.`,
              );
            },
            onHistoryUpdate:(sceneHistory)=>{
              // A fresh engine is created per scene, so its own buffer resets
              // each time — fold just the newest completed paragraph into the
              // component-level ring buffer so history survives page turns.
              const newest=sceneHistory[sceneHistory.length-1];
              if(!newest)return;
              setTeachingHistory(prev=>{
                if(prev[prev.length-1]?.id===newest.id)return prev;
                const merged=[...prev,newest];
                return merged.length>5?merged.slice(merged.length-5):merged;
              });
            },
            onProgress:(snapshot)=>{
              if(!doc)return;
              classroomProgress.set(doc,{
                scene:next,
                page:Number(active.sourcePage||pageNum),
                narrationStage:snapshot.phase==="board"?"board":snapshot.phase==="malayalam"?"translation":"source",
                playbackActionId:snapshot.actionId||"",
                classWasActive:true,
              });
            },
            onError:(error)=>{
              console.error("[UnitTeachingEngine] action failed; continuing",error);
              setStatus("One teaching action had a problem. Continuing safely to the next action.");
            },
            onComplete:()=>{
              if(playbackRunRef.current!==runId)return;
              activeUnitIndexRef.current=units.length;setActiveUnitIndex(units.length);
              finishTeachingPortion();
            },
          },
        });
        orderedPlaybackRef.current=engine;
        setPlaybackState("playing");
        engine.start();
        return;
      }
      // ── Explicit "repeat in one language only" (repeatCurrentTeachingUnit)
      // still uses the flexible action-list engine below: it needs the
      // language-transition pause and the languagePass gating that the
      // primary engine above deliberately does not have.
      if(active.paragraphUnits && active.paragraphUnits.length>0){
        const units=active.paragraphUnits!;
        const malayalamPlan=malayalamPlanForScene(active);
        const actions:ClassroomPlaybackAction<ClassroomActionPayload>[]=[];
        const firstUnit=Math.max(0,Math.min(startUnitIndex,units.length));

        units.slice(firstUnit).forEach((unit,offset)=>{
            const unitIndex=firstUnit+offset;
            const stablePrefix=`scene-${next}:page-${unit.page||active.sourcePage||pageNum}:paragraph-${unit.paragraph||unitIndex+1}`;
            if(languagePass!=="malayalam"&&unit.source)actions.push({
              id:`${stablePrefix}:english`,
              sceneIndex:next,unitIndex,page:Number(unit.page||active.sourcePage||pageNum),paragraph:unit.paragraph||unitIndex+1,
              phase:"source",payload:{kind:"source",text:unit.source,language:active.sourceLanguage||sourceLanguage,tag:teachingUnitTag(unit,unitIndex,active.sourcePage)},
            });
            if(languagePass==="both"&&unit.explanation)actions.push({id:`${stablePrefix}:transition`,sceneIndex:next,unitIndex,page:Number(unit.page||active.sourcePage||pageNum),paragraph:unit.paragraph||unitIndex+1,phase:"language-transition",payload:{kind:"transition",paragraph:unit.paragraph||unitIndex+1}});
            if(languagePass!=="english"&&unit.explanation)actions.push({
              id:`${stablePrefix}:malayalam`,sceneIndex:next,unitIndex,page:Number(unit.page||active.sourcePage||pageNum),paragraph:unit.paragraph||unitIndex+1,
              phase:"malayalam-board",payload:{kind:"source",text:unit.explanation,language:"malayalam",tag:`${teachingUnitTag(unit,unitIndex,active.sourcePage)} · Malayalam`},
            });
            const boardLines=[unit.solve].map(safeBoardLine).filter(Boolean);
            if(boardLines.length){
              const boardLanguage:"english"|"malayalam"=/[\u0D00-\u0D7F]/.test(boardLines.join(" "))?"malayalam":"english";
              actions.push({id:`${stablePrefix}:whiteboard`,sceneIndex:next,unitIndex,page:Number(unit.page||active.sourcePage||pageNum),paragraph:unit.paragraph||unitIndex+1,phase:"english-board",payload:{kind:"board",plan:planFromBoardLines(boardLines),language:boardLanguage,title:active.title}});
            }
          });

        const waitForNarration=(text:string,language:string,signal:AbortSignal)=>new Promise<void>(resolve=>{
          let settled=false;
          // Audio providers occasionally start successfully but never emit an
          // ended/error event. Keep this watchdog beside the executor itself
          // so the highlighted paragraph is always released even if the
          // provider callback and the engine-level timeout both race with a
          // browser audio interruption.
          const safetyMs=Math.min(30000,Math.max(8000,(text.length*90)/Math.max(teachingSpeed,.5)));
          const finish=()=>{if(settled)return;settled=true;window.clearTimeout(safetyTimer);signal.removeEventListener("abort",cancel);resolve();};
          const cancel=()=>{stopNarrationAudio();finish();};
          const safetyTimer=window.setTimeout(()=>{
            if(settled)return;
            setStatus("The voice did not report completion. Continuing automatically to the next teaching action.");
            stopNarrationAudio();
            finish();
          },safetyMs);
          signal.addEventListener("abort",cancel,{once:true});
          void narrate(text,finish,language,false,false);
        });
        const waitForTransition=(signal:AbortSignal)=>new Promise<void>(resolve=>{
          setSpeaking(false);setBoardPlaying(false);setLanguageTransition({});
          setStatus("English teaching complete. The matching Malayalam teaching will begin next.");
          const finish=()=>{window.clearTimeout(timer);signal.removeEventListener("abort",finish);setLanguageTransition(null);resolve();};
          const timer=window.setTimeout(finish,750);
          signal.addEventListener("abort",finish,{once:true});
        });
        const waitForBoard=(payload:Extract<ClassroomActionPayload,{kind:"board"}>,signal:AbortSignal)=>new Promise<void>(resolve=>{
          const boardText=whiteboardPlanLines(payload.plan).join(" ");
          if(payload.language==="malayalam"&&!/[\u0D00-\u0D7F]/.test(boardText)){
            setStatus("Malayalam translation is missing for this portion. Continuing without substituting English.");
            const timer=window.setTimeout(resolve,350);
            signal.addEventListener("abort",()=>{window.clearTimeout(timer);resolve();},{once:true});
            return;
          }
          const hasContent=payload.plan?.commands?.some((command:any)=>command.action==="write");
          if(!hasContent){resolve();return;}
          setPlaybackBoardPlan(payload.plan);setBoardLanguageMode(payload.language);
          boardNarrationEnabledRef.current=true;
          boardNarrationLanguageRef.current=payload.language==="english"?(active.sourceLanguage||sourceLanguage):"malayalam";
          setStatus(`${payload.language==="english"?"English":"Malayalam"} explanation: writing and speaking the same whiteboard steps.`);
          setSpeaking(true);setBoardSyncToken(token=>token+1);setBoardPlaying(true);
          let settled=false;
          const finish=(completed=true)=>{
            if(settled)return;settled=true;window.clearTimeout(watchdog);signal.removeEventListener("abort",cancel);
            if(completed&&playbackRunRef.current===runId)saveSolvedBoard(active.title,active.sourcePage,payload.language,englishBoardPlan,malayalamPlan);
            setSpeaking(false);setBoardPlaying(false);resolve();
          };
          const cancel=()=>finish(false);
          const watchdog=window.setTimeout(()=>finish(false),3*60*1000);
          signal.addEventListener("abort",cancel,{once:true});
          boardCompleteRef.current=()=>finish(true);
        });

        let engine:ClassroomPlaybackEngine<ClassroomActionPayload>;
        engine=new ClassroomPlaybackEngine<ClassroomActionPayload>({
          actions,
          onStateChange:nextState=>{
            // `complete` here means this scene worker completed, not that the
            // whole class stopped. onComplete below immediately hands control
            // to the next paragraph/page. Ignore stale workers as well.
            if(orderedPlaybackRef.current!==engine||nextState==="complete")return;
            setPlaybackState(nextState);
          },
          // Resume is driven by the explicit saved scene/unit/stage cursor.
          // Reusing permanent `ready` flags here made a newly-created worker
          // skip actions that belonged to the current live run, often leaving
          // the class stopped after its first paragraph.
          initialBlockStatuses:{},
          onBlockStatus:(action,blockStatus)=>{
            if(!doc)return;
            const previous=classroomProgress.get(doc)?.playbackBlockStatuses||{};
            classroomProgress.set(doc,{playbackBlockStatuses:{...previous,[action.id]:blockStatus}});
          },
          actionTimeoutMs:action=>{
            if(action.payload.kind==="transition")return 5000;
            if(action.payload.kind==="source"){
              // Normal paragraphs should finish from the real audio event.
              // This is only a safety ceiling for providers that never emit
              // ended/error; it is deliberately shorter than the old
              // three-minute silent wait that looked like a frozen lesson.
              return Math.min(90000,Math.max(20000,(action.payload.text.length*105)/Math.max(teachingSpeed,.5)));
            }
            return 150000;
          },
          execute:async(action,signal)=>{
            if(playbackRunRef.current!==runId||signal.aborted)return;
            if(action.phase==="source"){
              narrationStageRef.current="source";activeUnitIndexRef.current=action.unitIndex;setActiveUnitIndex(action.unitIndex);
            }else if(action.phase==="malayalam-board")narrationStageRef.current="translation";
            else narrationStageRef.current="board";
            if(action.payload.kind==="source"){
              setStatus(`${action.payload.tag}: reading the tagged English PDF paragraph.`);
              await waitForNarration(action.payload.text,action.payload.language,signal);
            }else if(action.payload.kind==="transition")await waitForTransition(signal);
            else await waitForBoard(action.payload,signal);
          },
          onCursor:cursor=>{
            playbackActionIndexRef.current=cursor.actionIndex;setPlaybackActionIndex(cursor.actionIndex);
            if(doc)classroomProgress.set(doc,{scene:next,page:Number(active.sourcePage||pageNum),unitIndex:cursor.unitIndex,narrationStage:cursor.phase==="source"?"source":cursor.phase==="malayalam-board"?"translation":"board",playbackActionIndex:cursor.actionIndex,playbackActionId:cursor.actionId||"",classWasActive:true});
          },
          onError:(error,action)=>{
            console.error("[ClassroomPlaybackEngine] action failed; continuing",action.id,error);
            setStatus("One teaching action had a problem. Continuing safely to the next action.");
          },
          onComplete:()=>{
            if(playbackRunRef.current!==runId)return;
            playbackActionIndexRef.current=0;setPlaybackActionIndex(0);
            activeUnitIndexRef.current=units.length;setActiveUnitIndex(units.length);
            finishTeachingPortion();
          },
        });
        orderedPlaybackRef.current=engine;
        setPlaybackState("playing");
        engine.start(0);
        return;
      }
    }
    if(active.phase==="read")setStatus(`Reading the highlighted textbook paragraph.`);else if(active.phase==="explain")setStatus(`Explaining in ${active.narrationLanguage||teachingLanguage}.`);else if(active.phase==="solve")setStatus("Solving on the whiteboard.");
    // Legacy phase-based scenes follow the same continuous-playback rule.
    // A solve scene must not silently wait for a comprehension-dialog action.
    void narrate(active.narration,advance,active.narrationLanguage||(active.phase==="read"?sourceLanguage:teachingLanguage),active.phase==="solve",active.phase!=="read");
  }
  function confirmUnderstood(){
    const completedSceneIndex=comprehensionPrompt?.sceneIndex ?? scene;
    window.speechSynthesis.cancel();
    stopNarrationAudio();
    stopBoardLineAudio();
    setBoardPlaying(false);
    setBoardLanguageMode("english");
    setComprehensionPrompt(null);
    setChapterTest(null);
    setChapterResult(null);
    setChapterAnswers({});
    pendingComprehensionAdvanceRef.current=null;
    setSpeaking(false);
    setClassStarted(true);
    setStatus("Understood. Continuing automatically to the next teaching portion.");
    const activeLesson=lesson;
    if(!activeLesson?.scenes?.length){setClassStarted(false);setStatus("Lesson complete.");return;}
    const current=activeLesson.scenes[completedSceneIndex] as Scene|undefined;
    // A green Continue means continue teaching, including at a chapter
    // boundary. Previously openChapterTest() set classStarted=false here,
    // so the covered quiz made the button appear broken on a focused board.
    let next=completedSceneIndex+1;
    while(next<activeLesson.scenes.length&&current&&isRepeatedTeachingScene(current,activeLesson.scenes[next] as Scene|undefined))next++;
    const runId=++playbackRunRef.current;
    if(next<activeLesson.scenes.length){
      const nextPage=Number(activeLesson.scenes[next]?.sourcePage||0);
      const currentPage=Number(current?.sourcePage||pageNum);
      const targetPage=nextPage>0?Math.max(1,Math.min(totalPages,nextPage)):currentPage;
      if(blockUnsafeAutomaticPageJump(currentPage,targetPage))return;
      if(targetPage!==currentPage){
        setPageTransition({from:currentPage,to:targetPage});
        setStatus(`Understood. Moving to textbook page ${targetPage}.`);
        window.setTimeout(()=>{
          if(playbackRunRef.current!==runId)return;
          setPageNum(targetPage);
          window.setTimeout(()=>{
            if(playbackRunRef.current!==runId)return;
            setPageTransition(null);
            playSceneAt(next,activeLesson,runId);
          },450);
        },180);
      }else{
        window.setTimeout(()=>playSceneAt(next,activeLesson,runId),120);
      }
    }else{
      window.setTimeout(()=>void continueClassFromNextPage(activeLesson,runId),120);
    }
  }
  function cancelUnderstandingCheck(){
    window.speechSynthesis.cancel();
    stopNarrationAudio();
    stopBoardLineAudio();
    pendingComprehensionAdvanceRef.current=null;
    setComprehensionPrompt(null);
    setSpeaking(false);
    setBoardPlaying(false);
    setStatus("Understanding check closed. The class remains paused while you use the camera/mic pane to ask Gemini.");
  }
  function repeatCurrentTeachingUnit(languagePass:RepeatLanguage){
    window.speechSynthesis.cancel();
    stopNarrationAudio();
    pendingComprehensionAdvanceRef.current=null;
    setComprehensionPrompt(null);
    setSpeaking(false);
    const runId=++playbackRunRef.current;
    const startStage=languagePass==="malayalam"?"translation":"source";
    setStatus(`Repeating ${lesson?.scenes?.[scene]?.title||"this lesson"} in ${languagePass==="both"?"English and Malayalam":languagePass==="english"?"English":"Malayalam"}.`);
    playSceneAt(scene,lesson,runId,0,startStage,languagePass);
  }
  // WHY the 4th argument: previously playSceneAt() always started a
  // paragraph-unit scene at paragraph 0, no matter where playback had
  // been paused — this is what was resetting the class to the
  // beginning of the CURRENT page's reading + translation every time
  // "Resume Class" was pressed, even mid-paragraph. scene itself is
  // untouched by pauseTeaching(), and activeUnitIndex already tracks
  // the last paragraph actually reached (set on every playUnit call),
  // so passing it through here resumes from exactly that paragraph —
  // moving to a genuinely different scene (advance(), goScene(),
  // continueAfterChapterTest()) still starts fresh at 0 by default,
  // since only a same-scene resume should skip ahead.
  function speak() {
    if (!lesson?.scenes?.[scene]) return;
    setResumePrompt(null);
    if (hasParagraphLesson) {
      classroomEngine.resume();
      return;
    }
    if(classStarted&&orderedPlaybackRef.current){
      setStatus("Resuming from the interrupted teaching action.");
      orderedPlaybackRef.current.resume();
      return;
    }
    const runId=++playbackRunRef.current;
    setClassStarted(true);
    playSceneAt(scene,lesson,runId,activeUnitIndexRef.current,narrationStageRef.current);
  }
  async function startClass() {
    if(comprehensionPrompt)return;
    // The floating controller can start playback even while the saved-class
    // card is visible. Once playback is requested, that card is no longer a
    // pending decision and must not remain over a live lesson.
    setResumePrompt(null);
    if (hasParagraphLesson) {
      primeSpeechEngine();
      classroomEngine.resume();
      return;
    }
    if(doc)classroomProgress.set(doc,{hasStarted:true,classWasActive:true,scene,page:pageNum,unitIndex:activeUnitIndexRef.current,narrationStage:narrationStageRef.current});
    // Play doubles as Resume. A paused class must continue from the
    // synchronously tracked paragraph + language stage; starting the
    // scene again would incorrectly return to the first English PDF
    // paragraph.
    if (classStarted) {
      speak();
      return;
    }

    // Warm up the device TTS engine during the click (user gesture) so
    // the first narration starts immediately instead of paying the
    // 1-3 s engine-initialization cost on scene 1.
    primeSpeechEngine();
    // Proactive check, not reactive: tell the student BEFORE the class
    // starts if their chosen teaching language has no voice on this
    // device, instead of them discovering it as a silently-skipped
    // scene with only a small dim status line as explanation (see
    // narrate()'s comment for the full mechanism this was masking).
    // The class still starts either way — narrate()'s minimum-display-
    // duration fix means it teaches properly via whiteboard + text even
    // with no audio — this is purely about the student understanding
    // why, upfront, with an actionable way to switch language if they'd
    // rather have narration.
    const voiceOk = await hasVoiceFor(teachingLanguage);
    const langLabel = SUPPORTED_LANGUAGES.find(item => item.id === teachingLanguage)?.label || teachingLanguage;
    // WHY NAME THE SPECIFIC APP: "check your phone's Settings" was
    // technically correct but vague — most budget Android phones ship
    // WITHOUT a Malayalam (or Tamil/Kannada/Telugu/...) voice pack
    // pre-installed, but the fix is almost always the same free app:
    // Google's own "Google Text-to-Speech" (com.google.android.tts),
    // available via Play Store on virtually any Android device
    // regardless of what shipped pre-installed. Naming it directly,
    // with a real link, is a concrete action instead of a scavenger
    // hunt through nested settings menus a student may not find.
    setVoiceWarning(voiceOk ? null : {
      message: `No ${langLabel} voice was found on this device. The class will still teach using the whiteboard and on-screen text, but without spoken narration.`,
      installUrl: "https://play.google.com/store/apps/details?id=com.google.android.tts",
    });
    setClassStarted(true);
    // Same reasoning as speak()'s 4th-argument fix above: classStarted can be
    // reset to false mid-scene (a page-jump safety stop, a chapter-test gate,
    // a caught error) without activeUnitIndexRef/narrationStageRef moving
    // backward. Calling playSceneAt() with no cursor args here silently
    // restarted the CURRENT scene at paragraph 0 every time — this is what
    // "the class replays the same paragraph forever" actually was. Passing
    // the tracked cursor through makes this branch resume exactly where
    // playback left off, identical to speak()'s already-correct behavior.
    if (lesson?.scenes?.length) { const runId=++playbackRunRef.current;playSceneAt(scene,lesson,runId,activeUnitIndexRef.current,narrationStageRef.current); }
    else await createLesson(true);
  }
  function pauseTeaching() {
    if (hasParagraphLesson) {
      classroomEngine.pause();
      window.speechSynthesis.cancel();
      stopNarrationAudio();
      stopBoardLineAudio();
      return;
    }
    // Keep the active run identity intact. The central engine owns the exact
    // action cursor and resume() restarts that interrupted action safely.
    orderedPlaybackRef.current?.pause();
    setPlaybackState("paused");
    window.speechSynthesis.cancel();
    stopNarrationAudio();
    setSpeaking(false);
    setBoardPlaying(false);
    setPageTransition(null);
    setLanguageTransition(null);
    setStatus("Class paused. Press Play to resume from this teaching unit.");
  }
  function restartCurrentTeachingPortion(){
    if(!lesson?.scenes?.[scene])return;
    if (hasParagraphLesson) {
      classroomEngine.seekToPage(Number(lesson.scenes[scene]?.sourcePage || pageNum));
      classroomEngine.resume();
      return;
    }
    playbackRunRef.current++;
    orderedPlaybackRef.current?.stop();
    window.speechSynthesis.cancel();
    stopNarrationAudio();
    stopBoardLineAudio();
    setSpeaking(false);setBoardPlaying(false);setPageTransition(null);setLanguageTransition(null);
    setClassStarted(true);
    setStatus("Restarting the current teaching portion safely.");
    const runId=++playbackRunRef.current;
    window.setTimeout(()=>{
      if(playbackRunRef.current!==runId)return;
      playSceneAt(scene,lesson,runId,activeUnitIndexRef.current,narrationStageRef.current);
    },80);
  }
  function handlePrimaryClassControl(){
    if(comprehensionPrompt){confirmUnderstood();return;}
    if(speaking){restartCurrentTeachingPortion();return;}
    void startClass();
  }
  function goScene(next: number) {
    if (hasParagraphLesson) {
      const target = lesson?.scenes?.[next];
      const targetPage = Number(target?.sourcePage || pageNum);
      classroomEngine.seekToPage(targetPage);
      setScene(next);
      setPageNum(Math.max(1, targetPage));
      return;
    }
    playbackRunRef.current++;orderedPlaybackRef.current?.stop();window.speechSynthesis.cancel();stopNarrationAudio();pendingComprehensionAdvanceRef.current=null;setComprehensionPrompt(null);setPageTransition(null);setLanguageTransition(null);setSpeaking(false);if(classStarted){const runId=playbackRunRef.current;playSceneAt(next,lesson,runId);}else{activeUnitIndexRef.current=0;narrationStageRef.current="source";setActiveUnitIndex(0);syncScene(next);}
  }

  /** Finds the scene whose sourcePage exactly matches, or — for a page
   *  with no dedicated teaching scene (e.g. a title/reference page the
   *  lesson skipped) — the closest PRECEDING scene, so the notes and
   *  whiteboard land on the most relevant available content rather than
   *  nothing. Returns -1 if there's no lesson loaded yet at all.
   *  Logic lives in lib/scene-page-sync.ts so it's independently
   *  testable. */
  function findSceneIndexForPage(page: number): number {
    return findSceneIndexForPageImpl(lesson?.scenes, page);
  }

  /**
   * The single entry point for ALL manual PDF-page navigation (thumbnail
   * clicks, the PDF viewer's own prev/next buttons) — previously these
   * called setPageNum() directly, which moved the visible PDF page but
   * left the AI notes and whiteboard frozen on whatever scene was last
   * active, showing content for a DIFFERENT page than what the PDF pane
   * displayed. This routes through goScene() instead — the SAME
   * mechanism the separate scene-navigation buttons already used
   * correctly — so the notes/whiteboard genuinely follow the PDF page,
   * not just the other way around.
   *
   * HONEST TRADEOFF: if the clicked page has no scene of its own, this
   * lands on the closest earlier scene's page instead of the literal
   * page clicked — the PDF view "snaps" to whatever page the notes and
   * whiteboard are actually showing, rather than leaving three panes on
   * three different pages. For the common case (a scene per page), this
   * snapping never happens and the numbers just match everywhere.
   */
  function goToPage(page: number) {
    const clamped = Math.max(1, Math.min(totalPages, page));
    if (hasParagraphLesson) {
      classroomEngine.seekToPage(clamped);
      setPageNum(clamped);
      const matched = findSceneIndexForPage(clamped);
      if (matched >= 0) setScene(matched);
      return;
    }
    const matchedScene = findSceneIndexForPage(clamped);
    // Manual textbook navigation must always honour the literal requested
    // PDF page. Calling goScene() here used to overwrite `clamped` with the
    // nearest scene's sourcePage, so pages without their own scene appeared
    // unable to move forward. Pause active playback, select the closest
    // prepared notes/board scene, then keep the PDF on the chosen page.
    if (matchedScene !== -1 && matchedScene !== scene) {
      playbackRunRef.current++;
      window.speechSynthesis.cancel();
      stopNarrationAudio();
      setSpeaking(false);
      setBoardPlaying(false);
      setScene(matchedScene);
    }
    setPageNum(clamped);
    if (doc) classroomProgress.set(doc, { scene: matchedScene !== -1 ? matchedScene : scene, page: clamped });
  }

  async function ask() {
    if (!question) return;
    const asked = question;
    setThread(prev => [...prev, { role: "student", text: asked }]);
    setQuestion(""); setBusy(true);
    try {
      const extracts = await fetchGrounding(doc, asked, 6); setSources(extracts);
      const context = compactTextbookContext(extracts, 9000);
      const x = await generateWithSelectedAI({
        task: "rag_answer",
        system: `Answer using ONLY the supplied textbook extracts. Be concise and cite [S1], [S2]. ${teachingLanguageInstruction({ sourceLanguage, teachingLanguage, materialLanguage, teachingStyle })}`,
        prompt: `QUESTION: ${asked}\n\nTEXTBOOK EXTRACTS:\n${context}`,
        serverCall: async () => {
          const r = await fetch("/api/rag/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: asked, documentId: doc }) });
          const y = await r.json(); if (!r.ok) throw Error(y.error || "Question failed"); return y.answer;
        },
      });
      setThread(prev => [...prev, { role: "ai", text: `${x.text}${x.warning ? `\n\n${x.warning}` : ""}` }]);
    } catch (e: any) { setThread(prev => [...prev, { role: "ai", text: e.message || "Question failed" }]); }
    setBusy(false);
  }

  useEffect(() => {
    if (notes) return;
    const savedNotes = materials.notes?.data || materials.revision?.data;
    if (savedNotes) setNotes(savedNotes);
  }, [materials, notes]);

  function openMaterialStudioForMissingPack(label: string) {
    setStatus(`${label} has not been prepared for this textbook. Create it once in Material Studio; RAG Classroom will then replay it without AI calls.`);
    router.push("/material-studio");
  }

  function openCreatedMaterial(cardKey: string, label: string, material: any) {
    if (!material) return;
    if (!selectedMaterialLabel) {
      materialReturnRef.current={lesson,topic,scene,page:pageNum,notes,centerTab};
    }
    playbackRunRef.current++;
    window.speechSynthesis.cancel();stopNarrationAudio();
    setSpeaking(false);setBoardPlaying(false);setClassStarted(false);
    const sections = Array.isArray(material.sections) ? material.sections : [];
    setSelectedMaterialKey(cardKey);
    setSelectedMaterialLabel(label);
    setNotes(material);
    setCenterTab("notes");
    setTopic(material.title || label);
    setLessonSafe({
      title: material.title || label,
      scenes: sections.map((section: any, index: number) => ({
        type: label,
        title: section.heading || `${label} ${index + 1}`,
        narration: section.content || section.answer || "",
        board: [section.heading, section.content, section.activity, section.answer].filter(Boolean),
        question: section.activity || "",
        sourceIds: section.sourceIds || [],
        sourcePage: Number(section.sourcePage || material.sources?.find((source:any)=>section.sourceIds?.includes(source.id))?.page || material.sources?.[Math.min(index,(material.sources?.length||1)-1)]?.page || 1),
        visual: section.visual,
        visualizationPlan: section.visualizationPlan,
        whiteboardCommands: section.whiteboardCommands,
      })),
    });
    setScene(0);setBoardPlaying(true);setBoardSyncToken(value => value + 1);
    textbookContext.set({ documentId: doc, documentName: activeDoc?.name || "Indexed textbook", topic: material.title || label });
  }

  function closeOpenedMaterial(){
    playbackRunRef.current++;
    window.speechSynthesis.cancel();stopNarrationAudio();
    setSpeaking(false);setBoardPlaying(false);setClassStarted(false);
    const previous=materialReturnRef.current;
    setSelectedMaterialKey("");setSelectedMaterialLabel("");
    if(previous){
      setLessonSafe(previous.lesson);setTopic(previous.topic);setScene(previous.scene);setPageNum(previous.page);
      setNotes(previous.notes||materials.notes?.data||materials.revision?.data||null);
      setCenterTab(previous.centerTab==="notes"?"teacher":previous.centerTab);
    }else{
      setLessonSafe(null);setTopic("");setScene(0);setCenterTab("teacher");
      setNotes(materials.notes?.data||materials.revision?.data||null);
    }
    materialReturnRef.current=null;
    setBoardSyncToken(value=>value+1);
    setStatus("Study material closed. Your classroom lesson is restored.");
  }

  async function confirmDeleteMaterial(key: string, label: string) {
    const material = materials[key];
    if (!material?.data) return;
    const confirmed = window.confirm(`Do you want to delete “${label}”?\n\nThe saved content will be removed. This action cannot be undone.`);
    if (!confirmed) return;
    try {
      if (material.recordId) await deleteOfflineMaterial(material.recordId);
      setMaterials(previous => { const next = { ...previous }; delete next[key]; return next; });
      if (selectedMaterialLabel === label) {
        setSelectedMaterialLabel(""); setSelectedMaterialKey(""); setNotes(null); setLessonSafe(null); setScene(0); setCenterTab("teacher");
      }
      setStatus(`${label} was deleted.`);
    } catch (error: any) {
      setStatus(`Could not delete ${label}: ${error?.message || "please try again."}`);
    }
  }

  function captureSelection() { const sel = window.getSelection()?.toString().trim() || ""; if (sel.length > 2) setSelectedText(sel); }
  function askAboutSelection() {
    if (!selectedText) return;
    const source=selectedMaterialLabel||"the selected classroom study material";
    pendingDoubt.ask(`Selected from ${source}:\n${selectedText}`);
    setStatus(`The selected text from ${source} was sent to Camera/Mic doubt clearing.`);
  }

  function toggleBookmark() {
    const next = !bookmarked; setBookmarked(next);
    if (doc) localStorage.setItem(`ai-guru-bookmark-${doc}`, next ? "1" : "0");
  }

  // Lazily rasterise a small window of pages around the current one for
  // the thumbnail strip — real page images (lib/client/pdf-page.ts),
  // not placeholder tiles, but capped to a window so a 300-page textbook
  // never renders the whole book at once.
  useEffect(() => {
    if (!pdfFile) return;
    const want = [pageNum - 2, pageNum - 1, pageNum, pageNum + 1, pageNum + 2].filter(p => p >= 1 && p <= (docs.find(d => d.id === doc)?.pages || 1) && !thumbs[p]);
    if (!want.length) return;
    let cancelled = false;
    pdfFile.arrayBuffer().then(ab => renderPdfPagesToDataUrls(ab, want, 0.35)).then(res => {
      if (cancelled) return;
      setThumbs(prev => { const next = { ...prev }; for (const r of res) next[r.page] = r.dataUrl; return next; });
    }).catch(() => { });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfFile, pageNum]);

  // Extracted text for the current page — same extractor the teaching
  // engine and ingestion pipeline already use, so what the student reads
  // here always matches what's actually being taught.
  useEffect(() => {
    if (!pdfFile) { setCurrentPageText(""); return; }
    let cancelled = false;
    setCurrentPageTextLoading(true);
    extractPageText(pdfFile, pageNum).then(text => {
      if (!cancelled) setCurrentPageText(text);
    }).catch(() => { if (!cancelled) setCurrentPageText(""); })
      .finally(() => { if (!cancelled) setCurrentPageTextLoading(false); });
    return () => { cancelled = true; };
  }, [pdfFile, pageNum]);

  function endClass() {
    playbackRunRef.current++;
    orderedPlaybackRef.current?.stop();
    setPlaybackState("stopped");
    window.speechSynthesis.cancel(); stopNarrationAudio();
    setSpeaking(false); setBoardPlaying(false);
    setPageTransition(null);
    setLanguageTransition(null);
    pendingComprehensionAdvanceRef.current=null;
    setComprehensionPrompt(null);
    setClassStarted(false);
    // "End Class" while a recording is running should not silently discard
    // it — finish and download what was captured so far, same as pressing
    // the Record button would.
    if (recordingState === "recording") void toggleRecording();
    setStatus("Class stopped. Press Play whenever you are ready to start again.");
  }

  // Cleanup: never leave the browser's screen-share indicator active (and
  // never leak the MediaStream) if the student navigates away mid-recording.
  useEffect(() => () => { classroomRecorderRef.current?.discard(); }, []);

  async function toggleRecording() {
    if (!classroomRecorderRef.current) {
      classroomRecorderRef.current = new ClassroomRecorder({
        onStateChange: setRecordingState,
        onTick: setRecordingSeconds,
        onError: message => setStatus(message),
      });
    }
    const recorder = classroomRecorderRef.current;
    if (recorder.getState() === "recording") {
      const blob = await recorder.stop();
      setRecordingSeconds(0);
      if (blob && blob.size > 0) {
        const safeTitle = (lesson?.title || topic || "class").replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 60);
        downloadClassroomRecording(blob, `ai-guru-${safeTitle}-${new Date().toISOString().slice(0, 10)}`);
        setStatus("Recording saved and downloaded.");
      }
      return;
    }
    if (!isClassroomRecordingSupported()) {
      setStatus("Recording needs a recent Chrome, Edge, or Firefox on this device.");
      return;
    }
    try {
      setStatus("Choose \"This tab\" in the share prompt to record the class (video + narration audio).");
      await recorder.start();
    } catch {
      // Student cancelled the share prompt, or the browser blocked it —
      // ClassroomRecorder already reset itself to idle; nothing else to do.
    }
  }

  const s: Scene | undefined = lesson?.scenes?.[scene];

  // Trigger (or reuse a cached) Manim render for the CURRENT paragraph's
  // English source text as soon as it's on screen — well before the
  // student reaches the "explain on whiteboard" phase of this same unit,
  // so playback essentially never has to wait on it. Deliberately does
  // NOT depend on boardPlaying/narrationStage: pre-rendering ahead of
  // when it's needed, not on-demand at Play time, is the whole point.
  useEffect(() => {
    if (doubtBoard) return;
    const currentDoc = docs.find(d => d.id === doc);
    const subject = String(currentDoc?.subject || "").toLowerCase();
    if (!subject.includes("math")) { setVisualAnimationSpec(null); visualRequestRef.current = null; return; }
    const source = s?.paragraphUnits?.[activeUnitIndex]?.source || s?.sourceNarration || s?.narration || "";
    if (!source.trim()) { setVisualAnimationSpec(null); return; }
    if (visualRequestRef.current === source) return;
    visualRequestRef.current = source;
    setVisualAnimationSpec(null);
    generateVisualAnimationSpec(source, currentDoc?.grade || "8", source, { page: s?.sourcePage, subject: currentDoc?.subject, documentId: doc })
      .then(spec => { if (visualRequestRef.current === source) setVisualAnimationSpec(spec); });
  }, [s, activeUnitIndex, doubtBoard, doc, docs]);

  useEffect(() => {
    if (doubtBoard) return; // doubt pane never uses Manim — see above
    const paragraphSource = s?.paragraphUnits?.[activeUnitIndex]?.source || s?.sourceNarration || "";
    if (!paragraphSource.trim()) { setManimAsset(null); return; }
    if (manimRequestRef.current === paragraphSource) return; // already in flight/served for this exact text
    manimRequestRef.current = paragraphSource;
    setManimAsset(null);
    getOrRenderManimLesson(paragraphSource).then(asset => {
      if (manimRequestRef.current === paragraphSource) setManimAsset(asset);
    });
  }, [s, activeUnitIndex, doubtBoard]);

  const activeWhiteboardPlan=useMemo(()=>{
    if(doubtBoard)return doubtAnswerPlan(doubtBoard.answer);
    if(playbackBoardPlan)return playbackBoardPlan;
    if(!s)return undefined;
    if(boardLanguageMode==="malayalam")return malayalamPlanForScene(s);
    const grounded=[...(s.board||[]),s.sourceNarration,s.explanationNarration,...(s.paragraphUnits||[]).flatMap(unit=>[unit.source,unit.explanation]).filter(Boolean)].filter((line):line is string=>Boolean(line));
    const prepared=ensureMathematicsWhiteboardPlan(sourceGroundedWhiteboardPlan(s.whiteboardCommands,s.sourceNarration),grounded,s.narration);
    if(!/[\u0D00-\u0D7F]/.test(whiteboardPlanLines(prepared).join(" ")))return prepared;
    const englishLines=(s.paragraphUnits||[])
      .flatMap((unit,index)=>[`${teachingUnitTag(unit,index,s.sourcePage)} · English`,unit.source])
      .map(safeBoardLine).filter(Boolean);
    return ensureMathematicsWhiteboardPlan(planFromBoardLines(englishLines.length?englishLines:[s.sourceNarration||s.title]),englishLines,s.sourceNarration);
  },[s,doubtBoard?.answer,boardLanguageMode,playbackBoardPlan]);
  const reviewBoardEntry=useMemo(()=>boardHistory.find(entry=>entry.id===reviewBoardId)||null,[boardHistory,reviewBoardId]);
  const activeBoardLines=useMemo(()=>reviewBoardEntry?.lines||whiteboardPlanLines(activeWhiteboardPlan),[activeWhiteboardPlan,reviewBoardEntry]);
  function boardSelectionPointerDown(event:ReactPointerEvent<HTMLDivElement>){
    if(!boardAreaSelectionMode)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const x=((event.clientX-rect.left)/rect.width)*100;
    const y=((event.clientY-rect.top)/rect.height)*100;
    event.currentTarget.setPointerCapture(event.pointerId);
    setBoardAreaDraft({startX:x,startY:y,x,y,width:0,height:0});
  }
  function boardSelectionPointerMove(event:ReactPointerEvent<HTMLDivElement>){
    if(!boardAreaSelectionMode||!boardAreaDraft)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const currentX=Math.max(0,Math.min(100,((event.clientX-rect.left)/rect.width)*100));
    const currentY=Math.max(0,Math.min(100,((event.clientY-rect.top)/rect.height)*100));
    setBoardAreaDraft(draft=>draft?{
      ...draft,x:Math.min(draft.startX,currentX),y:Math.min(draft.startY,currentY),
      width:Math.abs(currentX-draft.startX),height:Math.abs(currentY-draft.startY),
    }:null);
  }
  function boardSelectionPointerUp(event:ReactPointerEvent<HTMLDivElement>){
    if(!boardAreaDraft)return;
    try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}
    const draft=boardAreaDraft;
    setBoardAreaDraft(null);
    if(draft.width<2||draft.height<2)return;
    const count=Math.max(1,activeBoardLines.length);
    const from=Math.max(0,Math.min(count-1,Math.floor((draft.y/100)*count)));
    const to=Math.max(from+1,Math.min(count,Math.ceil(((draft.y+draft.height)/100)*count)));
    const lines=activeBoardLines.slice(from,to);
    setBoardAreaSelections(current=>[...current,{id:`area-${Date.now()}-${current.length}`,x:draft.x,y:draft.y,width:draft.width,height:draft.height,lines:lines.length?lines:activeBoardLines}].slice(-8));
  }
  function askGeminiAboutSelectedBoardAreas(){
    if(!boardAreaSelections.length)return;
    const excerpt=boardAreaSelections.map((area,index)=>`Selected area ${index+1}:\n${area.lines.join("\n")}`).join("\n\n");
    pendingDoubt.ask(excerpt);
    setBoardAreaSelectionMode(false);
    setStatus("Selected whiteboard areas were sent to the camera/mic pane. Ask Gemini by voice, camera, or text.");
  }
  useEffect(()=>{
    setBoardAreaSelections([]);setBoardAreaDraft(null);setBoardAreaSelectionMode(false);
  },[scene,doubtBoard?.answer,boardLanguageMode]);
  // The unified board is a vertical classroom roll: earlier solved work is
  // physically above the live board. Start each new teaching scene at the
  // current work; the student can scroll upward at any time without opening
  // a separate history view or interrupting playback.
  useEffect(()=>{
    const timer=window.setTimeout(()=>liveBoardStartRef.current?.scrollIntoView({behavior:"smooth",block:"start"}),80);
    return ()=>window.clearTimeout(timer);
  },[scene,doubtBoard?.answer,boardLanguageMode]);
  useEffect(()=>{
    if(!boardPlaying)return;
    // A related diagram appears first in the same vertical board roll. Once
    // writing begins, move it upward naturally and bring the live written
    // work into view instead of leaving a second diagram pane below it.
    const timer=window.setTimeout(()=>currentBoardWorkRef.current?.scrollIntoView({behavior:"smooth",block:"start"}),1200);
    return ()=>window.clearTimeout(timer);
  },[boardPlaying,scene,boardLanguageMode,doubtBoard?.answer]);
  useEffect(()=>{
    whiteboardContext.set({
      title:doubtBoard?"Gemini Doubt Clearing":s?.title||lesson?.title||"AI Whiteboard",
      current:whiteboardPlanLines(activeWhiteboardPlan),
      selected:boardAreaSelections.map((area,index)=>({label:`Selected area ${index+1}`,lines:area.lines})),
      recent:boardHistory.map(entry=>({title:entry.title,lines:entry.lines,kind:entry.kind})),
    });
  },[activeWhiteboardPlan,boardHistory,boardAreaSelections,doubtBoard,s?.title,lesson?.title]);
  const spotlightSource = lesson?.sources?.find((source:any)=>s?.sourceIds?.includes(source.id));
  // Spotlight the paragraph CURRENTLY being taught, not a static phrase
  // fixed for the whole scene — activeUnitIndex is the same state that
  // already drives the split-view text panel and the audio sequencing,
  // so the torch beam on the textbook page now moves to the matching
  // paragraph as teaching progresses through it, instead of staying
  // parked on wherever the scene started. Falls back to the original
  // whole-scene phrase for scenes without paragraph units.
  const activeUnitForSpotlight = s?.paragraphUnits?.[Math.min(activeUnitIndex, (s.paragraphUnits.length||1)-1)];
  const spotlightPhrase = activeUnitForSpotlight?.source || s?.spotlight || spotlightSource?.text?.split(/(?<=[.!?])\s+/)?.[0]?.slice(0,180) || "";
  const activeDoc = docs.find(d => d.id === doc);
  const totalPages = activeDoc?.pages || 1;
  // All status surfaces use the central controller state. `speaking` only
  // describes the current audio provider and may be false during a visual or
  // language transition while the class is still actively playing.
  const lessonIsPlaying=playbackState==="playing";
  const lessonIsPaused=playbackState==="paused";
  const lessonStatusLabel=comprehensionPrompt?"Waiting":lessonIsPlaying?"Playing":lessonIsPaused?"Paused":"Stopped";

  const TB_TOOLS: { id: typeof tbTool; icon: any; label: string }[] = [
    { id: "pointer", icon: MousePointer2, label: "Pointer" },
    { id: "pen", icon: Pencil, label: "Pen" },
    { id: "highlighter", icon: Highlighter, label: "Highlighter" },
    { id: "eraser", icon: Eraser, label: "Eraser" },
  ];
  const BW_TOOLS: { id: DrawTool; icon: any; label: string }[] = [
    { id: "select", icon: MousePointer2, label: "Select" },
    { id: "pen", icon: Pencil, label: "Pen" },
    { id: "eraser", icon: Eraser, label: "Eraser" },
    { id: "text", icon: Type, label: "Text" },
    { id: "shape", icon: Shapes, label: "Shapes" },
  ];
  const BW_COLORS = ["#111111", "#ef4444", "#3b82f6", "#8b5cf6", "#22c55e"];

  return (
    <div className={`fixed inset-0 z-40 flex ${theme === "light" ? "bg-[#f4f1e8] text-[#16241d]" : "bg-board text-chalk"}`}>
      <RagClassroomSidebar />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* ── Top header ── */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-board3 px-3 py-2">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2">
                <p className="font-display text-lg text-chalk">RAG Classroom</p>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${lessonIsPlaying||lessonIsPaused ? "bg-emerald-500 text-white" : "bg-board3 text-chalkdim"}`}>{lessonIsPlaying?t(uiLanguage,"liveClass"):lessonIsPaused?"Paused":"Not started"}</span>
              </div>
            </div>
            <div className="hidden h-8 w-px bg-board3 sm:block" />
            <div className="hidden sm:block">
              <div className="flex items-center gap-2">
                <p className="font-display text-xl leading-tight text-chalk">{lesson?.title || topic || "Pick a topic to begin"}</p>
                {selectedMaterialLabel&&<button type="button" onClick={closeOpenedMaterial} className="inline-flex items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/15 px-2 py-1 text-[10px] font-bold text-rose-200 hover:bg-rose-500 hover:text-white" title={`Close ${selectedMaterialLabel}`}><X size={13}/> Close material</button>}
              </div>
              <p className="text-xs text-chalkdim">
                {[activeDoc?.subject, activeDoc?.grade ? `Class ${activeDoc.grade}` : null, activeDoc?.syllabus === "kerala" ? "Kerala State" : activeDoc?.syllabus?.toUpperCase()].filter(Boolean).join(" · ") || "No textbook selected"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-lg border border-board3 bg-board2 px-2 py-1.5 text-xs">
              <Globe size={14} className="text-chalkdim" />
              <select value={uiLanguage} onChange={e => setUiLanguage(e.target.value)} className="bg-transparent text-chalk outline-none">
                {SUPPORTED_LANGUAGES.slice(0, 8).map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </label>
            <button onClick={() => setTheme(v => v === "dark" ? "light" : "dark")} className="rounded-lg border border-board3 bg-board2 p-2 text-chalkdim hover:text-chalk" title="Toggle theme">
              {theme === "dark" ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            <button className="relative rounded-lg border border-board3 bg-board2 p-2 text-chalkdim hover:text-chalk" title="Notifications">
              <Bell size={16} />
              {Object.values(materials).some(m => m.data) && <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold text-white">{Object.values(materials).filter(m => m.data).length}</span>}
            </button>
            <div className="flex items-center gap-2 rounded-lg border border-board3 bg-board2 px-2 py-1.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">{(profile?.name || "S").slice(0, 1).toUpperCase()}</div>
              <div className="hidden text-left leading-tight sm:block">
                <p className="text-xs font-semibold text-chalk">{profile?.name || "Student"}</p>
                <p className="text-[10px] text-chalkdim">{profile?.grade ? `Class ${profile.grade}` : ""}</p>
              </div>
            </div>
          </div>
        </header>

        {/* ── Control row ── */}
        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto border-b border-board3 bg-board/60 px-3 py-1.5">
          {activeDoc && (
            <span className="flex items-center gap-1.5 rounded-full bg-board2 border border-board3 px-3 py-1 text-xs font-semibold text-chalk" title={activeDoc.name}>
              <BookOpen size={13} className="text-amber shrink-0" />
              <span className="max-w-[16rem] truncate">{activeDoc.name}</span>
              {activeDoc.subject && <span className="rounded-full bg-amber/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber">{activeDoc.subject}</span>}
            </span>
          )}
          <label className="text-xs text-chalkdim">Language
            <select value={sourceLanguage} onChange={e => setSourceLanguage(e.target.value)} className="ml-2 rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
              {SUPPORTED_LANGUAGES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-chalkdim">Teach Me In
            <select value={teachingLanguage} onChange={e => changeTeachingLanguage(e.target.value)} className="ml-2 rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
              {SUPPORTED_LANGUAGES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-chalkdim">Material Language
            <select value={materialLanguage} onChange={e => setMaterialLanguage(e.target.value)} className="ml-2 rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
              {SUPPORTED_LANGUAGES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-chalkdim">{t(uiLanguage, "teachingStyle")}
            <select value={teachingStyle} onChange={e => setTeachingStyle(e.target.value as TeachingStyle)} className="ml-2 rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
              <option value="target_with_english_terms">Concept + Examples</option>
              <option value="target_only">Teaching language only</option>
              <option value="simple_english">Simple English</option>
            </select>
          </label>

          <div className="ml-1 flex items-center gap-1 rounded-lg border border-board3 bg-board2 p-1">
            {TB_TOOLS.map(tool => (
              <button key={tool.id} title={tool.label} onClick={() => setTbTool(tool.id)}
                className={`rounded-md p-1.5 ${tbTool === tool.id ? "bg-amber text-board" : "text-chalkdim hover:text-chalk"}`}>
                <tool.icon size={15} />
              </button>
            ))}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-chalkdim">Teaching speed
              <select value={teachingSpeed} onChange={e => setTeachingSpeed(Number(e.target.value))} aria-label="AI teacher speaking speed" className="rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
                <option value={0.6}>Very slow</option>
                <option value={0.75}>Slow</option>
                <option value={0.85}>Gentle</option>
                <option value={1}>Normal</option>
                <option value={1.2}>Fast</option>
              </select>
            </label>
            <div className="flex items-center gap-1 text-xs text-chalkdim">
              {t(uiLanguage, "textSize")}
              <button onClick={() => setTextSize(v => Math.max(70, v - 10))} className="rounded-md border border-board3 bg-board2 p-1"><ZoomOut size={13} /></button>
              <span className="w-10 text-center text-chalk">{textSize}%</span>
              <button onClick={() => setTextSize(v => Math.min(160, v + 10))} className="rounded-md border border-board3 bg-board2 p-1"><ZoomIn size={13} /></button>
            </div>
            <label className="text-xs text-chalkdim">{t(uiLanguage, "boardStyle")}
              <select value={boardStyle} onChange={e => setBoardStyle(e.target.value as "handwriting" | "print")} className="ml-2 rounded-lg border border-board3 bg-board2 px-2 py-1 text-chalk">
                <option value="handwriting">Handwriting</option>
                <option value="print">Print</option>
              </select>
            </label>
          </div>
        </div>

        {/* ── Transport controls — one consolidated bar instead of the
            previous Start/Pause/End buttons living in the cramped
            settings toolbar, PLUS a second play/pause icon buried in
            the AI Notes panel, PLUS a third in the Whiteboard panel.
            Three different places to control the same one class was
            exactly what read as unpolished — this is a single,
            deliberate control surface, styled like a real transport
            deck (REW / PLAY / PAUSE / STOP / FWD), sitting directly
            above the panel row so it reads as "this is how you drive
            the class" before the eye even reaches the boards below. ── */}
        <div className="mx-2 mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-board3 bg-board2/80 px-4 py-1.5 shadow-lg">
          <div className="rounded-lg border border-board3 bg-board px-3 py-1">
            <p className="font-mono text-[10px] uppercase tracking-[.2em] text-chalkdim">Status</p>
            <p className="font-display text-lg text-chalk">{lessonStatusLabel}</p>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            {([
              { key: "rew", label: "Rew", icon: <ChevronsLeft size={18} />, active: false,
                onClick: () => goScene(Math.max(0, scene - 1)), disabled: !lesson?.scenes?.length || scene === 0 },
              { key: "pause", label: "Pause", icon: <Pause size={18} />, active: lessonIsPaused,
                onClick: pauseTeaching, disabled: !lessonIsPlaying },
              { key: "stop", label: "Stop", icon: <Square size={16} fill="currentColor" />, active: !classStarted,
                onClick: endClass, disabled: false },
              { key: "fwd", label: "Fwd", icon: <ChevronsRight size={18} />, active: false,
                onClick: () => goScene(Math.min((lesson?.scenes?.length || 1) - 1, scene + 1)), disabled: !lesson?.scenes?.length || scene >= (lesson?.scenes?.length || 1) - 1 },
            ] as const).map((btn, i) => i === 1 ? (
              <div key="play-pause-group" className="contents">
                {/* PLAY sits before Pause, largest and centered, same as
                    a real transport deck — Start/Resume Class collapse
                    into this one button, contextually. */}
                <div className="flex flex-col items-center gap-0.5">
                  <span className={`h-1 w-1 rounded-full transition-colors ${lessonIsPlaying ? "bg-amber" : "bg-board3"}`} />
                  <button onClick={handlePrimaryClassControl} disabled={!lesson?.scenes?.length || Boolean(resumePrompt)}
                    title={comprehensionPrompt?"Continue Class":speaking?"Restart current teaching portion":classStarted?"Resume Class":"Start Class"}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F2A93B] text-[#0F1F16] shadow-[0_0_0_3px_rgba(242,169,59,0.20)] transition-transform hover:scale-105 hover:bg-[#F8B84E] disabled:cursor-not-allowed disabled:bg-board3 disabled:text-chalkdim disabled:shadow-none disabled:hover:scale-100">
                    <Play size={20} fill="currentColor" />
                  </button>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-chalkdim">{comprehensionPrompt?"Continue":speaking?"Restart":"Play"}</span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className={`h-1 w-1 rounded-full transition-colors ${btn.active ? "bg-amber" : "bg-board3"}`} />
                  <button onClick={btn.onClick} disabled={btn.disabled} title="Pause — resume anytime with Play"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-board3 bg-board text-chalk transition-colors hover:border-amber/50 disabled:cursor-not-allowed disabled:opacity-30">
                    {btn.icon}
                  </button>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-chalkdim">{btn.label}</span>
                </div>
              </div>
            ) : i === 0 ? (
              <div key={btn.key} className="flex flex-col items-center gap-0.5">
                <span className={`h-1 w-1 rounded-full transition-colors ${btn.active ? "bg-amber" : "bg-board3"}`} />
                <button onClick={btn.onClick} disabled={btn.disabled} title="Previous scene"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-board3 bg-board text-chalk transition-colors hover:border-amber/50 disabled:cursor-not-allowed disabled:opacity-30">
                  {btn.icon}
                </button>
                <span className="font-mono text-[10px] uppercase tracking-wider text-chalkdim">{btn.label}</span>
              </div>
            ) : (
              <div key={btn.key} className="flex flex-col items-center gap-0.5">
                <span className={`h-1 w-1 rounded-full transition-colors ${btn.active ? "bg-amber" : "bg-board3"}`} />
                <button onClick={btn.onClick} disabled={btn.disabled} title={btn.key === "stop" ? t(uiLanguage, "endClass") : "Next scene"}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${btn.key === "stop" ? "border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20" : "border-board3 bg-board text-chalk hover:border-amber/50"}`}>
                  {btn.icon}
                </button>
                <span className="font-mono text-[10px] uppercase tracking-wider text-chalkdim">{btn.label}</span>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-board3 bg-board px-3 py-1 text-right">
            <p className="font-mono text-[10px] uppercase tracking-[.2em] text-chalkdim">Mode</p>
            <p className="font-display text-lg text-chalk">{teachingStyle === "target_with_english_terms" ? "Concept+Ex" : teachingStyle === "simple_english" ? "Simple Eng" : "Target Only"}</p>
          </div>
        </div>

        {resumePrompt&&(
          <section role="dialog" aria-label="Continue previous class" className="mx-3 mt-2 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/45 bg-emerald-500/10 px-4 py-3 shadow-lg">
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg text-chalk">Continue your previous class?</p>
              <p className="truncate text-xs text-chalkdim">{resumePrompt.title} · Page {resumePrompt.page} · Paragraph {resumePrompt.unitIndex+1}</p>
              <p className="mt-0.5 text-[10px] text-chalkdim">Last studied {new Date(resumePrompt.updatedAt).toLocaleString()} · restored at the beginning of the interrupted paragraph</p>
            </div>
            <button type="button" onClick={acceptSavedClass} className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-400">Continue here</button>
            <button type="button" onClick={restartSavedClass} className="rounded-lg border border-board3 bg-board px-4 py-2 text-xs font-bold text-chalk hover:border-amber">Start from beginning</button>
          </section>
        )}

        {languageTransition && (
          <div role="status" aria-live="polite" className="mx-4 mt-3 overflow-hidden rounded-xl border border-sky-400/40 bg-gradient-to-r from-sky-500/10 via-board2 to-emerald-500/10 px-4 py-3 shadow-lg">
            <div className="flex items-center justify-center gap-3 text-center">
              <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-3 py-1 text-xs font-bold text-sky-200">English complete</span>
              <ChevronRight size={18} className="animate-pulse text-amber"/>
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-200">മലയാളം വിശദീകരണം തുടങ്ങുന്നു</span>
            </div>
            {languageTransition.paragraph&&<p className="mt-1 text-center text-[10px] text-chalkdim">Paragraph {languageTransition.paragraph} · same textbook content and formula</p>}
          </div>
        )}

        {false && mounted && comprehensionPrompt && createPortal((
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
            <div role="dialog" aria-modal="true" aria-label="Understanding check" className="relative w-full max-w-2xl rounded-3xl border-2 border-amber/70 bg-[#172b20] p-6 shadow-[0_24px_80px_rgba(0,0,0,.65)]">
              <button type="button" onClick={cancelUnderstandingCheck} aria-label="Close understanding check and ask Gemini" title="Close and use camera/mic doubt clearing" className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/20 text-xl font-bold text-chalk transition hover:border-rose-300 hover:bg-rose-500/20 hover:text-white">×</button>
              <div className="text-center">
                <p className="font-display text-2xl text-chalk">Have you understood? Need a repeat?</p>
                <p className="mt-2 text-lg text-emerald-200">മനസ്സിലായോ? വീണ്ടും വിശദീകരിക്കണോ?</p>
                <p className="mt-2 text-xs text-chalkdim">Completed: {comprehensionPrompt?.title}</p>
              </div>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <button type="button" autoFocus onClick={confirmUnderstood} className="rounded-2xl bg-emerald-500 px-5 py-3 text-sm font-bold text-white shadow-lg hover:bg-emerald-400">✓ Yes, understood · മനസ്സിലായി</button>
                <button type="button" onClick={()=>repeatCurrentTeachingUnit("english")} className="rounded-2xl border border-sky-400/60 bg-sky-500/10 px-5 py-3 text-sm font-bold text-sky-100 hover:bg-sky-500 hover:text-white">Repeat in English</button>
                <button type="button" onClick={()=>repeatCurrentTeachingUnit("malayalam")} className="rounded-2xl border border-emerald-400/60 bg-emerald-500/10 px-5 py-3 text-sm font-bold text-emerald-100 hover:bg-emerald-500 hover:text-white">മലയാളത്തിൽ വീണ്ടും</button>
                <button type="button" onClick={()=>repeatCurrentTeachingUnit("both")} className="rounded-2xl bg-amber px-5 py-3 text-sm font-bold text-board shadow-lg hover:bg-marigold">Repeat English + Malayalam</button>
                <button type="button" onClick={cancelUnderstandingCheck} className="rounded-2xl border border-chalkdim/50 bg-board/70 px-5 py-3 text-sm font-bold text-chalk hover:border-rose-300/70 hover:bg-rose-500/10 sm:col-span-2">Cancel · റദ്ദാക്കുക</button>
              </div>
              <p className="mt-4 text-center text-[11px] text-chalkdim">The class will remain paused until you select one option.</p>
            </div>
          </div>
        ), document.body)}

        {voiceWarning && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <span className="flex-1">{voiceWarning.message}</span>
            <a href={voiceWarning.installUrl} target="_blank" rel="noopener noreferrer"
              className="shrink-0 whitespace-nowrap rounded-md border border-amber-400/50 bg-amber-500/20 px-2 py-1 font-semibold text-amber-100 hover:bg-amber-500/30">
              Install free voice
            </a>
            <button onClick={() => setVoiceWarning(null)} className="shrink-0 rounded-md px-1.5 py-0.5 text-amber-200/70 hover:bg-amber-500/20 hover:text-amber-200" aria-label="Dismiss">✕</button>
          </div>
        )}

        {/* ── Main body ── */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2" style={{ fontSize: `${textSize}%` }}>
          {chapterTest && (
            <section className="mx-auto mb-5 max-w-4xl rounded-2xl border-2 border-amber bg-board2 p-5 shadow-2xl">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[.2em] text-amber">Chapter-end test</p><h2 className="font-display text-2xl text-chalk">{chapterTest.chapterTitle}</h2><p className="text-xs text-chalkdim">Complete all questions. A score of 60% or more shows chapter readiness.</p></div>{chapterResult && <div className={`rounded-xl px-4 py-2 text-center ${chapterResult.passed ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}><b className="text-xl">{chapterResult.percentage}%</b><p className="text-[10px]">{chapterResult.score}/{chapterResult.total} correct</p></div>}</div>
              <div className="space-y-4">{chapterTest.questions.map((q, qi) => <div key={q.id} className="rounded-xl border border-board3 bg-board p-4"><p className="mb-3 text-sm font-semibold text-chalk">{qi + 1}. {q.question}</p><div className="grid gap-2 sm:grid-cols-2">{q.options.map((option, oi) => { const chosen=chapterAnswers[q.id]===oi; const reveal=Boolean(chapterResult); const correct=oi===q.correctIndex; return <button type="button" disabled={reveal} key={oi} onClick={()=>setChapterAnswers(prev=>({...prev,[q.id]:oi}))} className={`rounded-lg border px-3 py-2 text-left text-xs ${reveal&&correct?"border-emerald-400 bg-emerald-500/15":reveal&&chosen&&!correct?"border-rose-400 bg-rose-500/15":chosen?"border-amber bg-amber/10":"border-board3 hover:border-amber/60"}`}>{String.fromCharCode(65+oi)}. {option}</button>})}</div>{chapterResult&&q.explanation&&<p className="mt-2 text-xs text-chalkdim">{q.explanation}</p>}</div>)}</div>
              <div className="mt-5 flex justify-end">{!chapterResult?<button onClick={()=>void submitChapterTest()} className="rounded-xl bg-amber px-5 py-3 font-bold text-board">Submit chapter test</button>:<button onClick={continueAfterChapterTest} className="rounded-xl bg-emerald-500 px-5 py-3 font-bold text-white">Continue to next chapter →</button>}</div>
            </section>
          )}
          {!doc && (
            <div className="mx-auto max-w-3xl space-y-4">
              <section className="space-y-3">
                {Object.keys(groups).length === 0 && <p className="text-sm text-chalkdim">No textbooks indexed yet — add one below to get started.</p>}
                {Object.entries(groups).map(([subject, list]) => (
                  <div key={subject}>
                    <p className="mb-1 font-mono text-xs uppercase text-chalkdim">{subject}</p>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {list.map(d => (
                        <button key={d.id} onClick={() => selectDoc(d.id)} className="shrink-0 rounded-xl border border-board3 bg-board2 px-4 py-2 text-left text-sm hover:border-marigold">
                          <div className="font-semibold">{d.grade ? `${subject} · ${d.grade}` : d.name}</div>
                          <div className="text-xs text-chalkdim">{d.pages} pages</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
              <details className="rounded-2xl border border-board3 bg-board2 p-4">
                <summary className="flex cursor-pointer items-center gap-2"><Upload size={18} /><b>Add a new textbook</b></summary>
                <div className="mt-3 space-y-2">
                  <input type="file" accept="application/pdf" onChange={e => setFile(e.target.files?.[0] || null)} className="block w-full text-sm" />
                  <div className="flex gap-2">
                    <input value={uploadSubject} onChange={e => setUploadSubject(e.target.value)} placeholder="Subject, e.g. Maths" className="min-w-0 flex-1 rounded-lg bg-board p-2" />
                    <input value={uploadGrade} onChange={e => setUploadGrade(e.target.value)} placeholder="Grade, e.g. Class 9" className="w-32 rounded-lg bg-board p-2" />
                  </div>
                  <button disabled={!file || busy} onClick={upload} className="rounded-lg bg-amber px-4 py-2 font-semibold text-board disabled:opacity-50">Index PDF</button>
                  {status && <p className="text-sm text-chalkdim">{status}</p>}
                </div>
              </details>
            </div>
          )}

          {doc && <div className="space-y-4">
            <section className="rounded-2xl border border-board3 bg-board2 p-3">
              <div className="mb-2 flex items-center justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-wider text-chalkdim">Choose textbook / subject</p><p className="text-xs text-chalkdim">The PDF and its saved study-material pack switch together.</p></div><span className="shrink-0 rounded-full bg-leaf/15 px-2.5 py-1 text-[10px] font-bold text-leaf">{Object.values(materials).filter(item=>item.data).length}/{MATERIAL_CARDS.length} materials loaded</span></div>
              <div className="flex snap-x gap-2 overflow-x-auto pb-1">{docs.map(item=><div key={item.id} className={`relative min-w-52 shrink-0 snap-start rounded-xl border ${item.id===doc?"border-amber bg-amber/10":"border-board3 bg-board hover:border-amber/60"}`}><button type="button" onClick={()=>selectDoc(item.id)} className="w-full rounded-xl px-3 py-2 pr-10 text-left transition"><p className="truncate text-sm font-semibold text-chalk">{item.subject||item.name.replace(/\.pdf$/i,"")}</p><p className="mt-0.5 truncate text-[10px] text-chalkdim">{item.name} · {item.pages} pages{item.grade?` · Class ${item.grade}`:""}</p><p className="mt-1 text-[10px] text-amber">{item.syllabus==="kerala"?"Kerala State":item.syllabus?.toUpperCase()||"Syllabus not set"}{item.learningLanguage?` · Learn in ${item.learningLanguage}`:""}</p></button><button type="button" aria-label={`Delete ${item.subject||item.name}`} title={`Delete ${item.subject||item.name}`} disabled={busy} onClick={()=>void confirmDeleteTextbook(item.id)} className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border border-rose-400/50 bg-rose-500/15 text-rose-300 transition hover:bg-rose-500 hover:text-white disabled:opacity-40"><X size={15}/></button></div>)}</div>
            </section>
            {selectionNotice && (
              <div
                role={selectionNotice.kind === "error" ? "alert" : "status"}
                className={`rounded-xl border px-4 py-3 text-sm ${
                  selectionNotice.kind === "error"
                    ? "border-rose-400/50 bg-rose-500/15 text-rose-200"
                    : selectionNotice.kind === "success"
                      ? "border-leaf/60 bg-leaf/15 text-leaf"
                      : "border-amber/50 bg-amber/10 text-amber"
                }`}
              >
                {selectionNotice.message}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 px-1">
                <p className="text-[10px] text-chalkdim">{floatingEnabled ? "Drag a title bar to move a panel. Drag any highlighted edge or corner to resize it." : "Textbook and AI Whiteboard stay together during teaching."}</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      if (reviewNotesOpen) {
                        setReviewNotesOpen(false);
                        setDetachedPanel(current => current === "notes" ? null : current);
                      } else {
                        setCenterTab("notes");
                        setReviewNotesOpen(true);
                        setDetachedPanel("notes");
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/10 px-2.5 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500 hover:text-white"
                  >
                    {reviewNotesOpen ? <X size={12}/> : <BookOpen size={12}/>}
                    {reviewNotesOpen ? "Close review notes" : "Review notes"}
                  </button>
                  {floatingEnabled && <button onClick={()=>setDetachedPanel(current=>current==="whiteboard"?null:"whiteboard")} className="inline-flex items-center gap-1 rounded-lg border border-amber/50 bg-amber/10 px-2.5 py-1 text-[10px] font-bold text-amber hover:bg-amber hover:text-board"><Maximize2 size={12}/> Focus whiteboard</button>}
                  {floatingEnabled && <button onClick={resetPanels} className="rounded-lg border border-board3 px-2.5 py-1 text-[10px] font-semibold text-chalkdim hover:border-amber/50 hover:text-amber">Reset layout</button>}
                </div>
            </div>
            <section
              ref={panelCanvasRef}
              className={floatingEnabled ? "relative" : "grid grid-cols-2 gap-3 xl:grid-cols-3"}
              style={floatingEnabled ? { height: panelCanvasSize.h } : undefined}
            >
              {/* 1. TEXTBOOK */}
              <FloatingPanel id="textbook" title="Textbook" floatingEnabled={floatingEnabled} rect={panelLayout.textbook} canvasSize={panelCanvasSize} onRectChange={updatePanelRect} onFocus={focusPanel} staticClassName="min-w-0 rounded-2xl border border-board3 bg-board2 p-2">
                <div className="mb-2 flex items-center justify-between gap-2 px-2">
                  <div className="flex items-center gap-2">
                    <button onClick={() => goToPage(pageNum - 1)} className="rounded-lg border border-board3 p-1"><ChevronLeft size={14} /></button>
                    <span className="font-mono text-xs text-chalkdim">{pageNum} / {totalPages}</span>
                    <button onClick={() => goToPage(pageNum + 1)} className="rounded-lg border border-board3 p-1"><ChevronRight size={14} /></button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setZoom(z => Math.max(50, z - 10))} className="rounded-md border border-board3 p-1"><ZoomOut size={13} /></button>
                    <span className="w-10 text-center text-xs text-chalkdim">{zoom}%</span>
                    <button onClick={() => setZoom(z => Math.min(200, z + 10))} className="rounded-md border border-board3 p-1"><ZoomIn size={13} /></button>
                    <button onClick={toggleBookmark} className={`rounded-md border border-board3 p-1 ${bookmarked ? "text-amber" : "text-chalkdim"}`}><Bookmark size={13} fill={bookmarked ? "currentColor" : "none"} /></button>
                  </div>
                </div>
                <div className={`relative h-[520px] overflow-auto rounded-xl bg-white transition-opacity duration-300 ${pageTransition?"opacity-35":"opacity-100"}`} onMouseUp={captureSelection}>
                  {currentPageTextLoading
                    ? <div className="flex h-full items-center justify-center px-4 text-center text-sm text-chalkdim">Reading page {pageNum}…</div>
                    : currentPageText.trim()
                      ? <div style={{ width: `${zoom}%` }} className="whitespace-pre-wrap px-5 py-4 font-serif text-[15px] leading-relaxed text-board">
                          {spotlightPhrase && currentPageText.includes(spotlightPhrase)
                            ? currentPageText.split(spotlightPhrase).flatMap((part, index, arr) => index < arr.length - 1
                                ? [part, <mark key={index} className="rounded bg-amber/40 px-0.5">{spotlightPhrase}</mark>]
                                : [part])
                            : currentPageText}
                        </div>
                      : <div className="flex h-full items-center justify-center px-4 text-center text-sm text-chalkdim">No extractable text found on this page — it may be a scanned image page.</div>}
                  {pdfUrl && <DrawableCanvas ref={tbCanvasRef} tool={tbTool === "pointer" ? "select" : tbTool} color={tbColor} active={tbTool !== "pointer"} />}
                  {pageTransition&&<div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-board/35"><span className="rounded-full border border-amber/50 bg-board px-4 py-2 text-sm font-bold text-amber shadow-xl">Page {pageTransition.from} complete · opening page {pageTransition.to}</span></div>}
                </div>
                <div className="mt-2 flex gap-1.5 overflow-x-auto px-2 pb-1">
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => Math.max(1, pageNum - 2) + i).filter(p => p <= totalPages).map(p => (
                    <button key={p} onClick={() => goToPage(p)} className={`shrink-0 overflow-hidden rounded-lg border ${p === pageNum ? "border-amber" : "border-board3"}`}>
                      {thumbs[p] ? <img src={thumbs[p]} alt={`Page ${p}`} className="h-16 w-12 object-cover" /> : <div className="flex h-16 w-12 items-center justify-center bg-board text-[10px] text-chalkdim">{p}</div>}
                    </button>
                  ))}
                </div>
              </FloatingPanel>

              {/* Optional review surface. It is deliberately absent during normal
                  teaching so the textbook and grounded whiteboard remain the two
                  primary classroom surfaces. */}
              {reviewNotesOpen && <FloatingPanel id="notes" title="Review Notes" floatingEnabled={floatingEnabled} rect={panelLayout.notes} canvasSize={panelCanvasSize} onRectChange={updatePanelRect} onFocus={focusPanel} detached={detachedPanel==="notes"} onDetachedChange={value=>{setDetachedPanel(value?"notes":null);if(!value)setReviewNotesOpen(false);}} staticClassName="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-board3 bg-board2">
                <div className="flex items-center justify-between border-b border-board3 px-4 py-3">
                  <div className="flex gap-4 text-xs">
                    {([["teacher", "AI Teacher"], ["doubts", "Doubts"], ["notes", "Notes"], ["summary", "Summary"]] as [CenterTab, string][]).map(([id, label]) => (
                      <button key={id} onClick={() => setCenterTab(id)} className={`border-b-2 pb-2 ${centerTab === id ? "border-amber text-amber" : "border-transparent text-chalkdim"}`}>{label}</button>
                    ))}
                  </div>
                  {/* Same page indicator style as the Textbook and AI
                      Whiteboard panels' headers (font-mono text-xs
                      text-chalkdim "N / total") — previously this page
                      number only showed as a small badge buried inside
                      the "AI Teacher" tab's content, invisible on the
                      other three tabs and visually inconsistent with the
                      other two panels. Always visible here now, on
                      every tab, so all three panels read as one synced
                      unit at a glance. */}
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs text-chalkdim">Page {s?.sourcePage || pageNum} / {totalPages}</span>
                    <button type="button" onClick={()=>window.print()} className="rounded-md border border-board3 px-2 py-1 text-[10px] font-semibold text-chalkdim hover:border-sky-400/50 hover:text-sky-200">Print</button>
                    <button type="button" onClick={()=>{setReviewNotesOpen(false);setDetachedPanel(current=>current==="notes"?null:current);}} className="inline-flex items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-200 hover:bg-rose-500 hover:text-white"><X size={12}/> Close</button>
                  </div>
                </div>

                {centerTab === "teacher" && (
                  <div className="min-h-0 flex-1 overflow-y-auto p-4" onMouseUp={captureSelection}>
                    {s ? <>
                      <div className="mb-3 flex items-center justify-between">
                        <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-semibold text-indigo-200">AI Teacher ({SUPPORTED_LANGUAGES.find(l => l.id === teachingLanguage)?.label || teachingLanguage})</span><span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold text-emerald-300">Synced to textbook page {s.sourcePage||pageNum}</span></div>
                      </div>
                      <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-amber">{s.type}</p>
                      <h2 className="font-display text-xl text-chalk">{s.title}</h2>
                      {s.paragraphUnits && s.paragraphUnits.length > 0 ? (() => {
                        const unitIndex = Math.min(activeUnitIndex, s.paragraphUnits.length - 1);
                        const unit = s.paragraphUnits[unitIndex];
                        const unitTag = teachingUnitTag(unit, unitIndex, s.sourcePage);
                        const unitSourceId = String(unit.sourceId || `P${s.sourcePage || pageNum}-PARA-${unitIndex + 1}`);
                        return (
                          <>
                            <p className="mt-3 font-mono text-[10px] uppercase tracking-wide text-chalkdim">{unitTag} · {unitIndex + 1} / {s.paragraphUnits.length}</p>
                            <div className="mt-2 rounded-xl border border-sky-400/30 bg-sky-500/10 p-3">
                              <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-sky-300"><BookOpen size={11}/> {unitTag} · Original English · {unitSourceId}</p>
                              <p className="whitespace-pre-wrap text-sm leading-7 text-chalk">{unit.source || "—"}</p>
                            </div>
                            {unit.explanation && (
                              <div className="mt-3 rounded-xl border border-amber/30 bg-amber/10 p-3">
                                <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-amber"><MessageCircleQuestion size={11}/> {unitTag} · Malayalam translation · paired to {unitSourceId}</p>
                                <p className="whitespace-pre-wrap text-sm leading-7 text-chalk">{unit.explanation}</p>
                              </div>
                            )}
                          </>
                        );
                      })() : (
                        <div className="mt-3 space-y-3">
                          {(s.sourceNarration || s.spotlight) && (
                            <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 p-3">
                              <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-sky-300"><BookOpen size={11}/> Original English paragraph</p>
                              <p className="whitespace-pre-wrap text-sm leading-7 text-chalk">{s.sourceNarration || s.spotlight}</p>
                            </div>
                          )}
                          <div className="rounded-xl border border-amber/30 bg-amber/10 p-3">
                            <p className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wide text-amber"><MessageCircleQuestion size={11}/> Malayalam translation and explanation</p>
                            <p className="whitespace-pre-wrap text-sm leading-7 text-chalk">{s.explanationNarration || s.narration}</p>
                          </div>
                        </div>
                      )}
                      {s.question && <div className="mt-4 rounded-xl border border-amber/30 bg-amber/10 p-3 text-sm text-amber">{s.question}</div>}
                    </> : <div className="flex h-[430px] items-center justify-center text-center text-sm text-chalkdim">Create Study Materials in Material Studio, then select a prepared textbook lesson here.</div>}
                  </div>
                )}

                {centerTab === "doubts" && (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4" onMouseUp={captureSelection}>
                    {thread.length === 0 && <p className="text-sm text-chalkdim">Ask a doubt below — answers are grounded in this textbook's indexed text.</p>}
                    <div className="space-y-2">
                      {thread.map((m, i) => (
                        <div key={i} className={`rounded-xl p-3 text-sm ${m.role === "student" ? "bg-board text-chalk" : "border border-indigo-500/20 bg-indigo-500/10 text-chalk"}`}>
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-chalkdim">{m.role === "student" ? "You" : "AI Guru"}</p>
                          <p className="whitespace-pre-wrap">{m.text}</p>
                        </div>
                      ))}
                    </div>
                    {sources.length > 0 && (
                      <div className="mt-3 border-t border-board3 pt-2 text-xs text-chalkdim">
                        {sources.map((x: any) => <div key={x.id} className="mt-2"><b>{x.id} · page {x.page}</b> — {x.text}</div>)}
                      </div>
                    )}
                  </div>
                )}

                {centerTab === "notes" && (
                  <div className="min-h-0 flex-1 overflow-y-auto p-4" onMouseUp={captureSelection}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="font-mono text-[10px] uppercase text-chalkdim">{selectedMaterialLabel || "Revision notes"}</p>
                      <div className="flex items-center gap-2">
                        <button onClick={() => { if(!notes) return; const blob=new Blob([safeStringify(notes)],{type:"application/json"}); const url=URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download=`${(activeDoc?.name||"notes").replace(/[^a-z0-9]+/gi,"-").toLowerCase()}-${selectedMaterialKey||"notes"}.json`; a.click(); URL.revokeObjectURL(url); }} disabled={!notes} className="text-[10px] text-chalkdim underline disabled:opacity-40">Download</button>
                        {selectedMaterialLabel&&<button type="button" onClick={closeOpenedMaterial} className="inline-flex items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/15 px-2.5 py-1.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500 hover:text-white" title={`Close ${selectedMaterialLabel}`}><X size={13}/> Close material</button>}
                      </div>
                    </div>
                    {driveStatus.notes && <p className="mb-2 text-xs text-chalkdim">{driveStatus.notes}</p>}
                    {!notes && <p className="text-sm text-chalkdim">Create notes once in Material Studio; the saved notes will appear here.</p>}
                    {notes && (selectedMaterialKey === "ppt" ? <PptSlideDeck material={notes} />
                      : selectedMaterialKey === "quiz" || selectedMaterialKey === "flashcards" ? <McqQuizDeck material={notes} />
                      : notes?.sections?.map((sec: any, i: number) => <div key={i} className="mb-3"><p className="text-sm font-semibold">{sec.heading}</p><p className="whitespace-pre-wrap text-xs leading-5 text-chalkdim">{sec.content}</p><div className="mt-2 rounded-xl border border-board3 bg-white p-2 text-slate-900">{sec.visualizationPlan?<LiveVisualizationPlayer plan={sec.visualizationPlan} legacyVisual={sec.visual} completedTeachingLines={999}/>:<DiagramRenderer visual={sec.visual||fallbackVisual(sec.heading||`Concept ${i+1}`,[sec.content||""])}/>}<p className="mt-1 text-center text-[9px] font-bold uppercase tracking-wide text-slate-500">Concept visual</p></div></div>))}
                    {notes && <button onClick={() => pendingDoubt.ask(`${notes.title || selectedMaterialLabel}: ${notes.overview || notes.sections?.[0]?.content || "Please explain this material"}`)} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"><MessageCircleQuestion size={14}/> Ask using camera & mic</button>}
                  </div>
                )}

                {centerTab === "summary" && (
                  <div className="min-h-0 flex-1 overflow-y-auto p-4" onMouseUp={captureSelection}>
                    <p className="font-mono text-[10px] uppercase text-chalkdim">Summary</p>
                    {notes?.overview && <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-chalk">{notes.overview}</p>}
                    {!notes?.overview && <p className="mt-2 text-sm text-chalkdim">A saved summary will appear here after it is created in Material Studio.</p>}
                    {lesson?.scenes?.length > 0 && (
                      <div className="mt-4 border-t border-board3 pt-3">
                        <p className="mb-1 text-xs font-semibold text-chalkdim">Scenes covered</p>
                        <ul className="list-inside list-disc text-xs text-chalkdim">
                          {lesson.scenes.map((sc: any, i: number) => <li key={i} className={i === scene ? "text-amber" : ""}>{sc.title}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="border-t border-board3 p-3">
                  <div className="flex gap-2">
                    <input value={question} onChange={e => setQuestion(e.target.value)} onKeyDown={e => e.key === "Enter" && ask()} className="min-w-0 flex-1 rounded-lg bg-board p-2 text-sm" placeholder="Ask a doubt or question…" />
                    <button onClick={ask} disabled={!question || busy} className="rounded-lg bg-indigo-600 p-2 text-white disabled:opacity-50"><Send size={17} /></button>
                  </div>
                </div>
              </FloatingPanel>}

              {/* 3. AI WHITEBOARD */}
              <FloatingPanel id="whiteboard" title="AI Whiteboard" floatingEnabled={floatingEnabled} rect={panelLayout.whiteboard} canvasSize={panelCanvasSize} onRectChange={updatePanelRect} onFocus={focusPanel} detached={detachedPanel==="whiteboard"} onDetachedChange={value=>setDetachedPanel(value?"whiteboard":null)} staticClassName="min-w-0 overflow-hidden rounded-2xl border border-board3 bg-[#10251b]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-board3 px-4 py-3">
                  <div><p className="font-mono text-xs uppercase text-chalkdim">{doubtBoard?"Doubt clearing":"AI Whiteboard"}</p><div className="flex items-center gap-2"><p className="text-sm font-semibold text-chalk">{doubtBoard?doubtBoard.question:(lesson?.title || topic || "Live teaching board")}</p>{doubtBoard&&<button type="button" onClick={()=>{doubtBoardRef.current=null;setDoubtBoard(null);setBoardSyncToken(value=>value+1);setBoardPlaying(false);setStatus("Returned to the lesson whiteboard.");}} className="rounded-md border border-emerald-400/40 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500 hover:text-white">Return to lesson</button>}</div></div>
                   <div className="flex items-center gap-2">
                     <label className="flex items-center gap-1 rounded-lg border border-board3 bg-board px-2 py-1 text-[10px] text-chalkdim">
                       Writing speed
                       <select value={boardWritingSpeed} onChange={event=>setBoardWritingSpeed(Number(event.target.value))} aria-label="Whiteboard writing and explanation speed" className="rounded bg-board2 px-1.5 py-1 font-semibold text-chalk">
                         <option value={0.45}>Very slow</option>
                         <option value={0.7}>Slow</option>
                         <option value={1}>Normal</option>
                         <option value={1.25}>Fast</option>
                       </select>
                     </label>
                     {/* Same page indicator as the Textbook/AI Notes
                        headers — a whiteboard "scene" is a teaching step,
                        not a PDF page, so its own N/total counter (kept
                        below) doesn't by itself tell a student which
                        textbook page it's teaching. This does. */}
                    <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] font-bold text-emerald-200">Grounded to textbook page {s?.sourcePage || pageNum}</span>
                    <span className="shrink-0 font-mono text-xs text-chalkdim">{s?.sourcePage || pageNum} / {totalPages}</span>
                    <div className="mx-1 h-4 w-px bg-board3" />
                    <button onClick={() => goScene(Math.max(0, scene - 1))} disabled={!s || scene === 0} className="rounded-lg border border-board3 p-2 disabled:opacity-30"><ChevronLeft size={17} /></button>
                    <span className="font-mono text-xs text-chalkdim">{s ? `${scene + 1} / ${lesson.scenes.length}` : "—"}</span>
                    <button onClick={() => goScene(Math.min((lesson?.scenes?.length || 1) - 1, scene + 1))} disabled={!s || scene >= lesson.scenes.length - 1} className="rounded-lg border border-board3 p-2 disabled:opacity-30"><ChevronRight size={17} /></button>
                  </div>
                </div>
                <div className={`flex transition-opacity duration-300 ${pageTransition?"opacity-35":"opacity-100"}`}>
                  <div ref={whiteboardHostRef} className="min-w-0 flex-1 p-3">
                    {(s||doubtBoard) ? <div className={`relative flex h-[620px] min-h-[470px] max-w-full flex-col items-center gap-3 overflow-y-auto overflow-x-hidden rounded-xl border border-white/10 bg-[#10251b] p-2 ${boardStyle === "handwriting" ? "font-display" : "font-body"}`}>
                      <div className="hidden w-full max-w-[760px] items-center gap-2 overflow-x-auto rounded-xl border border-amber/30 bg-amber/5 p-2">
                        <span className="shrink-0 text-[11px] font-bold text-amber">Previous whiteboards ({Math.min(5,boardHistory.filter(entry=>entry.kind==="lesson").length)}/5)</span>
                        {boardHistory.filter(entry=>entry.kind==="lesson").slice(-5).map((entry,index)=><button key={entry.id} type="button" onClick={()=>setReviewBoardId(entry.id)} className={`shrink-0 rounded-lg border px-3 py-1.5 text-left text-[10px] ${reviewBoardId===entry.id?"border-amber bg-amber text-board":"border-white/15 bg-board text-chalk hover:border-amber/60"}`} title={entry.title}>
                          <span className="block font-bold">{index+1}. {entry.title.slice(0,28)}</span><span className="block opacity-70">Textbook page {entry.sourcePage||"—"}</span>
                        </button>)}
                        {!boardHistory.some(entry=>entry.kind==="lesson")&&<span className="shrink-0 text-[10px] text-chalkdim">Completed problems will appear here automatically.</span>}
                        {reviewBoardEntry&&<button type="button" onClick={()=>setReviewBoardId(null)} className="ml-auto shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-bold text-white">Return to live board</button>}
                      </div>
                      {teachingHistory.length>0&&<section aria-label="Recently taught paragraphs" className="w-full max-w-[760px] shrink-0">
                        <TeachingHistoryPanel history={teachingHistory}/>
                      </section>}
                      {boardHistory.length>0&&<section aria-label="Previous solved whiteboards" className="w-full max-w-[760px] shrink-0 space-y-4 pb-3">
                        <div className="sticky top-0 z-10 flex items-center justify-between rounded-xl border border-amber/30 bg-[#162d22]/95 px-4 py-2 shadow-lg backdrop-blur">
                          <div><p className="text-xs font-bold text-amber">Previous problems and formulae</p><p className="text-[10px] text-chalkdim">Scroll up to review · the current whiteboard is below</p></div>
                          <span className="rounded-full bg-amber/10 px-2 py-1 font-mono text-[10px] text-amber">{Math.min(5,boardHistory.length)} saved</span>
                        </div>
                        {boardHistory.slice(-5).map((entry,index)=><article key={entry.id} className="rounded-2xl border border-white/10 bg-[#0d2118] px-6 py-5 shadow-inner">
                          <header className="mb-4 flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                            <div><p className="font-mono text-[9px] font-bold uppercase tracking-widest text-amber">Previous {entry.kind==="doubt"?"Gemini explanation":"solved whiteboard"} {index+1}</p><h3 className="mt-1 text-lg font-bold text-chalk">{entry.title}</h3>{entry.kind==="lesson"&&<div className="mt-2 flex flex-wrap gap-1">{entry.completedLanguages?.includes("english")&&<span className="rounded-full border border-sky-300/30 bg-sky-400/10 px-2 py-0.5 text-[9px] font-bold text-sky-200">English shown and completed</span>}{entry.completedLanguages?.includes("malayalam")&&<span className="rounded-full border border-emerald-300/30 bg-emerald-400/10 px-2 py-0.5 text-[9px] font-bold text-emerald-200">Malayalam shown and completed</span>}</div>}</div>
                            <span className="shrink-0 rounded-full border border-emerald-400/20 px-2 py-1 text-[9px] text-emerald-200">Page {entry.sourcePage||"—"}</span>
                          </header>
                          <div className="space-y-3 text-lg leading-8 text-chalk">{entry.lines.map((line,lineIndex)=><p key={`${entry.id}-${lineIndex}`} className={/[=+\-×÷]/.test(line)?"border-l-2 border-amber pl-3 text-xl":"text-chalkdim"}>{line}</p>)}</div>
                        </article>)}
                      </section>}
                      <div ref={liveBoardStartRef} className="flex w-full max-w-[760px] shrink-0 items-center justify-between rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2">
                        <div><p className="text-xs font-bold text-emerald-200">Current whiteboard</p><p className="text-[10px] text-chalkdim">Scroll upward for the previous five solved problems</p></div>
                        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400"/>
                      </div>
                      <div className="flex w-full max-w-[760px] flex-wrap items-center gap-2 rounded-xl border border-violet-400/30 bg-violet-500/10 p-2">
                        <button type="button" onClick={()=>{setBoardAreaSelectionMode(value=>!value);setBoardPlaying(false);setBoardAreaDraft(null);}} className={`rounded-lg border px-3 py-2 text-xs font-bold ${boardAreaSelectionMode?"border-amber bg-amber text-board":"border-violet-300/40 bg-board text-violet-100 hover:bg-violet-500/20"}`}>
                          {boardAreaSelectionMode?"Finish selecting":"Select areas for Gemini"}
                        </button>
                        <span className="text-[11px] text-chalkdim">Drag over one or more parts of the board. You can also select from a Gemini answer.</span>
                        {boardAreaSelections.length>0&&<>
                          <span className="rounded-full bg-violet-400/20 px-2 py-1 text-[10px] font-bold text-violet-100">{boardAreaSelections.length} selected</span>
                          <button type="button" onClick={askGeminiAboutSelectedBoardAreas} className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-400">Ask Gemini in camera/mic pane</button>
                          <button type="button" onClick={()=>setBoardAreaSelections([])} className="rounded-lg border border-white/20 px-2 py-2 text-xs text-chalkdim hover:text-white">Clear</button>
                        </>}
                      </div>
                      {Boolean(doubtBoard?.visual || s?.visualizationPlan || s?.visual) && <div className="w-full max-w-[760px] shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0d2118] p-4 text-chalk shadow-inner">
                        <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2"><span className="font-mono text-[9px] font-bold uppercase tracking-widest text-amber">{doubtBoard?"Gemini doubt visual":"Board visual"}</span><span className="text-[9px] text-chalkdim">Part of the current explanation</span></div>
                        {doubtBoard?.visual?<DiagramRenderer visual={doubtBoard.visual}/>:s?.visualizationPlan?<LiveVisualizationPlayer plan={s.visualizationPlan} legacyVisual={s.visual} completedTeachingLines={999}/>:<DiagramRenderer visual={s?.visual}/>} 
                      </div>}
                      <div ref={currentBoardWorkRef} className="relative shrink-0 scroll-mt-3" style={{width:Math.max(280,whiteboardViewportWidth-24),height:520}}>
                        {/* Page number directly on the whiteboard itself (not just the
                           panel header above) — a continuous multi-paragraph session can
                           run long enough that the header scrolls out of view, so this
                           stays pinned to the board the whole time a student is watching. */}
                        {!doubtBoard && <div className="pointer-events-none absolute left-2 top-2 z-10 rounded-full border border-emerald-400/40 bg-[#0d2118]/90 px-3 py-1 font-mono text-[11px] font-bold text-emerald-200 shadow-lg backdrop-blur">Page {s?.sourcePage || pageNum} / {totalPages}</div>}
                        {!doubtBoard && (
                          <div className="space-y-2">
                            <WhiteboardCommandEngine
                              key={`${scene}-${doubtBoard?"doubt":"lesson"}-${boardLanguageMode}`}
                              plan={activeWhiteboardPlan}
                              fallbackLines={s?.board || []}
                              width={Math.max(280,whiteboardViewportWidth-24)}
                              height={520}
                              playing={boardPlaying}
                              writingSpeed={boardWritingSpeed}
                              syncToken={boardSyncToken}
                              onNarrateLine={(text,onRevealProgress,boardText) => boardNarrationEnabledRef.current?speakBoardLine(text, boardNarrationLanguageRef.current || s?.narrationLanguage || teachingLanguage,onRevealProgress,boardText):Promise.resolve()}
                              onComplete={() => {if(!doubtBoard)boardCompleteRef.current();}}
                            />
                            <div className="text-center font-mono text-[9px] uppercase tracking-widest text-amber/80">Teacher voice ↔ whiteboard text synchronized · diagrams/charts remain paired</div>
                          </div>
                        )}
                        {doubtBoard && (
                          <WhiteboardCommandEngine
                            key={`${scene}-doubt-${boardLanguageMode}`}
                            plan={activeWhiteboardPlan}
                            fallbackLines={s?.board || []}
                            width={Math.max(280,whiteboardViewportWidth-24)}
                            height={520}
                            playing={boardPlaying}
                            writingSpeed={boardWritingSpeed}
                            syncToken={boardSyncToken}
                            onNarrateLine={(text,onRevealProgress,boardText) => boardNarrationEnabledRef.current?speakBoardLine(text, boardNarrationLanguageRef.current || s?.narrationLanguage || teachingLanguage,onRevealProgress,boardText):Promise.resolve()}
                            onComplete={() => {if(!doubtBoard)boardCompleteRef.current();}}
                          />
                        )}
                        {reviewBoardEntry&&<div className="absolute inset-0 z-20 overflow-y-auto rounded-xl border-2 border-amber/60 bg-[#10251b] p-8 text-chalk shadow-2xl">
                          <div className="mb-6 flex items-start justify-between gap-4 border-b border-amber/30 pb-4"><div><p className="font-mono text-[10px] font-bold uppercase tracking-widest text-amber">Previous solved whiteboard</p><h3 className="mt-1 font-display text-2xl">{reviewBoardEntry.title}</h3><p className="mt-1 text-xs text-chalkdim">Grounded to textbook page {reviewBoardEntry.sourcePage||"—"}</p></div><button type="button" onClick={()=>setReviewBoardId(null)} className="rounded-lg border border-emerald-400/40 px-3 py-2 text-xs font-bold text-emerald-200">Return</button></div>
                          <div className="space-y-4 text-xl leading-9">{reviewBoardEntry.lines.map((line,index)=><p key={`${reviewBoardEntry.id}-${index}`}>{line}</p>)}</div>
                        </div>}
                        <div className={`absolute inset-0 z-30 touch-none ${boardAreaSelectionMode?"cursor-crosshair pointer-events-auto":"pointer-events-none"}`} onPointerDown={boardSelectionPointerDown} onPointerMove={boardSelectionPointerMove} onPointerUp={boardSelectionPointerUp} onPointerCancel={()=>setBoardAreaDraft(null)}>
                          {boardAreaSelections.map((area,index)=><div key={area.id} className="absolute border-2 border-violet-300 bg-violet-400/20 shadow-[0_0_0_2px_rgba(15,23,42,.65)]" style={{left:`${area.x}%`,top:`${area.y}%`,width:`${area.width}%`,height:`${area.height}%`}}>
                            <span className="absolute left-0 top-0 rounded-br bg-violet-500 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">Area {index+1}</span>
                            {boardAreaSelectionMode&&<button type="button" aria-label={`Remove selected area ${index+1}`} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();setBoardAreaSelections(current=>current.filter(item=>item.id!==area.id));}} className="pointer-events-auto absolute -right-2 -top-2 grid h-5 w-5 place-items-center rounded-full bg-rose-500 text-xs font-bold text-white shadow">×</button>}
                          </div>)}
                          {boardAreaDraft&&<div className="absolute border-2 border-dashed border-amber bg-amber/10" style={{left:`${boardAreaDraft.x}%`,top:`${boardAreaDraft.y}%`,width:`${boardAreaDraft.width}%`,height:`${boardAreaDraft.height}%`}}/>}
                        </div>
                      </div>
                      <div ref={boardHistoryEndRef}/>
                      <DrawableCanvas ref={bwCanvasRef} tool={bwTool} color={bwColor} active onHistoryChange={setBwHistory} />
                    </div> : <div className="relative flex h-[610px] items-center justify-center px-6 text-center text-sm text-chalkdim">
                      The live whiteboard will write the AI teacher's explanation here.
                      <DrawableCanvas ref={bwCanvasRef} tool={bwTool} color={bwColor} active onHistoryChange={setBwHistory} />
                    </div>}
                    <div className="mt-3 flex items-center justify-between rounded-xl bg-board/80 p-3">
                      <button onClick={() => setBoardPlaying(v => !v)} className="rounded-full bg-amber p-2 text-board">{boardPlaying ? <Pause size={17} /> : <Play size={17} />}</button>
                      <span className="text-xs text-chalkdim">{boardStyle === "handwriting" ? "Handwriting" : "Print"} · auto page · erase cleanup</span>
                      <button onClick={() => setBoardSyncToken(x => x + 1)} className="rounded-lg border border-board3 px-3 py-1 text-xs">Replay</button>
                    </div>
                  </div>
                  <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-l border-board3 py-3">
                    {BW_TOOLS.map(tool => (
                      <button key={tool.id} title={tool.label} onClick={() => setBwTool(tool.id)}
                        className={`rounded-lg p-2 ${bwTool === tool.id ? "bg-amber text-board" : "text-chalkdim hover:text-chalk"}`}>
                        <tool.icon size={16} />
                      </button>
                    ))}
                    <div className="my-1 h-px w-6 bg-board3" />
                    <button title="Undo" disabled={!bwHistory.canUndo} onClick={() => bwCanvasRef.current?.undo()} className="rounded-lg p-2 text-chalkdim hover:text-chalk disabled:opacity-30"><Undo2 size={16} /></button>
                    <button title="Redo" disabled={!bwHistory.canRedo} onClick={() => bwCanvasRef.current?.redo()} className="rounded-lg p-2 text-chalkdim hover:text-chalk disabled:opacity-30"><Redo2 size={16} /></button>
                    <button title="Clear" onClick={() => bwCanvasRef.current?.clear()} className="rounded-lg p-2 text-chalkdim hover:text-rose-400"><Trash2 size={16} /></button>
                    <div className="my-1 h-px w-6 bg-board3" />
                    {BW_COLORS.map(c => (
                      <button key={c} onClick={() => setBwColor(c)} className={`h-5 w-5 rounded-full border-2 ${bwColor === c ? "border-white" : "border-transparent"}`} style={{ background: c }} />
                    ))}
                  </div>
                </div>
                {comprehensionPrompt&&<div role="group" aria-label="Understanding check" className="mx-3 mb-3 flex items-center gap-2 overflow-x-auto rounded-xl border border-amber/50 bg-[#172b20] px-3 py-2 shadow-lg">
                  <div className="min-w-[220px] shrink-0 border-r border-white/10 pr-3">
                    <p className="text-xs font-bold text-chalk">Understood, or repeat? <span className="text-emerald-200">മനസ്സിലായോ?</span></p>
                    <p className="max-w-[260px] truncate text-[9px] text-chalkdim" title={comprehensionPrompt.title}>Completed: {comprehensionPrompt.title}</p>
                  </div>
                  <button type="button" autoFocus onClick={confirmUnderstood} className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow hover:bg-emerald-400">Continue · തുടരുക</button>
                  <button type="button" onClick={()=>repeatCurrentTeachingUnit("english")} className="shrink-0 rounded-lg border border-sky-400/50 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-100 hover:bg-sky-500 hover:text-white">Repeat English</button>
                  <button type="button" onClick={()=>repeatCurrentTeachingUnit("malayalam")} className="shrink-0 rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-100 hover:bg-emerald-500 hover:text-white">മലയാളത്തിൽ വീണ്ടും</button>
                  <button type="button" onClick={()=>repeatCurrentTeachingUnit("both")} className="shrink-0 rounded-lg border border-amber/60 bg-amber/10 px-3 py-2 text-xs font-bold text-amber hover:bg-amber hover:text-board">Repeat both</button>
                  <button type="button" onClick={cancelUnderstandingCheck} aria-label="Dismiss understanding check" title="Dismiss and use camera or microphone for a doubt" className="ml-auto shrink-0 rounded-lg border border-white/20 px-3 py-2 text-xs font-bold text-chalkdim hover:border-rose-300/60 hover:text-white">Dismiss ×</button>
                </div>}
              </FloatingPanel>
            </section>

            {selectedText&&<div className="sticky bottom-2 z-40 mx-auto mt-2 flex w-fit max-w-[calc(100%-1rem)] items-center gap-2 rounded-xl border border-indigo-300/40 bg-indigo-950/95 px-3 py-2 text-white shadow-2xl">
              <span className="max-w-[42vw] truncate text-xs">Selected: “{selectedText.slice(0,90)}{selectedText.length>90?"…":""}”</span>
              <button onClick={askAboutSelection} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-bold hover:bg-indigo-400"><MessageCircleQuestion size={14}/> Ask in Camera/Mic</button>
              <button type="button" aria-label="Clear selected study material text" onClick={()=>{window.getSelection()?.removeAllRanges();setSelectedText("");}} className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/20 hover:bg-white/10">×</button>
            </div>}

            {/* ── Study Materials Created ── */}
            <section className={`rounded-2xl border border-board3 bg-board2 transition-all ${materialsPaneCollapsed?"p-2":"p-4"}`}>
              <button type="button" onClick={()=>setMaterialsPaneCollapsed(value=>!value)} aria-expanded={!materialsPaneCollapsed} className={`flex w-full items-center justify-between rounded-xl px-2 text-left text-sm font-semibold text-chalk hover:bg-board ${materialsPaneCollapsed?"py-1":"mb-3 py-1"}`}>
                <span>Study Materials Created <span className="ml-2 text-[10px] font-normal text-chalkdim">{Object.values(materials).filter(item=>item.data).length} ready</span></span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-board3 px-2 py-1 text-[10px] text-chalkdim">{materialsPaneCollapsed?<><ChevronUp size={13}/> Show</>:<><ChevronDown size={13}/> Collapse down</>}</span>
              </button>
              {!materialsPaneCollapsed&&<div className="flex snap-x gap-3 overflow-x-auto pb-2">
                {MATERIAL_CARDS.map(card => {
                  const m = materials[card.key];
                  const Icon = card.icon;
                  return (
                    <div key={card.key} className={`relative w-40 shrink-0 snap-start rounded-xl border bg-board ${selectedMaterialLabel===card.label?"border-amber ring-1 ring-amber/40":"border-board3 hover:border-marigold"}`}>
                    <button onClick={() => m?.data ? openCreatedMaterial(card.key, card.label, m.data) : openMaterialStudioForMissingPack(card.label)} disabled={!doc}
                      className="flex w-full flex-col items-start gap-1 rounded-xl p-3 pr-9 text-left disabled:opacity-60">
                      <Icon size={18} className="text-amber" />
                      <span className="text-xs font-semibold text-chalk">{card.label}</span>
                      <span className="text-[10px] text-chalkdim">
                        {m?.data?.sections?.length ? `${m.data.sections.length} sections · open` : "Create once in Material Studio"}
                      </span>
                    </button>
                    {m?.data && <button type="button" aria-label={`Delete ${card.label}`} title={`Delete ${card.label}`} onClick={() => void confirmDeleteMaterial(card.key, card.label)} className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border border-rose-400/50 bg-rose-500/15 text-rose-300 transition hover:bg-rose-500 hover:text-white"><X size={14}/></button>}
                    </div>
                  );
                })}
              </div>}
            </section>
          </div>}
        </div>

        {/* Persistent lesson controls stay reachable even when a focused or
            enlarged whiteboard covers the normal transport bar. */}
        <div role="toolbar" aria-label="Floating class controls"
          style={floatingControlsPosition?{left:floatingControlsPosition.x,top:floatingControlsPosition.y,bottom:"auto",transform:"none"}:undefined}
          className={`fixed z-[9997] flex max-w-[calc(100vw-16px)] items-center gap-1.5 rounded-2xl border border-white/20 bg-[#0b1711]/95 px-2.5 py-2 text-chalk shadow-[0_16px_50px_rgba(0,0,0,.65)] backdrop-blur-md ${floatingControlsPosition?"":"bottom-5 left-1/2 -translate-x-1/2 lg:left-[220px] lg:translate-x-0"}`}>
          <button type="button" aria-label="Drag class controls" title="Drag to move class controls"
            onPointerDown={beginFloatingControlsDrag} onPointerMove={moveFloatingControls} onPointerUp={finishFloatingControlsDrag} onPointerCancel={finishFloatingControlsDrag}
            className="touch-none cursor-grab self-stretch rounded-lg px-0.5 text-chalkdim hover:bg-white/10 hover:text-chalk active:cursor-grabbing">
            <GripVertical size={16}/>
          </button>
          <span className="hidden min-w-[62px] border-r border-white/10 pr-2 text-center sm:block">
            <span className="block text-[9px] font-bold uppercase tracking-wider text-chalkdim">Class</span>
            <span className="block text-[11px] font-semibold">{lessonStatusLabel}</span>
          </span>
          <button type="button" onClick={()=>goScene(Math.max(0,scene-1))} disabled={!lesson?.scenes?.length||scene===0} title="Previous teaching portion" aria-label="Previous teaching portion" className="flex h-9 w-9 items-center justify-center rounded-xl border border-board3 bg-board text-chalk hover:border-amber disabled:opacity-30"><ChevronsLeft size={17}/></button>
          <button type="button" onClick={handlePrimaryClassControl} disabled={!lesson?.scenes?.length} title={comprehensionPrompt?"Continue to the next teaching portion":speaking?"Restart this teaching portion if playback is stuck":classStarted?"Continue class":"Start class"} className={`flex h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold shadow-lg transition hover:scale-[1.03] disabled:opacity-40 ${comprehensionPrompt?"bg-emerald-500 text-white hover:bg-emerald-400":"bg-amber text-board hover:bg-marigold"}`}>
            <Play size={17} fill="currentColor"/><span>{comprehensionPrompt?"Continue":speaking?"Restart":"Play"}</span>
          </button>
          <button type="button" onClick={pauseTeaching} disabled={!lessonIsPlaying} title="Pause class" aria-label="Pause class" className="flex h-9 w-9 items-center justify-center rounded-xl border border-board3 bg-board text-chalk hover:border-amber disabled:opacity-30"><Pause size={16}/></button>
          <button type="button" onClick={endClass} title="Stop class" aria-label="Stop class" className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"><Square size={14} fill="currentColor"/></button>
          <button type="button" onClick={toggleRecording} disabled={recordingState==="requesting"||recordingState==="stopping"}
            title={recordingState==="recording"?"Stop recording and download the video":"Record this class as a downloadable video"}
            aria-label={recordingState==="recording"?"Stop recording":"Record class"}
            className={`flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-bold disabled:opacity-40 ${recordingState==="recording"?"border-rose-400/60 bg-rose-500/20 text-rose-200":"border-board3 bg-board text-chalk hover:border-amber"}`}>
            {recordingState==="recording"
              ? <><span className="h-2 w-2 animate-pulse rounded-full bg-rose-400"/><span className="font-mono">{String(Math.floor(recordingSeconds/60)).padStart(2,"0")}:{String(recordingSeconds%60).padStart(2,"0")}</span></>
              : recordingState==="requesting"||recordingState==="stopping"
                ? <span className="font-mono">…</span>
                : <><Video size={15}/><span className="hidden sm:inline">Record</span></>}
          </button>
          <button type="button" onClick={()=>goScene(Math.min((lesson?.scenes?.length||1)-1,scene+1))} disabled={!lesson?.scenes?.length||scene>=(lesson?.scenes?.length||1)-1} title="Next teaching portion" aria-label="Next teaching portion" className="flex h-9 w-9 items-center justify-center rounded-xl border border-board3 bg-board text-chalk hover:border-amber disabled:opacity-30"><ChevronsRight size={17}/></button>
        </div>
      </div>
    </div>
  );
}
