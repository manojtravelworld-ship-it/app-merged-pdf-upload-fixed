"use client";

export type VerifiedDoubtStep = {
  reason: string;
  before: string;
  after: string;
};

export type VerifiedDoubtSolution = {
  equation: string;
  steps: VerifiedDoubtStep[];
  solver: "google/mathsteps";
};

function equationCandidates(text: string): string[] {
  const normalized = text
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/[–—]/g, "-");
  const matches = normalized.match(/[A-Za-z0-9().+\-*/^ ]{1,90}=[A-Za-z0-9().+\-*/^ ]{1,90}/g) || [];
  return [...new Set(matches.map(value => value.trim().replace(/[.,;:!?]+$/g, "")))]
    .filter(value => {
      const variables = new Set((value.match(/[A-Za-z]+/g) || []).map(item => item.toLowerCase()));
      return variables.size === 1;
    })
    .slice(0, 3);
}

export async function verifyDoubtWithMathsteps(text: string): Promise<VerifiedDoubtSolution[]> {
  const results: VerifiedDoubtSolution[] = [];
  for (const equation of equationCandidates(text)) {
    try {
      const response = await fetch("/api/mathsteps/solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equation }),
      });
      const data = await response.json();
      if (!response.ok || !data.supported || !Array.isArray(data.steps) || !data.steps.length) continue;
      results.push({
        equation: String(data.equation || equation),
        steps: data.steps.map((step: any) => ({
          reason: String(step.reason || "Verified algebra step."),
          before: String(step.before || ""),
          after: String(step.after || ""),
        })),
        solver: "google/mathsteps",
      });
    } catch {
      // Unsupported notation or an unavailable local route must never block
      // Gemini doubt clearing; the grounded answer continues without it.
    }
  }
  return results;
}

export function mathstepsGroundingText(solutions: VerifiedDoubtSolution[]): string {
  if (!solutions.length) return "";
  return solutions.map(solution => [
    `Equation from the student's question: ${solution.equation}`,
    ...solution.steps.map((step, index) => `${index + 1}. ${step.reason} ${step.before} -> ${step.after}`),
  ].join("\n")).join("\n\n");
}
