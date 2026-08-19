"use client";

/**
 * useClassroomEngine
 * ===================
 *
 * React adapter around `lib/playback/classroom-engine.ts`. Responsibilities:
 *
 * 1. Flatten the WHOLE lesson (every scene's `paragraphUnits`, across every
 *    page) into one ordered `ClassroomParagraph[]` up front, and build the
 *    `ClassroomPlaybackEngine` exactly ONCE per lesson (kept in a ref) —
 *    never recreated per page/scene. This is the fix for the old
 *    "new engine per scene weakens the permanent cursor" problem.
 * 2. Own the ONE cursor-restore path: on mount, restore from whatever
 *    paragraph id was last persisted, so every "Play" press — first-time
 *    start or resume after any interruption — goes through the exact same
 *    code path and can never silently restart at paragraph 0.
 * 3. Persist progress from a SINGLE place (`engine`'s `onProgress`
 *    callback), replacing the old pattern of several different call sites
 *    each writing their own partial `classroomProgress.set(...)`.
 * 4. Expose `mode`/`currentPage`/`currentParagraph`/`currentPhase`/`history`
 *    as plain React state so the UI never has to reconcile multiple
 *    disagreeing flags (`classStarted`, `playbackState`, `speaking`,
 *    `boardPlaying`) — `mode` from the engine is the only source of truth.
 *
 * This hook does NOT know how to synthesize speech or animate a
 * whiteboard. You supply that via `speak` and `writeBoard` — thin
 * Promise-returning wrappers around whatever narration/whiteboard system
 * the page already has (Edge TTS, WhiteboardCommandEngine, etc.). See the
 * `speak`/`writeBoard` JSDoc below for the exact contract, and
 * INTEGRATION.md for a worked example against this codebase's existing
 * `narrate()` and `boardCompleteRef` plumbing.
 */

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  ClassroomPlaybackEngine,
  type ClassroomParagraph,
  type ClassroomActionPhase,
  type EngineMode,
  type HistoryEntry,
  type ClassroomSnapshot,
} from "@/lib/playback/classroom-engine";
import { classroomProgress } from "@/lib/classroom-progress";

/** Minimal shape this hook needs from a scene's paragraph units — matches
 *  `TeachingUnit` from `lib/paragraph-units.ts` field-for-field, so you can
 *  pass those objects straight through without remapping. */
export interface LessonParagraphUnit {
  page: number;
  paragraph: number;
  sourceId?: string;
  tag: string;
  source: string;
  explanation: string;
  englishExplanation?: string;
  solve: string;
}

export interface LessonScene {
  paragraphUnits?: LessonParagraphUnit[];
}

export interface UseClassroomEngineOptions {
  documentId: string | null | undefined;
  scenes: LessonScene[] | null | undefined;
  /** Narrate `text` for the source (English) or malayalam phase. Resolve
   *  when speech finishes; wrap your own TTS watchdog INSIDE this
   *  function so a provider that never fires "ended" still resolves —
   *  the engine only adds a 3-minute defense-in-depth ceiling on top. */
  speak: (text: string, phase: "source" | "malayalam", paragraph: ClassroomParagraph, signal: AbortSignal) => Promise<void>;
  /** Write the whiteboard step and narrate it (this step needs sound).
   *  Resolve when both the drawing animation and its narration finish. */
  writeBoard: (text: string, paragraph: ClassroomParagraph, signal: AbortSignal) => Promise<void>;
  /** Called whenever the taught page changes, so the caller can turn the
   *  PDF viewer to the matching page. */
  onPageChange?: (page: number) => void;
}

export interface UseClassroomEngineResult {
  mode: EngineMode;
  currentPage: number | null;
  currentPhase: ClassroomActionPhase | null;
  currentParagraph: ClassroomParagraph | null;
  /** Oldest → newest, capped at 5. Render this scrolled-up above the live
   *  teaching area so students can scroll back through what was just
   *  taught. */
  history: HistoryEntry[];
  /** Purely cosmetic, auto-clearing fade cue for the PDF/whiteboard
   *  surface. Set the instant a page boundary is crossed and cleared
   *  ~400ms later — narration for the new page's first paragraph starts
   *  immediately underneath and is never delayed by this; it exists only
   *  so the page flip reads as a smooth turn instead of an instant snap.
   *  `null` when no transition is in flight. */
  pageTransition: { from: number; to: number } | null;
  /** Pages with no prepared paragraphs, between the first and last taught
   *  page. Informational only — playback already glides straight past
   *  them; use this only to show a small "page N wasn't prepared" notice
   *  if you want one. Never gates or pauses anything. */
  skippedPages: number[];
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  seekToParagraph: (paragraphId: string) => void;
  seekToPage: (page: number) => void;
  /** True once every paragraph in the lesson has been taught. */
  isComplete: boolean;
}

