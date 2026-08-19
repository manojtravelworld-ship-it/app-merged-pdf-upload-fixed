"use client";
/**
 * A single draggable, resizable floating panel — used three times in
 * RAG Classroom (PDF+thumbnails, AI Notes, Whiteboard) to let a student
 * pick up and move any of them anywhere on screen.
 *
 * Two modes, controlled by `floatingEnabled`:
 *  - false: renders as a plain, normal in-flow element using
 *    `staticClassName` — EXACTLY the original static grid layout, byte
 *    for byte the same markup shape as before this feature existed.
 *    Used on narrow screens (see the floatingEnabled computation in
 *    app/(student)/rag-classroom/page.tsx) — free-floating windows are
 *    a genuinely poor fit for a small touchscreen, so this app
 *    deliberately keeps the safe, proven layout there rather than
 *    forcing the new one everywhere regardless of screen size.
 *  - true: renders as an absolutely-positioned, draggable/resizable
 *    window within the shared floating canvas.
 *
 * Dragging is restricted to the title bar specifically (not the whole
 * panel), so nothing inside — buttons, the PDF thumbnails, the
 * whiteboard's own canvas — has its normal interactions taken over by
 * a drag gesture starting somewhere it shouldn't.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { GripHorizontal, Maximize2, Minimize2 } from "lucide-react";
import { clampRectToCanvas, type PanelRect } from "@/lib/client/panel-layout";

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface FloatingPanelProps {
  id: string;
  title: string;
  floatingEnabled: boolean;
  rect: PanelRect;
  canvasSize: { w: number; h: number };
  onRectChange: (id: string, rect: PanelRect) => void;
  onFocus: (id: string) => void;
  staticClassName: string;
  detached?: boolean;
  onDetachedChange?: (detached: boolean) => void;
  children: React.ReactNode;
}

export function FloatingPanel({ id, title, floatingEnabled, rect, canvasSize, onRectChange, onFocus, staticClassName, detached = false, onDetachedChange, children }: FloatingPanelProps) {
  const dragState = useRef<{ mode: "move" | "resize"; dir?: ResizeDir; startX: number; startY: number; startRect: PanelRect } | null>(null);
  const [detachedRect, setDetachedRect] = useState<PanelRect>({ x: 80, y: 64, w: 900, h: 700, z: 100 });
  const viewportSize = {
    w: typeof window === "undefined" ? 1200 : window.innerWidth,
    h: typeof window === "undefined" ? 800 : window.innerHeight,
  };
  const activeRect = detached ? detachedRect : rect;
  const activeCanvas = detached ? viewportSize : canvasSize;

  useEffect(() => {
    if (!detached || typeof window === "undefined") return;
    const initial = clampRectToCanvas({
      x: Math.max(24, Math.round(window.innerWidth * .28)),
      y: 64,
      w: Math.max(560, Math.round(window.innerWidth * .68)),
      h: Math.max(480, window.innerHeight - 96),
      z: 100,
    }, { w: window.innerWidth, h: window.innerHeight });
    setDetachedRect(initial);
    const fit = () => setDetachedRect(current => clampRectToCanvas(current, { w: window.innerWidth, h: window.innerHeight }));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [detached]);

  const handlePointerDown = useCallback((e: React.PointerEvent, mode: "move" | "resize", dir?: ResizeDir) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragState.current = { mode, dir, startX: e.clientX, startY: e.clientY, startRect: activeRect };
    onFocus(id);
  }, [id, activeRect, onFocus]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragState.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    let next: PanelRect;
    if (drag.mode === "move") {
      next = { ...drag.startRect, x: drag.startRect.x + dx, y: drag.startRect.y + dy };
    } else {
      // Resize from whichever edge/corner was grabbed — "e"/"s" only
      // grow the dimension itself (same as the original bottom-right-
      // only behaviour); "w"/"n" ALSO have to shift x/y as they resize,
      // since dragging a panel's LEFT edge changes both its width and
      // its left position (the right edge stays put), same idea for
      // the top edge. Previously only "se" existed at all — if a panel
      // grew tall enough that its bottom-right corner ended up below
      // the visible canvas, there was no other way to shrink it back;
      // every edge and corner is now a working grab point, so at least
      // one is always reachable regardless of which direction a panel
      // grew.
      const dir = drag.dir || "se";
      let { x, y, w, h } = drag.startRect;
      if (dir.includes("e")) w = drag.startRect.w + dx;
      if (dir.includes("s")) h = drag.startRect.h + dy;
      if (dir.includes("w")) { w = drag.startRect.w - dx; x = drag.startRect.x + dx; }
      if (dir.includes("n")) { h = drag.startRect.h - dy; y = drag.startRect.y + dy; }
      next = { x, y, w, h, z: drag.startRect.z };
    }
    const clamped = clampRectToCanvas(next, activeCanvas);
    if (detached) setDetachedRect(clamped);
    else onRectChange(id, clamped);
  }, [id, activeCanvas, detached, onRectChange]);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (dragState.current) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    dragState.current = null;
  }, []);

  if (!floatingEnabled && !detached) {
    return <div className={staticClassName}>{children}</div>;
  }

  const cursorFor: Record<ResizeDir, string> = {
    n: "cursor-ns-resize", s: "cursor-ns-resize",
    e: "cursor-ew-resize", w: "cursor-ew-resize",
    ne: "cursor-nesw-resize", sw: "cursor-nesw-resize",
    nw: "cursor-nwse-resize", se: "cursor-nwse-resize",
  };
  // Edge strips: thin along the straight sides (easy to hit without
  // covering much interior content), a bigger square at the corners
  // (easier to grab precisely for diagonal resizing). Every one calls
  // the exact same handlers, just with a different `dir`.
  const edge = (dir: ResizeDir, style: React.CSSProperties) => (
    <div
      key={dir}
      onPointerDown={(e) => handlePointerDown(e, "resize", dir)}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`absolute touch-none ${cursorFor[dir]}`}
      style={style}
      title={`Drag to resize (${dir})`}
    />
  );

  return (
    <div
      onPointerDown={() => onFocus(id)}
      style={{ position: detached ? "fixed" : "absolute", left: activeRect.x, top: activeRect.y, width: activeRect.w, height: activeRect.h, zIndex: detached ? 100 : activeRect.z }}
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-board3 bg-board2 shadow-2xl"
    >
      <div
        onPointerDown={(e) => handlePointerDown(e, "move")}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="group flex shrink-0 cursor-grab touch-none items-center gap-2 border-b border-board3 bg-board px-3 py-2.5 text-xs font-semibold text-chalkdim transition-colors hover:bg-board3/60 active:cursor-grabbing active:bg-board3"
        title="Drag to move"
      >
        <GripHorizontal size={18} className="shrink-0 text-chalkdim/70 transition-colors group-hover:text-amber" />
        <span className="truncate">{title}</span>
        {onDetachedChange && <button
          type="button"
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); onDetachedChange(!detached); }}
          className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-400/40 bg-sky-500/10 px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-sky-200 hover:bg-sky-500 hover:text-white"
          title={detached ? `Return ${title} to the study area` : `Open ${title} outside the study grid`}
        >
          {detached ? <Minimize2 size={12}/> : <Maximize2 size={12}/>}
          {detached ? "Return" : "Focus"}
        </button>}
        <span className="ml-auto shrink-0 rounded-md border border-amber/30 bg-amber/10 px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-amber">Drag · resize edges</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>

      {/* Straight edges — thin strips along each side. */}
      {edge("n", { top: -3, left: 12, right: 12, height: 7 })}
      {edge("s", { bottom: -3, left: 12, right: 12, height: 7 })}
      {edge("w", { left: -3, top: 12, bottom: 12, width: 7 })}
      {edge("e", { right: -3, top: 12, bottom: 12, width: 7 })}
      {/* Corners — small squares, positioned to overlap the adjacent
          edge strips so there's no dead zone right at a corner. */}
      {edge("nw", { top: -3, left: -3, width: 16, height: 16 })}
      {edge("ne", { top: -3, right: -3, width: 16, height: 16 })}
      {edge("sw", { bottom: -3, left: -3, width: 16, height: 16 })}

      {/* Bottom-right corner keeps its original, more visible chip —
          the primary, most-discoverable resize affordance — with the
          same "se" resize behaviour as before. */}
      <div
        onPointerDown={(e) => handlePointerDown(e, "resize", "se")}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="group absolute bottom-0 right-0 flex h-12 w-12 cursor-nwse-resize touch-none items-end justify-end p-1.5"
        title="Drag to resize"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-tl-xl rounded-br-2xl border border-amber/50 bg-amber text-board shadow-lg transition-colors group-hover:bg-marigolddim group-active:bg-amber">
          <svg viewBox="0 0 16 16" className="h-4 w-4 text-chalkdim group-hover:text-board group-active:text-board"><path d="M14 2 2 14M14 8 8 14M14 14h.01" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
        </div>
      </div>
    </div>
  );
}
