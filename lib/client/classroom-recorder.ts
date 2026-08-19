"use client";

/**
 * Records the live class as a downloadable video, entirely in the browser —
 * no server render farm, no Playwright/headless pipeline. Adapted from
 * OpenMAIC's design goal ("Playwright + MediaRecorder if a downloadable MP4
 * is ever needed later") to AI-Guru's actual architecture: the class already
 * runs live in a real browser tab, so capturing that tab directly is the
 * simpler, lower-risk equivalent — it needs zero changes to the existing
 * narration/whiteboard code, unlike wiring a recording tap into every TTS
 * provider's audio graph individually.
 *
 * WHY TAB CAPTURE INSTEAD OF canvas.captureStream() + a manual audio graph:
 * canvas.captureStream() only gives you the whiteboard's pixels — it captures
 * nothing that isn't drawn on that one <canvas>, and getting audio into a
 * recording requires routing every narration source (Edge TTS's <audio>
 * elements, Piper's <audio> elements, Gemini's Web Audio buffer source, AND
 * the browser's own SpeechSynthesis fallback) through one shared
 * MediaStreamAudioDestinationNode. The first three are technically possible;
 * the fourth is NOT — browsers do not expose SpeechSynthesis output as a
 * capturable audio stream at all, by design. A recording built that way
 * would go silent specifically during the free browser-voice fallback tier.
 * Tab capture (getDisplayMedia with audio) instead grabs the tab's actual
 * rendered output — video and audio — regardless of which narration
 * provider produced it, so it works correctly on every tier including that
 * one, at the cost of one one-time browser permission prompt per recording.
 *
 * BROWSER SUPPORT: getDisplayMedia + MediaRecorder is broadly supported in
 * current Chromium and Firefox. `preferCurrentTab` (Chromium-only) makes
 * Chrome/Edge pre-select "this tab" in the picker instead of the general
 * screen/window list; other browsers fall back to their normal picker —
 * still works, just an extra click to choose the tab.
 */

export type RecorderState = "idle" | "requesting" | "recording" | "stopping" | "error";

export interface ClassroomRecorderCallbacks {
  onStateChange?: (state: RecorderState) => void;
  onError?: (message: string) => void;
  /** Fires once per second while recording, with elapsed seconds. */
  onTick?: (elapsedSeconds: number) => void;
}

const MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickSupportedMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const candidate of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported?.(candidate)) return candidate;
  }
  return null;
}

export function isClassroomRecordingSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    navigator.mediaDevices?.getDisplayMedia &&
    typeof MediaRecorder !== "undefined" &&
    pickSupportedMimeType(),
  );
}

export class ClassroomRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private state: RecorderState = "idle";
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private readonly callbacks: ClassroomRecorderCallbacks;

  constructor(callbacks: ClassroomRecorderCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getState(): RecorderState {
    return this.state;
  }

  private setState(state: RecorderState) {
    this.state = state;
    try { this.callbacks.onStateChange?.(state); } catch { /* non-fatal */ }
  }

  /** Opens the browser's "share this tab" prompt and starts recording once
   *  granted. Resolves once recording has actually begun; rejects (and
   *  resets to idle) if the student cancels the prompt or the browser
   *  doesn't support this — callers should treat a rejection as "recording
   *  didn't start," not as a hard error to surface loudly. */
  async start(): Promise<void> {
    if (this.state === "recording" || this.state === "requesting") return;
    if (!isClassroomRecordingSupported()) {
      const message = "Recording needs a recent Chrome, Edge, or Firefox on this device.";
      this.callbacks.onError?.(message);
      this.setState("error");
      throw new Error(message);
    }

    this.setState("requesting");
    try {
      // preferCurrentTab is Chromium-only; unsupported browsers just ignore
      // it and show their normal screen/window/tab picker instead.
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: true,
        // preferCurrentTab / selfBrowserSurface are Chromium-only extensions
        // to the standard options — not present in every TS DOM lib version,
        // so this whole object is passed as `any` rather than fighting
        // whichever lib.dom.d.ts happens to be installed.
        preferCurrentTab: true,
        selfBrowserSurface: "include",
      } as any);

      // Covers the student clicking the browser's OWN "Stop sharing" pill
      // instead of AI-Guru's Record button — finalize cleanly either way.
      stream.getVideoTracks()[0]?.addEventListener("ended", () => { void this.stop(); });

      const mimeType = pickSupportedMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      this.chunks = [];
      recorder.ondataavailable = event => { if (event.data.size > 0) this.chunks.push(event.data); };

      this.stream = stream;
      this.recorder = recorder;
      recorder.start(1000); // 1s timeslice so a crash still leaves a partial recording
      this.startedAt = Date.now();
      this.setState("recording");
      this.tickTimer = setInterval(() => {
        try { this.callbacks.onTick?.(Math.floor((Date.now() - this.startedAt) / 1000)); } catch { /* non-fatal */ }
      }, 1000);
    } catch (error: any) {
      this.setState("idle"); // cancelled prompt is not an "error" state — just didn't start
      throw error;
    }
  }

  /** Stops recording and returns the finished video as a Blob. Safe to
   *  call multiple times / when not recording — resolves null in that case
   *  instead of throwing, since "Stop sharing" and the Record button can
   *  both trigger this for the same session. */
  async stop(): Promise<Blob | null> {
    if (!this.recorder || this.state !== "recording") return null;
    this.setState("stopping");
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }

    const recorder = this.recorder;
    const blob = await new Promise<Blob>(resolve => {
      recorder.onstop = () => resolve(new Blob(this.chunks, { type: recorder.mimeType || "video/webm" }));
      if (recorder.state !== "inactive") recorder.stop();
      else resolve(new Blob(this.chunks, { type: recorder.mimeType || "video/webm" }));
    });

    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.setState("idle");
    return blob;
  }

  /** Cancels an in-progress recording without keeping the video — used
   *  when the student navigates away or ends the class mid-recording. */
  discard(): void {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
    this.recorder?.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.setState("idle");
  }
}

/** Triggers a browser download of the recorded video. */
export function downloadClassroomRecording(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".webm") ? filename : `${filename}.webm`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on a delay, not immediately — some browsers cancel the download
  // if the object URL is revoked before the download actually starts.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
