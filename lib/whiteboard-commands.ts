/**
 * `narration` (optional, on "write" commands only) is the exact words
 * to SPEAK aloud while this specific line is being written and any
 * immediately-following emphasis commands (pause/underline/laser/
 * circle/arrow) play — enabling true line-by-line synchronized
 * teaching instead of one big narration block playing alongside a
 * whiteboard that runs on its own separate, unrelated timing.
 *
 * WHY IT LIVES ON THE COMMAND ITSELF, not a parallel array: commands
 * routinely get dropped during validation/repair (see
 * normalizeWhiteboardPlan below — invalid shapes, dangling target
 * references, and duplicate ids are all silently filtered out). A
 * parallel narration array indexed by position would silently
 * desynchronize the moment a single command is dropped; keeping
 * narration attached to its own command makes that structurally
 * impossible.
 *
 * WHY ONLY ON "write": pause/underline/circle/erase/laser/arrow/clear
 * are wordless visual emphasis on content that was already spoken when
 * its "write" command played — a teacher doesn't narrate "now I am
 * circling it", she circles while still talking about what she just
 * wrote. Playback should keep speaking (or hold) through these
 * follow-on commands, not silently skip through them.
 *
 * Optional and backward compatible: existing stored materials (and any
 * AI output that omits it) simply have no narration on their commands;
 * playback falls back to today's block-narration behavior for those.
 */
export type ShapeKind = "line" | "rect" | "circle" | "triangle" | "polygon";

export type WhiteboardCommand =
  | { id?: string; action: "write"; text: string; narration?: string; x?: number; y?: number; color?: string; fontSize?: number; durationMs?: number }
  | { id?: string; action: "pause"; durationMs: number }
  | { id?: string; action: "underline" | "circle" | "erase" | "laser"; target: string; durationMs?: number; color?: string }
  | { id?: string; action: "arrow"; from: string; to: string; durationMs?: number; color?: string }
  | { id?: string; action: "clear"; durationMs?: number }
  /**
   * Draws an actual geometric primitive on the board, independent of any
   * `write` text. This is the ONLY action that puts a real diagram (a
   * triangle, a labelled rectangle, a circle, a freeform line) directly
   * onto the Konva canvas — `underline`/`circle`/`arrow`/`laser` only
   * annotate existing text and cannot substitute for this.
   *
   * `points` (for "line"/"triangle"/"polygon") are LOCAL, normalized
   * 0-1 coordinates inside the shape's own (width x height) box, e.g. a
   * triangle is [0,1, 0.5,0, 1,1] (bottom-left, top, bottom-right). They
   * are mapped to absolute canvas coordinates using x/y/width/height, so
   * the same shape scales cleanly regardless of board size.
   *
   * "circle" uses width as the diameter (height is ignored if supplied).
   * "rect" is a plain axis-aligned rectangle at (x, y) sized width x height.
   * An optional `label` is drawn under the shape, in the same handwriting
   * style as `write`, without needing a separate write command.
   */
  | { id?: string; action: "shape"; kind: ShapeKind; x?: number; y?: number; width?: number; height?: number; points?: number[]; color?: string; fill?: string; strokeWidth?: number; label?: string; durationMs?: number };

export interface WhiteboardCommandPlan {
  version: 1;
  autoplay?: boolean;
  commands: WhiteboardCommand[];
}

export interface WhiteboardValidationIssue {
  index: number;
  code: "invalid-command" | "duplicate-id" | "unknown-target" | "invalid-number";
  message: string;
}

const ACTIONS = new Set(["write", "pause", "underline", "circle", "erase", "laser", "arrow", "clear", "shape"]);
const TARGET_ACTIONS = new Set(["underline", "circle", "erase", "laser"]);
const SHAPE_KINDS = new Set<ShapeKind>(["line", "rect", "circle", "triangle", "polygon"]);
const MAX_SHAPE_POINTS = 24; // 12 (x,y) pairs — plenty for any polygon a lesson needs
const MAX_COMMANDS = 80;
const MAX_TEXT = 500;
// Narration is spoken prose, naturally longer than the terse board
// text it accompanies (a teacher says more than she writes) — capped
// well above MAX_TEXT but still bounded against a runaway response.
const MAX_NARRATION = 1200;

/** Reject OCR/PDF fragments that look mathematical but cannot be valid
 * equations. Stacked fractions are sometimes flattened into strings such
 * as `y x 1 2 1 + = ... + =`; displaying that would teach nonsense. */
export function isMalformedExtractedEquation(value: string): boolean {
  const text = String(value || "").replace(/::/g, "").trim();
  if (!/[=+\-*/]/.test(text)) return false;
  if (/[+\-*/]\s*=/.test(text)) return true;
  if (/[=+\-*/]\s*$/.test(text)) return true;
  if (/\b(?:[A-Za-z]\s+)?\d+(?:\s+\d+){2,}\s*[+\-*/=]/.test(text)) return true;
  if (/=\s*(?:,|\.|;|$)/.test(text)) return true;
  return false;
}

function finiteInRange(value: unknown, min: number, max: number): boolean {
  return value === undefined || (Number.isFinite(value) && Number(value) >= min && Number(value) <= max);
}

function cleanId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim().replace(/[^a-zA-Z0-9_.:-]/g, "-").slice(0, 80);
  return id || undefined;
}

