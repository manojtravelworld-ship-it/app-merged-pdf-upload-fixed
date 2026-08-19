# AI Guru — Preview Runtime Repair

This package keeps the existing AI Guru + Visual Learning Engine + AntV + Manim architecture intact. The repair is focused on reproducible dependency/runtime setup for the web preview.

## What was repaired

- Removed the unused native `canvas` package from the web application's direct dependencies. The UI uses browser Canvas/Konva/PDF.js; Next.js is configured to externalize an optional Node `canvas` reference if a transitive package asks for it.
- Regenerated `package-lock.json` after the dependency change.
- Added Node/npm engine constraints and a pinned npm package manager declaration.
- Added `.npmrc` with reproducible, CI-friendly npm defaults.
- Added `npm run doctor` to validate the preview-critical files and lockfile consistency.
- Added `npm run preview` as the canonical local preview command.
- Added `scripts/setup-preview.sh` for one-command setup.
- Added `Dockerfile.preview` for a clean Node 20 preview environment.
- Preserved `/cinematic-demo` and the existing Visual Learning Engine API integration. `Visual Learning Engine: browser-native; no Visual Learning Engine_API_URL is required.

## Local preview

```bash
npm run doctor
npm ci
npm run preview
```

Then open:

`http://localhost:3000/cinematic-demo`

## Visual Learning Engine generation

Set `Visual Learning Engine: browser-native; no Visual Learning Engine_API_URL is required.

## Production build

The existing production guard intentionally requires the production configuration, including `Visual Learning Engine: browser-native; no Visual Learning Engine_API_URL is required.
