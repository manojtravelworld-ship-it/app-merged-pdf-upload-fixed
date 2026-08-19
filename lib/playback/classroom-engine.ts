/**
 * Classroom playback engine — OpenMAIC pattern.
 * ================================================
 *
 * Ported from OpenMAIC's `lib/playback/engine.ts` design: ONE persistent
 * cursor (`actionIndex`) over a FLAT, pre-built action list for the whole
 * lesson, instead of a new engine instance per page/scene. This is the
 * single biggest architectural difference from the old
 * `lib/classroom-playback-engine.ts`, which was re-constructed inside
 * `playSceneAt()` every time a scene changed — that per-scene rebuild is
 * what let `classStarted` (a separate React flag) drift out of sync with
 * the real paragraph position and made "Play" restart the current
 * paragraph instead of resuming it.
 *
 * Pedagogy baked into `buildActions()`, fixed and non-configurable per
 * paragraph, exactly as requested:
 *   1. `source`     — read the PDF paragraph aloud, English.
 *   2. `board`       — explain on the whiteboard, WITH the exact same English
 *                    words spoken as the visible board text; diagrams/charts
 *                    stay paired with this unit.
 *   3. `malayalam`   — narrate the faithful Malayalam translation while the
 *                    exact same diagrams/charts remain on screen.
 *
 * A paragraph is "complete" the instant its last scheduled action
 * finishes (some paragraphs have no board/solve text or no Malayalam
 * explanation — see `buildActions`, which skips empty steps rather than
 * narrating nothing). On completion the paragraph is pushed onto a
 * capped 5-entry history ring buffer so the UI can render a scroll-up
 * transcript of the last five taught paragraphs.
 *
 * This file owns ONLY the cursor and sequencing. It does not know how to
 * synthesize speech or draw on a whiteboard — those are injected via
 * `speak()` / `writeBoard()` callbacks (same dependency-injection shape
 * OpenMAIC uses for its `AudioPlayer`/`ActionEngine`), so this engine has
 * no dependency on any specific TTS provider or whiteboard component and
 * can be unit-tested in isolation (see
 * `tests/classroom-engine.test.ts`).
 */

export type ClassroomActionPhase = "source" | "board" | "malayalam";

export type EngineMode = "idle" | "playing" | "paused";

/** One taught paragraph. Maps 1:1 onto the existing `TeachingUnit` shape
 *  (`lib/paragraph-units.ts`) so callers can pass those straight through. */
export interface ClassroomParagraph {
  /** Stable id, e.g. `page-3:paragraph-1`. Must be unique across the
   *  whole lesson — it is the identity used for history and resume. */
  id: string;
  page: number;
  paragraph: number;
  tag: string;
  /** English PDF paragraph text — read aloud first. */
  source: string;
  /** English teacher explanation/whiteboard script — the visible board text
   *  and its narration must stay identical for synchronization. */
  solve: string;
  /** Optional longer English explanation, kept for diagnostics/fallback. */
  englishExplanation?: string;
  /** Malayalam translation — narrated after the English board explanation. The
   *  same visual/diagram remains on screen; it is never regenerated here. */
  explanation: string;
}

export interface ClassroomAction {
  id: string;
  phase: ClassroomActionPhase;
  paragraph: ClassroomParagraph;
}

export interface HistoryEntry extends ClassroomParagraph {
  completedAt: number;
}

export interface ClassroomSnapshot {
  actionIndex: number;
  actionId: string | null;
  paragraphId: string | null;
  phase: ClassroomActionPhase | "complete";
}

export interface ClassroomEngineCallbacks {
  /** Narrate `text` in the given phase's language. Resolve when speech
   *  finishes. MUST resolve eventually even on provider failure — wrap
   *  your own TTS watchdog inside this function, the same way
   *  `waitForNarration` already does in the classroom page. Reject only
   *  for genuine bugs; a rejection is treated as "skip this step and
   *  keep going", not "stop the class". */
  speak: (
    text: string,
    phase: "source" | "malayalam",
    paragraph: ClassroomParagraph,
    signal: AbortSignal,
  ) => Promise<void>;
  /** Write the whiteboard step and narrate it. Resolve when both the
   *  board animation AND its narration finish. */
  writeBoard: (text: string, paragraph: ClassroomParagraph, signal: AbortSignal) => Promise<void>;
  onPageChange?: (page: number) => void;
  onPhaseChange?: (phase: ClassroomActionPhase, paragraph: ClassroomParagraph) => void;
  /** Fires with the full capped history (oldest → newest, max 5) every
   *  time a paragraph completes. */
  onHistoryUpdate?: (history: HistoryEntry[]) => void;
  onModeChange?: (mode: EngineMode) => void;
  /** Fires before each action runs — persist this as your single source
   *  of resume truth. Replaces the old scattered
   *  `classroomProgress.set(...)` calls at multiple call sites. */
  onProgress?: (snapshot: ClassroomSnapshot) => void;
  onComplete?: () => void;
  onError?: (error: unknown, action: ClassroomAction) => void;
}

