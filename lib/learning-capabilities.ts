export type LearningCapability =
  | "auto" | "chat" | "deep_solve" | "deep_question" | "deep_research"
  | "visualize" | "math_animator" | "mastery_path";

export const LEARNING_CAPABILITIES: { id: LearningCapability; label: string; short: string }[] = [
  { id:"auto",label:"Auto",short:"Choose the safest suitable mode" },
  { id:"chat",label:"Chat",short:"Grounded explanation" },
  { id:"deep_solve",label:"Solve",short:"Plan, solve every step, verify" },
  { id:"deep_question",label:"Questions",short:"Validated textbook practice" },
  { id:"deep_research",label:"Research",short:"Cited textbook research brief" },
  { id:"visualize",label:"Visualize",short:"Safe graph or diagram" },
  { id:"math_animator",label:"Animate",short:"Browser-native visual sequence" },
  { id:"mastery_path",label:"Mastery",short:"Next objective and revision" },
];

export function routeLearningCapability(question:string):Exclude<LearningCapability,"auto">{
  const q=String(question||"").toLowerCase();
  if(/\b(mastery|learning path|study plan|what should i learn|revise next|weak topic)\b/.test(q))return "mastery_path";
  if(/\b(animate|animation|moving diagram|show.*moving|transform|rotation)\b/.test(q))return "math_animator";
  if(/\b(graph|diagram|draw|visuali[sz]e|picture|chart|plot|number line|geometry figure)\b/.test(q))return "visualize";
  if(/\b(research|report|compare sources|evidence|citation|investigate)\b/.test(q))return "deep_research";
  if(/\b(quiz|question|test me|practice|mcq|worksheet)\b/.test(q))return "deep_question";
  if(/[=+\-*\/^]/.test(q)||/\b(solve|calculate|derive|prove|find|how many|how much|answer)\b/.test(q))return "deep_solve";
  return "chat";
}

export function capabilityInstruction(capability:Exclude<LearningCapability,"auto">):string{
  const common=`Use ONLY the active textbook extracts, exact page/paragraph reference, visible whiteboard, and the student's question. Clearly say when the evidence is insufficient. Never introduce an unsupported formula, theorem, fact, method, measurement, or assumption.`;
  const instructions:Record<Exclude<LearningCapability,"auto">,string>={
    chat:`CHAT MODE: Give a patient, concise explanation. Preserve the textbook's notation. If the question concerns a formula, calculation, derivation, or a selected part of an earlier mathematical answer, apply the complete DEEP SOLVE protocol recursively at the smallest relevant step instead of giving a shallow chat response. ${common}`,
    deep_solve:`DEEP SOLVE MODE: First identify GIVEN and FIND. State a short plan. Solve one transformation at a time. For every new line explain exactly how it follows from the previous line. Use deterministic supplied solver steps when present. Substitute the result back into the original conditions and explicitly verify the final answer. Do not stop after merely restating the question. ${common}`,
    deep_question:`DEEP QUESTION MODE: Create 3 non-duplicate questions strictly from the supplied source. Mix recall, understanding and application. Give options when appropriate, the correct answer, a short explanation, difficulty, and source page/paragraph for every question. ${common}`,
    deep_research:`DEEP RESEARCH MODE: Treat this as a closed-book research brief over the attached textbook evidence only. Give question, source-scoped findings, evidence with page/paragraph citations, limitations, and conclusion. Do not browse or add outside knowledge during a live student class. ${common}`,
    visualize:`VISUALIZE MODE: Explain which safe typed graph/diagram best clarifies the sourced concept. Use only source-supported labels, relationships and numbers. Accompany the visual with a brief explanation. Never output executable HTML, JavaScript or SVG. ${common}`,
    math_animator:`MATH ANIMATOR MODE: Design a short browser-native storyboard: objective, initial state, ordered frames, what changes in each frame, narration, and final check. Reuse the app's validated graph/diagram components; never output Python, Manim, raw HTML, JavaScript or SVG. Every frame must be derivable from the source. ${common}`,
    mastery_path:`MASTERY PATH MODE: Use the deterministic mastery snapshot supplied by the app. Explain the current objective, why it is next, one short teaching action, one check question, remediation if wrong, and the due revision. Never claim mastery without recorded assessment evidence. ${common}`,
  };
  return instructions[capability];
}

export type CapabilityTrace={capability:Exclude<LearningCapability,"auto">;question:string;documentId?:string;page?:number;createdAt:string};

/** Stable result envelope used by classroom, Material Studio and future offline engines. */
export type LearningCapabilityResult={
  capability:Exclude<LearningCapability,"auto">;answer:string;
  sourceReferences:{page?:number;paragraph?:number;label:string}[];
  verifiedSteps?:{before:string;after:string;reason:string}[];
  questions?:{question:string;answer:string;explanation:string}[];
  warnings?:string[];
};