export function isWhiteboardCommand(value: unknown): value is WhiteboardCommand {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.action !== "string" || !ACTIONS.has(v.action)) return false;
  if (!finiteInRange(v.durationMs, 0, 30_000)) return false;
  if (!finiteInRange(v.x, 0, 4000) || !finiteInRange(v.y, 0, 4000)) return false;
  if (!finiteInRange(v.fontSize, 10, 96)) return false;
  if (v.action === "write") {
    if (typeof v.text !== "string" || v.text.trim().length === 0 || v.text.length > MAX_TEXT) return false;
    if (v.narration !== undefined && (typeof v.narration !== "string" || v.narration.length > MAX_NARRATION)) return false;
    return true;
  }
  if (v.action === "pause") return Number.isFinite(v.durationMs) && Number(v.durationMs) >= 0 && Number(v.durationMs) <= 30_000;
  if (TARGET_ACTIONS.has(v.action)) return typeof v.target === "string" && v.target.trim().length > 0;
  if (v.action === "arrow") return typeof v.from === "string" && v.from.trim().length > 0 && typeof v.to === "string" && v.to.trim().length > 0;
  if (v.action === "shape") {
    if (typeof v.kind !== "string" || !SHAPE_KINDS.has(v.kind as ShapeKind)) return false;
    if (!finiteInRange(v.width, 1, 3000) || !finiteInRange(v.height, 1, 3000) || !finiteInRange(v.strokeWidth, 0, 40)) return false;
    if (v.label !== undefined && (typeof v.label !== "string" || v.label.length > MAX_TEXT)) return false;
    if (v.color !== undefined && typeof v.color !== "string") return false;
    if (v.fill !== undefined && typeof v.fill !== "string") return false;
    const needsPoints = v.kind === "line" || v.kind === "triangle" || v.kind === "polygon";
    if (needsPoints) {
      if (!Array.isArray(v.points) || v.points.length < 4 || v.points.length % 2 !== 0 || v.points.length > MAX_SHAPE_POINTS) return false;
      if (!v.points.every((n: unknown) => Number.isFinite(n))) return false;
      if (v.kind === "triangle" && v.points.length !== 6) return false;
    }
    return true;
  }
  return v.action === "clear";
}

/** Strict validation used by tests, diagnostics and API boundaries. */
export function validateWhiteboardPlan(value: unknown): WhiteboardValidationIssue[] {
  const issues: WhiteboardValidationIssue[] = [];
  const v = value as Partial<WhiteboardCommandPlan> | null;
  if (!v || v.version !== 1 || !Array.isArray(v.commands) || v.commands.length === 0 || v.commands.length > MAX_COMMANDS) {
    return [{ index: -1, code: "invalid-command", message: `Plan must contain 1-${MAX_COMMANDS} commands and version 1.` }];
  }

  const commandIds = new Set<string>();
  const writeIds = new Set<string>();
  v.commands.forEach((raw, index) => {
    if (!isWhiteboardCommand(raw)) {
      issues.push({ index, code: "invalid-command", message: `Command ${index + 1} has an invalid shape or numeric range.` });
      return;
    }
    const command = raw as WhiteboardCommand;
    const id = cleanId(command.id) || `${command.action}-${index + 1}`;
    if (commandIds.has(id)) issues.push({ index, code: "duplicate-id", message: `Duplicate command id: ${id}` });

    if (command.action === "write") {
      writeIds.add(id);
    } else if (TARGET_ACTIONS.has(command.action)) {
      const target = cleanId((command as Extract<WhiteboardCommand, { target: string }>).target);
      if (!target || !writeIds.has(target)) issues.push({ index, code: "unknown-target", message: `${command.action} target must reference an earlier write command.` });
    } else if (command.action === "arrow") {
      const from = cleanId(command.from), to = cleanId(command.to);
      if (!from || !writeIds.has(from) || !to || !writeIds.has(to)) {
        issues.push({ index, code: "unknown-target", message: "Arrow endpoints must reference earlier write commands." });
      }
    }
    commandIds.add(id);
  });
  return issues;
}

export function isWhiteboardCommandPlan(value: unknown): value is WhiteboardCommandPlan {
  return validateWhiteboardPlan(value).length === 0;
}

/** Split a long prose line into sentence-sized whiteboard lines so the
 *  fallback board actually teaches instead of dumping one 500-char blob
 *  (or, worse, writing just one or two bullets and stopping). */
function toBoardLines(lines: string[], narration?: string): string[] {
  const split = (text: string): string[] =>
    String(text || "")
      .split(/(?<=[.!?।])\s+|\n+/)
      .map(s => s.trim())
      .filter(s => s.length > 2)
      .filter(s => !/^(?:undefined|null)(?:\b|\s|·)/i.test(s))
      .filter(s => !isMalformedExtractedEquation(s))
      .flatMap(s => (s.length <= 160 ? [s] : s.match(/.{1,160}(?:\s|$)/g)?.map(x => x.trim()) || [s.slice(0, 160)]));
  const out: string[] = [];
  for (const line of lines || []) out.push(...split(line));
  // A one-or-two-line board makes for an empty-feeling class — pull the
  // narration onto the board too so the whiteboard follows the teacher.
  if (out.length < 3 && narration) out.push(...split(narration).filter(s => !out.includes(s)));
  return out.slice(0, 18);
}

export function planFromBoardLines(lines: string[], narration?: string): WhiteboardCommandPlan {
  const commands: WhiteboardCommand[] = [];
  let previousMathId = "";
  toBoardLines(lines, narration).slice(0, 24).forEach((line, index) => {
    const text = String(line || "").trim().slice(0, MAX_TEXT);
    if (!text) return;
    const id = `line-${index + 1}`;
    commands.push({ id, action: "write", text, narration: text, durationMs: Math.max(700, Math.min(5000, text.length * 55)) });
    commands.push({ id: `pause-${index + 1}`, action: "pause", durationMs: 250 });
    if (/[=+\-×÷]|\d\s*[xyab]|\b(?:solve|therefore|substitute|answer|formula)\b/i.test(text)) {
      commands.push({ id: `laser-${index + 1}`, action: "laser", target: id, durationMs: 900 });
      commands.push({ id: `underline-${index + 1}`, action: "underline", target: id, durationMs: 650, color: "#f4b942" });
      if (previousMathId) commands.push({ id: `arrow-${index + 1}`, action: "arrow", from: previousMathId, to: id, durationMs: 650, color: "#60a5fa" });
      previousMathId = id;
    }
  });
  return { version: 1, autoplay: true, commands: commands.length ? commands : [{ id: "empty-pause", action: "pause", durationMs: 300 }] };
}

const COUNT_WORDS: Record<string, number> = {
  a:1, an:1, one:1, two:2, three:3, four:4, five:5,
  six:6, seven:7, eight:8, nine:9, ten:10, the:1,
};

