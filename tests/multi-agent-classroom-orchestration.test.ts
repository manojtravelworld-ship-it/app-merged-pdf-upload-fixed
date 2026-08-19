/**
 * Real end-to-end coverage for lib/multi-agent-classroom.ts's
 * generateMultiAgentClassroom(). The existing multi-agent-classroom.test.ts
 * only checks a hand-built literal object's shape and a hardcoded role
 * list — it never calls the orchestrator itself, so none of the actual
 * agent-chaining, JSON parsing, concurrent execution, or QA-gating logic
 * was under test. This file drives generateMultiAgentClassroom for real,
 * mocking only the network boundary (the fetch call each agent makes to
 * /api/classroom/multi-agent), so every line of orchestration logic
 * actually runs.
 *
 * Run with: npx tsx --test tests/multi-agent-classroom-orchestration.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";

const originalFetch = global.fetch;

/**
 * generateMultiAgentClassroom pulls in lib/client-ai-router.ts, which reads
 * SERVER_AI_ENABLED from process.env.NEXT_PUBLIC_ENABLE_SERVER_AI into a
 * module-level const at import time. That means the env var must be set
 * *before* the module is first imported — a plain top-level `import` at
 * the top of this file would run too late (imports are hoisted ahead of
 * any code in the file), and tsx's CJS transform also rejects top-level
 * `await import(...)` for this reason ("Top-level await is currently not
 * supported with the cjs output format"). Loading it lazily inside each
 * test, after setting the env var, sidesteps both problems; Node's module
 * cache makes the repeated `import()` calls cheap after the first one.
 */
async function loadClassroomModule() {
  process.env.NEXT_PUBLIC_ENABLE_SERVER_AI = "true";
  return import("../lib/multi-agent-classroom");
}

/** Canned per-role agent responses shared by the happy-path tests below. */
function agentPayloadFor(role: string) {
  switch (role) {
    case "pdf-reader":
      return {
        paragraphs: [
          { page: 1, paragraph: 1, sourceId: "S1-P1", source: "Plants make their own food using sunlight." },
          { page: 1, paragraph: 2, sourceId: "S1-P2", source: "This process is called photosynthesis." },
        ],
      };
    case "pedagogy":
      return {
        explanations: [
          { sourceId: "S1-P1", english: "Plants trap sunlight and turn it into food energy." },
          { sourceId: "S1-P2", english: "We call this food-making process photosynthesis." },
        ],
      };
    case "visual":
      // Only S1-P1 gets a visual, so the test can also confirm a
      // paragraph with no diagram is handled correctly (visual/visualId
      // stay undefined rather than being invented).
      return {
        visuals: [
          { sourceId: "S1-P1", visualId: "visual-S1-P1", type: "flowchart", visual: { type: "mind-map", center: "Photosynthesis", branches: [{ label: "Sunlight" }] } },
        ],
      };
    case "whiteboard":
      return {
        boards: [
          { sourceId: "S1-P1", commands: { version: 1, autoplay: true, commands: [{ id: "wb-1", action: "write", text: "Plants trap sunlight and turn it into food energy.", durationMs: 1200 }] } },
          { sourceId: "S1-P2", commands: { version: 1, autoplay: true, commands: [{ id: "wb-2", action: "write", text: "We call this food-making process photosynthesis.", durationMs: 1200 }] } },
        ],
      };
    case "english-voice":
      return {
        voice: [
          { sourceId: "S1-P1", text: "Plants trap sunlight and turn it into food energy.", language: "en-IN" },
          { sourceId: "S1-P2", text: "We call this food-making process photosynthesis.", language: "en-IN" },
        ],
      };
    case "malayalam":
      return {
        translations: [
          { sourceId: "S1-P1", text: "സസ്യങ്ങൾ സൂര്യപ്രകാശം ഉപയോഗിച്ച് ഭക്ഷണം ഉണ്ടാക്കുന്നു.", language: "ml-IN" },
          { sourceId: "S1-P2", text: "ഈ പ്രക്രിയയെ പ്രകാശസംശ്ലേഷണം എന്ന് വിളിക്കുന്നു.", language: "ml-IN" },
        ],
      };
    case "visual-reuse":
      // The whole point of this agent: the *same* visualId locked in for
      // the Malayalam pass, no second diagram created.
      return { reuse: [{ sourceId: "S1-P1", visualId: "visual-S1-P1", sameVisualForMalayalam: true }] };
    case "qa":
      return { pass: true, score: 97, issues: [] };
    default:
      throw new Error(`unexpected role in test fetch mock: ${role}`);
  }
}

function installHappyPathFetchMock(seen: string[]) {
  global.fetch = (async (_url: string, opts: any) => {
    const body = JSON.parse(opts.body);
    seen.push(body.role);
    return {
      ok: true,
      json: async () => ({ text: JSON.stringify(agentPayloadFor(body.role)), role: body.role }),
    } as any;
  }) as any;
}

