---
summary: Workspace rule for navigating CadenceLab and keeping docs/ARCHITECTURE_MAP.md up to date.
---

# CadenceLab Agent Guidelines

## 1. Locate Features Fast
Before running broad file searches, read [`docs/ARCHITECTURE_MAP.md`](./docs/ARCHITECTURE_MAP.md) to jump straight to the exact file, symbol, and UI IDs for any functionality (score engraving, note entry/editing, audio synthesis, SoundFonts, FX/mixer, MIDI/MusicXML/WAV export, MongoDB cloud tracks, or tests).

## 2. Keep `docs/ARCHITECTURE_MAP.md` Current (Mandatory)
Whenever your task changes **where** functionality lives or adds/removes capabilities, **update [`docs/ARCHITECTURE_MAP.md`](./docs/ARCHITECTURE_MAP.md) in the same turn/PR** before finishing:
- Add new files, exported functions/classes, API routes, or UI panels/controls under the relevant feature row and module index.
- Update or remove entries when symbols are renamed, moved, or deleted (never leave stale paths or symbols).
- Keep entries concise (file path + key symbol names + 1-line responsibility) so future agents can scan them quickly.

## 3. Core Project Conventions
- **Canonical timing:** 480 PPQ (`PPQ = 480`, `STEP_TICKS = 120` = 16th note, `BAR_TICKS = 1920` in 4/4). Use helpers in `src/core/meter.ts` for variable time signatures, key changes, and bar start ticks rather than assuming fixed 1920-tick bars.
- **Undo/history:** Call `saveSnapshot()` before mutating `state` (or pass `pushHistory = true` to state/score mutators).
- **Score vs. Piano Roll selection:** Route selection edits via `getSelectionSource()` (`src/core/selection.ts`), not `state.drawerTab`.
- **Verification:** Run `npm run build` (`tsc --noEmit && tsc -p tsconfig.api.json && vite build`) and `npm test` (`vitest run`) after edits. Note that `npm run build` updates `dist/`.