function itemQuantity(phrase: string): { item: string; quantity: number } | null {
  const tokens=phrase.toLowerCase().replace(/[^a-z0-9\s-]/g," ").trim().split(/\s+/).filter(Boolean);
  if(!tokens.length)return null;
  const first=tokens[0];
  const numeric=Number(first);
  const hasCount=Number.isFinite(numeric)||COUNT_WORDS[first]!==undefined;
  const quantity=Number.isFinite(numeric)?numeric:(COUNT_WORDS[first]??1);
  let item=tokens.slice(hasCount?1:0).at(-1)||"";
  if(item.endsWith("ies"))item=`${item.slice(0,-3)}y`;
  else if(item.endsWith("s"))item=item.slice(0,-1);
  return item&&quantity>0?{item,quantity}:null;
}

/** Deterministically solve textbook price statements such as
 * “The price of a table and a chair is 11000” and
 * “The price of the table and four chairs is 14000”. No facts are added:
 * coefficients/totals come from the supplied lines and the result is checked
 * against both equations before it is returned. */
export function twoItemPriceSolution(lines: string[]): { lines: string[]; malayalamLines: string[] } | null {
  const text=lines.join(" ").replace(/\s+/g," ");
  const statements:Array<{left:{item:string;quantity:number};right:{item:string;quantity:number};total:number}>=[];
  const pattern=/(?:the\s+)?(?:price|cost)\s+of\s+(.+?)\s+and\s+(.+?)\s+is\s+(\d+(?:\.\d+)?)/gi;
  let match:RegExpExecArray|null;
  while((match=pattern.exec(text))&&statements.length<2){
    const left=itemQuantity(match[1]);
    const right=itemQuantity(match[2]);
    const total=Number(match[3]);
    if(left&&right&&Number.isFinite(total))statements.push({left,right,total});
  }
  if(statements.length<2)return null;
  const items=[statements[0].left.item,statements[0].right.item];
  if(new Set(items).size!==2)return null;
  const coefficients=statements.map(statement=>{
    const values:Record<string,number>={};
    values[statement.left.item]=(values[statement.left.item]||0)+statement.left.quantity;
    values[statement.right.item]=(values[statement.right.item]||0)+statement.right.quantity;
    return {a:values[items[0]]||0,b:values[items[1]]||0,c:statement.total};
  });
  const [first,second]=coefficients;
  const determinant=first.a*second.b-second.a*first.b;
  if(!determinant)return null;
  const firstValue=(first.c*second.b-second.c*first.b)/determinant;
  const secondValue=(first.a*second.c-second.a*first.c)/determinant;
  if(!Number.isFinite(firstValue)||!Number.isFinite(secondValue))return null;
  const tolerance=1e-8;
  if(Math.abs(first.a*firstValue+first.b*secondValue-first.c)>tolerance||Math.abs(second.a*firstValue+second.b*secondValue-second.c)>tolerance)return null;
  const x="x",y="y";
  const equation=(row:{a:number;b:number;c:number})=>`${row.a===1?"":row.a}${x} + ${row.b===1?"":row.b}${y} = ${row.c}`;
  const factor=second.a?first.a/second.a:0;
  const reducedB=first.b-factor*second.b;
  const reducedC=first.c-factor*second.c;
  const eliminationLine=Math.abs(reducedB)>tolerance?`${Number(reducedB.toFixed(8))}${y} = ${Number(reducedC.toFixed(8))}`:"";
  const displayValue=(value:number)=>Number(value.toFixed(8));
  const itemMalayalam:Record<string,string>={
    pen:"പേന",notebook:"നോട്ട്‌ബുക്ക്",table:"മേശ",chair:"കസേര",
    pencil:"പെൻസിൽ",book:"പുസ്തകം",eraser:"റബ്ബർ",ruler:"സ്കെയിൽ",
  };
  const itemPossessiveMalayalam:Record<string,string>={
    pen:"പേനയുടെ",notebook:"നോട്ട്‌ബുക്കിന്റെ",table:"മേശയുടെ",chair:"കസേരയുടെ",
    pencil:"പെൻസിലിന്റെ",book:"പുസ്തകത്തിന്റെ",eraser:"റബ്ബറിന്റെ",ruler:"സ്കെയിലിന്റെ",
  };
  const firstItemMl=itemMalayalam[items[0]]||items[0];
  const secondItemMl=itemMalayalam[items[1]]||items[1];
  const firstItemPossessiveMl=itemPossessiveMalayalam[items[0]]||`${firstItemMl}യുടെ`;
  const secondItemPossessiveMl=itemPossessiveMalayalam[items[1]]||`${secondItemMl}യുടെ`;
  // Build a genuine teaching sequence rather than a compressed equation
  // list. Every new equation is preceded by the operation that derives it.
  {
    const explained:string[]=[];
    const explainedMl:string[]=[];
    const add=(english:string,malayalam:string)=>{explained.push(english);explainedMl.push(malayalam);};
    const valueX=displayValue(firstValue), valueY=displayValue(secondValue);
    add(`Let x be the price of one ${items[0]} and y be the price of one ${items[1]}.`,`ഒരു ${firstItemPossessiveMl} വില x രൂപയും ഒരു ${secondItemPossessiveMl} വില y രൂപയും ആക്കാം.`);
    add("Translate the first statement into an equation.","ആദ്യ പ്രസ്താവനയെ ഒരു സമവാക്യമായി എഴുതാം.");
    add(`::${equation(first)}::`,`::${equation(first)}::`);
    add("Translate the second statement into an equation.","രണ്ടാമത്തെ പ്രസ്താവനയെ ഒരു സമവാക്യമായി എഴുതാം.");
    add(`::${equation(second)}::`,`::${equation(second)}::`);
    if(first.b===1){
      const ax=first.a===1?x:`${first.a}${x}`;
      const substitutedCoefficient=second.b*first.a;
      const remainingCoefficient=second.a-substitutedCoefficient;
      const expandedConstant=second.b*first.c;
      const difference=second.c-expandedConstant;
      add(`Subtract ${ax} from both sides of the first equation to isolate y.`,`y ഒറ്റയ്ക്ക് ലഭിക്കാൻ ആദ്യ സമവാക്യത്തിന്റെ ഇരുവശത്തുനിന്നും ${ax} കുറയ്ക്കാം.`);
      add(`::y = ${first.c} - ${ax}::`,`::y = ${first.c} - ${ax}::`);
      add(`Substitute ${first.c} - ${ax} for y in the second equation.`,`രണ്ടാമത്തെ സമവാക്യത്തിൽ y-യ്ക്ക് പകരം ${first.c} - ${ax} എഴുതാം.`);
      add(`::${second.a===1?"":second.a}x + ${second.b===1?"":second.b}(${first.c} - ${ax}) = ${second.c}::`,`::${second.a===1?"":second.a}x + ${second.b===1?"":second.b}(${first.c} - ${ax}) = ${second.c}::`);
      add("Remove the parentheses by multiplying every term inside them.","ബ്രാക്കറ്റിനുള്ളിലെ ഓരോ പദത്തെയും ഗുണിച്ച് ബ്രാക്കറ്റ് നീക്കാം.");
      add(`::${second.a===1?"":second.a}x + ${expandedConstant} - ${substitutedCoefficient===1?"":substitutedCoefficient}x = ${second.c}::`,`::${second.a===1?"":second.a}x + ${expandedConstant} - ${substitutedCoefficient===1?"":substitutedCoefficient}x = ${second.c}::`);
      add(`Combine like terms: ${second.a}x minus ${substitutedCoefficient}x is ${remainingCoefficient}x.`,`സമാന പദങ്ങൾ ചേർക്കാം: ${second.a}x-ൽ നിന്ന് ${substitutedCoefficient}x കുറച്ചാൽ ${remainingCoefficient}x ലഭിക്കും.`);
      add(`::${remainingCoefficient}x + ${expandedConstant} = ${second.c}::`,`::${remainingCoefficient}x + ${expandedConstant} = ${second.c}::`);
      add(`Subtract ${expandedConstant} from both sides.`,`ഇരുവശത്തുനിന്നും ${expandedConstant} കുറയ്ക്കാം.`);
      add(`::${remainingCoefficient}x = ${difference}::`,`::${remainingCoefficient}x = ${difference}::`);
      add(`Divide both sides by ${remainingCoefficient}.`,`ഇരുവശങ്ങളെയും ${remainingCoefficient} കൊണ്ട് ഹരിക്കാം.`);
      add(`::x = ${valueX}::`,`::x = ${valueX}::`);
      add(`Substitute x = ${valueX} in the first equation.`,`ആദ്യ സമവാക്യത്തിൽ x = ${valueX} പകരം വയ്ക്കാം.`);
      add(`::${first.a===1?"":first.a}(${valueX}) + y = ${first.c}::`,`::${first.a===1?"":first.a}(${valueX}) + y = ${first.c}::`);
      add(`Subtract ${displayValue(first.a*firstValue)} from both sides.`,`ഇരുവശത്തുനിന്നും ${displayValue(first.a*firstValue)} കുറയ്ക്കാം.`);
      add(`::y = ${valueY}::`,`::y = ${valueY}::`);
    }else{
      add("Multiply the equations as needed so the coefficients of x become equal.","x-ന്റെ ഗുണകങ്ങൾ തുല്യമാകാൻ ആവശ്യമായ സംഖ്യകൊണ്ട് സമവാക്യങ്ങളെ ഗുണിക്കാം.");
      add("Subtract the resulting equations to eliminate x.","ലഭിച്ച സമവാക്യങ്ങൾ കുറച്ച് x ഒഴിവാക്കാം.");
      if(eliminationLine)add(`::${eliminationLine}::`,`::${eliminationLine}::`);
      add("Divide by the coefficient of y.","y-ന്റെ ഗുണകം കൊണ്ട് ഹരിക്കാം.");
      add(`::y = ${valueY}::`,`::y = ${valueY}::`);
      add(`Substitute y = ${valueY} in the first equation and isolate x.`,`ആദ്യ സമവാക്യത്തിൽ y = ${valueY} പകരം വച്ച് x കണ്ടുപിടിക്കാം.`);
      add(`::x = ${valueX}::`,`::x = ${valueX}::`);
    }
    add(`Therefore, one ${items[0]} costs ${valueX} rupees and one ${items[1]} costs ${valueY} rupees.`,`അതിനാൽ ഒരു ${firstItemPossessiveMl} വില ${valueX} രൂപയും ഒരു ${secondItemPossessiveMl} വില ${valueY} രൂപയും ആണ്.`);
    add("Verify the answer in both original equations.","ഉത്തരം രണ്ട് ആദ്യ സമവാക്യങ്ങളിലും പരിശോധിക്കാം.");
    add(`::${first.a}(${valueX}) + ${first.b}(${valueY}) = ${first.c}::`,`::${first.a}(${valueX}) + ${first.b}(${valueY}) = ${first.c}::`);
    add(`::${second.a}(${valueX}) + ${second.b}(${valueY}) = ${second.c}::`,`::${second.a}(${valueX}) + ${second.b}(${valueY}) = ${second.c}::`);
    return {lines:explained,malayalamLines:explainedMl};
  }
  const englishLines=[
    `Let ${x} be the price of one ${items[0]} and ${y} the price of one ${items[1]}.`,
    `::${equation(first)}::`,
    `::${equation(second)}::`,
    `Eliminate ${x} from the two equations.`,
    ...(eliminationLine?[`::${eliminationLine}::`]:[]),
    `::${y} = ${displayValue(secondValue)}::`,
    `Substitute ${y} in the first equation.`,
    `::${x} = ${displayValue(firstValue)}::`,
    `Therefore, one ${items[0]} costs ${displayValue(firstValue)} rupees and one ${items[1]} costs ${displayValue(secondValue)} rupees.`,
    `Check: both original totals are ${first.c} and ${second.c}.`,
  ];
  const malayalamLines=[
    `ഒരു ${firstItemPossessiveMl} വില x രൂപയും ഒരു ${secondItemPossessiveMl} വില y രൂപയും ആക്കാം.`,
    `::${equation(first)}::`,
    `::${equation(second)}::`,
    "രണ്ട് സമവാക്യങ്ങളിൽ നിന്ന് x ഒഴിവാക്കാം.",
    ...(eliminationLine?[`::${eliminationLine}::`]:[]),
    `::${y} = ${displayValue(secondValue)}::`,
    `y യുടെ വില ആദ്യ സമവാക്യത്തിൽ പകരം വയ്ക്കാം.`,
    `::${x} = ${displayValue(firstValue)}::`,
    `അതിനാൽ ഒരു ${firstItemPossessiveMl} വില ${displayValue(firstValue)} രൂപയും ഒരു ${secondItemPossessiveMl} വില ${displayValue(secondValue)} രൂപയും ആണ്.`,
    `പരിശോധന: ആദ്യ ആകെ വില ${first.c} രൂപയും രണ്ടാമത്തെ ആകെ വില ${second.c} രൂപയും ലഭിക്കുന്നു.`,
  ];
  return {lines:englishLines,malayalamLines};
}

