# AI Guru Classroom Voice ↔ Whiteboard Synchronization Repair

## Objective

The classroom must behave like a human teacher:

1. Read the exact English paragraph from the uploaded PDF.
2. Explain that paragraph in English on the whiteboard.
3. Keep the teacher's spoken English words synchronized with the visible whiteboard words.
4. Show the concept's grounded diagram/picture/chart alongside the explanation.
5. Then speak the faithful Malayalam translation of the same paragraph.
6. Keep the exact same diagram/chart and the completed English whiteboard visible during the Malayalam pass; do not regenerate or substitute a second visual.
7. Move to the next paragraph and repeat.

## Root cause found

The prepared classroom path already had the high-level order `source -> board -> malayalam`, but several data/runtime details could break the intended experience:

- The generated `content` field was instructed to be Malayalam, while `sourceTranslation` was also Malayalam. There was no clean English teacher-explanation contract.
- `buildTeachingUnits()` did not preserve a separate English explanation field.
- The prepared teaching pack could select Malayalam content as the whiteboard script for legacy/generated materials.
- The browser-native VLE/Manim components could replace the synchronized Konva whiteboard. In the VLE path there was no guaranteed parent-level narration callback, so the visual could advance without matching classroom voice.
- During Malayalam playback the board/visual state was not explicitly treated as the same completed English visual.

## Changes made

### 1. New classroom content contract

For newly generated classroom material:

- `sourceText` = exact English PDF excerpt.
- `content` = English teacher explanation.
- `sourceTranslation` = faithful Malayalam translation of that exact excerpt.
- Whiteboard command text = English text used by the teacher voice.
- `command.narration` must not be a different/longer sentence than `command.text`.

### 2. Paragraph teaching units

`lib/paragraph-units.ts` now preserves:

- `source`
- `englishExplanation`
- `solve` (English whiteboard script)
- `explanation` (Malayalam translation)

Explicit paragraph/source pairs remain grounded to the textbook.

### 3. Prepared teaching pack

`lib/prepared-teaching-pack.ts` now:

- chooses an English explanation only when it is actually English;
- rejects Malayalam as the English board script;
- falls back safely to the exact source rather than silently putting Malayalam on the English board;
- passes the English explanation into paragraph units.

### 4. Playback sequence

`lib/playback/classroom-engine.ts` continues to use one persistent cursor and now documents/enforces the intended pedagogical sequence:

`source -> board -> malayalam`

The board step is explicitly the English board explanation and the Malayalam step is the faithful translation while the same visual remains mounted.

### 5. Whiteboard/audio synchronization

The live classroom whiteboard now uses `WhiteboardCommandEngine` as the authoritative synchronized renderer during teaching.

This is deliberate: the board command engine already has word-boundary-aware TTS synchronization. The VLE/Manim visual renderers remain available elsewhere as optional visual/cinematic infrastructure, but they no longer replace the authoritative classroom whiteboard during the voice-critical teaching pass.

This prevents a visual animation from running without the matching voice.

### 6. Same diagrams/charts during Malayalam

The visual card is derived from the same prepared scene/paragraph and is not rebuilt when the classroom switches from English board explanation to Malayalam translation.

The Malayalam callback explicitly keeps the English whiteboard/visual state mounted and does not switch to a second Malayalam board plan.

## Final intended runtime

```text
PDF paragraph
    ↓
Read exact English source aloud
    ↓
English explanation
    ↓
Whiteboard writes the exact spoken board text
    ↓
Grounded diagram / picture / graph remains paired
    ↓
Malayalam translation of the same source
    ↓
Same diagram / graph + completed board remain visible
    ↓
Next paragraph
```

## Important regeneration requirement

Existing study-material packs created under the older contract may contain Malayalam in `content`. The repaired prepared-pack loader rejects Malayalam as the English board script, but the best result is to **recreate the study-material pack after updating the application**. New generation will use the corrected English-content + Malayalam-translation contract.

## Verification

Performed source-level checks:

- Balanced-brace sanity checks passed for all modified TypeScript/TSX files.
- The new classroom sequence regression test was added.
- A direct Node test attempt was made, but this source archive does not have the TypeScript module-resolution/runtime dependencies installed, so Node's test runner could not resolve extensionless TypeScript imports.
- A full Next.js typecheck/build could not be executed because `node_modules` is not present in the supplied archive/environment.

Therefore this report distinguishes **source-level repair** from a production build claim.
