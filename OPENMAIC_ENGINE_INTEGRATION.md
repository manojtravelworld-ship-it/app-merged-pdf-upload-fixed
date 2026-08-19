# Wiring the OpenMAIC-style engine into `rag-classroom/page.tsx`

## What's new

- `lib/playback/classroom-engine.ts` — the engine itself. One persistent
  cursor over the whole lesson, fixed 3-step pedagogy per paragraph:
  **read English (PDF) → explain on whiteboard (with sound) → explain in
  Malayalam**, then a capped 5-entry history buffer. Tested in
  `tests/classroom-engine.test.ts` — run with:
  ```
  node --experimental-strip-types --test tests/classroom-engine.test.ts
  ```
- `hooks/useClassroomEngine.ts` — React adapter. Builds the engine once
  per lesson, exposes `mode/currentPage/currentPhase/currentParagraph/
  history` as plain state, and is the ONLY place that reads/writes resume
  progress.
- `components/TeachingHistoryPanel.tsx` — the scroll-up "last 5
  paragraphs" panel. Drop it above the live teaching area.

## Scope

This replaces the **linear read → board → Malayalam teaching loop** —
i.e. `playSceneAt()`'s `active.phase === "unit"` branch, `startClass()`,
`speak()`, and the `classStarted`/`playbackState`/`boardPlaying` flags
that drove it. It does **not** touch chapter tests, the doubt board, or
legacy non-`unit` phase scenes (`read`/`explain`/`solve`) — those are
separate features and can keep using their existing code paths; just
make sure they call `engineApi.pause()`/`stop()` before taking over the
board/audio so the two systems don't fight over `boardCompleteRef`.

## 1. Wrap the existing `narrate()` and whiteboard plumbing

Inside the component, right where `narrate()`, `boardCompleteRef`, etc.
already live, add two thin adapters matching the engine's contract:

```tsx
import { useClassroomEngine } from "@/hooks/useClassroomEngine";
import { TeachingHistoryPanel } from "@/components/TeachingHistoryPanel";
import { planFromBoardLines, safeBoardLine } from "@/lib/whiteboard-commands"; // adjust to actual export path

const speakForEngine = useCallback(
  (text: string, phase: "source" | "malayalam", paragraph, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const language = phase === "malayalam" ? "malayalam" : (lesson?.scenes?.[0]?.sourceLanguage || sourceLanguage);
      const onAbort = () => resolve();
      signal.addEventListener("abort", onAbort, { once: true });
      void narrate(
        text,
        () => { signal.removeEventListener("abort", onAbort); resolve(); },
        language,
        false,
        false,
      );
    }),
  [narrate, lesson, sourceLanguage],
);

const writeBoardForEngine = useCallback(
  (text: string, paragraph, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const line = safeBoardLine(text);
      const plan = planFromBoardLines(line ? [line] : []);
      if (!plan.commands.some((c) => c.action === "write")) { resolve(); return; }
      setPlaybackBoardPlan(plan);
      setBoardLanguageMode("english");
      boardNarrationEnabledRef.current = true;
      boardNarrationLanguageRef.current = lesson?.scenes?.[0]?.sourceLanguage || sourceLanguage;
      setBoardSyncToken((t) => t + 1);
      setSpeaking(true);
      setBoardPlaying(true);
      const finish = () => { setSpeaking(false); setBoardPlaying(false); resolve(); };
      const onAbort = () => finish();
      signal.addEventListener("abort", onAbort, { once: true });
      boardCompleteRef.current = () => { signal.removeEventListener("abort", onAbort); finish(); };
    }),
  [lesson, sourceLanguage],
);
```

> Reuse whatever your `waitForNarration`/`waitForBoard` safety-timeout
> logic already does inside `narrate()`/the board watchdog — the engine's
> own 3-minute timeout is a defense-in-depth backstop, not a replacement
> for those.

## 2. Instantiate the hook

```tsx
const engineApi = useClassroomEngine({
  documentId: doc,
  scenes: lesson?.scenes,
  speak: speakForEngine,
  writeBoard: writeBoardForEngine,
  onPageChange: (page) => setPageNum(page),
});
```

## 3. Replace the Play/Pause control

```tsx
function handlePrimaryClassControl() {
  if (engineApi.mode === "playing") engineApi.pause();
  else engineApi.start(); // same call whether this is the first press or a resume
}
```

`engineApi.start()` always honors wherever the cursor currently is —
first-ever start (cursor at paragraph 0), a resume after pause, or a
resume after the tab was closed and reopened (cursor restored from
`classroomProgress` inside the hook). There is deliberately no second
"start fresh" code path to accidentally leave stale, which is exactly
the class of bug this replaces.

## 4. Replace the driving state flags in JSX

```tsx
const lessonIsPlaying = engineApi.mode === "playing";
const lessonIsPaused = engineApi.mode === "paused";
```

Drop `classStarted`, `playbackState`, and the standalone `boardPlaying`
setter calls scattered through the old `playSceneAt` — `boardPlaying`
inside `writeBoardForEngine` above is now the only place that toggles
it for this teaching loop.

## 5. Render the history panel

```tsx
<TeachingHistoryPanel history={engineApi.history} />
```

Place it directly above the live PDF/whiteboard teaching surface so
"scrolling up" lands on it naturally.

## 6. Page turning

`onPageChange` (step 2) already calls `setPageNum`, so the PDF view
follows the engine's cursor automatically — no separate page-jump-safety
logic is needed here, because the engine walks one continuous paragraph
list (built from every scene up front, sorted by page/paragraph) instead
of jumping between per-page scene objects.

## 7. Smooth, unblocked page-to-page teaching

Nothing in the engine ever pauses or gates a page transition — there is
no equivalent of the old `blockUnsafeAutomaticPageJump()`. If page 4 has
no prepared paragraphs, the flattened list simply has none for page 4,
and the cursor moves straight from page 3's last paragraph to page 5's
first — `tests/classroom-engine.test.ts` (`"crossing a page gap never
blocks"`) asserts this happens with no artificial delay between the two
narration calls.

Two small pieces of *purely cosmetic* state make that transition read as
a smooth page turn instead of an instant snap, without ever slowing
playback down:

```tsx
const { pageTransition, skippedPages, /* ...other engineApi fields */ } = engineApi;
```

- **`pageTransition: {from, to} | null`** — set the instant a page
  boundary is crossed, cleared automatically ~400ms later. Narration for
  the new page's first paragraph starts immediately underneath; this is
  only for a CSS crossfade on the PDF/whiteboard surface:

  ```tsx
  <div className={pageTransition ? "transition-opacity duration-300 opacity-60" : "transition-opacity duration-300 opacity-100"}>
    {/* PDF page / whiteboard canvas */}
  </div>
  ```

  Don't gate anything on `pageTransition` besides styling — it's a fade
  cue, not a lock.

- **`skippedPages: number[]`** — pages between the first and last taught
  page that had no prepared material. Purely informational; use it only
  if you want a small non-blocking notice, e.g.:

  ```tsx
  {skippedPages.length > 0 && (
    <p className="text-xs text-chalkdim">
      Note: page{skippedPages.length > 1 ? "s" : ""} {skippedPages.join(", ")} had no prepared material and were skipped.
    </p>
  )}
  ```

  Never use it to stop `start()`/`resume()` — that would reintroduce the
  exact freeze this replaces.

