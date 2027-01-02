# CadenceLab Architecture & Feature Map

Fast lookup guide for finding where every feature, UI element, audio engine, and API route is implemented.  
**Rule for agents:** When you add, move, rename, or remove functionality, update the relevant table/section here before finishing.

---

## 1. Quick Feature Lookup (Find Code by Task)

| Functionality | Primary File(s) | Key Symbols / Anchors |
| :--- | :--- | :--- |
| **App bootstrap & main render loop** | `src/main.ts`, `src/templates/mountShell.ts` | `mountAppShell`, `renderAll`, `animLoop` |
| **Toolbar/view sync, selection actions, global controls & keyboard shortcuts** | `src/ui/toolbarSync.ts`, `src/ui/selectionActions.ts`, `src/ui/globalControls.ts`, `src/ui/shortcuts.ts` | `syncModeView`, `syncEntryToolbarUI`, `syncMuteSoloUI`, `applyDurationToSelection`, `applyAccidentalToSelection`, `runSelectionAction`, `bindGlobalControls`, `bindKeyboardAndZoomShortcuts` (`Alt+M` unmute all, `Alt+S` unsolo all) |
| **HTML shell, partials, modals, toolbars & element IDs** | `index.html`, `src/templates/mountShell.ts`, `src/templates/*.html` (`header.html`, `tracksSidebar.html`, `scoreStage.html`, `soundLabStage.html`, `mixerStage.html`, `inspectorSidebar.html`, `bottomDrawer.html`, `studioModals.html`, `cloudModals.html`) | `#app-shell`, `#stage-score`, `#selection-bar`, `#note-inspector-panel`, `#stage-soundlab`, `#stage-mixer`, `#bottom-drawer`, `#library-modal` |
| **Score layout geometry, systems & engraving helpers** | `src/renderers/scoreLayout.ts`, `src/renderers/scoreDraw.ts` | `getScoreSystems`, `getScoreZoomScale`, `getBarCenterX`, `isCenteredWholeEventInBar`, `xForBarNoteTick`, `renderScoreSVG`, `findNoteAtSvgPoint`, `resolveStemUp`, `resolveCurveDir`, `resolveChordTieDir`, `drawPitchedStaffNotes` (shared stems, split chord tie crescents, cross-system half-arch ties & second-interval offsets on all pitched tracks), `drawRhythmStaffNotes`, `updateScorePlayhead` |
| **Vector clefs, key/time sigs, rests, articulations & rings** | `src/renderers/scoreGlyphs.ts` | `drawClef`, `drawKeySignature`, `drawKeySignatureChange`, `drawTimeSignature`, `drawRestGlyph`, `drawArticulations`, `drawOrnament`, `drawSelectionRing` |
| **Score mouse interactions, hover targets & note/staff context menus** | `src/renderers/scoreSvg.ts`, `src/renderers/scoreTargets.ts`, `src/renderers/scoreContextMenu.ts` | `bindScoreInteractions`, `toggleNoteNames`, `detectStackTargetInBar`, `detectInsertGapInBar`, `computeDropTarget`, `openNoteContextMenu`, `openStaffContextMenu` |
| **Section strip, chord row, lane headers & bar context menu** | `src/renderers/scoreTimeline.ts`, `src/renderers/scoreLaneHeaders.ts`, `src/renderers/scoreBarMenu.ts` | `renderSectionStrip`, `renderChordTrack`, `renderLaneHeaders`, `renderScoreTrackActions`, `syncScoreSystemsShell`, `openBarContextMenu`, `animateAndRemoveBar`, `animateAndRemoveTrack` |
| **Note selection, active score track & bar-range selection state** | `src/core/selection.ts` | `selectedNoteIds`, `getPointerTool`, `getEffectivePointerTool`, `setShiftDrawActive`, `getActiveScoreTrackKey`, `setActiveScoreTrackKey`, `getSelectionSource`, `setSelectionSource`, `getSelectedNotes`, `getSelectedBarRange`, `setSelectedBarRange`, `getPlaybackBarRange` |
| **Sequential bar entry, bar reflow, score duration/delete, insert/move, quick chords & markings** | `src/core/scoreOps.ts` (barrel), `src/core/scoreReflow.ts`, `src/core/scoreNoteEdits.ts`, `src/core/scoreChords.ts`, `src/core/scoreMarkings.ts` | `getNextSequentialSlotInBar`, `placeSequentialNoteInBar`, `reflowBarVoice`, `repairAllPitchedBars`, `deleteNotesOnScore`, `applyScoreDurationMutation`, `insertEventBeforeNote`, `insertEventAfterNote`, `moveEventsToSlot`, `getAdjacentNoteId`, `buildChordOnSelectedNotes`, `stackNoteOnTick`, `harmonizeSelectedNotes`, `moveSelectedNotes`, `setTimeSignature`, `setKeySignatureChange`, `setTempoChange`, `setBarline`, `toggleRepeatStart`, `setVolta`, `setNavMarker`, `addDynamicMark`, `addHairpin`, `addTextMark`, `setNoteAccidental`, `toggleEnharmonicSpelling`, `toggleNoteTie`, `toggleNoteSlur`, `toggleNoteArticulation`, `setNoteOrnament`, `setNoteLyric`, `setNoteVoice` |
| **Bar add/insert/delete/move/duplicate & note/bar/track-measure clipboard** | `src/core/arrangement.ts` | `addBars`, `insertBarsAt`, `deleteBarRange`, `moveBarRange`, `duplicateBarRangeAt`, `buildFullSongArrangement`, `copyNotes`, `cutNotes`, `pasteNotes`, `duplicateNotes`, `deleteNotesByIds`, `copyBarRange`, `pasteBarRange`, `copyTrackBarRange`, `pasteTrackBarRange`, `clearTrackBarRange`, `hasTrackBarClipboard`, `getTrackBarClipboardInfo` |
| **Variable meter, key changes, tempo ramps, dynamics & repeats** | `src/core/meter.ts` | `getBarTimeSig`, `getBarDurationTicks`, `getBarStartTick`, `getSongTotalTicks`, `getBarAtTick`, `getBarKeyMode`, `getBarTempo`, `getDynamicVelocityAtTick`, `expandPlaybackBarOrder`, `classifyDurationTicks`, `getEffectiveEntryDuration` |
| **Pitch spelling, chords, Roman numerals, scale steps & melody classification** | `src/core/theory.ts` | `spellMidiForKey`, `applyAccidentalToMidi`, `toggleEnharmonicOfNote`, `buildChordPitches`, `formatChordSymbol`, `computeRoman`, `classifyMelodyNote`, `diatonicStepToMidiInKey`, `moveMidiByScaleSteps`, `mapMidiBetweenKeys` |
| **Key/project transforms, Euclidean drums & mentor linter fixes** | `src/core/transforms.ts` | `changeProjectKey`, `transposeProject`, `applyChordProgression`, `applyEuclideanDrumRow`, `quantizeTrackNotes`, `humanizeTrackNotes`, `legatoTrackNotes`, `scaleSnapTrackNotes`, `shiftTrackOctave`, `invertMelody`, `retrogradeMelody`, `generateBar4Fill`, `applyLinterFix` |
| **Central state store, undo/redo, chord sync, tracks & serialization** | `src/core/state.ts` | `state`, `createInitialState`, `serializeState`, `applySerializedProject`, `saveSnapshot`, `undo`, `redo`, `syncBarFromChord`, `addCoreTrack`, `removeCoreTrack`, `addExtraTrack`, `removeExtraTrack`, `setTrackInstrument`, `renameTrack`, `moveTrackInOrder`, `getMuteSoloCounts`, `clearAllMutes`, `clearAllSolos`, `getTrackDisplayName`, `getTrackInstrumentLabel`, `getTrackCustomName`, `getTrackSubLabel`, `loadBlueprintIntoState`, `resetToEmptySheet`, `persistToLocalStorage`, `restoreFromLocalStorage` |
| **All TypeScript domain interfaces & patch/state schemas** | `src/core/types.ts` | `AppState`, `SerializedProject`, `NoteEvent`, `ChordEvent`, `PitchedTrack`, `RhythmTrack`, `SynthPatch`, `ChannelMixer`, `MasterBusSettings`, `InstrumentDef` |
| **Constants, scales, chord intervals, drum rows & keyboard map** | `src/core/constants.ts` | `PPQ`, `BAR_TICKS`, `MAX_BARS`, `STEP_TICKS`, `SCALES`, `CHORD_INTERVALS`, `DRUM_ROWS`, `DRUM_KITS`, `CHORD_PROGRESSIONS`, `KEYBOARD_NOTE_MAP`, `makeSynthPatch` |
| **Instrument definitions, MIDI ranges & GM programs** | `src/core/instrumentsData.ts`, `src/core/instruments.ts` | `INSTRUMENTS` (full orchestra + jazz band + synths), `INSTRUMENT_FAMILIES`, `DEFAULT_INSTRUMENT_IDS`, `getInstrumentById`, `isMidiInRange`, `fitMidiToRange` |
| **Starter templates / blueprints** | `src/core/blueprints.ts` | `BLUEPRINT_DESCRIPTIONS`, `buildBlueprint` |
| **Compositional mentor linter rules** | `src/core/linter.ts` | `runLinter` |
| **Piano roll & automation lane** | `src/renderers/pianoRoll.ts`, `src/core/automation.ts` | `renderPianoRoll`, `updatePianoRollPlayhead`, `AUTO_PARAMS`, `evaluateAutomation`, `upsertAutomationPoint` |
| **Step sequencer & per-pad drum synth editor** | `src/renderers/stepGrid.ts` | `renderStepGrid`, `highlightPlayingStep`, `syncDrumSynthBar`, `bindDrumSynthBar` |
| **Live Web Audio playback engine, channel strips & master FX** | `src/audio/engine.ts` | `audioEngine` (`ensureInit`, `start`, `stop`, `triggerTrackNote`, `auditionNote`, `recordLiveNote`, `syncChannelStrip`, `syncMasterFX`) |
| **Multi-engine Web Audio synthesizer & reverb impulses** | `src/audio/synthVoices.ts` | `synthesizeSynthVoice`, `buildReverbImpulse`, `getDelaySeconds` |
| **Physical/acoustic instrument synthesis models** | `src/audio/acousticModels.ts`, `src/audio/acousticConfigs.ts`, `src/audio/acousticWaves.ts` | `isAcousticModelActive`, `isDefaultInstrumentEngine`, `buildAcousticVoice`, `buildRealisticPluckBuffer`, `PLUCK_CONFIGS`, `MODAL_CONFIGS`, `BOWED_CONFIGS`, `BRASS_CONFIGS` |
| **Sampled SoundFonts (MusyngKite / FluidR3_GM) & RMS loudness normalization** | `src/audio/soundfontStore.ts` | `soundfontStore`, `playSoundfontVoice`, `computeSoundfontMakeupGain`, `INSTRUMENT_SOUNDFONT_MAP` |
| **Local SoundFont 2 (`.sf2`) parser, lazy sample streaming & per-instrument overrides** | `src/audio/sf2Parser.ts`, `src/audio/sf2Store.ts`, `src/ui/sf2Modal.ts` | `parseSf2ArrayBuffer`, `parseSf2Blob`, `resolveSf2Zones`, `readSf2SampleSlice`, `sf2Store`, `playSf2Voice`, `openSf2Modal`, `renderSf2Modal` (`#sf2-modal`, `#btn-sl-sf2-manager`) |
| **Drum kit synthesis** | `src/audio/drumVoices.ts` | `getDrumKit`, `synthesizeDrumVoice` |
| **Channel EQ/drive/bitcrush/compressor rack** | `src/audio/fxRack.ts` | `buildChannelFXRack`, `applyChannelFXSettings`, `computeEqCurvePoints`, `makeDriveCurveByMode` |
| **Arpeggiator expansion, ping-pong delay & expressive timing** | `src/audio/audioRouting.ts` | `expandArpEvents`, `scheduleExpressiveNote`, `buildPingPongDelay` |
| **Wavetables, vowel formants, colored noise & wavefolder** | `src/audio/wavetables.ts` | `buildWavetableFrames`, `getPeriodicWavetables`, `getMorphedFormants`, `getLfoRateHz`, `makeWavefoldCurve` |
| **Custom user audio sampler** | `src/audio/samplerStore.ts` | `samplerStore` |
| **Web MIDI keyboard input** | `src/audio/midiInput.ts` | `midiInput` |
| **Offline WAV mixdown & stem bounce** | `src/audio/offlineRender.ts`, `src/audio/wavEncode.ts` | `renderSongToWavOffline`, `encodeWavBytes` |
| **Sound Lab UI (macros, ADSR, engines, mini piano, patch library)** | `src/renderers/soundLab.ts`, `src/renderers/soundLabEngines.ts`, `src/core/patchLibrary.ts`, `src/core/grooves.ts` | `syncSoundLabUI`, `bindSoundLabEvents`, `renderEngineParams`, `loadUserPatches`, `generateRandomSynthPatch`, `generateEuclideanPattern` |
| **Mixer console view & track meters** | `src/renderers/mixer.ts` | `renderMixerView`, `updateMixerMeters`, `bindMixerAddTrackButton` |
| **Oscilloscope, FFT spectrum & peak meters** | `src/renderers/visualizers.ts` | `drawSoundLabMeters`, `drawPeakMeter` |
| **Print / PDF engraved score** | `src/renderers/printScore.ts` | `openPrintableScore` |
| **MIDI, MusicXML, SVG, WAV & JSON import/export** | `src/core/io.ts`, `src/core/midiIo.ts`, `src/core/musicXmlIo.ts` | `downloadMIDI`, `downloadMusicXml`, `downloadScoreSVG`, `downloadWAV`, `downloadStemWAV`, `downloadJSON`, `validateProjectJSON`, `buildMidiBytes`, `parseMidiBytes`, `buildMusicXml`, `parseMusicXml` |
| **Direct score inspection & batch-edit CLI** | `scripts/score-cli.mjs` | `inspect`, `transpose`, `replace`, `patch`, `detectClashes`, `applyPatchOps`, `parseMidi`, `writeMidi` (edits `.json` projects and `.mid` files directly) |
| **Right inspector sidebar (Chords, Measure, Dynamics, Selected Note)** | `src/ui/inspector.ts` | `renderInspector`, `bindInspectorEvents`, `toggleRightSidebar`, `populateGroupedKeyOptions` |
| **Top transport bar & Meter/Key/Metadata modals** | `src/ui/transport.ts` | `bindTransportEvents`, `openMeterModal`, `openKeyModal`, `openMetaModal`, `updatePlayButtonUI`, `updateUndoButtons` |
| **Change tracking, project diff engine & pre-save review** | `src/core/projectDiff.ts`, `src/core/projectDiffFields.ts`, `src/core/projectDiffTypes.ts`, `src/core/changeLog.ts`, `src/ui/changeReview.ts`, `src/ui/diffView.ts` | `diffProjects`, `diffNotesForTrack`, `diffSynthPatches`, `recordObservedChange`, `computePendingDiff`, `hasPendingDiscardableChanges`, `openChangesModal`, `openSaveReviewModal`, `renderProjectDiffHtml`, `mountInteractiveDiff` |
| **MongoDB Cloud Track Library & version history UI/client** | `src/core/cloudTracks.ts`, `src/ui/trackLibrary.ts`, `src/ui/trackLibraryStore.ts`, `src/ui/trackSidebar.ts`, `src/ui/trackHistoryTab.ts` | `listCloudTracks`, `createCloudTrack`, `updateCloudTrack`, `listTrackVersions`, `restoreTrackVersion`, `quickSaveActiveTrack`, `discardUnsavedChanges`, `openTrackLibraryModal`, `toggleTracksSidebar`, `doesDraftMatchSidebarQuery`, `renderSidebarList`, `renderHistoryList` |
| **MongoDB Serverless API endpoints** | `api/tracks.ts`, `api/tracks/[id].ts`, `api/tracks/[id]/versions.ts`, `api/tracks/[id]/versions/[versionId].ts`, `api/_lib/mongodb.ts`, `api/_lib/trackValidation.ts`, `api/_lib/http.ts` | `GET`/`POST` `/api/tracks`, `GET`/`PUT`/`PATCH`/`DELETE` `/api/tracks/:id`, `GET`/`POST` `/api/tracks/:id/versions`, `validateProjectPayload`, `validateTrackInput` |
| **UI helpers (custom & searchable `<select>`, drawer resize, guide, toasts)** | `src/ui/customSelect.ts`, `src/ui/drawerResize.ts`, `src/ui/guide.ts`, `src/ui/toast.ts` | `initCustomSelects`, `matchesOptionQuery`, `bindBottomDrawerResize`, `bindGuideUI`, `showToast` |
| **Stylesheets** | `src/styles/main.css` (entry), `base.css`, `controls.css`, `score.css`, `editors.css`, `diff.css`, `custom-select.css`, `animations.css` | CSS variables, hardware button/segmented controls, score bar ruler, editor lanes, diff badges |

