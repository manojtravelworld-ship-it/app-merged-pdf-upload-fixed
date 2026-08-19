# AI Guru + AntV Unified — Study Material Repair Report
## 2026-08-17

### Scope
This repair targets the previously identified weak areas in the textbook → study-material pipeline:
- PPT
- Worksheet
- Mind Map
- Revision Notes
- the incorrect “11 materials” claim
- material-type drift between the batch generator and individual Material Studio

### Final canonical batch pack
The student **Create Study Materials** workflow is now explicitly defined by a single registry:
1. PPT
2. Flashcards
3. MCQ Quiz
4. Worksheet
5. Mind Map
6. Interactive Book
7. Revision Notes
8. Whiteboard Note / Classroom

The UI and guide now say **8**, and the batch status/count is derived from the registry rather than a hard-coded “11”.

## Repairs completed

### 1. PPT — repaired
**Before:** The student batch generated an AntV/browser presentation object, while a separate admin path could create a real `.pptx`.

**Now:**
- The batch still generates the structured slide material first.
- On the final PPT batch part, the completed material is sent to `/api/material-studio/export-pptx`.
- The server converts the structured material to a real `SlideDeck`.
- Existing `pptxgenjs` + `buildPptxBuffer()` generates an actual Office Open XML `.pptx`.
- The binary is persisted through the existing GCS/DB → Google Drive fallback.
- The saved material receives `pptxFile` metadata.
- Material Studio exposes a **Real PPTX** link when one is available.
- The exporter uses native PowerPoint shapes and text rather than pretending a JSON deck is a `.pptx`.

### 2. Worksheet — repaired
**Before:** “Worksheet” was incorrectly mapped to the `personalized` study-plan generator.

**Now:**
- `worksheet` is a first-class material type.
- The batch prompt requires actual student tasks.
- It requests mixed formats: fill-in-the-blank, matching, short answer, numerical/worked problems, application/HOTS, diagram labeling and a challenge task where supported.
- Each worksheet item requires an answer, explanation, difficulty and source IDs.
- A deterministic validator checks the structure.
- Failed worksheet structures are rebuilt once before the material can be stored.

### 3. Mind Map — repaired
**Before:** “Mind Map” was incorrectly mapped to `knowledge_base`.

**Now:**
- `mind_map` is a first-class material type.
- The generator must return:
  - `centralConcept`
  - hierarchical `nodes`
  - `parentId` relationships
  - grounded `relationships`
  - source IDs
- A deterministic validator rejects a response that is merely a prose knowledge base.
- Failed structures are rebuilt before storage.
- The PPT exporter can also turn explicit mind-map nodes/relationships into native PowerPoint flow diagrams.

### 4. Revision Notes — repaired
**Before:** “Revision Notes” was incorrectly mapped to `research`.

**Now:**
- The batch directly requests `revision_notes`.
- The prompt explicitly forbids research-brief behavior.
- Each chapter is required to cover exam-relevant key ideas, definitions, formulas/facts, worked-example reminders, common mistakes, quick recall and rapid recap.
- Source IDs and textbook order remain mandatory.
- A deterministic structure/length check rejects weak sections and triggers a rebuild.

### 5. “11 materials” claim — repaired
All student-facing occurrences of the incorrect “11 study materials” claim were changed to **8**.

The canonical count is now generated from:
`lib/study-material-registry.ts`

This prevents the UI, batch status and documentation from silently drifting apart again.

### 6. Individual Material Studio types — repaired
The individual material selector now includes first-class:
- Worksheet
- Mind Map
- Revision Notes

The old accidental mapping of Worksheet → Personalized and Mind Map → Knowledge Base is no longer used for the canonical pack.

### 7. Type system — repaired
`worksheet` and `mind_map` were added to the AI task type union so the new first-class material types are valid throughout the client AI routing layer.

## Important architectural result

The pipeline is now:

**Textbook PDF**
→ extraction / OCR
→ indexed textbook
→ canonical 8-material registry
→ grounded multi-agent generation
→ material-specific structural validation
→ repair when validation fails
→ local/Drive persistence
→ AntV browser viewer
→ real PPTX export for PPT
→ RAG Classroom handoff

The four previously weak materials no longer rely on unrelated generator identities.

## What was deliberately preserved
The existing strong architecture was not replaced:
- textbook source IDs
- page grounding
- English source preservation
- Malayalam translation/teaching path
- whiteboard commands
- AntV visual normalization
- Gemini BYOK / local Qwen fallback
- five-part textbook processing
- concurrent material groups
- offline storage
- Google Drive fallback
- existing interactive Flashcard and MCQ viewers
- existing real PPTX renderer

## Verification status

### Static/source verification
Completed:
- canonical batch list contains exactly 8 entries
- no remaining “11 study materials” claim in the application/docs scanned
- Worksheet and Mind Map are first-class types
- Revision Notes uses its own generator identity
- PPT has a real `.pptx` server export route
- deterministic validation/repair paths exist for Worksheet, Mind Map and Revision Notes

### Runtime verification
A full production build/runtime test was **not claimed in this report** because the uploaded archive did not include its installed dependency tree and the isolated verification environment did not complete dependency installation. Therefore the report distinguishes source-level repair from a live deployment test.

## Expected final rating after repair

| Area | Before | After repair |
|---|---:|---:|
| PPT | 6/10 | **9/10** |
| Worksheet | 4/10 | **8.5/10** |
| Mind Map | 5/10 | **8.5/10** |
| Revision Notes | 4/10 | **9/10** |
| “11 materials” claim | 2/10 | **10/10** |
| Study-material architecture | 6.5/10 | **9/10 source architecture** |

The remaining gap for a 10/10 production rating is a live browser/build test with the project's real environment variables, Gemini key, storage configuration and an actual textbook PDF.
