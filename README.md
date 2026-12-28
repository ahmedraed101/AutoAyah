# AutoAyah

PWA video editor for Quran content creators. Pick ayat, a reciter, optional tafsir/translation, aspect ratio, background and audio mix — preview, queue a render, download MP4/WebM/PNG/SRT/batch ZIP.

## Quick start

```bash
cp .env.example .env
./install.sh
# → http://localhost:3737
```

### Dev

```bash
pnpm install
pnpm --filter @autoayah/core build && pnpm --filter @autoayah/data build && pnpm --filter @autoayah/media build && pnpm --filter @autoayah/templates build
pnpm dev
```

- UI: http://localhost:5173  
- API: http://localhost:3737  

## Features

- Modes: ayah, ayah + tafsir, Mushaf page (the scanned printed Madani page, with the current ayah highlighted on the scan), word highlight (real word timings only; unavailable for reciters without them), phrases (one phrase at a time as recited, with the matching translation slice; estimated timing when the reciter has no word timings)
- Aspects: 9:16, 16:9, 1:1, 4:5
- Timing: continuous or reading pause (fast/slow/very slow) + per-ayah overrides
- Mushaf-style design: ornamental surah banner, tajweed-colored Uthmani text, ayah medallion, tafsir card (light by default, dark theme available)
- Several photos and videos in turn with crossfades (by time, when each video ends, or each ayah), and preview any stock or uploaded background before choosing it
- Stock images/videos (Pexels/Unsplash/Pixabay; video backgrounds need a Pexels or Pixabay key, as Unsplash only has photos) with people filtered out: tag/keyword blocklist plus an on-device person detector (TensorFlow.js, WASM backend — no native addon)
- Audio mix: recitation (cached locally), generated ambience loops (rain, wind, ocean, forest), optional background-video sound (off by default)
- Local-first data cache; Downloads page in self-hosted mode
- SQLite render queue with SSE progress
- MCP (`POST /mcp`), OpenAPI (`/openapi.json`) and the `autoayah` CLI for AI agents
- Dark default UI, Arabic/English RTL

## Config

See [`.env.example`](.env.example). `APP_MODE=self_hosted` stores keys/projects in the DB; `hosted` stores them in the browser and can enable rate limits.

`APP_SECRET` is optional: when unset, a random one is generated on first start and kept in `data/.secret`. Set `APP_PASSWORD` to require a login. Keys already saved keep the secret they were saved with, so setting `APP_SECRET` later does not lock you out as long as `data/.secret` is still there.

## Docs

- [docs/PLAN.md](docs/PLAN.md) — full product plan  
- [AGENTS.md](AGENTS.md) — install instructions for AI tools  
- [llms.txt](llms.txt) — API cheat sheet  

## License

MIT for code. Quran text/tafsir/audio keep their original licenses — show attribution.