function paragraphId(page: number, paragraph: number): string {
  return `page-${page}:paragraph-${paragraph}`;
}

/** Flattens every scene's paragraph units, across the WHOLE lesson, into
 *  one ordered list, sorted strictly by (page, paragraph). Sorting here —
 *  once, up front — is what guarantees the engine's cursor only ever
 *  moves to an equal or higher page number: page order can never depend
 *  on whatever order scenes happened to load in. A page boundary is just
 *  a field on the paragraph, not a reason to stop and rebuild anything,
 *  so moving from page 3 to page 5 (page 4 has no prepared material) is
 *  exactly as fast and unblocked as moving from page 3 to page 4. */
function flattenLesson(scenes: LessonScene[] | null | undefined): ClassroomParagraph[] {
  const out: ClassroomParagraph[] = [];
  for (const scene of scenes || []) {
    for (const unit of scene.paragraphUnits || []) {
      out.push({
        id: paragraphId(unit.page, unit.paragraph),
        page: unit.page,
        paragraph: unit.paragraph,
        tag: unit.tag,
        source: unit.source || "",
        solve: unit.solve || unit.englishExplanation || "",
        englishExplanation: unit.englishExplanation || unit.solve || "",
        explanation: unit.explanation || "",
      });
    }
  }
  out.sort((a, b) => a.page - b.page || a.paragraph - b.paragraph);
  return out;
}

/** Pages that have zero prepared paragraphs, between the first and last
 *  taught page. Purely informational — nothing reads this to decide
 *  whether to advance; it exists only so the UI can show a small
 *  "material for page 4 wasn't prepared" notice without ever pausing
 *  playback for it. */
function computeSkippedPages(paragraphs: ClassroomParagraph[]): number[] {
  if (!paragraphs.length) return [];
  const taught = new Set(paragraphs.map((p) => p.page));
  const first = paragraphs[0].page;
  const last = paragraphs[paragraphs.length - 1].page;
  const skipped: number[] = [];
  for (let page = first; page <= last; page++) {
    if (!taught.has(page)) skipped.push(page);
  }
  return skipped;
}

