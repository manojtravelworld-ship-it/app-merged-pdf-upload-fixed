# AI Guru Production Hardening

Implemented in this build:

1. **Global AudioPlaybackManager** — the existing classroom/doubt arbiter is now a named global manager and remains backwards-compatible through `audioSession`. Claiming a channel stops the previous channel and cancels browser speech.
2. **WebGL context-loss recovery** — Babylon.js and Three.js visual components detect `webglcontextlost` and degrade to a safe lesson-continuing fallback instead of leaving a dead canvas.
3. **Distributed rate limiting** — all `/api/*` traffic is rate-limited in middleware. Expensive AI/render/textbook routes use a tighter window. Production fails closed if Upstash/Vercel KV is missing; development may use a small in-memory fallback.
4. **Production configuration gate** — `prebuild` runs `scripts/verify-production-env.mjs` in production mode and requires central rate-limit storage plus `(removed: Visual Learning Engine_API_URL)`.
5. **Storage quota monitoring** — the root app starts `navigator.storage.estimate()` monitoring and dispatches a storage-pressure event at 80% usage.
6. **Cache cleanup** — TTS IndexedDB cache now has LRU metadata and bounded pruning; generated Manim/grounding/material local caches are also pruned under storage pressure. User textbooks, progress, bookmarks and keys are not deleted by the cleanup.
7. **Repository hygiene** — runtime JSON data, build artifacts and generated caches are ignored and the supplied data files contain no real student records.

## Production variables

- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or Vercel KV compatible names)
- `(removed: Visual Learning Engine_API_URL)`
- optionally `AI_GURU_PRODUCTION=1` for explicit staging/production enforcement