export interface ClassroomEngineOptions {
  paragraphs: ClassroomParagraph[];
  callbacks: ClassroomEngineCallbacks;
  /** Safety ceiling per action, in case an injected `speak`/`writeBoard`
   *  never resolves. Defense in depth on top of whatever watchdog the
   *  caller already has inside those callbacks. Defaults to 3 minutes. */
  actionTimeoutMs?: number | ((action: ClassroomAction) => number);
}

const HISTORY_LIMIT = 5;
const DEFAULT_TIMEOUT_MS = 3 * 60 * 1000;

export class ClassroomPlaybackEngine {
  private readonly actions: ClassroomAction[];
  private readonly callbacks: ClassroomEngineCallbacks;
  private readonly actionTimeoutMs?: ClassroomEngineOptions["actionTimeoutMs"];
  private actionIndex = 0;
  private mode: EngineMode = "idle";
  private generation = 0;
  private abortController: AbortController | null = null;
  private history: HistoryEntry[] = [];
  private currentPage: number | null = null;

  constructor(options: ClassroomEngineOptions) {
    this.callbacks = options.callbacks;
    this.actionTimeoutMs = options.actionTimeoutMs;
    this.actions = ClassroomPlaybackEngine.buildActions(options.paragraphs);
  }

  /** Flatten every paragraph into its fixed action sequence ONCE, for the
   *  whole lesson. This list — and the single `actionIndex` cursor that
   *  walks it — lives for the entire class session; nothing ever
   *  reconstructs it mid-lesson, which is what makes resume/pause
   *  trustworthy. */
  static buildActions(paragraphs: ClassroomParagraph[]): ClassroomAction[] {
    const actions: ClassroomAction[] = [];
    for (const paragraph of paragraphs) {
      actions.push({ id: `${paragraph.id}:source`, phase: "source", paragraph });
      if (paragraph.solve && paragraph.solve.trim()) {
        actions.push({ id: `${paragraph.id}:board`, phase: "board", paragraph });
      }
      if (paragraph.explanation && paragraph.explanation.trim()) {
        actions.push({ id: `${paragraph.id}:malayalam`, phase: "malayalam", paragraph });
      }
    }
    return actions;
  }

  getMode(): EngineMode {
    return this.mode;
  }

  /** Oldest → newest, capped at 5. */
  getHistory(): HistoryEntry[] {
    return [...this.history];
  }

  getSnapshot(): ClassroomSnapshot {
    const action = this.actions[this.actionIndex];
    if (!action) {
      const last = this.actions[this.actions.length - 1];
      return { actionIndex: this.actionIndex, actionId: null, paragraphId: last?.paragraph.id ?? null, phase: "complete" };
    }
    return { actionIndex: this.actionIndex, actionId: action.id, paragraphId: action.paragraph.id, phase: action.phase };
  }

  /** Resume at the START of a specific paragraph (never mid-step) —
   *  mirrors the existing "resume at the beginning of the interrupted
   *  paragraph" rule so a reload never resumes half-spoken audio. Falls
   *  back to the beginning of the lesson if the id is stale/missing, so
   *  a bad saved id can never strand the cursor. */
  restoreToParagraph(paragraphId: string | null | undefined): void {
    if (!paragraphId) {
      this.actionIndex = 0;
      return;
    }
    const index = this.actions.findIndex(a => a.paragraph.id === paragraphId && a.phase === "source");
    this.actionIndex = index >= 0 ? index : 0;
  }

  /** idle/paused → playing, from wherever the cursor currently sits.
   *  There is deliberately no separate "start fresh" vs "resume" split —
   *  callers who want to restart the lesson call `restoreToParagraph(null)`
   *  (or none at all, since index 0 is the initial value) before calling
   *  `start()`. Having exactly one entry point that always honours the
   *  current cursor is what prevents the AI-Guru bug where one call site
   *  forgot to pass the saved paragraph index. */
  start(): void {
    if (this.mode === "playing") return;
    this.setMode("playing");
    const generation = ++this.generation;
    void this.run(generation);
  }

  pause(): void {
    if (this.mode !== "playing") return;
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.setMode("paused");
  }

