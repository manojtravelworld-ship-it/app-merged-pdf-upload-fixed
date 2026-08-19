import test from "node:test";
import assert from "node:assert/strict";
import { generateVisualAnimationSpec } from "../lib/visual-learning-engine.ts";

test("Visual Learning Engine generates grounded browser-native scenes", () => {
  const spec = generateVisualAnimationSpec({
    prompt: "Teach slope and linear graphs",
    level: "8",
    source_text: "The slope of a line describes its rate of change.",
    source_metadata: { source_filename: "math.pdf", page_data: [{ page: 3, text: "The slope of a line describes its rate of change." }] },
  });
  assert.equal(spec.renderer, "konva");
  assert.match(spec.version, /^vle-/);
  assert.ok(spec.run_id);
  assert.equal(spec.scenes.length, 1);
  assert.equal(spec.scenes[0].source_page, 3);
  assert.ok(spec.scenes[0].objects.length >= 4);
});
