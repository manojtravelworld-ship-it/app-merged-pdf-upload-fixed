import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

test("cinematic textbook engine files exist", () => {
  for (const file of [
    "components/cinematic/CinematicLesson.tsx",
    "components/cinematic/CinematicRunLesson.tsx",
    "lib/cinematic-storyboard.ts",
    "lib/visual-learning-engine.ts",
    "app/cinematic-demo/page.tsx",
    "app/cinematic/run/[runId]/page.tsx",
    "app/api/visual/cinematic/route.ts",
  ]) assert.equal(fs.existsSync(path.join(root, file)), true, file);
});

test("cinematic renderer is connected to browser-native lesson engines", () => {
  const source = fs.readFileSync(path.join(root, "components/cinematic/CinematicLesson.tsx"), "utf8");
  for (const token of ["VisualAnimationPlayer","getOrRenderManimLesson","AntvInfographicVisual","TextbookPageView","findSceneIndexForPage","sourcePage","spotlight"])
    assert.match(source, new RegExp(token));
});

test("Visual Learning Engine keeps source grounding", () => {
  const source = fs.readFileSync(path.join(root, "lib/visual-learning-engine.ts"), "utf8");
  for (const token of ["source_page", "source_excerpt", "spotlight", "sourceMetadata"])
    assert.match(source, new RegExp(token));
});