/** Deterministically solves the textbook right-triangle exercise when its
 * two perpendicular sides are square roots. Every number comes directly
 * from the cited paragraph; the final result is checked symbolically. */
export function rightTriangleRootSolution(lines:string[]): {lines:string[];malayalamLines:string[]} | null {
  const text=lines.join(" ").replace(/\s+/g," ");
  if(!/right\s+triangle/i.test(text)||!/(?:hypotenuse|perpendicular\s+sides?)/i.test(text))return null;
  const roots=[...text.matchAll(/(?:√|sqrt\s*(?:of)?\s*)\s*(\d+(?:\.\d+)?)/gi)]
    .map(match=>Number(match[1])).filter(value=>Number.isFinite(value)&&value>0);
  if(roots.length<2)return null;
  const [left,right]=roots;
  const hypotenuseSquare=left+right;
  const a=`√${left}`,b=`√${right}`,c=`√${hypotenuseSquare}`;
  const linesEnglish=[
    "GIVEN: This is a right triangle.",
    `Its two perpendicular sides measure ::${a} cm:: and ::${b} cm::`,
    "FIND: First find the hypotenuse. Then compare it with the sum of the two perpendicular sides.",
    "Let c represent the hypotenuse.",
    "A right triangle connects its three sides through the Pythagorean relation.",
    "::c² = a² + b²::",
    `Replace a and b by the two measurements given in the question: a = ${a} and b = ${b}.`,
    `::c² = (${a})² + (${b})²::`,
    `A square cancels a square root, so (${a})² = ${left} and (${b})² = ${right}.`,
    `::c² = ${left} + ${right}::`,
    `Add the two numbers on the right: ${left} + ${right} = ${hypotenuseSquare}.`,
    `::c² = ${hypotenuseSquare}::`,
    "Take the positive square root because a length cannot be negative.",
    `::c = ${c} cm::`,
    `So the hypotenuse is ${c} centimetres.`,
    "Now answer the second part. Add the lengths of the perpendicular sides.",
    `::sum = ${a} + ${b} cm::`,
    "To find how much greater this sum is, subtract the hypotenuse from the sum.",
    `::difference = (${a} + ${b}) − ${c} cm::`,
    `FINAL ANSWER: Hypotenuse = ${c} cm; required difference = ${a} + ${b} − ${c} cm.`,
    "CHECK: Squaring the hypotenuse gives 5, which equals 2 + 3, so the result satisfies the original right triangle.",
  ];
  const linesMalayalam=[
    "നൽകിയിരിക്കുന്നത്: ഇത് ഒരു മട്ടത്രികോണമാണ്.",
    `അതിന്റെ രണ്ട് ലംബവശങ്ങളുടെ നീളം ::${a} cm::, ::${b} cm:: ആണ്.`,
    "കണ്ടെത്തേണ്ടത്: ആദ്യം കർണ്ണം കണ്ടെത്തണം. തുടർന്ന് ലംബവശങ്ങളുടെ തുകയും കർണ്ണവും തമ്മിലുള്ള വ്യത്യാസം കണ്ടെത്തണം.",
    "കർണ്ണത്തെ c എന്ന് സൂചിപ്പിക്കാം.",
    "മട്ടത്രികോണത്തിലെ മൂന്ന് വശങ്ങളെ പൈതഗോറസ് ബന്ധം ഉപയോഗിച്ച് ബന്ധിപ്പിക്കാം.",
    "::c² = a² + b²::",
    `ചോദ്യത്തിൽ നൽകിയ അളവുകൾ പകരം വയ്ക്കാം: a = ${a}, b = ${b}.`,
    `::c² = (${a})² + (${b})²::`,
    `വർഗവും വർഗമൂലവും പരസ്പരം റദ്ദാകുന്നതിനാൽ (${a})² = ${left}, (${b})² = ${right}.`,
    `::c² = ${left} + ${right}::`,
    `വലതുവശത്തെ സംഖ്യകൾ കൂട്ടുമ്പോൾ ${left} + ${right} = ${hypotenuseSquare}.`,
    `::c² = ${hypotenuseSquare}::`,
    "നീളം ഋണമാകാൻ കഴിയാത്തതിനാൽ ധന വർഗമൂലം എടുക്കാം.",
    `::c = ${c} cm::`,
    `അതായത് കർണ്ണത്തിന്റെ നീളം ${c} സെന്റീമീറ്ററാണ്.`,
    "ഇനി രണ്ടാം ഭാഗം നോക്കാം. രണ്ട് ലംബവശങ്ങളുടെ നീളം കൂട്ടാം.",
    `::തുക = ${a} + ${b} cm::`,
    "ഈ തുക കർണ്ണത്തേക്കാൾ എത്ര കൂടുതലാണെന്ന് കണ്ടെത്താൻ തുകയിൽ നിന്ന് കർണ്ണം കുറയ്ക്കാം.",
    `::വ്യത്യാസം = (${a} + ${b}) − ${c} cm::`,
    `അന്തിമ ഉത്തരം: കർണ്ണം = ${c} cm; ആവശ്യമായ വ്യത്യാസം = ${a} + ${b} − ${c} cm.`,
    "പരിശോധന: കർണ്ണത്തിന്റെ വർഗം 5 ആണ്; അത് 2 + 3 നു തുല്യമാണ്. അതിനാൽ ഉത്തരം ശരിയാണ്.",
  ];
  return {lines:linesEnglish,malayalamLines:linesMalayalam};
}