---

## 2. Architecture & Key Invariants

### Canonical Timing (`480 PPQ`)
- `1 quarter = 480`, `1 half = 960`, `1 whole = 1920`, `1 eighth = 240`, `1 16th = 120`, `1 32nd = 60`.
- Bars can change time signature, key signature, and tempo mid-piece (`timeSigChanges`, `keyChanges`, `tempoChanges`). Always use `getBarStartTick`, `getBarDurationTicks`, `getBarTimeSig`, `getBarKeyMode`, and `getSongTotalTicks` from `src/core/meter.ts`.

### State, Undo, and Render Cycle
- Global mutable store `state` lives in `src/core/state.ts` (which re-exports `arrangement.ts`, `scoreOps.ts`, and `transforms.ts`).
- Any undoable mutation calls `saveSnapshot()` before mutating `state`.
- UI changes invoke `renderAll()` in `src/main.ts`, which prunes selections, re-renders score/timeline/inspector/grid/piano-roll/mixer, persists to `localStorage`, records diffs into `changeLog.ts`, and updates cloud dirty state.

### Score vs. Piano Roll Editing Rules
- **Score view** enforces non-overlapping sequential notes per bar/voice (`placeSequentialNoteInBar`, `reflowBarVoice`, `repairPitchedTrackBar`, `applyScoreDurationMutation(..., { overflow: 'fit' })`, `deleteNotesOnScore`).
- **Piano Roll** allows free polyphonic note placement/resizing (`setNoteDuration`, `deleteNotesByIds`, `pasteNotes` with `scoreMode: false`).
- Selection origin is tracked via `getSelectionSource()` (`'score' | 'pr'`) so edits and keyboard shortcuts route appropriately even if the bottom drawer is open to a different tab.

