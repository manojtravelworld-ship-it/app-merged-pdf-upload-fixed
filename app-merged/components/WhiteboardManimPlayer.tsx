"use client";
/**
 * WhiteboardManimPlayer — plays a pre-rendered Manim CE lesson video in the
 * whiteboard pane, in place of WhiteboardCommandEngine's live Konva
 * animation, for the "explain the paragraph" phase of the class stream.
 *
 * WHY THIS EXISTS / WHAT IT DOES NOT REPLACE: Manim rendering happens
 * server-side, ahead of time (see workers/manim-render-worker and
 * lib/manim-lesson-pipeline.ts), not live per spoken word — so this
 * component is NOT used for doubt-answering. Keep WhiteboardCommandEngine
 * (Konva) mounted for `doubtBoard`, unchanged; it answers doubts instantly,
 * which a video render cannot.
 *
 * CONTRACT: deliberately mirrors the subset of WhiteboardCommandEngine's
 * props actually used by rag-classroom/page.tsx (`playing`, `syncToken`,
 * `onNarrateLine`, `onComplete`) so swapping which component is mounted
 * for the explanation phase is a small, local change — see the wiring
 * note in MANIM_INTEGRATION_PLAN.md. `playing` is driven by the exact
 * same `pauseTeaching()` / boardPlaying state that already pauses the
 * Konva engine, so "pause to ask a doubt" needs no new logic here.
 */
import { useEffect, useRef, useState } from "react";

export interface ManimSegment {
  text: string;            // English narration line for this segment
  textMalayalam: string;   // Malayalam translation of the same line
  tStart: number;           // seconds into the concatenated video
  tEnd: number;
}

interface Props {
  videoUrl: string;
  segments: ManimSegment[];
  width?: number;
  height?: number;
  /** Same meaning as WhiteboardCommandEngine: true = playing, false = paused
   *  (e.g. for a doubt). Driven by pauseTeaching()/boardPlaying, untouched. */
  playing?: boolean;
  /** Bump to force a restart from segment 0 (new scene / new paragraph),
   *  same convention as WhiteboardCommandEngine's syncToken. */
  syncToken?: number;
  /** "en" plays English narration timing/text; "ml" plays the same clip
   *  but reports the Malayalam line to onNarrateLine for that phase of
   *  the single continuous stream. The video itself doesn't change — only
   *  which text is spoken alongside it — matching "one stream, one play". */
  languageMode?: "en" | "ml";
  onNarrateLine?: (text: string, onRevealProgress: (progress: number) => void, boardText: string) => void | Promise<void>;
  onComplete?: () => void;
}

export default function WhiteboardManimPlayer({
  videoUrl, segments, width = 340, height = 520,
  playing = false, syncToken = 0, languageMode = "en",
  onNarrateLine, onComplete,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const segmentIndexRef = useRef(-1);
  const [ended, setEnded] = useState(false);

  // New scene/paragraph: restart from the beginning.
  useEffect(() => {
    setEnded(false);
    segmentIndexRef.current = -1;
    const v = videoRef.current;
    if (v) v.currentTime = 0;
  }, [videoUrl, syncToken]);

  // playing/paused mirrors pauseTeaching() exactly — no new pause logic.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing && !ended) {
      v.play().catch(() => {/* autoplay may need a user gesture; Play button covers this */});
    } else {
      v.pause();
    }
  }, [playing, ended]);

  // Fire onNarrateLine once per segment as playback crosses its tStart,
  // same "narration drives the board" direction as the Konva engine, just
  // inverted: here the video is already timed, so narration follows it.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !segments.length) return;
    function handleTimeUpdate() {
      const t = v!.currentTime;
      const idx = segments.findIndex(s => t >= s.tStart && t < s.tEnd);
      if (idx !== -1 && idx !== segmentIndexRef.current) {
        segmentIndexRef.current = idx;
        const seg = segments[idx];
        const spokenText = languageMode === "ml" ? seg.textMalayalam : seg.text;
        onNarrateLine?.(spokenText, () => {/* video drives its own reveal; no per-char progress to report */}, seg.text);
      }
    }
    function handleEnded() {
      setEnded(true);
      onComplete?.();
    }
    v.addEventListener("timeupdate", handleTimeUpdate);
    v.addEventListener("ended", handleEnded);
    return () => {
      v.removeEventListener("timeupdate", handleTimeUpdate);
      v.removeEventListener("ended", handleEnded);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments, languageMode]);

  return (
    <div style={{ width, height, borderRadius: 12, overflow: "hidden", background: "#16241d" }}>
      <video
        ref={videoRef}
        src={videoUrl}
        width={width}
        height={height}
        style={{ width: "100%", height: "100%", objectFit: "contain" }}
        playsInline
        muted={false}
        controls={false}
      />
    </div>
  );
}