test("generateMultiAgentClassroom runs the real orchestrator: correct scene shape, order, and visual reuse", async () => {
  const { generateMultiAgentClassroom } = await loadClassroomModule();
  const rolesCalled: string[] = [];
  installHappyPathFetchMock(rolesCalled);
  const progressStages: string[] = [];

  try {
    const pack = await generateMultiAgentClassroom(
      { topic: "Photosynthesis", grade: "8", teachingLanguage: "malayalam" },
      [{ page: 1, text: "Plants make their own food using sunlight. This process is called photosynthesis." }],
      (p) => progressStages.push(p.stage),
      "server",
    );

    // All eight agents were actually invoked over the network boundary —
    // this is the part the old test never exercised.
    assert.deepEqual(
      [...new Set(rolesCalled)].sort(),
      ["english-voice", "malayalam", "pdf-reader", "pedagogy", "qa", "visual", "visual-reuse", "whiteboard"],
    );
    assert.ok(progressStages.includes("qa"), "progress callback should report reaching the QA stage");

    assert.equal(pack.version, "multi-agent-classroom-v1");
    assert.equal(pack.scenes.length, 2);

    // Paragraph order from the PDF Reader agent must be preserved exactly.
    assert.equal(pack.scenes[0].sourceId, "S1-P1");
    assert.equal(pack.scenes[1].sourceId, "S1-P2");

    const first = pack.scenes[0];
    assert.equal(first.englishExplanation, "Plants trap sunlight and turn it into food energy.");
    assert.equal(first.malayalamExplanation, "സസ്യങ്ങൾ സൂര്യപ്രകാശം ഉപയോഗിച്ച് ഭക്ഷണം ഉണ്ടാക്കുന്നു.");
    assert.equal(first.englishVoice?.timingMode, "audio-playhead");
    assert.equal(first.malayalamVoice?.timingMode, "audio-playhead");
    assert.ok(first.whiteboardCommands?.commands?.length > 0);

    // The visual-reuse agent's output must win: same visualId feeding both
    // the English and Malayalam pass for the same paragraph — never a
    // second, different diagram for the translation.
    assert.equal(first.visualId, "visual-S1-P1");
    assert.ok(first.visual, "the visual agent's diagram should be attached to the scene");

    // A paragraph the Visual agent legitimately skipped must stay
    // undefined, not have a diagram invented for it by the fallback guardrail.
    const second = pack.scenes[1];
    assert.equal(second.visual, undefined);
    assert.equal(second.visualId, undefined);

    // The documented teaching workflow order.
    assert.deepEqual(pack.workflow, [
      "PDF paragraph read",
      "English explanation",
      "English voice + whiteboard synchronized to audio playhead",
      "Diagram/chart shown with the same scene ID",
      "Malayalam translation",
      "Same completed whiteboard + same diagram/chart",
      "Next paragraph",
    ]);
    assert.deepEqual(pack.agentRun.parallelGroups, [["visual", "whiteboard", "english-voice"]]);
  } finally {
    global.fetch = originalFetch;
  }
});

test("generateMultiAgentClassroom rejects the whole pack when the QA agent fails it", async () => {
  const { generateMultiAgentClassroom } = await loadClassroomModule();
  global.fetch = (async (_url: string, opts: any) => {
    const body = JSON.parse(opts.body);
    const payload = body.role === "qa"
      ? { pass: false, score: 40, issues: ["Malayalam translation missing for S1-P2"] }
      : agentPayloadFor(body.role);
    return { ok: true, json: async () => ({ text: JSON.stringify(payload), role: body.role }) } as any;
  }) as any;

  try {
    await assert.rejects(
      () => generateMultiAgentClassroom(
        { topic: "Photosynthesis" },
        [{ page: 1, text: "Plants make their own food using sunlight." }],
        undefined,
        "server",
      ),
      /Multi-agent classroom QA failed/,
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("generateMultiAgentClassroom guards a missing Malayalam translation by falling back to the English explanation", async () => {
  const { generateMultiAgentClassroom } = await loadClassroomModule();
  global.fetch = (async (_url: string, opts: any) => {
    const body = JSON.parse(opts.body);
    if (body.role === "malayalam") {
      // Simulate the Malayalam agent returning no translations at all.
      return { ok: true, json: async () => ({ text: JSON.stringify({ translations: [] }), role: body.role }) } as any;
    }
    return { ok: true, json: async () => ({ text: JSON.stringify(agentPayloadFor(body.role)), role: body.role }) } as any;
  }) as any;

  try {
    const pack = await generateMultiAgentClassroom(
      { topic: "Photosynthesis" },
      [{ page: 1, text: "Plants make their own food using sunlight." }],
      undefined,
      "server",
    );
    // The deterministic guardrail in generateMultiAgentClassroom should
    // fill in the English explanation rather than shipping an empty
    // Malayalam field to a student.
    assert.equal(pack.scenes[0].malayalamExplanation, pack.scenes[0].englishExplanation);
  } finally {
    global.fetch = originalFetch;
  }
});
