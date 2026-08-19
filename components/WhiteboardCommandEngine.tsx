"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Stage, Layer, Rect, Text, Line, Circle, Arrow, Ellipse } from "react-konva";
import type { ShapeKind } from "@/lib/whiteboard-commands";
import { normalizeWhiteboardPlan } from "@/lib/whiteboard-commands";
import { layoutWhiteboardText, type TextMetricsProvider } from "@/lib/whiteboard-layout";
import { Pause, Play, RotateCcw } from "lucide-react";
import { stripFormulaMarkers } from "@/lib/math-tokenizer";

interface Props {
  plan?: unknown;
  fallbackLines?: string[];
  width?: number;
  height?: number;
  playing?: boolean;
  writingSpeed?: number;
  syncToken?: number;
  onComplete?: () => void;
  /** Starts the matching spoken line. Browser speech reports real word
   *  boundaries through `onRevealProgress`, making the letters appear as
   *  they are spoken. Audio without boundary events uses timed fallback. */
  onNarrateLine?: (text: string, onRevealProgress: (progress: number) => void, boardText: string) => void | Promise<void>;
}

type BoardItem = {
  id: string; text: string; displayLines: string[]; x: number; y: number; width: number; height: number;
  color: string; fontSize: number; lineHeight: number; reveal: number; page: number; erased?: boolean;
};
type Mark = { id: string; kind: "underline" | "circle" | "arrow"; target?: string; from?: string; to?: string; color: string; progress: number; page: number };
// A drawn diagram primitive — independent of BoardItem (text). x/y/width/
// height are absolute canvas coordinates; `points`, if present, are
// already resolved to absolute [x,y,x,y,...] pairs (the command's own
// local 0-1 coordinates get mapped onto width/height once, at creation
// time, not on every render).
type ShapeItem = {
  id: string; kind: ShapeKind; x: number; y: number; width: number; height: number;
  points?: number[]; color: string; fill?: string; strokeWidth: number; label?: string;
  reveal: number; page: number; erased?: boolean;
};

const BG = "#14251d";
const CHALK = "#f4f1e8";
const ACCENT = "#f4b942";
const LASER = "#ff4d4d";
const PAD = 18;
// Protected writing area: keep the first and last handwritten lines away
// from the rounded frame and from the viewport's scroll edges.
const VERTICAL_SAFE_MARGIN = 44;
const GAP = 10;
// Board content is no longer clipped/paginated to the visible viewport
// height — see the "write" command handling below — so text layout
// gets a generous ceiling instead of the actual (fixed) viewport
// height. Nothing realistic in a single paragraph's worth of solve
// steps comes close to this; it just means "don't artificially cap
// how tall a piece of writing can be."
const GROWABLE_LAYOUT_CEILING = 20000;

let measureCanvas: HTMLCanvasElement | undefined;
const browserMetrics: TextMetricsProvider = {
  measure(text, fontSize, fontFamily) {
    if (typeof document === "undefined") return text.length * fontSize * 0.55;
    measureCanvas ||= document.createElement("canvas");
    const context = measureCanvas.getContext("2d");
    if (!context) return text.length * fontSize * 0.55;
    context.font = `${fontSize}px ${fontFamily}`;
    return context.measureText(text).width;
  },
};

function itemBounds(item: BoardItem) {
  return { x: item.x, y: item.y, width: item.width, height: item.height };
}

// Maps a shape command's LOCAL 0-1 points (inside its own width x height
// box) onto absolute canvas coordinates, once, at creation time.
function absolutePoints(localPoints: number[] | undefined, x: number, y: number, width: number, height: number): number[] | undefined {
  if (!localPoints) return undefined;
  const abs: number[] = [];
  for (let i = 0; i < localPoints.length; i += 2) {
    abs.push(x + (localPoints[i] ?? 0) * width, y + (localPoints[i + 1] ?? 0) * height);
  }
  return abs;
}

