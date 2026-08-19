/**
 * A small, provider-independent classroom playback engine.
 *
 * The lesson cursor lives here. Audio, the whiteboard, and transition UI are
 * executors of the current action; none of them is allowed to choose the next
 * paragraph. This mirrors OpenMAIC's scene/action cursor while keeping our
 * textbook page/paragraph identity (the useful DeepTutor pattern).
 */
export type ClassroomPlaybackPhase =
  | "source"
  | "english-board"
  | "language-transition"
  | "malayalam-board";

export interface ClassroomPlaybackAction<TPayload = unknown> {
  id: string;
  sceneIndex: number;
  unitIndex: number;
  page: number;
  paragraph?: number;
  phase: ClassroomPlaybackPhase;
  payload: TPayload;
}

export interface ClassroomPlaybackCursor {
  actionIndex: number;
  actionId: string | null;
  sceneIndex: number;
  unitIndex: number;
  phase: ClassroomPlaybackPhase | "complete";
}

export type ClassroomPlaybackBlockStatus = "pending" | "active" | "ready" | "error";
export type ClassroomPlaybackState = "stopped" | "playing" | "paused" | "complete";

type Executor<TPayload> = (
  action: ClassroomPlaybackAction<TPayload>,
  signal: AbortSignal,
) => Promise<void>;

type Options<TPayload> = {
  actions: ClassroomPlaybackAction<TPayload>[];
  execute: Executor<TPayload>;
  /** Prevent one TTS/whiteboard provider from holding the cursor forever. */
  actionTimeoutMs?: number | ((action: ClassroomPlaybackAction<TPayload>) => number);
  onCursor?: (cursor: ClassroomPlaybackCursor) => void;
  initialBlockStatuses?: Record<string, ClassroomPlaybackBlockStatus>;
  onBlockStatus?: (action: ClassroomPlaybackAction<TPayload>, status: ClassroomPlaybackBlockStatus) => void;
  onStateChange?: (state: ClassroomPlaybackState) => void;
  onComplete?: () => void;
  onError?: (error: unknown, action: ClassroomPlaybackAction<TPayload>) => void;
};

export class ClassroomPlaybackEngine<TPayload = unknown> {
  private readonly actions: ClassroomPlaybackAction<TPayload>[];
  private readonly execute: Executor<TPayload>;
  private readonly actionTimeoutMs?: Options<TPayload>["actionTimeoutMs"];
  private readonly onCursor?: Options<TPayload>["onCursor"];
  private readonly onBlockStatus?: Options<TPayload>["onBlockStatus"];
  private readonly onStateChange?: Options<TPayload>["onStateChange"];
  private readonly onComplete?: Options<TPayload>["onComplete"];
  private readonly onError?: Options<TPayload>["onError"];
  private actionIndex = 0;
  private generation = 0;
  private abortController: AbortController | null = null;
  private running = false;
  private state: ClassroomPlaybackState = "stopped";
  private readonly blockStatuses: Record<string, ClassroomPlaybackBlockStatus>;

  constructor(options: Options<TPayload>) {
    this.actions = options.actions;
    this.execute = options.execute;
    this.actionTimeoutMs = options.actionTimeoutMs;
    this.onCursor = options.onCursor;
    this.onBlockStatus = options.onBlockStatus;
    this.onStateChange = options.onStateChange;
    this.onComplete = options.onComplete;
    this.onError = options.onError;
    this.blockStatuses = { ...(options.initialBlockStatuses || {}) };
  }

  start(actionIndex = 0) {
    this.running = false;
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.actionIndex = Math.max(0, Math.min(actionIndex, this.actions.length));
    this.running = true;
    this.setState("playing");
    const generation = ++this.generation;
    void this.run(generation);
  }

  pause() {
    this.running = false;
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.setState("paused");
  }

  /** Restart the interrupted action from its beginning without changing the
   * scene/action cursor. Providers are deliberately restarted rather than
   * resumed mid-word, which keeps narration and whiteboard output aligned. */
  resume() {
    if (this.running) return;
    this.start(this.actionIndex);
  }

  stop() {
    this.running = false;
    this.generation++;
    this.abortController?.abort();
    this.abortController = null;
    this.setState("stopped");
  }

  getState() { return this.state; }

  private setState(state: ClassroomPlaybackState) {
    if (this.state === state) return;
    this.state = state;
    try { this.onStateChange?.(state); } catch { /* UI observers cannot stop playback. */ }
  }

  getCursor(): ClassroomPlaybackCursor {
    const action = this.actions[this.actionIndex];
    if (!action) {
      const last = this.actions[this.actions.length - 1];
      return {
        actionIndex: this.actionIndex,
        actionId: null,
        sceneIndex: last?.sceneIndex ?? 0,
        unitIndex: last?.unitIndex ?? 0,
        phase: "complete",
      };
    }
    return {
      actionIndex: this.actionIndex,
      actionId: action.id,
      sceneIndex: action.sceneIndex,
      unitIndex: action.unitIndex,
      phase: action.phase,
    };
  }

  getBlockStatuses() {
    return { ...this.blockStatuses };
  }

  private setBlockStatus(action: ClassroomPlaybackAction<TPayload>, status: ClassroomPlaybackBlockStatus) {
    this.blockStatuses[action.id] = status;
    try { this.onBlockStatus?.(action, status); }
    catch (error) { this.onError?.(error, action); }
  }

  private async run(generation: number) {
    while (this.running && generation === this.generation) {
      const action = this.actions[this.actionIndex];
      if (!action) {
        this.running = false;
        this.setState("complete");
        try { this.onCursor?.(this.getCursor()); }
        catch (error) { if (this.actions.length) this.onError?.(error, this.actions[this.actions.length - 1]); }
        try { this.onComplete?.(); }
        catch (error) { if (this.actions.length) this.onError?.(error, this.actions[this.actions.length - 1]); }
        return;
      }

      // Ready blocks are permanent. Restoring a lesson continues at the first
      // unfinished block instead of replaying narration to rediscover it.
      if (this.blockStatuses[action.id] === "ready") {
        this.actionIndex++;
        continue;
      }

      try { this.onCursor?.(this.getCursor()); }
      catch (error) { this.onError?.(error, action); }
      const controller = new AbortController();
      this.abortController = controller;
      this.setBlockStatus(action, "active");
      let timedOut = false;
      let failed = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        const configuredTimeout = typeof this.actionTimeoutMs === "function"
          ? this.actionTimeoutMs(action)
          : this.actionTimeoutMs;
        const execution = this.execute(action, controller.signal);
        if (configuredTimeout && configuredTimeout > 0) {
          await Promise.race([
            execution,
            new Promise<void>((resolve) => {
              timeoutHandle = setTimeout(() => {
                timedOut = true;
                failed = true;
                controller.abort();
                this.setBlockStatus(action, "error");
                this.onError?.(new Error(`Teaching action timed out after ${configuredTimeout}ms`), action);
                resolve();
              }, configuredTimeout);
            }),
          ]);
          if (timedOut) void execution.catch(() => {});
        } else {
          await execution;
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          failed = true;
          this.setBlockStatus(action, "error");
          this.onError?.(error, action);
        }
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
      if (!this.running || generation !== this.generation || (controller.signal.aborted && !timedOut)) return;
      if (!failed) this.setBlockStatus(action, "ready");
      this.actionIndex++;
      // Yield between actions so React can render the cursor/phase change.
      await Promise.resolve();
    }
  }
}
