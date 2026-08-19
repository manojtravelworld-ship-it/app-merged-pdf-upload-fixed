"use client";

export type DoubtWhiteboardDetail = {
  kind: "start" | "answer" | "end";
  question?: string;
  answer?: string;
  visual?: unknown;
};

const EVENT_NAME = "ai-guru-doubt-whiteboard";

export function publishDoubtWhiteboard(detail: DoubtWhiteboardDetail) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail }));
}

export function subscribeDoubtWhiteboard(listener: (detail: DoubtWhiteboardDetail) => void) {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => listener((event as CustomEvent<DoubtWhiteboardDetail>).detail);
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}

export function doubtAnswerPlan(answer: string) {
  const answerLines = String(answer || "")
    .split(/(?:\r?\n+|(?<=[.!?।])\s+)/)
    .map(line => line.replace(/\s+/g, " ").trim())
    .filter(line => line.length > 1)
    .slice(0, 12);
  const lines = ["Gemini Doubt Clearing", ...answerLines];
  return {
    version: 1,
    autoplay: true,
    commands: lines.flatMap((text, index) => {
      const id = `doubt-${index + 1}`;
      return [
        { id, action: "write", text, durationMs: Math.max(900, Math.min(5000, text.length * 45)) },
        { id: `doubt-mark-${index + 1}`, action: /[=+\-×÷]/.test(text) ? "underline" : "laser", target: id, durationMs: 550, color: "#f4b942" },
      ];
    }),
  };
}