  /** Seek without rebuilding the lesson. The active AbortController and
   * generation counter cancel the old action; a playing engine immediately
   * continues from the new paragraph, while paused/idle stays that way. */
  seekToParagraph(paragraphId: string): void {
    const index = this.actions.findIndex(
      action => action.paragraph.id === paragraphId && action.phase === "source",
    );
    if (index < 0) return;
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.actionIndex = index;
    this.history = [];
    const paragraph = this.actions[index]?.paragraph;
    this.currentPage = paragraph?.page ?? null;
    if (paragraph) {
      try { this.callbacks.onPageChange?.(paragraph.page); } catch {}
      try { this.callbacks.onPhaseChange?.("source", paragraph); } catch {}
    }
    if (this.mode === "playing") {
      const generation = ++this.generation;
      void this.run(generation);
    }
  }

  /** Product rule for manual page seeks: exact prepared page wins;
   * otherwise use the closest PRECEDING prepared page. This deliberately
   * matches the existing scene/PDF navigation behavior. */
  seekToPage(page: number): void {
    const exact = this.actions.find(a => a.paragraph.page === page && a.phase === "source");
    const preceding = [...this.actions].reverse().find(a => a.paragraph.page < page && a.phase === "source");
    const target = exact || preceding || this.actions.find(a => a.phase === "source");
    if (target) this.seekToParagraph(target.paragraph.id);
  }

  /** Alias kept for readability at call sites — identical to start(). */
  resume(): void {
    this.start();
  }

  stop(): void {
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.actionIndex = 0;
    this.history = [];
    this.currentPage = null;
    this.setMode("idle");
  }

  private setMode(mode: EngineMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    try {
      this.callbacks.onModeChange?.(mode);
    } catch {
      /* UI observers cannot stop playback. */
    }
  }

  private pushHistory(paragraph: ClassroomParagraph): void {
    // Guards against double-push if a paused/resumed run re-enters the
    // same paragraph's last action.
    if (this.history[this.history.length - 1]?.id === paragraph.id) return;
    this.history.push({ ...paragraph, completedAt: Date.now() });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    try {
      this.callbacks.onHistoryUpdate?.([...this.history]);
    } catch {
      /* non-fatal */
    }
  }

  private async run(generation: number): Promise<void> {
    while (this.mode === "playing" && generation === this.generation) {
      const action = this.actions[this.actionIndex];
      if (!action) {
        this.setMode("idle");
        try {
          this.callbacks.onComplete?.();
        } catch {
          /* non-fatal */
        }
        return;
      }

      if (action.paragraph.page !== this.currentPage) {
        this.currentPage = action.paragraph.page;
        try {
          this.callbacks.onPageChange?.(this.currentPage);
        } catch {
          /* non-fatal */
        }
      }
      try {
        this.callbacks.onPhaseChange?.(action.phase, action.paragraph);
      } catch {
        /* non-fatal */
      }
      // Snapshot BEFORE running the action, so a crash/refresh mid-action
      // resumes at this same paragraph's start (see restoreToParagraph),
      // never at the next one.
      try {
        this.callbacks.onProgress?.(this.getSnapshot());
      } catch {
        /* non-fatal */
      }

      const controller = new AbortController();
      this.abortController = controller;

      try {
        await this.executeWithTimeout(action, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          try {
            this.callbacks.onError?.(error, action);
          } catch {
            /* non-fatal */
          }
        }
      }

      // Paused/stopped/superseded while the action ran — stop here
      // without advancing, so resume() re-enters this exact action.
      if (this.mode !== "playing" || generation !== this.generation) return;

      const next = this.actions[this.actionIndex + 1];
      const paragraphFinished = !next || next.paragraph.id !== action.paragraph.id;
      if (paragraphFinished) this.pushHistory(action.paragraph);

      this.actionIndex++;
      // Yield so React can render the phase/page change before the next
      // (possibly synchronous-looking) action starts.
      await Promise.resolve();
    }
  }

  private executeWithTimeout(action: ClassroomAction, signal: AbortSignal): Promise<void> {
    const execution = this.executeAction(action, signal);
    const timeoutMs = typeof this.actionTimeoutMs === "function" ? this.actionTimeoutMs(action) : this.actionTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!timeoutMs || timeoutMs <= 0) return execution;
    return new Promise<void>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve();
      }, timeoutMs);
      execution
        .catch(() => {
          /* surfaced via onError from the caller's try/catch above */
        })
        .finally(() => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        });
    });
  }

  private executeAction(action: ClassroomAction, signal: AbortSignal): Promise<void> {
    const { phase, paragraph } = action;
    if (phase === "source") return this.callbacks.speak(paragraph.source, "source", paragraph, signal);
    if (phase === "board") return this.callbacks.writeBoard(paragraph.solve, paragraph, signal);
    return this.callbacks.speak(paragraph.explanation, "malayalam", paragraph, signal);
  }
}
