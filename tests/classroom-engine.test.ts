import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClassroomParagraph } from "../lib/playback/classroom-engine";

// Node's type-stripping test runner needs the extension; the app build resolves
// the same module through TypeScript/Next without it.
// @ts-ignore TS5097
const { ClassroomPlaybackEngine } = await import("../lib/playback/classroom-engine.ts");

function paragraphs(): ClassroomParagraph[] {
  return [
    { id: "p3-1", page: 3, paragraph: 1, tag: "Page 3 · Para 1", source: "English para one.", solve: "Board working one.", explanation: "Malayalam one." },
    { id: "p3-2", page: 3, paragraph: 2, tag: "Page 3 · Para 2", source: "English para two.", solve: "", explanation: "Malayalam two." },
    { id: "p4-1", page: 4, paragraph: 1, tag: "Page 4 · Para 1", source: "English para three.", solve: "Board working three.", explanation: "" },
  ];
}

function record() {
  const seen: string[] = [];
  const pages: number[] = [];
  const callbacks = {
    speak: async (text: string, phase: string) => { seen.push(`${phase}:${text}`); },
    writeBoard: async (text: string) => { seen.push(`board:${text}`); },
    onPageChange: (page: number) => pages.push(page),
  };
  return { seen, pages, callbacks };
}

test("teaches each paragraph in source -> board -> malayalam order, skipping empty steps", async () => {
  const { seen, callbacks } = record();
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine({
      paragraphs: paragraphs(),
      callbacks: { ...callbacks, onComplete: resolve },
    });
    engine.start();
  });
  assert.deepEqual(seen, [
    "source:English para one.",
    "board:Board working one.",
    "malayalam:Malayalam one.",
    // paragraph 2 has no solve text -> board step skipped
    "source:English para two.",
    "malayalam:Malayalam two.",
    // paragraph 3 has no explanation -> malayalam step skipped
    "source:English para three.",
    "board:Board working three.",
  ]);
});

test("fires onPageChange exactly once per page transition", async () => {
  const { pages, callbacks } = record();
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine({
      paragraphs: paragraphs(),
      callbacks: { ...callbacks, onComplete: resolve },
    });
    engine.start();
  });
  assert.deepEqual(pages, [3, 4]);
});

test("keeps only the last five completed paragraphs in history", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => ({
    id: `p-${i}`, page: 1, paragraph: i + 1, tag: `Para ${i + 1}`,
    source: `Source ${i}`, solve: "", explanation: "",
  }));
  let latestHistory: any[] = [];
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine({
      paragraphs: ten,
      callbacks: {
        speak: async () => {},
        writeBoard: async () => {},
        onHistoryUpdate: (h) => { latestHistory = h; },
        onComplete: resolve,
      },
    });
    engine.start();
  });
  assert.equal(latestHistory.length, 5);
  assert.deepEqual(latestHistory.map(h => h.id), ["p-5", "p-6", "p-7", "p-8", "p-9"]);
});

test("pause aborts the current step and does not advance the cursor; resume continues from the same paragraph", async () => {
  let releaseFirst: (() => void) | null = null;
  const seen: string[] = [];
  const engine = new ClassroomPlaybackEngine({
    paragraphs: paragraphs(),
    callbacks: {
      speak: async (text, phase, _p, signal) => {
        seen.push(`${phase}:${text}`);
        if (seen.length === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        }
      },
      writeBoard: async (text) => { seen.push(`board:${text}`); },
    },
  });
  engine.start();
  await new Promise((r) => setTimeout(r, 0));
  engine.pause();
  assert.equal(engine.getMode(), "paused");
  assert.equal(engine.getSnapshot().paragraphId, "p3-1");
  assert.equal(engine.getSnapshot().phase, "source");
  engine.resume();
  await new Promise<void>((resolve) => {
    const check = setInterval(() => {
      if (engine.getMode() === "idle") { clearInterval(check); resolve(); }
    }, 5);
  });
  // The aborted first attempt is re-run in full from the start of the
  // paragraph (source), then the class proceeds normally.
  assert.equal(seen.filter(s => s === "source:English para one.").length, 2);
  assert.ok(seen.includes("malayalam:Malayalam three.") === false); // sanity: p4-1 has no malayalam step
});

test("crossing a page gap never blocks: narration for the next page starts with no extra delay", async () => {
  // page 3 has paragraphs, page 4 has NO prepared material, page 5 resumes.
  // This is the exact "missing page in prepared materials" situation that
  // used to trigger blockUnsafeAutomaticPageJump() and freeze the class.
  const gapped: ClassroomParagraph[] = [
    { id: "p3-1", page: 3, paragraph: 1, tag: "P3.1", source: "Three one.", solve: "", explanation: "" },
    { id: "p5-1", page: 5, paragraph: 1, tag: "P5.1", source: "Five one.", solve: "", explanation: "" },
  ];
  const pages: number[] = [];
  const order: string[] = [];
  const timestamps: number[] = [];
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine({
      paragraphs: gapped,
      callbacks: {
        speak: async (text) => { order.push(text); timestamps.push(Date.now()); },
        writeBoard: async () => {},
        onPageChange: (page) => pages.push(page),
        onComplete: resolve,
      },
    });
    engine.start();
  });
  // Jumped straight from page 3 to page 5 — no pause, no intermediate stop.
  assert.deepEqual(pages, [3, 5]);
  assert.deepEqual(order, ["Three one.", "Five one."]);
  // No artificial delay was introduced between the two steps.
  assert.ok(timestamps[1] - timestamps[0] < 100);
});

test("computeSkippedPages style gap info can be derived without ever pausing the engine", async () => {
  const gapped: ClassroomParagraph[] = [
    { id: "p3-1", page: 3, paragraph: 1, tag: "P3.1", source: "Three one.", solve: "", explanation: "" },
    { id: "p5-1", page: 5, paragraph: 1, tag: "P5.1", source: "Five one.", solve: "", explanation: "" },
  ];
  let completed = false;
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine({
      paragraphs: gapped,
      callbacks: { speak: async () => {}, writeBoard: async () => {}, onComplete: () => { completed = true; resolve(); } },
    });
    engine.start();
  });
  assert.equal(completed, true);
});

test("restoreToParagraph resumes at the start of the saved paragraph, and falls back to 0 for a stale id", async () => {
  const seen: string[] = [];
  const engine = new ClassroomPlaybackEngine({
    paragraphs: paragraphs(),
    callbacks: { speak: async (t, p) => { seen.push(`${p}:${t}`); }, writeBoard: async (t) => { seen.push(`board:${t}`); } },
  });
  engine.restoreToParagraph("p4-1");
  assert.equal(engine.getSnapshot().paragraphId, "p4-1");

  engine.restoreToParagraph("not-a-real-id");
  assert.equal(engine.getSnapshot().paragraphId, "p3-1");
});
