declare module "mathsteps" {
  type EquationNode = { toString(): string };
  type Equation = { leftNode: EquationNode; rightNode: EquationNode; comparator: string };
  type Step = { changeType: string; oldEquation: Equation; newEquation: Equation; substeps?: Step[] };
  const mathsteps: {
    solveEquation(equation: string): Step[];
    simplifyExpression(expression: string): unknown[];
    factor(expression: string): unknown[];
    ChangeTypes: Record<string, string>;
  };
  export default mathsteps;
}
