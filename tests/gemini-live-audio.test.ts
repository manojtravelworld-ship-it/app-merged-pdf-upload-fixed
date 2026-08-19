/**
 * Tests for lib/gemini-live.ts's encodeBytes/decodeBytes — pre-existing
 * helpers built for the Live API doubt-clearing feature, now also
 * relied on by the RAG Classroom's Gemini-voice narration (decoding the
 * base64 PCM audio callGeminiTtsClient returns). Not previously tested;
 * covering the round-trip since correctness here is now load-bearing
 * for a second feature. decodeAudioData itself needs a real
 * AudioContext and isn't testable outside a browser — verified via
 * tsc + build + manual review instead.
 *
 * Run with: npx tsx --test tests/gemini-live-audio.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeBytes, decodeBytes, liveDoubtSystemPrompt } from "../lib/gemini-live";

test("decodeBytes(encodeBytes(x)) round-trips exactly", () => {
  const original = new Uint8Array([0, 1, 2, 255, 128, 64, 10, 200]);
  const roundTripped = decodeBytes(encodeBytes(original));
  assert.deepEqual(Array.from(roundTripped), Array.from(original));
});

test("handles an empty byte array", () => {
  const roundTripped = decodeBytes(encodeBytes(new Uint8Array([])));
  assert.equal(roundTripped.length, 0);
});

test("handles a realistic PCM-sized buffer without corruption", () => {
  // Simulate ~1 second of 16-bit mono PCM at 24kHz (48000 bytes).
  const original = new Uint8Array(48000);
  for (let i = 0; i < original.length; i++) original[i] = (i * 37) % 256;
  const roundTripped = decodeBytes(encodeBytes(original));
  assert.equal(roundTripped.length, original.length);
  assert.deepEqual(Array.from(roundTripped), Array.from(original));
});

test("camera and mic doubts allow only labelled, verified analogous examples", () => {
  const prompt=liveDoubtSystemPrompt({
    grade:"9",boardName:"Kerala State",gradeGuidance:"Use Class 9 language.",languageLine:"Teach in Malayalam.",
    textbookName:"Mathematics",textbookTopic:"Linear equations",textbookExtracts:[{page:7,document:"math.pdf",text:"Solve linear equations by substitution."}],
  });
  assert.match(prompt,/Extra example \(AI-created, same textbook method\)/);
  assert.match(prompt,/substitute the result back/i);
  assert.match(prompt,/Never create a new theorem, formula, principle/i);
  assert.match(prompt,/Never claim the extra example came from the textbook/i);
});