// Truncates an absolute point path to `progress` of its length, so a
// shape draws itself stroke-by-stroke like handwriting rather than
// popping in fully formed. Interpolates the final partial segment for a
// smooth line rather than a stepped one.
function partialPoints(points: number[], progress: number): number[] {
  const segments = points.length / 2 - 1;
  if (segments <= 0 || progress >= 1) return points;
  if (progress <= 0) return points.slice(0, 2);
  const exact = segments * progress;
  const wholeSegments = Math.floor(exact);
  const remainder = exact - wholeSegments;
  const out = points.slice(0, (wholeSegments + 1) * 2);
  const nx = points[(wholeSegments + 1) * 2], ny = points[(wholeSegments + 1) * 2 + 1];
  const px = points[wholeSegments * 2], py = points[wholeSegments * 2 + 1];
  if (nx !== undefined && ny !== undefined) out.push(px + (nx - px) * remainder, py + (ny - py) * remainder);
  return out;
}

function graphemeArray(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), part => part.segment);
  }
  return Array.from(text);
}

export default function WhiteboardCommandEngine({ plan, fallbackLines = [], width = 560, height = 330, playing = true, writingSpeed = 1, syncToken = 0, onComplete, onNarrateLine }: Props) {
  const fallbackKey = JSON.stringify(fallbackLines);
  const normalized = useMemo(() => normalizeWhiteboardPlan(plan, fallbackLines), [plan, fallbackKey]);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [shapes, setShapes] = useState<ShapeItem[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [laserTarget, setLaserTarget] = useState<string | null>(null);
  const [running, setRunning] = useState(playing && normalized.autoplay !== false);
  const [commandIndex, setCommandIndex] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const cancelled = useRef(false);
  const completed = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const onNarrateLineRef = useRef(onNarrateLine);
  const itemsRef = useRef<BoardItem[]>([]);
  const shapesRef = useRef<ShapeItem[]>([]);
  const marksRef = useRef<Mark[]>([]);
  const pageRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { onNarrateLineRef.current = onNarrateLine; }, [onNarrateLine]);

  const updateItems = useCallback((updater: (prev: BoardItem[]) => BoardItem[]) => {
    setItems(prev => {
      const next = updater(prev);
      itemsRef.current = next;
      return next;
    });
  }, []);
  const updateMarks = useCallback((updater: (prev: Mark[]) => Mark[]) => {
    setMarks(prev => {
      const next = updater(prev);
      marksRef.current = next;
      return next;
    });
  }, []);
  const updateShapes = useCallback((updater: (prev: ShapeItem[]) => ShapeItem[]) => {
    setShapes(prev => {
      const next = updater(prev);
      shapesRef.current = next;
      return next;
    });
  }, []);

  const moveShapeVertex = useCallback((shapeId: string, vertexIndex: number, x: number, y: number) => {
    updateShapes(prev => prev.map(shape => {
      if (shape.id !== shapeId || !shape.points?.length) return shape;
      const points = [...shape.points];
      points[vertexIndex * 2] = Math.max(0, Math.min(width, x));
      points[vertexIndex * 2 + 1] = Math.max(0, Math.min(GROWABLE_LAYOUT_CEILING, y));
      const xs = points.filter((_, i) => i % 2 === 0);
      const ys = points.filter((_, i) => i % 2 === 1);
      return {
        ...shape, points,
        x: Math.min(...xs), y: Math.min(...ys),
        width: Math.max(1, Math.max(...xs) - Math.min(...xs)),
        height: Math.max(1, Math.max(...ys) - Math.min(...ys)),
      };
    }));
  }, [updateShapes, width]);

  const setPage = useCallback((page: number) => {
    pageRef.current = page;
    setCurrentPage(page);
  }, []);

  const reset = useCallback(() => {
    cancelled.current = true;
    completed.current = false;
    itemsRef.current = [];
    shapesRef.current = [];
    marksRef.current = [];
    pageRef.current = 0;
    setItems([]); setShapes([]); setMarks([]); setLaserTarget(null); setCommandIndex(0); setCurrentPage(0);
    // An explicit classroom `playing=true` must always start the board.
    // The generated plan's autoplay flag is only advisory; previously an
    // AI-produced autoplay:false silently overruled the Play button.
    requestAnimationFrame(() => { cancelled.current = false; setRunning(playing); });
  }, [normalized, playing]);

  useEffect(() => reset(), [normalized, syncToken, reset]);
  useEffect(() => setRunning(playing), [playing]);

  useEffect(() => {
    if (commandIndex >= normalized.commands.length && normalized.commands.length) {
      if (!completed.current) { completed.current = true; onCompleteRef.current?.(); }
      return;
    }
    if (!running) return;

    cancelled.current = false;
    const command = normalized.commands[commandIndex];
    const safeWritingSpeed = Math.max(.35, Math.min(1.5, writingSpeed));
    const duration = Math.max(80, Number(command.durationMs ?? (command.action === "write" ? command.text.length * 55 : command.action === "shape" ? 1000 : 650)) / safeWritingSpeed);
    const start = performance.now();
    const id = command.id || `${command.action}-${commandIndex}`;

    let narrationDone = !(command.action === "write" && command.narration && onNarrateLineRef.current);
    let speechControlsReveal = false;
    let animationDone = false;
    let disposed = false;
    let advanced = false;
    const advanceWhenSynchronized = () => {
      if (disposed || advanced || !animationDone || !narrationDone) return;
      advanced = true;
      if (command.action === "laser") setLaserTarget(null);
      setCommandIndex(index => index + 1);
    };
    if (!narrationDone && command.action === "write" && command.narration) {
      const reportRevealProgress = (value: number) => {
        if (disposed) return;
        speechControlsReveal = true;
        const progress = Math.max(0, Math.min(1, Number(value) || 0));
        updateItems(prev => prev.map(item => item.id === id ? { ...item, reveal: Math.max(item.reveal, progress) } : item));
      };
      Promise.resolve(onNarrateLineRef.current?.(command.narration, reportRevealProgress, command.text))
        .catch(() => {})
        .finally(() => {
          narrationDone = true;
          if (speechControlsReveal) {
            // A real browser speech boundary took ownership of reveal
            // pacing. Once that audio ends, the line is complete; do not
            // also wait for the unrelated durationMs/text-length clock.
            animationDone = true;
            updateItems(prev => prev.map(item => item.id === id ? { ...item, reveal: 1 } : item));
          }
          advanceWhenSynchronized();
        });
    }

    if (command.action === "write") {
      const explicitX = command.x === undefined ? undefined : Math.max(PAD, Math.min(width - PAD - 1, Number(command.x)));
      const page = pageRef.current;
      const visible = itemsRef.current.filter(item => !item.erased && item.page === page);
      let y = command.y === undefined
        ? (visible.length ? Math.max(...visible.map(item => item.y + item.height)) + GAP : VERTICAL_SAFE_MARGIN)
        : Math.max(VERTICAL_SAFE_MARGIN, Number(command.y));
      const x = explicitX ?? PAD;
      const availableWidth = Math.max(40, width - x - PAD);
      // Was capped to (height - y - PAD) — the fixed viewport height —
      // which is what forced a silent, hidden "new page" (see the
      // block this replaced) the moment a paragraph's solve steps
      // added up to more than one screenful. Now the board just keeps
      // growing downward and the scrollable wrapper below follows it,
      // like writing further down a real chalkboard instead of wiping
      // it clean and starting over out of student's the sight.
      const displayText = stripFormulaMarkers(command.text);
      const layout = layoutWhiteboardText(displayText, availableWidth, Number(command.fontSize || 22), browserMetrics, GROWABLE_LAYOUT_CEILING);
      const itemHeight = layout.height;
      updateItems(prev => {
        const nextItem = {
          id, text: displayText, displayLines: layout.lines, x, y,
          width: layout.width, height: itemHeight, color: command.color || CHALK,
          fontSize: layout.fontSize, lineHeight: layout.lineHeight, reveal: 0, page,
        };
        const existingIndex = prev.findIndex(item => item.id === id && item.page === page);
        if (existingIndex < 0) return [...prev, nextItem];
        const next = prev.slice();
        next[existingIndex] = nextItem;
        return next;
      });
    } else if (command.action === "shape") {
      const page = pageRef.current;
      const visibleItems = itemsRef.current.filter(item => !item.erased && item.page === page);
      const visibleShapes = shapesRef.current.filter(shape => !shape.erased && shape.page === page);
      const contentBottom = Math.max(
        VERTICAL_SAFE_MARGIN,
        ...visibleItems.map(item => item.y + item.height),
        ...visibleShapes.map(shape => shape.y + shape.height + (shape.label ? 26 : 0)),
      );
      const width = Math.max(1, Number(command.width ?? 160));
      const height = Math.max(1, Number(command.kind === "circle" ? (command.width ?? 160) : (command.height ?? 160)));
      const x = command.x === undefined ? PAD : Math.max(PAD, Math.min(width - PAD - 1, Number(command.x)));
      const y = command.y === undefined ? contentBottom + GAP : Math.max(VERTICAL_SAFE_MARGIN, Number(command.y));
      updateShapes(prev => {
        const nextShape: ShapeItem = {
          id, kind: command.kind, x, y, width, height,
          points: absolutePoints(command.points, x, y, width, height),
          color: command.color || CHALK, fill: command.fill, strokeWidth: Math.max(1, Number(command.strokeWidth ?? 3)),
          label: command.label, reveal: 0, page,
        };
        const existingIndex = prev.findIndex(shape => shape.id === id && shape.page === page);
        if (existingIndex < 0) return [...prev, nextShape];
        const next = prev.slice();
        next[existingIndex] = nextShape;
        return next;
      });
    } else if (command.action === "underline" || command.action === "circle") {
      const target = itemsRef.current.find(item => item.id === command.target && !item.erased);
      if (target) {
        if (target.page !== pageRef.current) setPage(target.page);
        updateMarks(prev => [...prev, { id, kind: command.action as "underline" | "circle", target: command.target, color: command.color || ACCENT, progress: 0, page: target.page }]);
      }
    } else if (command.action === "arrow") {
      const from = itemsRef.current.find(item => item.id === command.from && !item.erased);
      const to = itemsRef.current.find(item => item.id === command.to && !item.erased);
      if (from && to && from.page === to.page) {
        if (from.page !== pageRef.current) setPage(from.page);
        updateMarks(prev => [...prev, { id, kind: "arrow", from: command.from, to: command.to, color: command.color || ACCENT, progress: 0, page: from.page }]);
      }
    } else if (command.action === "laser") {
      const target = itemsRef.current.find(item => item.id === command.target && !item.erased);
      if (target) { if (target.page !== pageRef.current) setPage(target.page); setLaserTarget(command.target); }
    } else if (command.action === "erase") {
      updateItems(prev => prev.map(item => item.id === command.target ? { ...item, erased: true } : item));
      updateShapes(prev => prev.map(shape => shape.id === command.target ? { ...shape, erased: true } : shape));
      updateMarks(prev => prev.filter(mark => mark.target !== command.target && mark.from !== command.target && mark.to !== command.target));
      if (laserTarget === command.target) setLaserTarget(null);
    } else if (command.action === "clear") {
      // Keep history for replay/debugging but move to a new empty page.
      setLaserTarget(null);
      setPage(pageRef.current + 1);
    }

    let raf = 0;
    const tick = (now: number) => {
      if (cancelled.current) return;
      const progress = Math.min(1, (now - start) / duration);
      if (command.action === "write" && !speechControlsReveal) updateItems(prev => prev.map(item => item.id === id ? { ...item, reveal: progress } : item));
      if (command.action === "shape") updateShapes(prev => prev.map(shape => shape.id === id ? { ...shape, reveal: progress } : shape));
      if (command.action === "underline" || command.action === "circle" || command.action === "arrow") {
        updateMarks(prev => prev.map(mark => mark.id === id ? { ...mark, progress } : mark));
      }
      if (progress < 1) raf = requestAnimationFrame(tick);
      else {
        animationDone = true;
        advanceWhenSynchronized();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => { disposed = true; cancelAnimationFrame(raf); };
  }, [running, commandIndex, normalized, writingSpeed, width, height, laserTarget, setPage, updateItems, updateShapes, updateMarks]);

  const itemMap = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const laserItem = laserTarget ? itemMap.get(laserTarget) : undefined;
  const pageItems = items.filter(item => !item.erased && item.page === currentPage);
  const pageShapes = shapes.filter(shape => !shape.erased && shape.page === currentPage);
  const pageMarks = marks.filter(mark => mark.page === currentPage);
  // The viewport (the wrapping div below) stays at the fixed `height`
  // prop — that's what makes it scrollable rather than ever-expanding
  // in the page layout — but the Konva Stage inside it grows to fit
  // however much has actually been written, so nothing gets clipped.
  const stageHeight = Math.max(
    height,
    ...pageItems.map(item => item.y + item.height + VERTICAL_SAFE_MARGIN),
    ...pageShapes.map(shape => shape.y + shape.height + (shape.label ? 26 : 0) + VERTICAL_SAFE_MARGIN),
    VERTICAL_SAFE_MARGIN * 2,
  );

  // Follows the newest line down the board as it's written, the same
  // way a teacher's hand (and a student's eyes) would track down a
  // real chalkboard once it fills past one screenful — keyed on
  // commandIndex (once per completed step) rather than every reveal-
  // animation frame, so it doesn't fight a smooth-scroll with itself
  // dozens of times a second while a single line is still typing out.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const visibleItems = itemsRef.current.filter(item => !item.erased && item.page === pageRef.current);
    const visibleShapes = shapesRef.current.filter(shape => !shape.erased && shape.page === pageRef.current);
    // "Newest" is whichever piece of content (text or shape) currently
    // extends furthest down the page — order-independent, so a shape
    // drawn after some text (or vice versa) is followed correctly.
    const newestItem = visibleItems.at(-1);
    const newestShape = visibleShapes.at(-1);
    const candidates = [
      newestItem && { y: newestItem.y, bottom: newestItem.y + newestItem.height },
      newestShape && { y: newestShape.y, bottom: newestShape.y + newestShape.height + (newestShape.label ? 26 : 0) },
    ].filter(Boolean) as { y: number; bottom: number }[];
    if (!candidates.length) {
      el.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const newest = candidates.reduce((a, b) => (b.bottom > a.bottom ? b : a));
    const minimumTop = Math.max(0, newest.bottom + VERTICAL_SAFE_MARGIN - el.clientHeight);
    // Snap the viewport to a line boundary. This avoids leaving half of a
    // preceding handwritten line hidden under the top edge while following
    // the newest step.
    const firstWhole = [...visibleItems, ...visibleShapes].find(entry => entry.y >= minimumTop);
    const safeTop = Math.max(0, (firstWhole?.y ?? newest.y) - VERTICAL_SAFE_MARGIN);
    el.scrollTo({ top: safeTop, behavior: "smooth" });
  }, [commandIndex, currentPage]);

  // Keep the teacher's currently appearing handwriting/drawing in view.
  // Waiting until commandIndex changed meant a long final line (or a
  // large shape) could be written below the viewport and remain
  // invisible until it finished. Students can still use the persistent
  // scrollbar to review earlier work.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const visibleItems = items.filter(item => !item.erased && item.page === currentPage);
    const visibleShapes = shapes.filter(shape => !shape.erased && shape.page === currentPage);
    const newestItem = visibleItems.at(-1);
    const newestShape = visibleShapes.at(-1);
    const bottoms = [
      newestItem && newestItem.reveal > 0 ? newestItem.y + newestItem.height * newestItem.reveal : undefined,
      newestShape && newestShape.reveal > 0 ? newestShape.y + newestShape.height * Math.max(newestShape.reveal, 0.4) : undefined,
    ].filter((n): n is number => n !== undefined);
    if (!bottoms.length) return;
    const writtenBottom = Math.max(...bottoms) + VERTICAL_SAFE_MARGIN;
    const viewportBottom = el.scrollTop + el.clientHeight;
    if (writtenBottom > viewportBottom - 24) {
      el.scrollTo({ top: Math.max(0, writtenBottom - el.clientHeight), behavior: "smooth" });
    }
  }, [items, shapes, currentPage]);

  return <div className="w-full" data-testid="whiteboard-engine" data-page={currentPage} data-command-index={commandIndex}>
    <div
      ref={scrollContainerRef}
      style={{ height, overflowY: "scroll", scrollbarGutter: "stable", scrollPaddingTop: VERTICAL_SAFE_MARGIN, scrollPaddingBottom: VERTICAL_SAFE_MARGIN }}
      className="rounded-[14px] [scrollbar-color:#f4b942_#20382c] [scrollbar-width:thin]"
    >
      <Stage width={width} height={stageHeight}>
        <Layer clipX={0} clipY={0} clipWidth={width} clipHeight={stageHeight}>
          <Rect x={0} y={0} width={width} height={stageHeight} fill={BG} cornerRadius={14}/>
          {pageItems.map(item => {
          const full = item.displayLines.join("\n");
          const chars = graphemeArray(full);
          const visibleText = chars.slice(0, Math.ceil(chars.length * item.reveal)).join("");
          return <Text key={item.id} x={item.x} y={item.y} width={width - item.x - PAD} height={item.height}
            text={visibleText} fontFamily="Kalam, cursive" fontSize={item.fontSize} fill={item.color}
            lineHeight={item.lineHeight / item.fontSize} wrap="none" data-testid={`board-item-${item.id}`}/>;
        })}
        {pageShapes.map(shape => {
          const fullyDrawn = shape.reveal >= 1;
          if (shape.kind === "rect") {
            return <Rect key={shape.id} x={shape.x} y={shape.y} width={shape.width} height={shape.height}
              stroke={shape.color} strokeWidth={shape.strokeWidth} fill={fullyDrawn ? shape.fill : undefined}
              opacity={Math.max(0.15, shape.reveal)} cornerRadius={2} data-testid={`board-shape-${shape.id}`}/>;
          }
          if (shape.kind === "circle") {
            return <Circle key={shape.id} x={shape.x + shape.width / 2} y={shape.y + shape.height / 2} radius={shape.width / 2}
              stroke={shape.color} strokeWidth={shape.strokeWidth} fill={fullyDrawn ? shape.fill : undefined}
              opacity={Math.max(0.15, shape.reveal)} data-testid={`board-shape-${shape.id}`}/>;
          }
          // line / triangle / polygon share a Konva Line — the only
          // difference is whether it closes back to its first point.
          const points = partialPoints(shape.points || [], shape.reveal);
          return <Line key={shape.id} points={points} stroke={shape.color} strokeWidth={shape.strokeWidth}
            closed={shape.kind !== "line"} fill={fullyDrawn && shape.kind !== "line" ? shape.fill : undefined}
            lineCap="round" lineJoin="round" data-testid={`board-shape-${shape.id}`}/>;
        })}
        {!running && pageShapes.flatMap(shape => {
          if (shape.reveal < 1 || !shape.points?.length) return [];
          return Array.from({ length: shape.points.length / 2 }, (_, vertexIndex) => (
            <Circle key={`${shape.id}-handle-${vertexIndex}`}
              x={shape.points![vertexIndex * 2]} y={shape.points![vertexIndex * 2 + 1]}
              radius={6} fill={ACCENT} stroke={BG} strokeWidth={2} draggable
              onDragMove={event => moveShapeVertex(shape.id, vertexIndex, event.target.x(), event.target.y())}
            />
          ));
        })}
        {pageShapes.map(shape => shape.label && shape.reveal > 0.4 ? (
          <Text key={`${shape.id}-label`} x={shape.x} y={shape.y + shape.height + 6} width={shape.width}
            text={shape.label} fontFamily="Kalam, cursive" fontSize={16} fill={shape.color}
            opacity={Math.min(1, (shape.reveal - 0.4) / 0.6)} align="center"/>
        ) : null)}
        {pageMarks.map(mark => {
          if (mark.kind === "arrow") {
            const a = mark.from ? itemMap.get(mark.from) : undefined, b = mark.to ? itemMap.get(mark.to) : undefined;
            if (!a || !b || a.erased || b.erased || a.page !== currentPage || b.page !== currentPage) return null;
            const ab = itemBounds(a), bb = itemBounds(b);
            const x1 = ab.x + ab.width, y1 = ab.y + ab.height / 2, x2 = bb.x + bb.width, y2 = bb.y + bb.height / 2;
            return <Arrow key={mark.id} points={[x1, y1, x1 + (x2 - x1) * mark.progress, y1 + (y2 - y1) * mark.progress]} stroke={mark.color} fill={mark.color} pointerLength={8} pointerWidth={8} strokeWidth={3}/>;
          }
          const target = mark.target ? itemMap.get(mark.target) : undefined;
          if (!target || target.erased || target.page !== currentPage) return null;
          const bounds = itemBounds(target);
          if (mark.kind === "underline") return <Line key={mark.id} points={[bounds.x, bounds.y + bounds.height, bounds.x + bounds.width * mark.progress, bounds.y + bounds.height]} stroke={mark.color} strokeWidth={3} lineCap="round" tension={0.25}/>;
          return <Ellipse key={mark.id} x={bounds.x + bounds.width / 2} y={bounds.y + bounds.height / 2} radiusX={(bounds.width / 2 + 8) * mark.progress} radiusY={(bounds.height / 2 + 6) * mark.progress} stroke={mark.color} strokeWidth={3} dash={[8, 4]}/>;
        })}
        {laserItem && !laserItem.erased && laserItem.page === currentPage && (() => { const bounds = itemBounds(laserItem); return <><Circle x={bounds.x + bounds.width + 7} y={bounds.y + bounds.height / 2} radius={6} fill={LASER} shadowColor={LASER} shadowBlur={18}/><Line points={[bounds.x + bounds.width + 7, bounds.y + bounds.height / 2, bounds.x + bounds.width + 45, bounds.y + bounds.height / 2 - 20]} stroke={LASER} strokeWidth={2} opacity={0.75}/></>; })()}
      </Layer>
    </Stage>
    </div>
    <div className="mt-2 flex items-center justify-between rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-chalkdim">
      <span>Board step {Math.min(commandIndex + 1, normalized.commands.length)}/{normalized.commands.length}{currentPage > 0 ? ` · page ${currentPage + 1}` : ""}</span>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setRunning(value => !value)} className="rounded p-1 hover:bg-white/10" aria-label={running ? "Pause whiteboard" : "Play whiteboard"}>{running ? <Pause size={16}/> : <Play size={16}/>}</button>
        <button type="button" onClick={reset} className="rounded p-1 hover:bg-white/10" aria-label="Replay whiteboard"><RotateCcw size={16}/></button>
      </div>
    </div>
  </div>;
}
