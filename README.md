# CadenceLab — Notation-First Music Studio

A modular, browser-based music composition studio built on a canonical **480 PPQ** timing engine with a warm analog hardware / archival manuscript interface.

> Note: The original single-file prototype is preserved at `cadencelab_notation_first_music_studio.html`.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

- `npm run dev` — Start Vite development server
- `npm run build` — Type-check (`tsc --noEmit`) and build production bundle to `dist/`
- `npm run preview` — Preview the production build locally
- `npm test` — Run unit tests (`vitest`) for music theory, voicings, linter, state history, and MIDI export

## Project Structure

```text
src/
├── main.ts                  # Application bootstrap, rAF loop, global shortcuts
├── styles/main.css          # Tailwind v4 + archival hardware design tokens
├── core/
│   ├── types.ts             # Canonical 480 PPQ TypeScript types
│   ├── constants.ts         # Scales, chords, drum rows, key signatures, patch presets
│   ├── theory.ts            # Pitch spelling, accidentals, voicings, Roman numerals, transpose
│   ├── blueprints.ts        # Mood blueprints & Decompose study arrangements
│   ├── state.ts             # Store, undo/redo, autosave, chord sync, mutators, drum fills
│   ├── linter.ts            # Real-time Compositional Mentor rules & smart fixes
│   └── io.ts                # 4-track MIDI binary export + JSON import/export
├── audio/
│   └── engine.ts            # Web Audio API engine (per-lane reverb sends, sidechain, voice tracking, BPM-safe clock)
├── renderers/
│   ├── scoreSvg.ts          # Vector-clef archival SVG notation with accidentals, beaming, hover preview & 4-staff editing
│   ├── stepGrid.ts          # 16-step hardware sequencer (velocity drag, ghost notes, ALL-bar indicator)
│   ├── pianoRoll.ts         # 16th-note 4-bar piano roll (multi-lane, ghost notes, scale shading, resize, playhead)
│   ├── soundLab.ts          # Perceptual XY pad, bidirectional macros, 4-block synth, ADSR+LFO SVG, presets
│   └── visualizers.ts       # HiDPI zero-crossing oscilloscope, FFT spectrum analyzer & peak meter
└── ui/
    ├── inspector.ts         # Mood blueprints, chord voicing inspector, motif mutator, Mentor linter
    ├── transport.ts         # Transport controls, LCD clock, master volume, file import/export
    └── toast.ts             # Crisp status notification stack
```

## Keyboard Shortcuts

- `Space` — Play / Stop
- `Escape` — Stop playback
- `Ctrl/Cmd + Z` — Undo
- `Ctrl/Cmd + Y` or `Ctrl/Cmd + Shift + Z` — Redo
- `A`–`K` / `W`, `E`, `T`, `Y`, `U` — Audition notes on the active Sound Lab lane (or Melody)

## Key Improvements Over the Original HTML

- **Modular TypeScript + Vite + Tailwind v4** build (no CDN dependency, strict types, Vitest test suite).
- **Notation engraving**: crisp vector SVG clefs (no missing Unicode symbols), key signatures, `4/4` time signature, sharps/flats/naturals, measure numbers, 8th-note beaming, chord second-interval offset, hover ghost note with pitch/beat readout, and direct editing on all four staves including Harmony.
- **Audio engine**: per-lane reverb sends (fixing the global reverb leak), active voice tracking for clean stops, BPM-change-safe playhead clock, selectable LFO waveforms, master volume & live peak indicator, and computer-keyboard auditioning.
- **Step Sequencer**: fixed compounding velocity drag math, undo snapshots for velocity drags, `ALL`-bar mixed-state indicators, and proper bar-tab highlighting.
- **Piano Roll**: upgraded to 16th-note resolution across C2–C6, selectable target lane (`Melody` / `Harmony` / `Bass`), ghost notes for other lanes, scale-row shading, drag-to-resize duration, and a moving playhead.
- **Sound Lab**: HiDPI canvas scaling, zero-crossing oscilloscope trigger lock, bidirectional macro ↔ synth parameter sync, LFO waveform selector, patch presets/reset, and clipped-safe ADSR envelope preview with LFO modulation indicator.
- **Mentor Linter**: expanded checks (low-interval mud, register collision, flat drum velocity, parallel 5ths/8ves, strong-beat non-scale tension, large melodic leaps) with safer one-click fixes.
- **Persistence & I/O**: JSON project import alongside export, `localStorage` autosave/restore, and optional transposition when changing key.
