"use client";

import { generateWithSelectedAI, type AITask, type AIMode } from "@/lib/client-ai-router";
import { parseAiJson } from "@/lib/safe-json";
import { normalizeWhiteboardPlan } from "@/lib/whiteboard-commands";
import { buildTeachingUnits } from "@/lib/paragraph-units";

export type ClassroomAgentName =
  | "pdf-reader"
  | "pedagogy"
  | "visual"
  | "whiteboard"
  | "english-voice"
  | "malayalam"
  | "visual-reuse"
  | "qa";

export type ClassroomAgentProgress = {
  stage: ClassroomAgentName | "orchestrator";
  message: string;
  completed: number;
  total: number;
};

export type ClassroomParagraph = {
  page: number;
  paragraph: number;
  sourceId: string;
  source: string;
  translation?: string;
};

export type ClassroomScene = {
  id: string;
  page: number;
  paragraph: number;
  sourceId: string;
  sourceText: string;
  englishExplanation: string;
  malayalamExplanation: string;
  visual?: any;
  visualId?: string;
  whiteboardCommands: any;
  englishVoice?: { text: string; language: string; timingMode: "audio-playhead" };
  malayalamVoice?: { text: string; language: string; timingMode: "audio-playhead" };
};

export type MultiAgentClassroomPack = {
  version: "multi-agent-classroom-v1";
  title: string;
  workflow: string[];
  scenes: ClassroomScene[];
  sources: Array<{ id: string; page: number; text: string }>;
  agentRun: { agents: ClassroomAgentName[]; parallelGroups: ClassroomAgentName[][]; qa: any };
};

type Extract = { page?: number; text: string; document?: string };
type Input = {
  topic: string;
  grade?: string;
  sourceLanguage?: string;
  teachingLanguage?: string;
  learnerProfile?: string;
};

const AGENTS: ClassroomAgentName[] = ["pdf-reader", "pedagogy", "visual", "whiteboard", "english-voice", "malayalam", "visual-reuse", "qa"];

function sourcePacket(extracts: Extract[]) {
  return extracts.map((x, i) => ({ id: `S${i + 1}`, page: Number(x.page || i + 1), text: String(x.text || "") }));
}

function promptFor(agent: ClassroomAgentName, input: Input, packet: any, prior: any = {}) {
  const base = `TOPIC: ${input.topic}\nGRADE: ${input.grade || "8"}\nSOURCE LANGUAGE: ${input.sourceLanguage || "english"}\nTEACHING LANGUAGE: ${input.teachingLanguage || "malayalam"}\nLEARNER: ${input.learnerProfile || "general school learner"}\nTEXTBOOK PACKET:\n${JSON.stringify(packet)}\nPRIOR AGENT OUTPUTS:\n${JSON.stringify(prior)}`;
  const instructions: Record<ClassroomAgentName, string> = {
    "pdf-reader": `You are the PDF Reader Agent. Extract the textbook in exact order as paragraph units. Do not explain or summarize. Return JSON: {"paragraphs":[{"page":1,"paragraph":1,"sourceId":"S1-P1","source":"exact paragraph"}]}. Preserve formulas, numbers and technical terms exactly.`,
    "pedagogy": `You are the Pedagogy Agent. For every supplied paragraph, write a concise teacher explanation grounded only in that paragraph. Return JSON: {"explanations":[{"sourceId":"S1-P1","english":"teacher-style explanation"}]}. Keep one explanation per paragraph and preserve textbook order.`,
    "visual": `You are the Visual Agent. Decide whether each paragraph needs a real visual. Return JSON {"visuals":[{"sourceId":"S1-P1","visualId":"visual-S1-P1","type":"graph|bar_chart|geometry|fraction|number_line|flowchart|antv|phet|babylon|manim","visual":{}}]}. Return no visual for purely verbal paragraphs. Never invent facts. Visual objects must be renderable by the existing AI Guru visual engine.`,
    "whiteboard": `You are the Whiteboard Agent. Convert each English explanation into executable whiteboard commands. Return JSON {"boards":[{"sourceId":"S1-P1","commands":{"version":1,"autoplay":true,"commands":[{"id":"wb-1","action":"write","text":"...","durationMs":1200}]}}]}. Keep board text synchronized to teacher meaning. Do not put Malayalam into the English board pass.`,
    "english-voice": `You are the English Voice Agent. Prepare exactly one natural teacher narration for every paragraph/explanation. Return JSON {"voice":[{"sourceId":"S1-P1","text":"...","language":"en-IN"}]}. Narration must be the same semantic content that the whiteboard teaches. Timing mode is always audio-playhead; never invent fixed sleep durations.`,
    "malayalam": `You are the Malayalam Teacher Agent. Translate the English teacher explanation faithfully into natural classroom Malayalam, preserving formulas, numbers and technical terms. Return JSON {"translations":[{"sourceId":"S1-P1","text":"...","language":"ml-IN"}]}. Do not translate into a different explanation.`,
    "visual-reuse": `You are the Visual Reuse Agent. For every paragraph with a visual, return JSON {"reuse":[{"sourceId":"S1-P1","visualId":"visual-S1-P1","sameVisualForMalayalam":true}]}. Never create a second Malayalam visual. The exact same visualId must be used in both language passes.`,
    qa: `You are the Classroom QA Agent. Audit the assembled scenes. Return JSON {"pass":true,"score":100,"issues":[]}. Reject missing source paragraphs, changed order, missing voice, missing board commands, unrelated visuals, missing Malayalam, duplicate visual IDs for English/Malayalam, or any claim not grounded in the paragraph.`,
  };
  return `${instructions[agent]}\n${base}`;
}

