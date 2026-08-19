/**
 * Deterministic textbook compilation.
 *
 * This borrows the useful idea from BookToSkill—compile a document once
 * into small, reusable units—but keeps verbatim source text and stable
 * references instead of asking an LLM to summarize the book.
 */
export type TextbookSourceUnit = {
  sourceId: string;
  page: number;
  /** Set only when this unit was stitched across a page break — the last page it draws from. */
  pageEnd?: number;
  unit: number;
  text: string;
};

const TARGET_CHARS = 1100;
const OVERLAP_CHARS = 140;

function splitLongBlock(block: string): string[] {
  const result: string[] = [];
  let start = 0;
  while (start < block.length) {
    let end = Math.min(block.length, start + TARGET_CHARS);
    if (end < block.length) {
      const sentence = Math.max(block.lastIndexOf(". ", end), block.lastIndexOf("? ", end), block.lastIndexOf("! ", end));
      const space = block.lastIndexOf(" ", end);
      const boundary = sentence > start + 450 ? sentence + 1 : space;
      if (boundary > start + 450) end = boundary;
    }
    const text = block.slice(start, end).trim();
    if (text) result.push(text);
    if (end >= block.length) break;
    start = Math.max(start + 1, end - OVERLAP_CHARS);
  }
  return result;
}

/** Preserve real PDF/OCR paragraph and equation-line boundaries where possible. */
export function compileTextbookPage(page: number, input: string): TextbookSourceUnit[] {
  const raw = String(input || "").replace(/\r\n?/g, "\n").trim();
  if (!raw) return [];

  let blocks = raw.split(/\n\s*\n+/).map(value => value.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
  if (blocks.length <= 1) {
    const lines = raw.split(/\n+/).map(value => value.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
    blocks = [];
    let current = "";
    for (const line of lines) {
      const equationLike = /(?:=|≤|≥|∠|√|[+\-*/÷×])/.test(line) && line.length < 180;
      if (equationLike) {
        if (current) blocks.push(current);
        blocks.push(line);
        current = "";
      } else if (!current || current.length + line.length < TARGET_CHARS) {
        current = `${current} ${line}`.trim();
      } else {
        blocks.push(current);
        current = line;
      }
    }
    if (current) blocks.push(current);
  }

  const pieces = blocks.flatMap(splitLongBlock).filter(text => text.length > 1);
  return pieces.map((text, index) => ({
    sourceId: `P${Math.max(1, page)}-U${index + 1}`,
    page: Math.max(1, page),
    unit: index + 1,
    text,
  }));
}

function endsMidSentence(text: string): boolean {
  const trimmed = text.trimEnd();
  if (!trimmed) return false;
  return !/[.!?:;"'”’)\]]\s*$/.test(trimmed);
}

/**
 * Compiles a WHOLE document (every page at once) into source units, instead
 * of compiling each page in isolation the way compileTextbookPage() does.
 *
 * This is the fix for cross-page paragraph continuity: pages are merged into
 * one continuous string first — a page break only becomes a paragraph break
 * when the previous page actually ended a sentence there — and paragraph
 * splitting then runs on that continuous string. A paragraph that a PDF
 * split across pages N and N+1 is therefore captured as ONE source unit
 * instead of being torn into "P{N}-U{last}" and "P{N+1}-U{1}" with no
 * relation between them.
 *
 * Adopts the same principle OpenMAIC uses at the document-extraction layer
 * (lib/document/pdf-compat.ts there produces one `document-text` block for
 * the whole file, never per page) — adapted here to AI-Guru's pdfjs-based,
 * per-page-extracted text instead of a server-side document parser.
 *
 * Each returned unit keeps a `page` (the page the paragraph STARTS on, for
 * citation/navigation) and, when it was stitched across a page boundary, a
 * `pageEnd` showing the last page it draws from.
 */
export function compileTextbookDocument(
  pages: { page: number; text: string }[],
): TextbookSourceUnit[] {
  const sorted = [...pages]
    .filter(p => String(p.text || "").trim())
    .sort((a, b) => a.page - b.page);
  if (!sorted.length) return [];

  // 1. Merge all pages into one continuous string, only inserting a
  //    paragraph break at a page boundary when the previous page actually
  //    finished a sentence there.
  let fullText = "";
  const boundaries: { page: number; offset: number }[] = [];
  for (const p of sorted) {
    const pageText = String(p.text || "").replace(/\r\n?/g, "\n").trim();
    if (!pageText) continue;
    if (fullText) {
      if (!endsMidSentence(fullText)) fullText += "\n\n";
      else if (!/\s$/.test(fullText)) fullText += " ";
    }
    boundaries.push({ page: p.page, offset: fullText.length });
    fullText += pageText;
  }
  if (!fullText) return [];

  const pageForOffset = (offset: number): number => {
    let page = boundaries[0]?.page ?? 1;
    for (const b of boundaries) {
      if (b.offset <= offset) page = b.page;
      else break;
    }
    return page;
  };

  // 2. Split into paragraph blocks the same way compileTextbookPage() does,
  //    but tracking each block's starting offset in the merged text so it
  //    can be attributed back to a page.
  const blocks: { text: string; offset: number }[] = [];
  {
    const regex = /\n\s*\n+/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    const pushBlock = (raw: string, start: number) => {
      const leading = raw.match(/^\s*/)?.[0].length || 0;
      const value = raw.replace(/[ \t]+/g, " ").trim();
      if (value) blocks.push({ text: value, offset: start + leading });
    };
    while ((match = regex.exec(fullText))) {
      pushBlock(fullText.slice(lastIndex, match.index), lastIndex);
      lastIndex = regex.lastIndex;
    }
    pushBlock(fullText.slice(lastIndex), lastIndex);
  }

  // 3. Chunk oversized blocks (same TARGET_CHARS/OVERLAP_CHARS budget as
  //    compileTextbookPage), keeping each chunk's starting offset.
  const pieces: { text: string; offset: number }[] = [];
  for (const block of blocks) {
    const chunks = splitLongBlock(block.text);
    let cursor = block.offset;
    for (const chunk of chunks) {
      if (chunk.length > 1) pieces.push({ text: chunk, offset: cursor });
      cursor += chunk.length; // approximate — fine for page attribution
    }
  }

  return pieces.map((piece, index) => {
    const startPage = pageForOffset(piece.offset);
    const endPage = pageForOffset(piece.offset + Math.max(0, piece.text.length - 1));
    return {
      sourceId: `P${startPage}-U${index + 1}`,
      page: startPage,
      ...(endPage !== startPage ? { pageEnd: endPage } : {}),
      unit: index + 1,
      text: piece.text,
    } as TextbookSourceUnit;
  });
}