export function useClassroomEngine(options: UseClassroomEngineOptions): UseClassroomEngineResult {
  const { documentId, scenes, speak, writeBoard, onPageChange } = options;

  // Keep the latest callbacks in refs so the engine (built once per lesson)
  // always calls the CURRENT closure without needing to be rebuilt when the
  // page's own state (teachingSpeed, boardLanguageMode, etc.) changes.
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const writeBoardRef = useRef(writeBoard);
  writeBoardRef.current = writeBoard;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;

  const paragraphs = useMemo(() => flattenLesson(scenes), [scenes]);
  const paragraphsRef = useRef(paragraphs);
  paragraphsRef.current = paragraphs;
  const skippedPages = useMemo(() => computeSkippedPages(paragraphs), [paragraphs]);

  const [mode, setMode] = useState<EngineMode>("idle");
  const [currentPage, setCurrentPage] = useState<number | null>(null);
  const [currentPhase, setCurrentPhase] = useState<ClassroomActionPhase | null>(null);
  const [currentParagraph, setCurrentParagraph] = useState<ClassroomParagraph | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [isComplete, setIsComplete] = useState(false);
  const [pageTransition, setPageTransition] = useState<{ from: number; to: number } | null>(null);
  const lastPageRef = useRef<number | null>(null);
  const pageTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const engineRef = useRef<ClassroomPlaybackEngine | null>(null);
  const documentIdRef = useRef(documentId);
  documentIdRef.current = documentId;

  useEffect(() => {
    if (!paragraphs.length) {
      engineRef.current = null;
      setMode("idle");
      setCurrentPage(null);
      setCurrentPhase(null);
      setCurrentParagraph(null);
      setHistory([]);
      setIsComplete(false);
      if (pageTransitionTimerRef.current) clearTimeout(pageTransitionTimerRef.current);
      setPageTransition(null);
      lastPageRef.current = null;
      return;
    }

    const engine = new ClassroomPlaybackEngine({
      paragraphs,
      callbacks: {
        speak: (text, phase, paragraph, signal) => speakRef.current(text, phase, paragraph, signal),
        writeBoard: (text, paragraph, signal) => writeBoardRef.current(text, paragraph, signal),
        onModeChange: (nextMode) => {
          setMode(nextMode);
          if (nextMode === "idle") setIsComplete(true);
          else if (nextMode === "playing") setIsComplete(false);
        },
        onPageChange: (page) => {
          // Purely cosmetic — fires AFTER the cursor has already moved and
          // BEFORE that page's first narration starts (see engine.run()),
          // so this never delays teaching. It only gives the PDF/whiteboard
          // surface a ~400ms window to crossfade instead of snapping.
          const from = lastPageRef.current;
          lastPageRef.current = page;
          if (from !== null && from !== page) {
            if (pageTransitionTimerRef.current) clearTimeout(pageTransitionTimerRef.current);
            setPageTransition({ from, to: page });
            pageTransitionTimerRef.current = setTimeout(() => setPageTransition(null), 400);
          }
          setCurrentPage(page);
          onPageChangeRef.current?.(page);
        },
        onPhaseChange: (phase, paragraph) => {
          setCurrentPhase(phase);
          setCurrentParagraph(paragraph);
        },
        onHistoryUpdate: (nextHistory) => setHistory(nextHistory),
        onProgress: (snapshot: ClassroomSnapshot) => {
          const id = documentIdRef.current;
          if (!id) return;
          // Single write site for resume state — replaces every scattered
          // classroomProgress.set(...) call the old per-scene playback had.
          classroomProgress.set(id, {
            classWasActive: true,
            hasStarted: true,
            page: paragraphsRef.current.find(p => p.id === snapshot.paragraphId)?.page,
            playbackActionId: snapshot.actionId || "",
            narrationStage: snapshot.phase === "board" ? "board" : snapshot.phase === "malayalam" ? "translation" : "source",
          });
        },
        onComplete: () => setIsComplete(true),
        onError: (error) => {
          // eslint-disable-next-line no-console
          console.error("[useClassroomEngine] step failed; continuing", error);
        },
      },
    });

    // Resume at the beginning of whichever paragraph was last saved for
    // this document, if any — the ONLY place cursor restoration happens.
    // `playbackActionId` is persisted as `${paragraphId}:${phase}` (see
    // onProgress below); strip the phase suffix to get the paragraph id.
    const saved = documentIdRef.current ? classroomProgress.get(documentIdRef.current) : null;
    const savedParagraphId = saved?.playbackActionId ? saved.playbackActionId.replace(/:(source|board|malayalam)$/, "") : null;
    engine.restoreToParagraph(savedParagraphId);

    engineRef.current = engine;
    setMode(engine.getMode());
    const snapshot = engine.getSnapshot();
    const initialPage = paragraphs.find(p => p.id === snapshot.paragraphId)?.page ?? paragraphs[0]?.page ?? null;
    // Seed the "last page" WITHOUT going through onPageChange's transition
    // logic — the very first page shown should just appear, not fade in
    // from a nonexistent previous page.
    lastPageRef.current = initialPage;
    setPageTransition(null);
    setCurrentPage(initialPage);
    setCurrentParagraph(paragraphs.find(p => p.id === snapshot.paragraphId) ?? null);
    setHistory(engine.getHistory());
    setIsComplete(false);

    return () => {
      engine.stop();
      engineRef.current = null;
      if (pageTransitionTimerRef.current) clearTimeout(pageTransitionTimerRef.current);
    };
    // Intentionally keyed on documentId + paragraph count/identity, not on
    // every render — this is the "build once per lesson" contract.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, paragraphs]);

  const start = useCallback(() => engineRef.current?.start(), []);
  const pause = useCallback(() => engineRef.current?.pause(), []);
  const resume = useCallback(() => engineRef.current?.resume(), []);
  const stop = useCallback(() => engineRef.current?.stop(), []);
  const seekToParagraph = useCallback((paragraphId: string) => engineRef.current?.seekToParagraph(paragraphId), []);
  const seekToPage = useCallback((page: number) => engineRef.current?.seekToPage(page), []);

  return { mode, currentPage, currentPhase, currentParagraph, history, pageTransition, skippedPages, start, pause, resume, stop, seekToParagraph, seekToPage, isComplete };
}