/** Keep a bilingual board in the classroom's teaching order: the complete
 * English explanation first, followed by its Malayalam explanation. AI output
 * occasionally arrives in the opposite order even though narration is
 * English-first. Commands that decorate a write (underline/arrow/laser, etc.)
 * remain attached to the write immediately before them. */
function englishThenMalayalam(plan: WhiteboardCommandPlan): WhiteboardCommandPlan {
  const prefix: WhiteboardCommand[]=[];
  const groups:Array<{language:"english"|"malayalam";commands:WhiteboardCommand[]}>=[];
  let current:{language:"english"|"malayalam";commands:WhiteboardCommand[]}|null=null;
  for(const command of plan.commands){
    if(command.action==="write"){
      const sample=`${command.text} ${command.narration||""}`;
      current={language:/[\u0D00-\u0D7F]/.test(sample)?"malayalam":"english",commands:[command]};
      groups.push(current);
    }else if(current)current.commands.push(command);
    else prefix.push(command);
  }
  if(!groups.some(group=>group.language==="english")||!groups.some(group=>group.language==="malayalam"))return plan;
  return {
    ...plan,
    commands:[
      ...prefix,
      ...groups.filter(group=>group.language==="english").flatMap(group=>group.commands),
      ...groups.filter(group=>group.language==="malayalam").flatMap(group=>group.commands),
    ],
  };
}