### Audio Signal Path & Instrument Loudness
- `AudioEngine.triggerTrackNote` / `scheduleSlice` → `synthesizeSynthVoice` (`src/audio/synthVoices.ts`):
  1. If a local `.sf2` bank or per-instrument `.sf2` override matches via `sf2Store.resolveBinding(instrumentId, engine)` and zone buffers are cached, `playSf2Voice` streams the SF2 zones (velocity layers, loop points, tuning, lowpass filter, pan, AHDSR).
  2. Otherwise, if `soundfontStore.shouldUseSoundfont(instrumentId, engine)` is true and a decoded buffer is ready, `playSoundfontVoice` plays the sampled instrument with automatic RMS makeup gain (`computeSoundfontMakeupGain`, target RMS `0.17`, peak guard `0.92`).
  3. Otherwise, if `isAcousticModelActive(instrumentId, engine)`, `buildAcousticVoice` (`src/audio/acousticModels.ts`) runs the tailored physical/modal/formant model.
  4. Otherwise, falls back to the synth engine (`analog`, `wavetable`, `fm4`, `fm`, `additive`, `pluck`, `formant`, `pad`, `sampler`).
- Each voice feeds its track's `ChannelStrip` (`fxRack` EQ/drive/crush/comp/pan → fader → master bus / sidechain + reverb/delay/chorus sends → master EQ/comp/limiter).

