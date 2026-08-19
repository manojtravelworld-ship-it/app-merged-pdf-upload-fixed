# AI Guru — LEAP Runtime Removal & Visual Learning Engine Migration
Date: 2026-08-17

## Executive decision
The full LEAP Python repository has been removed from the AI Guru runtime and is no longer a critical-path dependency.

The application now uses a lightweight browser-native **Visual Learning Engine (VLE)** for lesson scene planning and playback. This keeps the existing AntV, Konva, Manim, PhET and Babylon capabilities available without requiring the LEAP Python service.

## Removed from the critical path
- `services/leap-backend/` and its Python requirements/Docker image
- `LEAP_API_URL` production requirement
- Docker Compose LEAP service and `depends_on`
- `/api/leap/*` proxy routes
- LEAP-specific client orchestration module
- LEAP-specific player naming in the active teaching path

## Added
- `lib/visual-learning-types.ts` — shared scene contract
- `lib/visual-learning-engine.ts` — lightweight server-side scene planner
- `lib/visual-learning-engine-client.ts` — browser client
- `/api/visual/spec` — browser-native visual-spec endpoint
- `/api/visual/cinematic/create` — cinematic lesson creation endpoint
- `/api/visual/cinematic` — cinematic lesson retrieval endpoint
- `components/visual/VisualAnimationPlayer.tsx` — reusable Konva timeline player
- `tests/visual-engine.test.ts`

## Runtime architecture
Textbook/RAG
→ Lesson explanation
→ Visual Learning Engine
→ scene specification
→ AntV / SVG / Konva / Babylon / PhET as appropriate
→ optional Manim worker for expensive mathematical video rendering
→ Classroom player

Python is therefore optional and isolated to Manim rendering only. A normal web deployment does not need the LEAP Python repository.

## Important limitation
The lightweight VLE is intentionally not a byte-for-byte reimplementation of LEAP. It preserves the useful contract — source-grounded scenes, object/action timelines, page attribution and renderer routing — while avoiding LEAP's Python dependency graph.

## Verification
Source audit confirms:
- no active `LEAP_API_URL` references in TypeScript/JavaScript runtime code
- no `/api/leap/*` runtime routes
- no `services/leap-backend` directory
- Docker Compose contains only the AI Guru service
- the new VLE has a dedicated regression test

A full `next build` was not claimed in this environment because the uploaded project does not contain installed npm dependencies and external package installation is unavailable. The ZIP is therefore source-repaired and dependency-structure audited, not falsely marked as production-build verified.

## Size impact
The removed LEAP backend contained **98 files / 2,246,779 bytes** in the source archive. It is no longer shipped with AI Guru.
