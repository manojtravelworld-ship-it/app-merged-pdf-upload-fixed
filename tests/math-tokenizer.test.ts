import test from "node:test";
import assert from "node:assert/strict";
// Node's strip-types test runner needs the extension; the application itself
// imports this module through Next.js's normal alias resolution.
// @ts-ignore TS5097
import { extractMarkedFormula, looksLikeMathFormula, stripFormulaMarkers, tokenizeMathFormula } from "../lib/math-tokenizer.ts";

test("tokenizes a linear equation into meaningful spoken units", () => {
  assert.deepEqual(tokenizeMathFormula("2x + 3y = 110"), [
    { symbolText: "2x", phrase: "two x" },
    { symbolText: "+", phrase: "plus" },
    { symbolText: "3y", phrase: "three y" },
    { symbolText: "=", phrase: "is equal to" },
    { symbolText: "110", phrase: "one hundred ten" },
  ]);
});

test("handles powers, roots, multiplication and division", () => {
  assert.deepEqual(tokenizeMathFormula("x^2+√9=3*3"), [
    { symbolText: "x^2", phrase: "x squared" },
    { symbolText: "+", phrase: "plus" },
    { symbolText: "√", phrase: "square root of" },
    { symbolText: "9", phrase: "nine" },
    { symbolText: "=", phrase: "is equal to" },
    { symbolText: "3", phrase: "three" },
    { symbolText: "*", phrase: "multiplied by" },
    { symbolText: "3", phrase: "three" },
  ]);
  assert.equal(looksLikeMathFormula("A normal teaching sentence."), false);
});

test("formula markers explicitly delimit token mode and stay hidden", () => {
  assert.equal(extractMarkedFormula("::x + y = 10::"), "x + y = 10");
  assert.equal(extractMarkedFormula("Explain x + y = 10 normally"), null);
  assert.equal(stripFormulaMarkers("Use ::x + y = 10:: here"), "Use x + y = 10 here");
});
