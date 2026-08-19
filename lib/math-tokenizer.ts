export type MathSpeechToken = {
  symbolText: string;
  phrase: string;
};

const FORMULA_MARKER = /::([^:\n]+)::/;

export function extractMarkedFormula(value: string): string | null {
  const match = String(value || "").match(FORMULA_MARKER);
  return match?.[1]?.trim() || null;
}

export function stripFormulaMarkers(value: string): string {
  return String(value || "").replace(/::([^:\n]+)::/g, "$1");
}

const SMALL_NUMBERS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function numberToSpeech(value: string): string {
  if (value.includes(".")) {
    const [whole, decimal] = value.split(".");
    return `${numberToSpeech(whole)} point ${decimal.split("").map(digit => SMALL_NUMBERS[Number(digit)]).join(" ")}`;
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 999999) {
    return value.split("").map(digit => SMALL_NUMBERS[Number(digit)] || digit).join(" ");
  }
  if (number < 20) return SMALL_NUMBERS[number];
  if (number < 100) return `${TENS[Math.floor(number / 10)]}${number % 10 ? ` ${SMALL_NUMBERS[number % 10]}` : ""}`;
  if (number < 1000) return `${SMALL_NUMBERS[Math.floor(number / 100)]} hundred${number % 100 ? ` ${numberToSpeech(String(number % 100))}` : ""}`;
  if (number < 1_000_000) return `${numberToSpeech(String(Math.floor(number / 1000)))} thousand${number % 1000 ? ` ${numberToSpeech(String(number % 1000))}` : ""}`;
  return value;
}

const OPERATOR_PHRASES: Record<string, string> = {
  "+": "plus",
  "-": "minus",
  "=": "is equal to",
  "*": "multiplied by",
  "×": "multiplied by",
  "/": "divided by",
  "÷": "divided by",
  "√": "square root of",
  "π": "pi",
  "(": "open bracket",
  ")": "close bracket",
};

function termPhrase(term: string): string {
  const match = term.match(/^(\d+(?:\.\d+)?)?([A-Za-z]+)(?:\^([23]))?$/);
  if (!match) return /^\d/.test(term) ? numberToSpeech(term) : term.split("").join(" ");
  const [, coefficient, variable, power] = match;
  const base = `${coefficient ? `${numberToSpeech(coefficient)} ` : ""}${variable.split("").join(" ")}`;
  return power === "2" ? `${base} squared` : power === "3" ? `${base} cubed` : base;
}

/**
 * Intentionally small, deterministic formula tokenizer. It recognizes the
 * school-maths notation used by the classroom without pretending to be a CAS.
 */
export function tokenizeMathFormula(formula: string): MathSpeechToken[] {
  const compact = String(formula || "").replace(/\s+/g, "");
  const matches = compact.match(/(?:\d+(?:\.\d+)?)?[A-Za-z]+(?:\^[23])?|\d+(?:\.\d+)?|[+\-=*×/÷√π()]|\S/g) || [];
  return matches.map(symbolText => ({
    symbolText,
    phrase: OPERATOR_PHRASES[symbolText] || termPhrase(symbolText),
  }));
}

export function looksLikeMathFormula(value: string): boolean {
  const tokens = tokenizeMathFormula(value);
  return tokens.length >= 3 && tokens.some(token => ["=", "+", "-", "*", "×", "/", "÷", "√"].includes(token.symbolText));
}