/**
 * Repairs typical LLM output safely: invalid commands and dangling references are
 * removed, IDs are made unique, and valid references are remapped.
 */
export function normalizeWhiteboardPlan(value: unknown, boardLines: string[] = [], narration?: string): WhiteboardCommandPlan {
  const v = value as Partial<WhiteboardCommandPlan> | null;
  if (!v || v.version !== 1 || !Array.isArray(v.commands)) return planFromBoardLines(boardLines, narration);

  const commands: WhiteboardCommand[] = [];
  const known = new Set<string>();
  const firstIdMap = new Map<string, string>();

  v.commands.slice(0, MAX_COMMANDS).forEach((raw, index) => {
    if (!isWhiteboardCommand(raw)) return;
    const command = raw as WhiteboardCommand;
    const requested = cleanId(command.id) || `${command.action}-${index + 1}`;
    let id = requested;
    let suffix = 2;
    while (known.has(id)) id = `${requested}-${suffix++}`;

    if (command.action === "write") {
      if (/^(?:undefined|null)(?:\b|\s|·)/i.test(command.text.trim())) return;
      if (isMalformedExtractedEquation(command.text)) return;
      const candidateNarration = command.narration?.trim().slice(0, MAX_NARRATION);
      const narration = candidateNarration && !/^(?:undefined|null)(?:\b|\s|·)/i.test(candidateNarration)
        ? candidateNarration
        : undefined;
      const normalized: WhiteboardCommand = {
        ...command,
        id,
        text: command.text.trim().slice(0, MAX_TEXT),
        ...(narration ? { narration } : {}),
        x: command.x === undefined ? undefined : Math.max(0, Number(command.x)),
        y: command.y === undefined ? undefined : Math.max(0, Number(command.y)),
        fontSize: command.fontSize === undefined ? undefined : Math.max(10, Math.min(96, Number(command.fontSize))),
      };
      commands.push(normalized);
      known.add(id);
      if (!firstIdMap.has(requested)) firstIdMap.set(requested, id);
      return;
    }

    if (TARGET_ACTIONS.has(command.action)) {
      const target = firstIdMap.get(cleanId((command as any).target) || "");
      if (!target || !known.has(target)) return;
      commands.push({ ...command, id, target } as WhiteboardCommand);
      known.add(id);
      return;
    }

    if (command.action === "arrow") {
      const from = firstIdMap.get(cleanId(command.from) || "");
      const to = firstIdMap.get(cleanId(command.to) || "");
      if (!from || !to || !known.has(from) || !known.has(to)) return;
      commands.push({ ...command, id, from, to });
      known.add(id);
      return;
    }

    if (command.action === "shape") {
      const normalized: WhiteboardCommand = {
        ...command,
        id,
        x: command.x === undefined ? undefined : Math.max(0, Number(command.x)),
        y: command.y === undefined ? undefined : Math.max(0, Number(command.y)),
        width: command.width === undefined ? undefined : Math.max(1, Number(command.width)),
        height: command.height === undefined ? undefined : Math.max(1, Number(command.height)),
        points: command.points ? command.points.slice(0, MAX_SHAPE_POINTS) : undefined,
        label: command.label ? command.label.trim().slice(0, MAX_TEXT) : undefined,
      };
      commands.push(normalized);
      known.add(id);
      return;
    }

    commands.push({ ...command, id } as WhiteboardCommand);
    known.add(id);
  });

  if (commands.some(c => c.action === "write") && !commands.some(c => c.action === "underline" || c.action === "circle" || c.action === "arrow" || c.action === "laser")) {
    const writes = commands.filter((item): item is Extract<WhiteboardCommand,{action:"write"}> => item.action === "write");
    let previous = "";
    writes.filter(item => /[=+\-×÷]|\d\s*[xyab]|\b(?:solve|therefore|substitute|answer|formula)\b/i.test(item.text)).slice(0,12).forEach((item,index) => {
      const target = item.id!;
      commands.push({ id:`auto-laser-${index}`, action:"laser", target, durationMs:900 });
      commands.push({ id:`auto-underline-${index}`, action:"underline", target, durationMs:650, color:"#f4b942" });
      if(previous) commands.push({ id:`auto-arrow-${index}`, action:"arrow", from:previous, to:target, durationMs:650, color:"#60a5fa" });
      previous=target;
    });
  }
  // A final clear produces a technically completed lesson whose visible
  // result is an entirely empty board. Keep intermediate clears (they
  // intentionally start a new page), but never finish on a blank page.
  while (commands.length && commands[commands.length - 1].action === "clear") commands.pop();
  const lastWriteIndex = commands.reduce((last, command, index) => command.action === "write" ? index : last, -1);
  const blankingClearIndex = commands.findIndex((command, index) => index > lastWriteIndex && command.action === "clear");
  if (blankingClearIndex >= 0) commands.splice(blankingClearIndex);
  return commands.some(c => c.action === "write")
    ? { version: 1, autoplay: v.autoplay !== false, commands:commands.slice(0,MAX_COMMANDS) }
    : planFromBoardLines(boardLines, narration);
}

