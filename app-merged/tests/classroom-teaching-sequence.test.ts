import test from "node:test";
import assert from "node:assert/strict";
import { ClassroomPlaybackEngine, type ClassroomParagraph } from "../lib/playback/classroom-engine";

test("human-teacher sequence is source -> English board -> Malayalam", () => {
  const paragraph: ClassroomParagraph = {
    id: "page-1:paragraph-1", page: 1, paragraph: 1, tag: "Page 1 · Paragraph 1",
    source: "Water boils at 100 degrees Celsius.",
    solve: "Boiling point = 100°C",
    englishExplanation: "Water changes from liquid to vapour at its boiling point.",
    explanation: "വെള്ളം അതിന്റെ തിളനിലയിൽ ദ്രാവകത്തിൽ നിന്ന് വാതകമായി മാറുന്നു."
  };
  const actions = ClassroomPlaybackEngine.buildActions([paragraph]);
  assert.deepEqual(actions.map(a => a.phase), ["source", "board", "malayalam"]);
  assert.equal(actions[1].paragraph.solve, "Boiling point = 100°C");
  assert.match(actions[2].paragraph.explanation, /[\u0D00-\u0D7F]/);
});
