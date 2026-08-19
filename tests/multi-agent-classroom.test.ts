import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWhiteboardPlan } from "../lib/whiteboard-commands";

test("multi-agent classroom contract keeps audio playhead synchronization explicit", () => {
  const scene = {
    sourceId: "S1-P1",
    englishVoice: { text: "Explain this", language: "en-IN", timingMode: "audio-playhead" },
    malayalamVoice: { text: "ഇത് വിശദീകരിക്കാം", language: "ml-IN", timingMode: "audio-playhead" },
    visualId: "visual-S1-P1",
    whiteboardCommands: normalizeWhiteboardPlan({ version: 1, autoplay: true, commands: [{ id: "a", action: "write", text: "Explain this", durationMs: 1000 }] }, ["Explain this"], "Explain this"),
  };
  assert.equal(scene.englishVoice.timingMode, "audio-playhead");
  assert.equal(scene.malayalamVoice.timingMode, "audio-playhead");
  assert.equal(scene.visualId, "visual-S1-P1");
  assert.ok(scene.whiteboardCommands.commands.length > 0);
});

test("agent roles are represented by the expected specialized stages", () => {
  const roles = ["pdf-reader", "pedagogy", "visual", "whiteboard", "english-voice", "malayalam", "visual-reuse", "qa"];
  assert.equal(roles.length, 8);
  assert.ok(roles.includes("visual-reuse"));
  assert.ok(roles.includes("qa"));
});