async function callAgent(role: ClassroomAgentName, system: string, prompt: string, input: Input, mode?: AIMode) {
  return generateWithSelectedAI({
    task: "classroom" as AITask,
    system,
    prompt,
    modeOverride: mode,
    serverCall: async () => {
      const response = await fetch("/api/classroom/multi-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, system, prompt, input }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `${role} agent failed`);
      return data.text;
    },
  });
}

function indexBy<T extends { sourceId: string }>(items: T[] = []) {
  return new Map(items.map(item => [item.sourceId, item]));
}

/**
 * Element shapes for each agent's parsed JSON response. parseAiJson<T = any>
 * defaults to `any`, and passing an `any`-typed array into a generic
 * function TypeScript can't otherwise infer from makes it fall back to the
 * bare `{ sourceId: string }` constraint — which is what produced the
 * "Property 'x' does not exist" errors below. Giving indexBy() an explicit
 * type argument at each call site (rather than relying on inference from
 * untyped AI output) fixes that without needing to trust the AI's JSON
 * shape at runtime — normalizeVisual/normalizeWhiteboardPlan and the `||`
 * fallbacks below still guard against a field actually being missing.
 */
type PedagogyExplanationItem = { sourceId: string; english?: string };
type VisualAgentItem = { sourceId: string; visualId?: string; type?: string; visual?: any };
type WhiteboardAgentItem = { sourceId: string; commands?: any };
type VoiceAgentItem = { sourceId: string; text?: string; language?: string };
type TranslationAgentItem = { sourceId: string; text?: string; language?: string };
type VisualReuseAgentItem = { sourceId: string; visualId?: string; sameVisualForMalayalam?: boolean };

export async function generateMultiAgentClassroom(
  input: Input,
  extracts: Extract[],
  onProgress?: (p: ClassroomAgentProgress) => void,
  mode?: AIMode,
): Promise<MultiAgentClassroomPack> {
  const packet = sourcePacket(extracts);
  const total = AGENTS.length;
  let done = 0;
  const emit = (stage: ClassroomAgentName | "orchestrator", message: string) => onProgress?.({ stage, message, completed: done, total });

  emit("pdf-reader", "PDF Reader Agent: preserving textbook paragraphs");
  const reader = await callAgent("pdf-reader", "You are the source-grounding specialist. Return JSON only.", promptFor("pdf-reader", input, packet), input, mode);
  const parsedReader = parseAiJson(reader.text);
  done++;

  emit("pedagogy", "Pedagogy Agent: creating paragraph-by-paragraph teacher explanations");
  const pedagogy = await callAgent("pedagogy", "You are the teaching specialist. Return JSON only.", promptFor("pedagogy", input, parsedReader), input, mode);
  const parsedPedagogy = parseAiJson(pedagogy.text);
  done++;

  // These agents do not need to wait for one another once the source and teaching
  // explanation are stable, so run the render-related work concurrently.
  emit("visual", "Visual + Whiteboard + English Voice agents running in parallel");
  const visualP = callAgent("visual", "You are the visual specialist. Return JSON only.", promptFor("visual", input, { reader: parsedReader, pedagogy: parsedPedagogy }), input, mode);
  const boardP = callAgent("whiteboard", "You are the whiteboard specialist. Return JSON only.", promptFor("whiteboard", input, { reader: parsedReader, pedagogy: parsedPedagogy }), input, mode);
  const voiceP = callAgent("english-voice", "You are the narration specialist. Return JSON only.", promptFor("english-voice", input, { reader: parsedReader, pedagogy: parsedPedagogy }), input, mode);
  const [visual, board, voice] = await Promise.all([visualP, boardP, voiceP]);
  const parsedVisual = parseAiJson(visual.text);
  const parsedBoard = parseAiJson(board.text);
  const parsedVoice = parseAiJson(voice.text);
  done += 3;

  emit("malayalam", "Malayalam Teacher Agent: translating the same explanation");
  const malayalam = await callAgent("malayalam", "You are the Malayalam classroom specialist. Return JSON only.", promptFor("malayalam", input, { reader: parsedReader, pedagogy: parsedPedagogy, voice: parsedVoice }), input, mode);
  const parsedMalayalam = parseAiJson(malayalam.text);
  done++;

  emit("visual-reuse", "Visual Reuse Agent: locking the same diagram/chart for Malayalam");
  const reuse = await callAgent("visual-reuse", "You are the visual consistency specialist. Return JSON only.", promptFor("visual-reuse", input, { visual: parsedVisual, malayalam: parsedMalayalam }), input, mode);
  const parsedReuse = parseAiJson(reuse.text);
  done++;

  const paragraphs: ClassroomParagraph[] = Array.isArray(parsedReader?.paragraphs) ? parsedReader.paragraphs : [];
  const explanations = indexBy<PedagogyExplanationItem>(parsedPedagogy?.explanations || []);
  const visuals = indexBy<VisualAgentItem>(parsedVisual?.visuals || []);
  const boards = indexBy<WhiteboardAgentItem>(parsedBoard?.boards || []);
  const voices = indexBy<VoiceAgentItem>(parsedVoice?.voice || []);
  const translations = indexBy<TranslationAgentItem>(parsedMalayalam?.translations || []);
  const reuses = indexBy<VisualReuseAgentItem>(parsedReuse?.reuse || []);

  const scenes: ClassroomScene[] = paragraphs.map((p, index) => {
    const explanation = explanations.get(p.sourceId)?.english || p.source;
    const v = visuals.get(p.sourceId);
    const b = boards.get(p.sourceId);
    const enVoice = voices.get(p.sourceId)?.text || explanation;
    const ml = translations.get(p.sourceId)?.text || "";
    const reuseItem = reuses.get(p.sourceId);
    const visualId = reuseItem?.visualId || v?.visualId;
    const visual = v?.visual;
    const commands = normalizeWhiteboardPlan(b?.commands, [explanation], explanation);
    return {
      id: `classroom-${p.sourceId}-${index + 1}`,
      page: Number(p.page || 1),
      paragraph: Number(p.paragraph || index + 1),
      sourceId: p.sourceId,
      sourceText: p.source,
      englishExplanation: explanation,
      malayalamExplanation: ml,
      visual,
      visualId,
      whiteboardCommands: commands,
      englishVoice: { text: enVoice, language: "en-IN", timingMode: "audio-playhead" },
      malayalamVoice: { text: ml, language: "ml-IN", timingMode: "audio-playhead" },
    };
  });

  // Deterministic guardrails make the contract safe even if an LLM omits a field.
  for (const scene of scenes) {
    if (!scene.malayalamExplanation) scene.malayalamExplanation = scene.englishExplanation;
    if (scene.visual && !scene.visualId) scene.visualId = `visual-${scene.sourceId}`;
  }

  emit("qa", "QA Agent: checking sequence, synchronization and visual reuse");
  const qa = await callAgent("qa", "You are the final classroom QA specialist. Return JSON only.", promptFor("qa", input, { scenes }), input, mode);
  const qaReport = parseAiJson(qa.text);
  done++;

  if (qaReport?.pass === false || Number(qaReport?.score || 100) < 85) {
    throw new Error(`Multi-agent classroom QA failed: ${JSON.stringify(qaReport?.issues || [])}`);
  }

  return {
    version: "multi-agent-classroom-v1",
    title: input.topic,
    workflow: [
      "PDF paragraph read",
      "English explanation",
      "English voice + whiteboard synchronized to audio playhead",
      "Diagram/chart shown with the same scene ID",
      "Malayalam translation",
      "Same completed whiteboard + same diagram/chart",
      "Next paragraph",
    ],
    scenes,
    sources: packet.map(s => ({ id: s.id, page: s.page, text: s.text.slice(0, 500) })),
    agentRun: {
      agents: AGENTS,
      parallelGroups: [["visual", "whiteboard", "english-voice"]],
      qa: qaReport,
    },
  };
}

export function classroomPackToTeachingUnits(pack: MultiAgentClassroomPack) {
  return pack.scenes.map(scene => ({
    id: scene.id,
    sourceId: scene.sourceId,
    page: scene.page,
    paragraph: scene.paragraph,
    sourceText: scene.sourceText,
    englishExplanation: scene.englishExplanation,
    malayalamExplanation: scene.malayalamExplanation,
    visual: scene.visual,
    visualId: scene.visualId,
    whiteboardCommands: scene.whiteboardCommands,
    paragraphUnits: buildTeachingUnits(scene.sourceText, scene.malayalamExplanation, scene.englishExplanation, 1, {
      englishExplanation: scene.englishExplanation,
      page: scene.page,
      sourceId: scene.sourceId,
      paragraphPairs: [{ source: scene.sourceText, translation: scene.malayalamExplanation }],
    }),
    narration: scene.englishVoice?.text || scene.englishExplanation,
  }));
}
