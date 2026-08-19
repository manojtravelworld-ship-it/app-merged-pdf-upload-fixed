"use client";

/**
 * TeachingHistoryPanel
 * =====================
 * Renders the last five taught paragraphs (oldest → newest) so a student
 * can scroll UP, above the live teaching area, to review what was just
 * covered — English reading, whiteboard explanation, Malayalam
 * explanation — without interrupting the live class. Feed it the
 * `history` array from `useClassroomEngine()` directly; it re-renders
 * automatically as new paragraphs complete.
 */

import { useEffect, useRef } from "react";
import type { HistoryEntry } from "@/lib/playback/classroom-engine";

export function TeachingHistoryPanel({ history }: { history: HistoryEntry[] }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastCountRef = useRef(0);

  // Auto-scroll to reveal a newly-completed paragraph, but only if the
  // student was already at (or near) the bottom — if they've scrolled up
  // to review an earlier paragraph, don't yank them back down.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const grew = history.length > lastCountRef.current;
    lastCountRef.current = history.length;
    if (!grew) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [history.length]);

  if (!history.length) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <span className="text-[11px] font-bold uppercase tracking-wide text-chalkdim">
          Recently taught · scroll up to review
        </span>
      </div>
      <div ref={listRef} className="max-h-64 overflow-y-auto rounded-xl border border-board3 bg-board2/60 px-3 py-2">
        <div className="flex flex-col gap-3">
          {history.map((entry) => (
            <article key={entry.id} className="rounded-lg border border-board3/70 bg-board/40 p-3">
              <header className="mb-1.5 text-[11px] font-bold text-marigold">{entry.tag}</header>
              <dl className="flex flex-col gap-1.5 text-xs leading-snug text-chalkdim">
                <div>
                  <dt className="font-semibold text-chalk">English (read)</dt>
                  <dd>{entry.source}</dd>
                </div>
                {entry.solve ? (
                  <div>
                    <dt className="font-semibold text-chalk">Whiteboard explanation</dt>
                    <dd>{entry.solve}</dd>
                  </div>
                ) : null}
                {entry.explanation ? (
                  <div>
                    <dt className="font-semibold text-chalk">Malayalam explanation</dt>
                    <dd>{entry.explanation}</dd>
                  </div>
                ) : null}
              </dl>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
