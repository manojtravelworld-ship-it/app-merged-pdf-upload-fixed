/**
 * Extracts plain text from a single PDF page using pdfjs-dist's text content API.
 * Called client-side immediately after the user picks a page, so the server gets
 * both the rendered image AND the raw text — Claude uses the image as ground truth
 * but the text gives it a head start on equations and special characters.
 *
 * Returns empty string if the PDF is scanned (no text layer) or pdfjs fails.
 */
export function textContentWithLayout(content:any):string{
    let text="";
    let previousY:number|undefined;
    let previousHeight=10;
    for(const rawItem of content.items as any[]){
      if(!("str" in rawItem)||!rawItem.str)continue;
      const y=Number(rawItem.transform?.[5]);
      const height=Math.max(1,Number(rawItem.height||previousHeight||10));
      if(previousY!==undefined&&Number.isFinite(y)){
        const verticalGap=Math.abs(y-previousY);
        if(verticalGap>Math.max(previousHeight,height)*1.7)text+="\n\n";
        else if(verticalGap>Math.max(previousHeight,height)*0.55)text+="\n";
        else if(text&&!/[\s\n]$/.test(text))text+=" ";
      }else if(text&&!/[\s\n]$/.test(text))text+=" ";
      text+=String(rawItem.str);
      if(rawItem.hasEOL)text+="\n";
      if(Number.isFinite(y))previousY=y;
      previousHeight=height;
    }
    return text.replace(/[ \t]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
}

export async function extractPageText(
  file: File,
  pageNumber: number,   // 1-based
): Promise<string> {
  try {
    const pdfjsLib = await import("pdfjs-dist");
    // Plain static file from /public — see components/PDFPagePicker.tsx
    // for the full explanation of why (CDN URL 404s on version mismatch;
    // webpack asset bundling fails Next.js's production Terser pass on
    // `import.meta` inside the emitted .mjs). Kept in sync by the
    // "postinstall" script in package.json.
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

    const arrayBuffer = await file.arrayBuffer();
    const pdf         = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const page        = await pdf.getPage(pageNumber);
    const content     = await page.getTextContent();

    // Keep page layout boundaries. Flattening every item with spaces made
    // an exact request such as "page 5, paragraph 3" impossible because
    // all visible paragraphs became one long string before ingestion.
    return textContentWithLayout(content);
  } catch {
    return "";   // fail silently — image alone is still enough
  }
}

/**
 * A page's raw extracted text, tagged with its 1-based page number.
 */
export interface PageText {
  page: number;
  text: string;
}

/**
 * Returns true when `text` looks like it stops mid-sentence rather than at a
 * natural paragraph/sentence boundary — i.e. it does NOT end with terminal
 * punctuation such as . ! ? : ; a closing quote/bracket, etc.
 *
 * Used to detect paragraphs that are split across a PDF page break, so the
 * caller can stitch/relate them instead of treating the page boundary as an
 * automatic paragraph boundary (see OpenMAIC's whole-document extraction —
 * lib/document/pdf-compat.ts there never introduces a paragraph break at a
 * page boundary in the first place).
 */
export function endsMidSentence(text: string): boolean {
  const trimmed = text.trimEnd();
  if (!trimmed) return false;
  return !/[.!?:;"'”’)\]]\s*$/.test(trimmed);
}

/**
 * Extracts every page of a PDF as plain text in ONE pdf.js document load,
 * instead of the N separate loads that calling extractPageText() in a loop
 * would cost. This is the AI-Guru analogue of OpenMAIC's whole-document
 * extraction step (lib/document/extractors/pdf.ts there hands the whole file
 * to a document-level parser instead of walking pages one at a time).
 *
 * Returns [] if the PDF can't be parsed (e.g. scanned with no text layer) —
 * callers should fall back to page-image-only teaching in that case.
 */
export async function extractDocumentPages(file: File): Promise<PageText[]> {
  try {
    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

    const arrayBuffer = await file.arrayBuffer();
    const pdf         = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    const pages: PageText[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page    = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push({ page: pageNumber, text: textContentWithLayout(content) });
    }
    return pages;
  } catch {
    return [];
  }
}

/**
 * Joins per-page text into ONE continuous document string, the way OpenMAIC's
 * parser produces a single `document-text` block instead of per-page blocks.
 *
 * A page break only becomes a paragraph break (blank line) when the previous
 * page actually ended a sentence there. When a page cuts off mid-sentence,
 * the next page's text is appended directly (with a single joining space)
 * so the paragraph-splitting step downstream sees one unbroken paragraph
 * instead of two page-sized fragments.
 *
 * Also returns `boundaries`, the offset in `text` at which each page begins,
 * so callers can still attribute any span of the merged text back to the
 * page(s) it came from (e.g. for citations).
 */
export function mergePagesIntoDocument(pages: PageText[]): {
  text: string;
  boundaries: { page: number; offset: number }[];
} {
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  let text = "";
  const boundaries: { page: number; offset: number }[] = [];

  for (const p of sorted) {
    const pageText = String(p.text || "").replace(/\r\n?/g, "\n").trim();
    if (!pageText) continue;

    if (text) {
      if (!endsMidSentence(text)) {
        text += "\n\n";               // genuine paragraph boundary
      } else if (!/\s$/.test(text)) {
        text += " ";                  // mid-sentence — stitch, don't break
      }
    }

    boundaries.push({ page: p.page, offset: text.length });
    text += pageText;
  }

  return { text, boundaries };
}

/** Maps a character offset in a merged document back to its source page. */
export function pageForOffset(
  offset: number,
  boundaries: { page: number; offset: number }[],
): number {
  let page = boundaries[0]?.page ?? 1;
  for (const b of boundaries) {
    if (b.offset <= offset) page = b.page;
    else break;
  }
  return page;
}

/**
 * Convenience for the live, single-page "Textbook mode" teaching loop
 * (app/(student)/classroom/page.tsx): extracts the requested page's text
 * PLUS, when the previous page cut off mid-sentence, a short tail of that
 * previous page so the teaching prompt can be told "you're continuing an
 * explanation, don't restart it" instead of treating each page as a fresh,
 * unrelated document (the root cause of the original bug report).
 */
export async function extractPageWithContinuity(
  file: File,
  pageNumber: number,
): Promise<{
  pageText: string;
  previousTail: string | null;
  continuesFromPrevious: boolean;
}> {
  const pageText = await extractPageText(file, pageNumber);

  if (pageNumber <= 1) {
    return { pageText, previousTail: null, continuesFromPrevious: false };
  }

  const prevText = await extractPageText(file, pageNumber - 1);
  if (!prevText) {
    return { pageText, previousTail: null, continuesFromPrevious: false };
  }

  const continuesFromPrevious = endsMidSentence(prevText);
  const previousTail = continuesFromPrevious ? prevText.trim().slice(-600) : null;

  return { pageText, previousTail, continuesFromPrevious };
}
