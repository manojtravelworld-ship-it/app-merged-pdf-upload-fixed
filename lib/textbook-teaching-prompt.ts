/**
 * Builds the user-prompt text for teaching one textbook page.
 *
 * This used to be duplicated almost verbatim in both
 * app/(student)/classroom/page.tsx (the BYOK client path) and
 * app/api/textbook/route.ts (the server path) — a classic place for the two
 * to quietly drift apart. Centralised here, and extended with the
 * `previousTail`/`continuesFromPrevious` continuity context (see
 * lib/client/pdf-text.ts's extractPageWithContinuity()): when the previous
 * page cut off mid-sentence, the model is explicitly told it's continuing
 * an explanation rather than starting fresh on an unrelated page — the
 * direct fix for "the AI doesn't naturally move from one paragraph to
 * another" across a PDF page break.
 */
export function buildTextbookPagePrompt(
  page: number | string,
  totalPages: number | string,
  pageText: string,
  previousTail?: string | null,
  continuesFromPrevious?: boolean,
): string {
  const textContext = pageText?.trim()
    ? `\n\nExtracted text from this page (may contain artefacts — the image is ground truth):\n"""\n${pageText.slice(0, 3000)}\n"""`
    : "";

  const continuityContext = continuesFromPrevious && previousTail?.trim()
    ? `\n\nNOTE: The last paragraph on the PREVIOUS page was cut off mid-sentence and continues onto this page. Here is how it ended, for context only — do NOT re-teach or re-explain it, just carry the explanation forward naturally from where it left off:\n"""\n${previousTail.slice(0, 600)}\n"""`
    : "";

  return `Please teach the maths on page ${page} of ${totalPages} from this textbook.${textContext}${continuityContext}`;
}
