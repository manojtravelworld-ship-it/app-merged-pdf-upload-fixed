# AI Guru — Cinematic Interactive Textbook Engine

## Runtime pipeline

`Textbook extraction → source-grounded lesson plan → Visual Learning Engine → cinematic storyboard → source-page synchronization → Konva/AntV scene → optional Manim render → Malayalam narration`

### Runtime route

`/cinematic/run/<VISUAL_RUN_ID>`

The run ID is returned by `POST /api/visual/cinematic/create` and is backed by the lightweight Visual Learning Engine rather than a Python service.

### What is now real

- **Browser-native scenes:** the cinematic renderer receives a structured `VisualAnimationSpec` and renders the selected scene with `VisualAnimationPlayer`.
- **Visual routing:** each scene can carry an engine hint for Konva, AntV, SVG, Babylon or PhET.
- **Manim:** expensive mathematical video rendering remains an optional worker and is never required to start the classroom.
- **AntV:** existing AI Guru semantic visuals are preserved and rendered through the AntV infographic components.
- **Textbook synchronization:** scenes carry `source_page`, `source_unit`, `source_excerpt`, and `spotlight`.
- **Page attribution:** page metadata comes directly from extracted textbook pages; the visual engine does not require Python to maintain source grounding.

### Integration contract

The classroom can mount:

`<CinematicRunLesson runId={runId} textbookFile={file} initialPage={currentPage} />`

This keeps the actual PDF page synchronized with the teaching scene.

### Design goal

The application no longer embeds the full LEAP Python repository. The Visual Learning Engine deliberately implements only the scene contract needed by AI Guru. This keeps the web app portable while leaving Manim, PhET and Babylon available as specialized renderers.