---

## 3. Tests & Build Commands

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite dev server |
| `npm run build` | Type-check (`tsc --noEmit` & `tsc -p tsconfig.api.json`) and build `dist/` |
| `npm test` | Run Vitest suite (`tests/*.test.ts`) |

### Test Files (`tests/`)
- `tests/core.test.ts` — Music theory, state/undo, linter, MIDI/JSON I/O, instruments, arrangement, time/key changes, score ops (delete/duration reflow/fit), engraving stem/curve rules.
- `tests/acousticModels.test.ts` — Acoustic synth model activation, engine overrides, Karplus-Strong pluck tuning, sitar buzz.
- `tests/soundfontStore.test.ts` — MIDI.js note parsing, soundfont payload parsing, GM mapping (incl. orchestra & jazz instruments), RMS loudness normalization.
- `tests/sf2Parser.test.ts` — Binary SF2 RIFF `sfbk` parsing (ArrayBuffer & lazy Blob), global zones, velocity layers, preset relative deltas, loop points, and sample slice decoding.
- `tests/projectDiff.test.ts` & `tests/falsePositiveChanges.test.ts` — Project snapshot diffing and false-positive guards.
- `tests/cloudTracks.test.ts` — API track payload validation, tag/note sanitization, ObjectId checks, and client helpers.
- `tests/customSelect.test.ts` — Searchable custom select substring filtering against the instrument catalog.