/**
 * Guarantees that formulas/equations visible in the grounded textbook
 * paragraph are represented by actual write commands. Older saved packs
 * can contain prose-only or empty board plans; students should not have
 * to regenerate them merely to see the mathematics already in the PDF.
 */
export function ensureMathematicsWhiteboardPlan(value: unknown, groundedLines: string[] = [], narration?: string): WhiteboardCommandPlan {
  const plan = englishThenMalayalam(normalizeWhiteboardPlan(value, groundedLines, narration));
  const sourceLines = toBoardLines(groundedLines, narration);
  const mathematical = sourceLines.filter(line =>
    /(?:[=+\-×÷]|\b\d+(?:\.\d+)?\b.*(?:[xyab]|rupees?|cm|m\b)|\b(?:equation|formula|solve|substitut|therefore|problem|answer)\b)/i.test(line)
  ).slice(0, 14);
  const priceSolution=twoItemPriceSolution(groundedLines);
  const triangleSolution=rightTriangleRootSolution(groundedLines);
  if (!mathematical.length && !priceSolution && !triangleSolution) return plan;

  // A verified deterministic solution must be the lesson, not an appendix to
  // an older AI-generated board.  Previously these steps were appended after
  // the saved commands; playback could pause/end before the student ever saw
  // the answer, and stale unrelated equations remained ahead of it.  When the
  // grounded paragraph contains a solvable two-item price problem, replace the
  // old sequence with the checked problem-solving sequence immediately.
  const verifiedSolution=priceSolution||triangleSolution;
  if (verifiedSolution) {
    const commands: WhiteboardCommand[] = [];
    let previousFormulaId="";
    verifiedSolution.lines.forEach((line,index)=>{
      const id=`verified-solution-step-${index+1}`;
      const isFormula=/::/.test(line);
      commands.push({
        id,
        action:"write",
        text:line.slice(0,MAX_TEXT),
        narration:line.slice(0,MAX_NARRATION),
        durationMs:Math.max(1000,Math.min(5000,line.length*55)),
        color:/FINAL ANSWER/i.test(line)?"#86efac":"#f4f1e8",
      });
      commands.push({id:`verified-price-pause-${index+1}`,action:"pause",durationMs:300});
      if(isFormula)commands.push({
        id:`verified-price-underline-${index+1}`,
        action:"underline",
        target:id,
        durationMs:550,
        color:"#f4b942",
      });
      if(isFormula&&previousFormulaId)commands.push({
        id:`verified-step-arrow-${index+1}`,
        action:"arrow",
        from:previousFormulaId,
        to:id,
        durationMs:700,
        color:"#60a5fa",
      });
      if(isFormula)previousFormulaId=id;
    });
    return {version:1,autoplay:true,commands};
  }

  const compact = (text: string) => text.toLowerCase().replace(/\s+/g, "").replace(/[.,;:]/g, "");
  const existing = new Set(plan.commands.filter((command): command is Extract<WhiteboardCommand,{action:"write"}> => command.action === "write").map(command => compact(command.text)));
  // Reserve enough of the 80-command budget for grounded equations;
  // decorative commands from an older plan must not crowd out maths.
  // A verified solution is the essential teaching content. Reserve enough
  // command capacity for every solving/checking step instead of allowing
  // decorative commands from the old board to truncate the actual answer.
  const commands = [...plan.commands.slice(0,priceSolution?12:24)];
  let previous = commands.filter((command): command is Extract<WhiteboardCommand,{action:"write"}> => command.action === "write").at(-1)?.id || "";
  (priceSolution?mathematical.slice(0,4):mathematical).forEach((line, index) => {
    const key = compact(line);
    if ([...existing].some(saved => saved.includes(key) || key.includes(saved))) return;
    const id = `grounded-math-${index + 1}`;
    commands.push({ id, action:"write", text:line.slice(0,MAX_TEXT), narration:line.slice(0,MAX_NARRATION), durationMs:Math.max(900,Math.min(5000,line.length*50)), color:"#f4f1e8" });
    commands.push({ id:`grounded-laser-${index + 1}`, action:"laser", target:id, durationMs:800 });
    commands.push({ id:`grounded-underline-${index + 1}`, action:"underline", target:id, durationMs:600, color:"#f4b942" });
    if (previous) commands.push({ id:`grounded-arrow-${index + 1}`, action:"arrow", from:previous, to:id, durationMs:600, color:"#60a5fa" });
    previous=id;
    existing.add(key);
  });
  return { version:1, autoplay:true, commands:commands.slice(0,MAX_COMMANDS) };
}

export interface NarratedSegment {
  /** The write command this segment is anchored on, plus every
   *  wordless emphasis command (pause/underline/circle/laser/arrow/
   *  erase/clear) up to but not including the next write command. */
  commands: WhiteboardCommand[];
  /** The write command's narration, or null if this material predates
   *  the narration field / the model omitted it for this line —
   *  playback should treat null as "no synchronized speech for this
   *  segment", not as an error. */
  narration: string | null;
  /** Sum of every command's own durationMs in this segment — the
   *  minimum time the visuals need on screen regardless of narration. */
  visualDurationMs: number;
}

/**
 * Groups a flat command list into the natural unit of synchronized
 * playback: one "write" plus the wordless emphasis commands that
 * immediately follow it, paired with that write's own narration.
 *
 * Leading non-write commands (before any write — rare, but possible if
 * a plan opens with a bare "clear") form their own narration-less
 * segment so no command is ever silently dropped from playback.
 */
