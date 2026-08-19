import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClassroomPlaybackAction } from "../lib/classroom-playback-engine";

// Node's type-stripping test runner needs the extension; the app build resolves
// the same module through TypeScript/Next without it.
// @ts-ignore TS5097
const { ClassroomPlaybackEngine } = await import("../lib/classroom-playback-engine.ts");

type Payload = { label: string };

function actions(): ClassroomPlaybackAction<Payload>[] {
  return [
    { id: "p1-source", sceneIndex: 0, unitIndex: 0, page: 1, paragraph: 1, phase: "source", payload: { label: "English PDF" } },
    { id: "p1-board", sceneIndex: 0, unitIndex: 0, page: 1, paragraph: 1, phase: "english-board", payload: { label: "English board" } },
    { id: "p1-transition", sceneIndex: 0, unitIndex: 0, page: 1, paragraph: 1, phase: "language-transition", payload: { label: "Transition" } },
    { id: "p1-ml", sceneIndex: 0, unitIndex: 0, page: 1, paragraph: 1, phase: "malayalam-board", payload: { label: "Malayalam board" } },
  ];
}

test("runs the bilingual lesson actions strictly in order", async () => {
  const seen: string[] = [];
  const states: string[] = [];
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine<Payload>({
      actions: actions(),
      execute: async (action) => { seen.push(action.payload.label); },
      onStateChange: state => states.push(state),
      onComplete: resolve,
    });
    engine.start();
  });
  assert.deepEqual(seen, ["English PDF", "English board", "Transition", "Malayalam board"]);
  assert.deepEqual(states, ["playing", "complete"]);
});

test("pause aborts the current provider and does not advance the cursor", async () => {
  let started = false;
  let aborted = false;
  const engine = new ClassroomPlaybackEngine<Payload>({
    actions: actions(),
    execute: async (_action, signal) => {
      started = true;
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true });
      });
    },
  });
  engine.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  engine.pause();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(started, true);
  assert.equal(aborted, true);
  assert.equal(engine.getCursor().actionIndex, 0);
});

test("resume restarts the interrupted action and then advances in order", async () => {
  const seen: string[] = [];
  let firstAttempt = true;
  await new Promise<void>(async (resolve) => {
    const engine = new ClassroomPlaybackEngine<Payload>({
      actions: actions().slice(0, 2),
      execute: async (action, signal) => {
        seen.push(action.id);
        if (action.id === "p1-source" && firstAttempt) {
          firstAttempt = false;
          await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
        }
      },
      onComplete: resolve,
    });
    engine.start();
    await new Promise((done) => setTimeout(done, 0));
    engine.pause();
    engine.resume();
  });
  assert.deepEqual(seen, ["p1-source", "p1-source", "p1-board"]);
});

test("a provider failure is reported and progression continues", async () => {
  const seen: string[] = [];
  const errors: string[] = [];
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine<Payload>({
      actions: actions().slice(0, 2),
      execute: async (action) => {
        seen.push(action.id);
        if (action.id === "p1-source") throw new Error("TTS unavailable");
      },
      onError: (error) => errors.push(error instanceof Error ? error.message : String(error)),
      onComplete: resolve,
    });
    engine.start();
  });
  assert.deepEqual(seen, ["p1-source", "p1-board"]);
  assert.deepEqual(errors, ["TTS unavailable"]);
});

test("a provider that never completes times out and the next paragraph runs", async () => {
  const seen: string[] = [];
  const errors: string[] = [];
  await new Promise<void>((resolve) => {
    const engine = new ClassroomPlaybackEngine<Payload>({
      actions: actions().slice(0, 2),
      actionTimeoutMs: 15,
      execute: async (action, signal) => {
        seen.push(action.id);
        if (action.id === "p1-source") {
          await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
        }
      },
      onError: (error) => errors.push(error instanceof Error ? error.message : String(error)),
      onComplete: resolve,
    });
    engine.start();
  });
  assert.deepEqual(seen, ["p1-source", "p1-board"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /timed out/);
});

test("persists permanent block states and restores at the first unfinished block", async () => {
  const statuses: Record<string, "pending" | "active" | "ready" | "error"> = {};
  const firstRun: string[] = [];
  const first = new ClassroomPlaybackEngine<Payload>({
    actions: actions(),
    execute: async (action, signal) => {
      firstRun.push(action.id);
      if (action.id === "p1-board") {
        await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
      }
    },
    onBlockStatus: (action, status) => { statuses[action.id] = status; },
  });
  first.start();
  await new Promise((done) => setTimeout(done, 0));
  first.pause();
  assert.equal(statuses["p1-source"], "ready");
  assert.equal(statuses["p1-board"], "active");

  const restored: string[] = [];
  await new Promise<void>((resolve) => {
    const second = new ClassroomPlaybackEngine<Payload>({
      actions: actions(),
      initialBlockStatuses: statuses,
      execute: async (action) => { restored.push(action.id); },
      onBlockStatus: (action, status) => { statuses[action.id] = status; },
      onComplete: resolve,
    });
    second.start();
  });
  assert.deepEqual(restored, ["p1-board", "p1-transition", "p1-ml"]);
  assert.equal(statuses["p1-ml"], "ready");
});
