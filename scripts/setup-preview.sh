#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

node -e 'const p=require("./package.json"); const major=Number(process.versions.node.split(".")[0]); if(major<20||major>=23){console.error(`AI Guru requires Node ${p.engines.node}; found ${process.version}`); process.exit(1)}'

npm ci --no-audit --no-fund
npm run doctor
printf '\nAI Guru preview is ready.\nRun: npm run preview\nOpen: http://localhost:3000/cinematic-demo\n'