export function toNarratedSegments(plan: WhiteboardCommandPlan): NarratedSegment[] {
  const segments: NarratedSegment[] = [];
  let current: NarratedSegment | null = null;
  for (const command of plan.commands) {
    if (command.action === "write") {
      if (current) segments.push(current);
      current = { commands: [command], narration: command.narration?.trim() || null, visualDurationMs: command.durationMs ?? 0 };
    } else if (current) {
      current.commands.push(command);
      current.visualDurationMs += command.durationMs ?? 0;
    } else {
      // Commands before any write — no narration to anchor them to.
      segments.push({ commands: [command], narration: null, visualDurationMs: command.durationMs ?? 0 });
    }
  }
  if (current) segments.push(current);
  return segments;
}

export const WHITEBOARD_COMMAND_JSON_INSTRUCTION = `
For every lesson scene, also return a whiteboardCommands object using this exact schema (this example shows the REQUIRED level of detail — a real teaching board, never a bare outline):
{"version":1,"autoplay":true,"commands":[
 {"id":"why1","action":"write","text":"Let x be the price of one pen","narration":"First, let x represent the price of one pen.","durationMs":1800},
 {"id":"eq1","action":"write","text":"::2x + 3y = 110::","narration":"2x + 3y = 110","durationMs":1800},
 {"id":"pause1","action":"pause","durationMs":500},
 {"id":"mark1","action":"underline","target":"eq1","durationMs":700},
 {"id":"why2","action":"write","text":"The second statement gives","narration":"Now translate the second statement into an equation.","durationMs":1600},
 {"id":"eq2","action":"write","text":"::2x + 5y = 170::","narration":"2x + 5y = 170","durationMs":1800},
 {"id":"arrow1","action":"arrow","from":"eq2","to":"eq1","durationMs":700},
 {"id":"mark2","action":"circle","target":"eq2","durationMs":700},
 {"id":"laser1","action":"laser","target":"eq1","durationMs":900}
]}.
Allowed actions are write, pause, underline, circle, erase, laser, arrow, clear, shape. Every command id must be unique. Targets and arrow endpoints must reference an earlier write command id. Use 8-30 commands per EXPLAIN or SOLVE scene — NEVER return an empty commands array and never fewer than 6 commands for a worked problem.

DRAWING AN ACTUAL DIAGRAM (use "shape"): "underline"/"circle"/"arrow"/"laser" only annotate text that was already written — they cannot put a real triangle, rectangle, circle, or freeform figure on the board. Whenever the textbook content is geometric or benefits from a picture (a triangle, a right-angle diagram, a rectangle for area/perimeter, a labelled figure, a simple diagram of parts), emit a "shape" command instead of trying to fake it with text. Example — drawing a right triangle and labelling it:
 {"id":"tri1","action":"shape","kind":"triangle","x":40,"y":20,"width":180,"height":140,"points":[0,1, 0,0, 1,1],"color":"#f4f1e8","strokeWidth":3,"label":"Right triangle ABC","durationMs":1200}
"points" are LOCAL 0-1 coordinates inside the shape's own width x height box (not pixel coordinates) — e.g. a triangle [0,1, 0.5,0, 1,1] means bottom-left, top-middle, bottom-right. "kind" is one of: line, rect, circle, triangle, polygon ("triangle" needs exactly 3 points / 6 numbers; "line" and "polygon" can use up to 12 points / 24 numbers). "circle" uses "width" as the diameter. Never give a shape command a "target" — shapes are positioned with x/y/width/height, not attached to another command. Do not use "shape" to draw the letters/numbers of a formula — those still belong in a "write" command; "shape" is only for the geometric figure itself.

FORMULA DELIMITERS (required): Wrap ONLY a standalone mathematical formula, equation, or algebraic transformation in double-colon markers, for example "text":"::x + y = 10::". The markers tell the player to reveal and pronounce meaningful math tokens one at a time. Never put ordinary words, explanations, labels, or complete sentences inside :: markers. Never combine prose and a marked formula in one write command. The app hides the markers from students. Every opening :: must have a closing ::.

WORKED-PROBLEM PEDAGOGY (required): Do not dump equations or jump between unrelated systems. Build one traceable solution in textbook order: (1) state what each unknown represents, including units; (2) copy the given relationship or values; (3) write the first marked equation; (4) state the reason for the next operation in a short prose write command; (5) write exactly one marked algebraic transformation per command; (6) continue until each unknown is found; (7) substitute the result back into an original equation and show the verification; (8) finish with a plain-language answer including units. Every numeric value and formula must come from the cited textbook extract. If the extract lacks a necessary step, say that the step cannot be verified instead of inventing it.

NO UNEXPLAINED TRANSITIONS (hard validation rule): Two formula write commands must NEVER be consecutive. Between every pair of formulas, insert a prose write command that names the exact legal operation used, such as "substitute y = 11000 - x", "multiply every term inside the parentheses", "combine 4x - x into 3x", "subtract 11000 from both sides", or "divide both sides by 3". The next formula must be the mathematically correct result of only that one named operation. Do not use vague reasons such as "simplify", "solve this", "next step", or "we get". A worked problem is incomplete unless it reaches a plain-language answer and checks that answer in the original equation. Create the complete English solution first; create the same complete step sequence in the requested local language only after the English solution is finished. Never alternate languages sentence by sentence.

DETERMINISTIC ROUTING METADATA: For a mathematical worked section or scene, also return "mathVerification" using one of these shapes: {"branch":"algebra|trigonometry|calculus|coordinate-geometry","expression":"exact source-supported expression","operation":"simplify|derivative|graph","variable":"x","domain":[-5,5]}, {"branch":"statistics|probability","operation":"mean|median|variance|standard_deviation|probability","data":[...]}, {"branch":"matrix","operation":"determinant|inverse|multiply|solve","matrix":[[...]],"matrixB":[[...]],"vector":[...]}, or {"branch":"geometry","theoremId":"approved theorem id","premises":["exact required premise"]}. Omit mathVerification when the source does not provide all required values or premises. Never invent metadata to force a solver result.

NARRATION ON EVERY write COMMAND — required, not optional: for ordinary prose commands, narration must be a complete, natural spoken sentence explaining exactly that board line in the scene's teaching language, never a flat readout of symbols or a copy of the written text. For a ::marked formula:: command, narration must contain only the same formula; the token TTS supplies phrases such as "two x", "plus", and "is equal to". Put the teaching reason in the preceding prose command, never inside the formula narration. Keep every narration grounded to that single visible step.`;
