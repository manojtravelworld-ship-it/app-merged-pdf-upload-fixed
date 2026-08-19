# AI Guru — 14-Defect Cure Report

Source: `1. DEFECTSEngine rebuilt per-scene instead.txt`

## 1. Engine rebuilt per scene
**Cured:** Prepared paragraph lessons now use `useClassroomEngine`, which flattens the complete lesson and constructs one `ClassroomPlaybackEngine` for the lesson. `playSceneAt()` delegates to this controller instead of creating a new paragraph engine.

## 2. Four competing playback flags
**Cured:** For paragraph lessons, `engine.mode` and `engine.currentPhase` drive the UI playback state. The legacy flags remain only for legacy scene lessons.

## 3. Scattered progress persistence
**Cured:** The persistent engine's single `onProgress` callback is the resume-state writer for prepared paragraph playback.

## 4. Manual stale-run guards
**Cured:** The persistent engine uses an `AbortController` plus generation counter. Seeking, pause and stop cancel the active action structurally.

## 5. Cursor restore at individual call sites
**Cured:** `useClassroomEngine` restores the saved paragraph cursor centrally from `playbackActionId`.

## 6. No arbitrary paragraph/page seek
**Cured:** Added `seekToParagraph()` and `seekToPage()` to the engine and hook. They cancel the current action and continue from the selected cursor without rebuilding the engine.

## 7. Conflicting closest-page direction
**Cured:** Made the product rule explicit: exact prepared page first; otherwise closest preceding prepared page. This is shared by engine page seek and the existing PDF/scene navigation behavior.

## 8. Whiteboard typed-contract mismatch
**Cured:** The engine continues to carry the compact paragraph `solve` string, while `writeBoard()` re-derives the structured whiteboard plan from the paragraph's owning scene/page. Shape/write commands remain intact.

## 9. One-directional whiteboard
**Cured:** Konva shape vertices now expose draggable control points when the board is paused, allowing triangle/polygon/line geometry to be manipulated.

## 10. Virtual Lab was narration-only
**Cured:** Added `InteractiveLab`: a linked variable control, symbolic equation and macroscopic response update together. It is deliberately deterministic and sits alongside the grounded experiment narration.

## 11. No learner/prerequisite planning
**Cured:** The curriculum planner now explicitly produces learner assumptions, likely misconceptions, prerequisites and an ordered teaching sequence before specialist generation.

## 12. QA did not repair
**Cured:** Added a targeted `repairStudyMaterial()` pass and `/api/student/study-materials/[id]/qa-repair`. Complete study-material generation automatically attempts one repair when QA remains below threshold, then re-runs QA.

## 13. No durable intermediate artifacts
**Cured:** Study-material generation now persists source/planning/draft/QA/repair artifacts. Multi-agent material runs also retain planning and QA artifacts in `agentRun.artifacts`.

## 14. 3D limited to four primitives
**Cured:** Added a `model-3d` visual type and GLTFLoader path in the existing lazy/WebGL2 renderer. Model IDs come only from an explicit curated registry with license metadata, with graceful fallback on unsupported/failed loads.

## Verification notes
- Existing architectural tests remain in the repository.
- The environment used for this patch did not have `node_modules`, so a full Next.js production build could not be executed here.
- The code changes were made directly against the supplied repository and the supplied defect report; no unrelated redesign was introduced.
