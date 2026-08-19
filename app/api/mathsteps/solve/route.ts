import { NextRequest, NextResponse } from "next/server";
import mathsteps from "mathsteps";

export const runtime = "nodejs";

const REASONS: Record<string, string> = {
  ADD_TO_BOTH_SIDES: "Add the same quantity to both sides.",
  SUBTRACT_FROM_BOTH_SIDES: "Subtract the same quantity from both sides.",
  MULTIPLY_BOTH_SIDES: "Multiply both sides by the same quantity.",
  DIVIDE_FROM_BOTH_SIDES: "Divide both sides by the same non-zero quantity.",
  COLLECT_AND_COMBINE_LIKE_TERMS: "Collect and combine like terms.",
  SIMPLIFY_LEFT_SIDE: "Simplify the left side.",
  SIMPLIFY_RIGHT_SIDE: "Simplify the right side.",
  SIMPLIFY_ARITHMETIC: "Complete the arithmetic.",
  SIMPLIFY_FRACTION: "Simplify the fraction.",
  DISTRIBUTE: "Apply the distributive property.",
  REMOVE_PARENTHESES: "Remove the parentheses carefully.",
};

function equationText(equation: any): string {
  return `${equation.leftNode.toString()} ${equation.comparator || "="} ${equation.rightNode.toString()}`
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const equation = String(body.equation || "").replace(/^::|::$/g, "").trim();
    if (!equation || equation.length > 180 || !/^[0-9A-Za-z+\-*/^().=\s]+$/.test(equation)) {
      return NextResponse.json({ supported: false, reason: "Unsupported equation notation" });
    }
    const variables = new Set((equation.match(/[A-Za-z]+/g) || []).map(value => value.toLowerCase()));
    if (variables.size !== 1 || !equation.includes("=")) {
      return NextResponse.json({ supported: false, reason: "Mathsteps currently requires one equation with one unknown" });
    }
    const result = mathsteps.solveEquation(equation);
    const steps = result.map((step: any) => ({
      reason: REASONS[step.changeType] || step.changeType.toLowerCase().replaceAll("_", " "),
      changeType: step.changeType,
      before: equationText(step.oldEquation),
      after: equationText(step.newEquation),
    })).filter((step: any, index: number, all: any[]) => step.after && (index === 0 || step.after !== all[index - 1].after));
    return NextResponse.json({ supported: steps.length > 0, equation, steps });
  } catch (error) {
    return NextResponse.json({ supported: false, reason: error instanceof Error ? error.message : "Mathsteps could not solve this equation" });
  }
}
