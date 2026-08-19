/** Single source of truth for the student "Create all" study-material pack. */
export const CANONICAL_STUDY_MATERIAL_PACK = [
  ["ppt", "PPT"],
  ["flashcards", "Flashcards"],
  ["quiz_bank", "MCQ"],
  ["worksheet", "Worksheet"],
  ["mind_map", "Mind Map"],
  ["interactive_book", "Interactive Book"],
  ["revision_notes", "Revision Notes"],
  ["classroom", "Whiteboard Note"],
] as const;

export type CanonicalStudyMaterialType = typeof CANONICAL_STUDY_MATERIAL_PACK[number][0];

export const CANONICAL_STUDY_MATERIAL_COUNT = CANONICAL_STUDY_MATERIAL_PACK.length;
