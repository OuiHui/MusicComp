import { describe, expect, it } from 'vitest';
import { computeEqCurvePoints, makeBitcrushCurve, makeDriveCurveByMode } from '../src/audio/fxRack';
import { encodeWavBytes, getDelaySeconds } from '../src/audio/synthVoices';
import { buildWavetableFrames, getLfoRateHz, getMorphedFormants, makeWavefoldCurve } from '../src/audio/wavetables';
import {
  AUTO_PARAMS,
  clearAutomationLane,
  evaluateAutomation,
  getAutomationLane,
  removeAutomationPoint,
  upsertAutomationPoint,
} from '../src/core/automation';
import { BAR_TICKS, DRUM_ROWS, PPQ } from '../src/core/constants';
import { generateEuclideanPattern, generateRandomSynthPatch } from '../src/core/grooves';
import {
  addUserPatch,
  deleteUserPatch,
  exportPatchBankJson,
  importPatchBankJson,
  loadUserPatches,
} from '../src/core/patchLibrary';
import {
  DEFAULT_INSTRUMENT_IDS,
  INSTRUMENTS,
  INSTRUMENT_FAMILIES,
  fitMidiToRange,
  formatRangeLabel,
  getInstrumentById,
  getOutOfRangeNotes,
  isMidiInRange,
  isMidiInSweetSpot,
} from '../src/core/instruments';
import { assignImportedTracks, buildMidiBytes, buildMusicXml, parseMidiBytes, validateProjectJSON, writeVLQ } from '../src/core/io';
import {
  expandPlaybackBarOrder,
  formatKeyShort,
  getAllSignatureChanges,
  getBarChangeHeaderMetrics,
  getBarDurationTicks,
  getBarKeyMode,
  getBarLayoutWidthPx,
  getBarStartTick,
  getBarTempo,
  getBarTimeSig,
  getDynamicVelocityAtTick,
  getKeyChangeAccidentals,
  getSongTotalTicks,
  getStepGroupSizes,
  getTimeSigStepCount,
} from '../src/core/meter';
import {
  clearSelectedBarRange,
  getEffectivePointerTool,
  getPlaybackBarRange,
  getPointerTool,
  getSelectedBarRange,
  isBarSelected,
  isShiftDrawActive,
  pruneBarSelection,
  setPointerTool,
  setSelectedBarRange,
  setShiftDrawActive,
} from '../src/core/selection';
import { runLinter } from '../src/core/linter';
import {
  DEFAULT_SCORE_ZOOM,
  findNoteAtSvgPoint,
  getBarCenterX,
  getScoreSystems,
  getScoreZoomScale,
  isCenteredWholeEventInBar,
  resolveChordTieDir,
  resolveCurveDir,
  resolveStemUp,
  xForBarNoteTick,
  xForTickInBar,
} from '../src/renderers/scoreDraw';
import {
  addBars,
  addChordAtBarBeat,
  addCoreTrack,
  addDynamicMark,
  addExtraTrack,
  addHairpin,
  applyChordProgression,
  applyEuclideanDrumRow,
  applyLinterFix,
  applyScoreDurationMutation,
  buildChordOnSelectedNotes,
  buildFullSongArrangement,
  changeProjectKey,
  clearAllChords,
  clearAllMutes,
  clearAllSolos,
  clearBarChords,
  clearBarRange,
  copyBar,
  copyBarRange,
  clearTrackBarRange,
  copyNotes,
  copyTrackBarRange,
  createInitialState,
  deleteBarAt,
  deleteBarRange,
  deleteNotesByIds,
  deleteNotesOnScore,
  duplicateBarRange,
  duplicateBarRangeAt,
  duplicateNotes,
  fitTrackNotesToRange,
  getAllTracks,
  getMuteSoloCounts,
  getAllPitchedTracks,
  getChordsForBar,
  getDrumPadConfig,
  getNextSequentialSlotInBar,
  getPrimaryChordForBar,
  getTrackCustomName,
  getTrackDisplayName,
  getTrackSubLabel,
  moveTrackInOrder,
  renameTrack,
  getRemovedCoreTracks,
  getTotalBars,
  getTrackArp,
  getTrackKey,
  getTrackMixer,
  hasActiveChordTrack,
  isCoreTrackRemoved,
  harmonizeSelectedNotes,
  humanizeTrackNotes,
  insertBarAt,
  insertBarsAt,
  getAdjacentNoteId,
  insertEventAfterNote,
  insertEventBeforeNote,
  moveEventsToSlot,
  invertMelody,
  legatoTrackNotes,
  loadBlueprintIntoState,
  moveBarRange,
  moveSelectedNotes,
  pasteBar,
  pasteBarRange,
  pasteNotes,
  pasteTrackBarRange,
  placeSequentialNoteInBar,
  quantizeTrackNotes,
  resetToEmptySheet,
  redo,
  reflowBarVoice,
  removeExtraTrack,
  removeChordById,
  removeCoreTrack,
  removeLastBars,
  repairAllPitchedBars,
  retrogradeMelody,
  saveSnapshot,
  stackNoteOnTick,
  scaleSelectedRhythm,
  scaleSnapTrackNotes,
  serializeState,
  applySerializedProject,
  syncBarFromChord,
  setBarline,
  setDrumPadConfig,
  setKeySignatureChange,
  setNavMarker,
  setNoteAccidental,
  setNoteLyric,
  setNoteOrnament,
  setSectionAtBar,
  state,
  setTempoChange,
  setTimeSignature,
  setTrackClef,
  setTrackInstrument,
  setVolta,
  shiftTrackOctave,
  splitDurationIntoRestTicks,
  toggleEnharmonicSpelling,
  toggleNoteArticulation,
  toggleNoteDot,
  toggleNoteSlur,
  toggleNoteTie,
  toggleNoteTriplet,
  toggleRepeatStart,
  transposeProject,
  undo,
} from '../src/core/state';
import {
  applyAccidentalToMidi,
  buildChordPitches,
  classifyMelodyNote,
  computeRoman,
  diatonicStepToMidiInKey,
  formatChordSymbol,
  isPitchInKey,
  moveMidiByScaleSteps,
  spellMidiForKey,
} from '../src/core/theory';
import type { ChordEvent, SerializedProject } from '../src/core/types';

const makeChord = (overrides: Partial<ChordEvent> = {}): ChordEvent => ({
  id: 'c1',
  bar: 0,
  root: 'C',
  quality: 'maj',
  voicing: 'close',
  inversion: 0,
  strum: 18,
  ...overrides,
});

describe('Music Theory Helpers', () => {
  it('builds close, inverted, open, spread, and drop2 voicings', () => {
    expect(buildChordPitches(makeChord({ root: 'C', quality: 'maj', voicing: 'close', inversion: 0 }), 3)).toEqual([48, 52, 55]);
    expect(buildChordPitches(makeChord({ root: 'C', quality: 'maj', voicing: 'close', inversion: 1 }), 3)).toEqual([52, 55, 60]);
    expect(buildChordPitches(makeChord({ root: 'C', quality: 'maj', voicing: 'open', inversion: 0 }), 3)).toEqual([48, 55, 64]);
    expect(buildChordPitches(makeChord({ root: 'C', quality: 'maj7', voicing: 'drop2', inversion: 0 }), 3)).toEqual([43, 48, 52, 59]);
  });

  it('formats chord symbols with slash bass for inversions', () => {
    expect(formatChordSymbol(makeChord({ root: 'G', quality: 'maj', inversion: 1 }))).toBe('G/B');
    expect(formatChordSymbol(makeChord({ root: 'A', quality: 'min7', inversion: 0 }))).toBe('Am7');
    expect(formatChordSymbol(makeChord({ root: 'F', quality: 'sus2', inversion: 0 }))).toBe('Fsus2');
  });

  it('computes accurate Roman numerals including borrowed chromatic degrees', () => {
    expect(computeRoman(makeChord({ root: 'C', quality: 'maj' }), 'C Major')).toBe('I');
    expect(computeRoman(makeChord({ root: 'A', quality: 'min7' }), 'C Major')).toBe('vi7');
    expect(computeRoman(makeChord({ root: 'Bb', quality: 'maj' }), 'C Major')).toBe('♭VII');
    expect(computeRoman(makeChord({ root: 'G', quality: 'sus2' }), 'A Minor')).toBe('VIIsus2');
    expect(computeRoman(makeChord({ root: 'B', quality: 'dim' }), 'C Major')).toBe('vii°');
  });

  it('spells accidentals accurately against key signatures', () => {
    // F# is in G Major key signature -> no accidental shown
    expect(spellMidiForKey(66, 'G Major').accidental).toBe('');
    // F natural in G Major -> natural sign shown
    expect(spellMidiForKey(65, 'G Major').accidental).toBe('n');
    // Eb in C Major -> flat/sharp accidental shown
    expect(spellMidiForKey(63, 'C Major').accidental).toBe('#');
    // Bb is in F Major key signature -> no accidental shown
    expect(spellMidiForKey(70, 'F Major').accidental).toBe('');
    expect(isPitchInKey(66, 'G Major')).toBe(true);
    expect(isPitchInKey(65, 'G Major')).toBe(false);
  });

  it('classifies melody tones into chord, passing, and tension', () => {
    const chords = [makeChord({ root: 'C', quality: 'maj' })];
    expect(classifyMelodyNote({ id: 'n1', pitchMidi: 64, startTick: 0, durationTicks: 480, velocity: 0.8 }, chords, 'C Major', true)).toBe('chord');
    expect(classifyMelodyNote({ id: 'n2', pitchMidi: 62, startTick: 240, durationTicks: 240, velocity: 0.8 }, chords, 'C Major', true)).toBe('passing');
    expect(classifyMelodyNote({ id: 'n3', pitchMidi: 61, startTick: 240, durationTicks: 240, velocity: 0.8 }, chords, 'C Major', true)).toBe('tension');
    expect(classifyMelodyNote({ id: 'n4', pitchMidi: 61, startTick: 240, durationTicks: 240, velocity: 0.8 }, chords, 'C Major', false)).toBe('passing');
    // Respects explicit split chord & meter beat ticks when passed
    const gChord = makeChord({ root: 'G', quality: 'maj', beatOffsetTicks: 960 });
    expect(classifyMelodyNote({ id: 'n5', pitchMidi: 62, startTick: 960, durationTicks: 480, velocity: 0.8 }, [chords[0], gChord], 'C Major', true, { barIdx: 0, chord: gChord, beatTicks: 480 })).toBe('chord');
  });
});

describe('State, History & Mutators', () => {
  it('supports blueprint loading, transpose, invert, retrograde, and undo/redo', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(s.chords).toHaveLength(4);
    expect(s.tracks.melody.notes.length).toBeGreaterThan(0);

    const origRoot = s.chords[0].root;
    const origFirstMel = s.tracks.melody.notes[0].pitchMidi;

    transposeProject(2, s);
    expect(s.chords[0].root).toBe('D');
    expect(s.tracks.melody.notes[0].pitchMidi).toBe(origFirstMel + 2);

    expect(undo(s)).toBe(true);
    expect(s.chords[0].root).toBe(origRoot);
    expect(s.tracks.melody.notes[0].pitchMidi).toBe(origFirstMel);

    expect(redo(s)).toBe(true);
    expect(s.chords[0].root).toBe('D');

    invertMelody(s);
    retrogradeMelody(s);
    saveSnapshot(s);
    expect(s.history.length).toBeGreaterThan(0);
  });

  it('resets to an empty 4-bar sheet while preserving undo history', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.metadata.title = 'Existing Song';
    s.selectedChordBar = 2;

    resetToEmptySheet(true, s);
    expect(s.totalBars).toBe(4);
    expect(s.chords).toHaveLength(0);
    expect(s.sections).toHaveLength(0);
    expect(s.tracks.melody.notes).toHaveLength(0);
    expect(s.tracks.harmony.notes).toHaveLength(0);
    expect(s.tracks.bass.notes).toHaveLength(0);
    expect(s.tracks.rhythm.notes).toHaveLength(0);
    expect(s.extraTracks).toHaveLength(0);
    expect(s.removedTracks).toHaveLength(0);
    expect(s.metadata.title).toBe('Untitled Composition');
    expect(s.selectedChordBar).toBe(0);

    expect(undo(s)).toBe(true);
    expect(s.metadata.title).toBe('Existing Song');
    expect(s.chords).toHaveLength(4);
    expect(s.tracks.melody.notes.length).toBeGreaterThan(0);
  });
});

describe('Mentor Linter & Fixes', () => {
  it('detects and fixes low-interval mud and flat drum velocity', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    // Inject mud below C3
    s.tracks.harmony.notes.push({ id: 'mud1', pitchMidi: 40, startTick: 0, durationTicks: BAR_TICKS, velocity: 0.7 });
    // Flatten drum velocities
    s.tracks.rhythm.notes.forEach((n) => {
      n.velocity = 0.8;
    });

    const issues = runLinter(s);
    const mud = issues.find((i) => i.type === 'mud');
    const flat = issues.find((i) => i.type === 'flat');
    expect(mud).toBeDefined();
    expect(flat).toBeDefined();

    applyLinterFix(mud!, s);
    applyLinterFix(flat!, s);
    expect(s.tracks.harmony.notes.find((n) => n.id === 'mud1')?.pitchMidi).toBe(52);
    const vels = s.tracks.rhythm.notes.map((n) => Math.round(n.velocity * 100));
    expect(Math.max(...vels) - Math.min(...vels)).toBeGreaterThanOrEqual(10);
  });
});

describe('MIDI & JSON Serialization', () => {
  it('encodes variable length quantities accurately', () => {
    expect(writeVLQ(0)).toEqual([0x00]);
    expect(writeVLQ(127)).toEqual([0x7f]);
    expect(writeVLQ(128)).toEqual([0x81, 0x00]);
    expect(writeVLQ(PPQ)).toEqual([0x83, 0x60]);
  });

  it('produces a valid 4-track MThd/MTrk MIDI buffer', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const bytes = buildMidiBytes(s);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd');
    expect(bytes[11]).toBe(4); // 4 tracks
    expect((bytes[12] << 8) | bytes[13]).toBe(PPQ);
  });

  it('round-trips JSON validation and rejects malformed files', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bach', false, s);
    const raw = serializeState(s);
    const validated = validateProjectJSON(raw);
    expect(validated.chords).toHaveLength(4);
    expect(validated.tracks.melody.length).toBe(32);

    expect(() => validateProjectJSON('{"chords":[]}')).toThrow();
  });
});

describe('Scale-Step Movement & Multi-Select Operations', () => {
  it('maps staff diatonic steps accurately to the active key signature', () => {
    // F4 (step = 4*7 + 3 = 31) is F#4 (66) in G Major and F4 (65) in C Major
    expect(diatonicStepToMidiInKey(4 * 7 + 3, 'C Major')).toBe(65);
    expect(diatonicStepToMidiInKey(4 * 7 + 3, 'G Major')).toBe(66);
    // B4 (step = 4*7 + 6 = 34) is Bb4 (70) in F Major
    expect(diatonicStepToMidiInKey(4 * 7 + 6, 'F Major')).toBe(70);
  });

  it('moves notes up and down cleanly inside the active scale', () => {
    // In C Major: E4 (64) -> F4 (65) -> G4 (67)
    expect(moveMidiByScaleSteps(64, 1, 'C Major')).toBe(65);
    expect(moveMidiByScaleSteps(64, 2, 'C Major')).toBe(67);
    // In G Major: E4 (64) -> F#4 (66) -> G4 (67)
    expect(moveMidiByScaleSteps(64, 1, 'G Major')).toBe(66);
    expect(moveMidiByScaleSteps(66, -1, 'G Major')).toBe(64);
    // Chromatic note C#4 (61) in C Major moves up to D4 (62) or down to C4 (60)
    expect(moveMidiByScaleSteps(61, 1, 'C Major')).toBe(62);
    expect(moveMidiByScaleSteps(61, -1, 'C Major')).toBe(60);
  });

  it('batch-moves and deletes multiple selected notes with undo support', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const ids = new Set(s.tracks.melody.notes.slice(0, 2).map((n) => n.id));
    const orig0 = s.tracks.melody.notes[0].pitchMidi;
    const origStart0 = s.tracks.melody.notes[0].startTick;

    expect(moveSelectedNotes(ids, { deltaScaleSteps: 1, deltaTicks: 240 }, s)).toBe(2);
    expect(s.tracks.melody.notes[0].pitchMidi).toBe(moveMidiByScaleSteps(orig0, 1, s.keyMode));
    expect(s.tracks.melody.notes[0].startTick).toBe(origStart0 + 240);

    expect(undo(s)).toBe(true);
    expect(s.tracks.melody.notes[0].pitchMidi).toBe(orig0);
    expect(s.tracks.melody.notes[0].startTick).toBe(origStart0);

    const beforeCount = s.tracks.melody.notes.length;
    expect(deleteNotesByIds(ids, s)).toBe(2);
    expect(s.tracks.melody.notes.length).toBe(beforeCount - 2);
    expect(undo(s)).toBe(true);
    expect(s.tracks.melody.notes.length).toBe(beforeCount);
  });

  it('transposes and adapts chords and notes live when changing project key', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s); // C Major: C, G/B, Am7, Fmaj7
    const origMel0 = s.tracks.melody.notes[0].pitchMidi; // E4 (64)

    // Same scale family: C Major -> G Major shifts cleanly (-5 semitones, keeping ranges healthy)
    expect(changeProjectKey('G Major', s)).toBe(true);
    expect(s.keyMode).toBe('G Major');
    expect(s.chords[0].root).toBe('G');
    expect(s.chords[0].quality).toBe('maj');
    expect(s.tracks.melody.notes[0].pitchMidi).not.toBe(origMel0);

    // Undo restores C Major & original notes
    expect(undo(s)).toBe(true);
    expect(s.keyMode).toBe('C Major');
    expect(s.chords[0].root).toBe('C');
    expect(s.tracks.melody.notes[0].pitchMidi).toBe(origMel0);

    // Mode change: C Major -> A Minor translates major chords & melody into minor equivalents
    expect(changeProjectKey('A Minor', s)).toBe(true);
    expect(s.chords[0].root).toBe('A');
    expect(s.chords[0].quality).toBe('min'); // I -> i
    expect(s.chords[2].root).toBe('F');
    expect(s.chords[2].quality).toBe('maj7'); // vi7 -> VImaj7
    expect(s.tracks.melody.notes[0].pitchMidi % 12).toBe(0); // E (3rd of C) -> C (3rd of Am)
  });
});

describe('Instrument Collection & Musical Ranges', () => {
  it('defines unique instruments across every family with valid MIDI ranges and GM programs', () => {
    const ids = new Set(INSTRUMENTS.map((i) => i.id));
    expect(ids.size).toBe(INSTRUMENTS.length);
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(40);

    INSTRUMENT_FAMILIES.forEach((fam) => {
      expect(INSTRUMENTS.some((i) => i.family === fam.id)).toBe(true);
    });

    (['melody', 'harmony', 'bass'] as const).forEach((role) => {
      expect(ids.has(DEFAULT_INSTRUMENT_IDS[role])).toBe(true);
    });

    INSTRUMENTS.forEach((inst) => {
      expect(inst.range.minMidi).toBeGreaterThanOrEqual(0);
      expect(inst.range.minMidi).toBeLessThanOrEqual(inst.range.sweetMinMidi);
      expect(inst.range.sweetMinMidi).toBeLessThanOrEqual(inst.range.sweetMaxMidi);
      expect(inst.range.sweetMaxMidi).toBeLessThanOrEqual(inst.range.maxMidi);
      expect(inst.range.maxMidi).toBeLessThanOrEqual(127);
      expect(inst.gmProgram).toBeGreaterThanOrEqual(0);
      expect(inst.gmProgram).toBeLessThanOrEqual(127);
    });
  });

  it('checks key reference instrument ranges accurately and formats labels', () => {
    const piano = getInstrumentById('grand-piano');
    const violin = getInstrumentById('violin');
    const piccolo = getInstrumentById('piccolo');
    const tuba = getInstrumentById('tuba');

    expect(formatRangeLabel(piano)).toBe('A0–C8');
    expect(formatRangeLabel(violin)).toBe('G3–A7');
    expect(formatRangeLabel(piccolo)).toBe('D5–C8');
    expect(formatRangeLabel(tuba)).toBe('D1–F4');

    expect(isMidiInRange(60, violin.range)).toBe(true);
    expect(isMidiInRange(54, violin.range)).toBe(false);
    expect(isMidiInSweetSpot(67, violin.range)).toBe(true);
    expect(isMidiInSweetSpot(100, violin.range)).toBe(false);

    // Octave-preserving fit into range
    expect(fitMidiToRange(60, piccolo.range)).toBe(84); // C4 -> C6
    expect(fitMidiToRange(76, tuba.range)).toBe(64);    // E5 -> E4
  });

  it('supports switching instruments, flagging out-of-range notes, fixing them, and undo/redo', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s); // melody has E4 (64) .. E5 (76)

    // Piccolo starts at D5 (74), so bright melody notes below D5 are out of range
    setTrackInstrument('melody', 'piccolo', true, s);
    expect(s.tracks.melody.instrumentId).toBe('piccolo');
    const piccolo = getInstrumentById('piccolo');
    const outBefore = getOutOfRangeNotes(s.tracks.melody.notes, piccolo);
    expect(outBefore.length).toBeGreaterThan(0);

    const issues = runLinter(s);
    const rangeIssue = issues.find((i) => i.type === 'range' && i.role === 'melody');
    expect(rangeIssue).toBeDefined();

    applyLinterFix(rangeIssue!, s);
    expect(getOutOfRangeNotes(s.tracks.melody.notes, piccolo)).toHaveLength(0);

    // Undo restores pre-fix out-of-range notes; second undo restores default instrument
    expect(undo(s)).toBe(true);
    expect(getOutOfRangeNotes(s.tracks.melody.notes, piccolo).length).toBe(outBefore.length);
    expect(undo(s)).toBe(true);
    expect(s.tracks.melody.instrumentId).toBe(DEFAULT_INSTRUMENT_IDS.melody);

    // Direct helper works and handles narrow ranges safely without looping
    expect(fitMidiToRange(59, { minMidi: 60, maxMidi: 65, sweetMinMidi: 60, sweetMaxMidi: 65 })).toBe(60);
    setTrackInstrument('bass', 'deep-sub', true, s);
    s.tracks.bass.notes.push({ id: 'high-bass', pitchMidi: 64, startTick: 0, durationTicks: 480, velocity: 0.8 });
    const sub = getInstrumentById('deep-sub');
    const outBassBefore = getOutOfRangeNotes(s.tracks.bass.notes, sub).length;
    expect(outBassBefore).toBeGreaterThanOrEqual(1);
    expect(fitTrackNotesToRange('bass', true, s)).toBe(outBassBefore);
    expect(getOutOfRangeNotes(s.tracks.bass.notes, sub)).toHaveLength(0);
    expect(s.tracks.bass.notes.find((n) => n.id === 'high-bass')?.pitchMidi).toBe(40);
  });

  it('exports General MIDI program changes and round-trips instruments in JSON', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    setTrackInstrument('melody', 'violin', false, s);      // GM 40
    setTrackInstrument('harmony', 'concert-harp', false, s); // GM 46
    setTrackInstrument('bass', 'contrabass', false, s);    // GM 43

    const bytes = buildMidiBytes(s);
    const hasPair = (status: number, program: number): boolean => {
      for (let i = 0; i < bytes.length - 1; i++) {
        if (bytes[i] === status && bytes[i + 1] === program) return true;
      }
      return false;
    };
    expect(hasPair(0xc0, 40)).toBe(true);
    expect(hasPair(0xc1, 46)).toBe(true);
    expect(hasPair(0xc2, 43)).toBe(true);

    // JSON round-trip preserves instruments
    const validated = validateProjectJSON(serializeState(s));
    expect(validated.instruments).toEqual({
      melody: 'violin',
      harmony: 'concert-harp',
      bass: 'contrabass',
    });

    // Legacy JSON without instruments still validates cleanly
    const legacyObj = JSON.parse(serializeState(s));
    delete legacyObj.instruments;
    const legacyValidated = validateProjectJSON(JSON.stringify(legacyObj));
    expect(legacyValidated.instruments).toBeUndefined();
  });
});

describe('Pro DAW: Multi-Bar Arrangement, Extra Layers, Synths, FX & WAV', () => {
  it('supports expanding beyond 4 bars, duplicating ranges, building 16-bar songs, sections, loop brace, and undo', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(getTotalBars(s)).toBe(4);

    expect(addBars(4, s)).toBe(4);
    expect(getTotalBars(s)).toBe(8);
    expect(s.chords).toHaveLength(8);

    const duped = duplicateBarRange(0, 3, s);
    expect(duped).toBe(4);
    expect(getTotalBars(s)).toBe(12);

    expect(removeLastBars(4, s)).toBe(4);
    expect(getTotalBars(s)).toBe(8);

    setSectionAtBar(0, 'Intro', '#5A9BD4', s);
    setSectionAtBar(4, 'Chorus', '#E05A3A', s);
    expect(s.sections.some((sec) => sec.name === 'Chorus' && sec.bar === 4)).toBe(true);

    buildFullSongArrangement(s);
    expect(getTotalBars(s)).toBe(16);
    expect(s.sections).toHaveLength(4);
    expect(s.tracks.melody.notes.some((n) => n.startTick >= 8 * BAR_TICKS)).toBe(true);

    expect(undo(s)).toBe(true);
    expect(getTotalBars(s)).toBe(8);
  });

  it('supports copying/pasting bars, chord progression templates, and extra layered tracks in MIDI & linter', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addBars(4, s);

    expect(applyChordProgression('jazz', 4, s)).toBe(true);
    expect(s.chords[4].root).toBe('D');
    expect(s.chords[4].quality).toBe('min7');

    copyBar(4, s);
    expect(pasteBar(0, s)).toBe(true);
    expect(s.chords[0].root).toBe('D');

    const extra = addExtraTrack('piccolo', 'PICCOLO LEAD', s);
    expect(extra).not.toBeNull();
    const extraKey = getTrackKey(extra!);
    extra!.notes.push({ id: 'low-picc', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.8 });

    const issues = runLinter(s);
    const piccIssue = issues.find((i) => i.type === 'range' && i.trackId === extraKey);
    expect(piccIssue).toBeDefined();
    applyLinterFix(piccIssue!, s);
    expect(extra!.notes[0].pitchMidi).toBe(84);

    // Multi-track MIDI export includes 4 base + 1 extra = 5 tracks
    const midi = buildMidiBytes(s);
    expect(midi[11]).toBe(5);

    expect(getAllTracks(s)).toHaveLength(5);
    expect(removeExtraTrack(extraKey, s)).toBe(true);
    expect(getAllTracks(s)).toHaveLength(4);
  });

  it('generates Euclidean rhythms and applies pro MIDI transforms accurately', () => {
    expect(generateEuclideanPattern(4, 16, 0)).toEqual([0, 4, 8, 12]);
    expect(generateEuclideanPattern(5, 16, 0)).toHaveLength(5);
    expect(generateEuclideanPattern(3, 8, 1)).toHaveLength(3);

    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(applyEuclideanDrumRow(37, 5, 16, 0, 0, s)).toBe(5);

    // Inject unquantized & out-of-key note
    s.tracks.melody.notes = [
      { id: 't1', pitchMidi: 61, startTick: 17, durationTicks: 100, velocity: 0.8 },
      { id: 't2', pitchMidi: 64, startTick: 480, durationTicks: 200, velocity: 0.8 },
    ];
    expect(quantizeTrackNotes('melody', 120, undefined, s)).toBe(1);
    expect(s.tracks.melody.notes[0].startTick).toBe(0);
    expect(scaleSnapTrackNotes('melody', undefined, s)).toBe(1);
    expect([60, 62]).toContain(s.tracks.melody.notes[0].pitchMidi);
    expect(legatoTrackNotes('melody', undefined, s)).toBe(2);
    expect(s.tracks.melody.notes[0].durationTicks).toBe(480);
    expect(humanizeTrackNotes('melody', undefined, s)).toBe(2);
    expect(shiftTrackOctave('melody', 1, undefined, s)).toBe(2);
    expect(s.tracks.melody.notes[1].pitchMidi).toBe(76);
  });

  it('covers all 8 synth engines, random patch generation, delay timing, WAV encoding, and v2 JSON round-trip', () => {
    const enginesPresent = new Set(INSTRUMENTS.map((i) => i.patch.engine ?? 'analog'));
    expect(enginesPresent).toEqual(new Set(['analog', 'wavetable', 'fm4', 'fm', 'additive', 'pluck', 'formant', 'pad']));
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(63);

    const rngPatch = generateRandomSynthPatch('fm', () => 0.42);
    expect(rngPatch.engine).toBe('fm');
    expect(rngPatch.fmDepth).toBeGreaterThan(0);

    expect(getDelaySeconds('1/4', 120)).toBeCloseTo(0.5, 4);
    expect(getDelaySeconds('1/8d', 120)).toBeCloseTo(0.375, 4);

    // Stereo 16-bit PCM WAV header sanity check
    const left = new Float32Array([0, 0.5, -0.5, 0]);
    const right = new Float32Array([0, -0.5, 0.5, 0]);
    const wav = encodeWavBytes([left, right], 44100);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(wav.length).toBe(44 + 4 * 2 * 2);

    // Full v2 JSON round-trip
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addBars(4, s);
    s.drumKit = '808';
    s.master.reverbType = 'cathedral';
    getTrackMixer(s.tracks.melody).delaySend = 44;
    getTrackArp(s.tracks.harmony).mode = 'up';
    addExtraTrack('kalimba', 'KALIMBA', s);

    const validated = validateProjectJSON(serializeState(s));
    expect(validated.totalBars).toBe(8);
    expect(validated.drumKit).toBe('808');
    expect(validated.master?.reverbType).toBe('cathedral');
    expect(validated.mixers?.melody?.delaySend).toBe(44);
    expect(validated.arps?.harmony?.mode).toBe('up');
    expect(validated.extraTracks).toHaveLength(1);
  });
});

describe('Full Composition Suite: Time Signatures, Accidentals, Articulations, Repeats & MusicXML', () => {
  it('supports global and mid-piece time signature changes with exact bar ticks & step grouping', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(getSongTotalTicks(s)).toBe(4 * 1920);
    expect(getTimeSigStepCount({ numerator: 4, denominator: 4 })).toBe(16);
    expect(getTimeSigStepCount({ numerator: 3, denominator: 4 })).toBe(12);
    expect(getTimeSigStepCount({ numerator: 6, denominator: 8 })).toBe(12);
    expect(getTimeSigStepCount({ numerator: 7, denominator: 8 })).toBe(14);
    expect(getStepGroupSizes({ numerator: 6, denominator: 8 })).toEqual([6, 6]);
    expect(getStepGroupSizes({ numerator: 7, denominator: 8 })).toEqual([4, 4, 6]);

    // Change Bar 2 onward to 3/4 (1440 ticks) and Bar 4 to 6/8 (1440 ticks)
    setTimeSignature({ numerator: 3, denominator: 4 }, 1, s);
    setTimeSignature({ numerator: 6, denominator: 8 }, 3, s);
    expect(getBarTimeSig(0, s)).toEqual({ numerator: 4, denominator: 4 });
    expect(getBarTimeSig(1, s)).toEqual({ numerator: 3, denominator: 4 });
    expect(getBarDurationTicks(0, s)).toBe(1920);
    expect(getBarDurationTicks(1, s)).toBe(1440);
    expect(getBarStartTick(2, s)).toBe(1920 + 1440);
    expect(getSongTotalTicks(s)).toBe(1920 + 1440 + 1440 + 1440);

    // Undo restores 4/4 everywhere
    expect(undo(s)).toBe(true);
    expect(undo(s)).toBe(true);
    expect(getSongTotalTicks(s)).toBe(4 * 1920);
  });

  it('supports explicit accidentals, double-sharps/flats, enharmonic respelling & bar-local accidental memory', () => {
    const barAlts = new Map<number, number>();
    // First F#4 in C Major shows '#'
    const sp1 = spellMidiForKey(66, 'C Major', { explicitAccidental: '#', barAlterations: barAlts });
    expect(sp1.accidental).toBe('#');
    // Second F#4 in same bar suppresses redundant accidental!
    const sp2 = spellMidiForKey(66, 'C Major', { barAlterations: barAlts });
    expect(sp2.accidental).toBe('');
    // F natural later in same bar displays courtesy natural 'n'!
    const sp3 = spellMidiForKey(65, 'C Major', { barAlterations: barAlts });
    expect(sp3.accidental).toBe('n');

    // Explicit double-sharp & double-flat pitch math
    expect(applyAccidentalToMidi(60, '##', 'C Major').pitchMidi).toBe(62);
    expect(applyAccidentalToMidi(62, 'bb', 'C Major').pitchMidi).toBe(60);
    // Respects preferred/explicit enharmonic spelling when applying accidentals
    expect(applyAccidentalToMidi(63, 'n', 'C Major', { preferredSpelling: 'flat' }).pitchMidi).toBe(64); // Eb -> E natural
    expect(applyAccidentalToMidi(63, 'n', 'C Major', { preferredSpelling: 'sharp' }).pitchMidi).toBe(62); // D# -> D natural
    // Applying '#' to F# in G Major keeps F#3 (54) sharp while standard engraving suppresses redundant glyph
    const gState = createInitialState();
    gState.keyMode = 'G Major';
    gState.tracks.melody.notes = [{ id: 'f3', pitchMidi: 54, startTick: 0, durationTicks: 480, velocity: 0.8 }];
    setNoteAccidental(new Set(['f3']), '#', gState);
    expect(gState.tracks.melody.notes[0].pitchMidi).toBe(54);
    expect(gState.tracks.melody.notes[0].accidental).toBe('#');
    expect(spellMidiForKey(54, 'G Major', { explicitAccidental: '#', barAlterations: new Map() }).accidental).toBe('');

    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const n0 = s.tracks.melody.notes[0]; // E4 (64)
    const ids = new Set([n0.id]);
    setNoteAccidental(ids, '#', s);
    expect(n0.pitchMidi).toBe(65); // E#4 = MIDI 65
    expect(n0.accidental).toBe('#');
    toggleEnharmonicSpelling(ids, s);
    expect(n0.preferredSpelling).toBe('flat');
  });

  it('supports extended chords (20 qualities), slash bass notes, and multiple chords per bar', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(formatChordSymbol({ id: 'x', bar: 0, root: 'C', quality: 'maj9', voicing: 'close', inversion: 0, strum: 0 })).toBe('Cmaj9');
    expect(formatChordSymbol({ id: 'x', bar: 0, root: 'B', quality: 'm7b5', voicing: 'close', inversion: 0, strum: 0 })).toBe('Bø7');
    expect(formatChordSymbol({ id: 'x', bar: 0, root: 'C', quality: 'maj', voicing: 'close', inversion: 0, strum: 0, bassNote: 'E' })).toBe('C/E');
    expect(buildChordPitches({ id: 'x', bar: 0, root: 'C', quality: '5', voicing: 'close', inversion: 0, strum: 0 }, 3)).toEqual([48, 55]);

    const added = addChordAtBarBeat(0, 960, { root: 'F', quality: 'maj7', bassNote: 'A' }, s);
    expect(getChordsForBar(0, s)).toHaveLength(2);
    expect(formatChordSymbol(added)).toBe('Fmaj7/A');
  });

  it('supports dots, triplets, ties, slurs, articulations, ornaments, lyrics, clipboard & harmonize', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    const n0 = s.tracks.melody.notes[0];
    const origDur = n0.durationTicks;
    const ids = new Set([n0.id]);

    toggleNoteDot(ids, s);
    expect(n0.durationTicks).toBe(Math.round(origDur * 1.5));
    toggleNoteDot(ids, s);
    expect(n0.durationTicks).toBe(origDur);

    toggleNoteTriplet(ids, s);
    expect(n0.tuplet).toEqual({ actual: 3, normal: 2 });

    toggleNoteTie(ids, s);
    expect(n0.tied).toBe(true);
    toggleNoteSlur(ids, s);
    expect(n0.slurStart).toBe(true);
    toggleNoteArticulation(ids, 'staccato', s);
    toggleNoteArticulation(ids, 'accent', s);
    expect(n0.articulations).toEqual(['staccato', 'accent']);
    setNoteOrnament(ids, 'trill', s);
    expect(n0.ornament).toBe('trill');
    setNoteLyric(n0.id, 'la', s);
    expect(n0.lyric).toBe('la');

    expect(copyNotes(ids, s)).toBe(1);
    const pasted = pasteNotes(1920, 'melody', s);
    expect(pasted).toHaveLength(1);
    const duped = duplicateNotes(ids, s);
    expect(duped).toHaveLength(1);
    const harm = harmonizeSelectedNotes(ids, 2, s);
    expect(harm).toHaveLength(1);
    scaleSelectedRhythm(ids, 2, s);
    expect(n0.durationTicks).toBeGreaterThan(origDur * 0.9);
  });

  it('supports repeats, voltas, D.C. al Fine, dynamics/hairpins, tempo changes, insert/delete bar, and clefs', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);

    // Repeat bars 0..1 once (0,1,0,1,2,3)
    toggleRepeatStart(0, s);
    setBarline(1, 'repeat-end', s);
    expect(expandPlaybackBarOrder(s)).toEqual([0, 1, 0, 1, 2, 3]);

    // 1st ending on bar 1 skipped on second pass
    setVolta(1, 1, s);
    expect(expandPlaybackBarOrder(s)).toEqual([0, 1, 0, 2, 3]);

    // D.C. al Fine
    const s2 = createInitialState();
    loadBlueprintIntoState('bright', false, s2);
    setNavMarker(1, 'fine', s2);
    setNavMarker(3, 'dc-al-fine', s2);
    expect(expandPlaybackBarOrder(s2)).toEqual([0, 1, 2, 3, 0, 1]);

    // Dynamics & hairpins
    addDynamicMark(0, 0, 'pp', 'all', s);
    addHairpin(0, 0, 0, 4, 'crescendo', 'all', s);
    const vStart = getDynamicVelocityAtTick(0, 'melody', s)!;
    const vEnd = getDynamicVelocityAtTick(1440, 'melody', s)!;
    expect(vEnd).toBeGreaterThan(vStart);

    // Tempo change, key change, clef override, insert/delete bar
    setTempoChange(2, 132, 'Allegro', undefined, s);
    expect(getBarTempo(2, s)).toBe(132);
    setKeySignatureChange(2, 'G Major', s);
    expect(s.keyChanges[2]).toBe('G Major');
    setTrackClef('harmony', 'alto', s);
    expect(s.tracks.harmony.clef).toBe('alto');

    expect(insertBarAt(1, s)).toBe(true);
    expect(getTotalBars(s)).toBe(5);
    expect(deleteBarAt(1, s)).toBe(true);
    expect(getTotalBars(s)).toBe(4);
  });

  it('round-trips MIDI export/import with meter/tempo meta events and generates valid MusicXML 3.1', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.metadata.title = 'Symphony No. 1';
    s.metadata.composer = 'Test Composer';
    setTimeSignature({ numerator: 3, denominator: 4 }, 0, s);
    setTempoChange(2, 124, undefined, undefined, s);
    setNoteLyric(s.tracks.melody.notes[0].id, 'hello', s);
    toggleNoteTie(new Set([s.tracks.melody.notes[0].id]), s);
    addDynamicMark(0, 0, 'f', 'all', s);

    // MIDI export -> import round-trip
    const midiBytes = buildMidiBytes(s);
    const imported = parseMidiBytes(midiBytes);
    expect(imported.timeSignature).toEqual({ numerator: 3, denominator: 4 });
    expect(imported.bpm).toBe(108);
    expect(imported.tracks.melody.length).toBeGreaterThan(0);

    // MusicXML export sanity checks
    const xml = buildMusicXml(s);
    expect(xml).toContain('<score-partwise version="3.1">');
    expect(xml).toContain('<work-title>Symphony No. 1</work-title>');
    expect(xml).toContain('<creator type="composer">Test Composer</creator>');
    expect(xml).toContain('<beats>3</beats><beat-type>4</beat-type>');
    expect(xml).toContain('<lyric number="1"><text>hello</text></lyric>');
    expect(xml).toContain('<tie type="start"/>');
    expect(xml).toContain('<dynamics><f/></dynamics>');
    expect(xml).toContain('<harmony>');

    // v3 JSON round-trip preserves meter, metadata, barlines, dynamics
    const validated = validateProjectJSON(serializeState(s));
    expect(validated.version).toBe(3);
    expect(validated.timeSignature).toEqual({ numerator: 3, denominator: 4 });
    expect(validated.metadata?.title).toBe('Symphony No. 1');
    expect(validated.dynamics).toHaveLength(1);
  });
});

describe('Tier 1 Sound Design: Wavetable, 4-Op FM, Wavefolder, Synced LFO & Mod Matrix', () => {
  it('generates valid multi-frame wavetables, 3-formant morphs, and wavefold curves', () => {
    (['vocal', 'glass', 'growl', 'pwm', 'organ', 'digital'] as const).forEach((tbl) => {
      const frames = buildWavetableFrames(tbl);
      expect(frames).toHaveLength(4);
      expect(frames[0].imag.length).toBe(25);
      expect(frames.some((f) => f.imag.some((v) => Math.abs(v) > 0.05))).toBe(true);
    });

    const fA = getMorphedFormants(0);
    const fMid = getMorphedFormants(0.25);
    const fU = getMorphedFormants(1);
    expect(fA[0]).toBe(730);
    expect(fMid[0]).toBe(530);
    expect(fU[0]).toBe(320);

    const flat = makeWavefoldCurve(0);
    const folded = makeWavefoldCurve(80);
    expect(folded.length).toBe(512);
    expect(flat[256]).toBeCloseTo(0, 1);
    expect(Math.max(...folded)).toBeLessThanOrEqual(1);
    expect(Math.min(...folded)).toBeGreaterThanOrEqual(-1);
  });

  it('computes exact BPM-synced LFO rates across divisions', () => {
    expect(getLfoRateHz(5, false, '1/4', 120)).toBe(5);
    expect(getLfoRateHz(5, true, '1/4', 120)).toBeCloseTo(2, 4);
    expect(getLfoRateHz(5, true, '1/8', 120)).toBeCloseTo(4, 4);
    expect(getLfoRateHz(5, true, '1/16', 120)).toBeCloseTo(8, 4);
    expect(getLfoRateHz(5, true, '1/8d', 120)).toBeCloseTo(8 / 3, 4);
    expect(getLfoRateHz(5, true, '1/4t', 120)).toBeCloseTo(3, 4);
  });

  it('round-trips wavetable, 4-op FM, wavefolder, ring mod, dual LFO & mod matrix in JSON', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    setTrackInstrument('bass', 'wt-growl-bass', false, s);
    setTrackInstrument('melody', 'fm4-crystal-ep', false, s);
    s.tracks.bass.synth.modMatrix = [{ source: 'lfo2', target: 'wavefold', amount: 55 }];
    s.tracks.bass.synth.noiseColor = 'pink';
    s.tracks.bass.synth.noiseContinuous = true;
    s.tracks.bass.synth.ringModMix = 42;
    s.tracks.bass.synth.filterEnvAmt = -2.4;

    const validated = validateProjectJSON(serializeState(s));
    expect(validated.synths?.bass.engine).toBe('wavetable');
    expect(validated.synths?.bass.wtTable).toBe('growl');
    expect(validated.synths?.bass.filterSlope).toBe(24);
    expect(validated.synths?.bass.drivePosition).toBe('pre');
    expect(validated.synths?.bass.lfoSync).toBe(true);
    expect(validated.synths?.bass.noiseColor).toBe('pink');
    expect(validated.synths?.bass.noiseContinuous).toBe(true);
    expect(validated.synths?.bass.filterEnvAmt).toBe(-2.4);
    expect(validated.synths?.bass.modMatrix).toEqual([{ source: 'lfo2', target: 'wavefold', amount: 55 }]);
    expect(validated.synths?.melody.engine).toBe('fm4');
    expect(validated.synths?.melody.fm4Ops).toHaveLength(4);
    expect(validated.synths?.melody.fm4Algorithm).toBe('stack2x2');
  });

  it('generates randomized patches across wavetable & fm4 engines cleanly', () => {
    const wt = generateRandomSynthPatch('wavetable', () => 0.3);
    expect(wt.engine).toBe('wavetable');
    expect(wt.wtTable).toBeDefined();
    expect(wt.unisonSpread).toBeGreaterThan(0);

    const fm4 = generateRandomSynthPatch('fm4', () => 0.6);
    expect(fm4.engine).toBe('fm4');
    expect(fm4.fm4Ops).toHaveLength(4);
    expect(fm4.fm4Algorithm).toBeDefined();
  });
});

describe('Tier 2 Insert FX Rack, Parametric EQ, Ping-Pong Delay & 12-Voice Drum Synth', () => {
  it('generates distinct drive mode curves and bitcrusher staircase quantization', () => {
    const soft = makeDriveCurveByMode(60, 'soft');
    const tube = makeDriveCurveByMode(60, 'tube');
    const fuzz = makeDriveCurveByMode(60, 'fuzz');
    const fold = makeDriveCurveByMode(60, 'fold');
    expect(soft.length).toBe(512);
    expect(tube[320]).not.toBe(soft[320]);
    expect(fuzz[400]).not.toBe(fold[400]);

    const bypass = makeBitcrushCurve(16);
    const crush3 = makeBitcrushCurve(3);
    expect(bypass[512]).toBeCloseTo(0, 2);
    const uniqueVals = new Set(Array.from(crush3).map((v) => v.toFixed(3)));
    expect(uniqueVals.size).toBeLessThan(16);
  });

  it('computes parametric EQ curve SVG polyline reacting to HPF and band boosts', () => {
    const flat = computeEqCurvePoints({ low: 0, mid: 0, high: 0 }, 200, 40);
    const boosted = computeEqCurvePoints({ hpf: 180, low: -6, mid: 8, midFreq: 1000, high: 5 }, 200, 40);
    expect(flat.split(' ')).toHaveLength(49);
    expect(boosted).not.toBe(flat);
  });

  it('supports 12 drum voices, per-pad Drum Synth settings, and full Tier 2 FX JSON round-trip', () => {
    expect(DRUM_ROWS).toHaveLength(12);
    expect(DRUM_ROWS.map((r) => r.id)).toEqual(
      expect.arrayContaining(['crash', 'ride', 'cowbell', 'shaker', 'kick', 'snare'])
    );

    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    setDrumPadConfig(36, { pitch: -4, decay: 1.6, tone: 0.8, drive: 35, gain: 1.2 }, s);
    expect(getDrumPadConfig(36, s).pitch).toBe(-4);

    const m = getTrackMixer(s.tracks.melody);
    m.driveMode = 'tube';
    m.bitcrushBits = 6;
    m.bitcrushMix = 40;
    m.phaserMix = 55;
    m.flangerMix = 35;
    m.tremoloDepth = 28;
    m.autoPanDepth = 50;
    m.stereoWidth = 65;
    m.eqHpf = 140;
    m.eqMidFreq = 1800;
    m.compThreshold = -20;
    m.compRatio = 4;
    m.sidechainEnabled = true;

    s.master.reverbDecay = 2.8;
    s.master.reverbPreDelay = 32;
    s.master.reverbDamping = 0.6;
    s.master.delayPingPong = true;
    s.master.sidechainRelease = 0.34;

    const validated = validateProjectJSON(serializeState(s));
    expect(validated.drumPads?.[36]).toEqual({ pitch: -4, decay: 1.6, tone: 0.8, drive: 35, gain: 1.2 });
    expect(validated.mixers?.melody?.driveMode).toBe('tube');
    expect(validated.mixers?.melody?.bitcrushBits).toBe(6);
    expect(validated.mixers?.melody?.phaserMix).toBe(55);
    expect(validated.mixers?.melody?.sidechainEnabled).toBe(true);
    expect(validated.master?.reverbDecay).toBe(2.8);
    expect(validated.master?.delayPingPong).toBe(true);
    expect(validated.master?.sidechainRelease).toBe(0.34);
  });
});

describe('Tier 3: Automation Lanes, Sampler Metadata & User Patch Library', () => {
  it('interpolates, clamps, sorts, updates, and clears automation lanes cleanly', () => {
    expect(AUTO_PARAMS.map((p) => p.id)).toEqual(['volume', 'pan', 'cutoff', 'reverbSend', 'delaySend']);

    const s = createInitialState();
    upsertAutomationPoint(s, 'melody', 'cutoff', 1920, 4000);
    upsertAutomationPoint(s, 'melody', 'cutoff', 0, 1000);
    upsertAutomationPoint(s, 'melody', 'cutoff', 4000, 99999); // clamped to 15000

    const lane = getAutomationLane(s, 'melody', 'cutoff');
    expect(lane?.points.map((p) => p.tick)).toEqual([0, 1920, 4000]);
    expect(lane?.points[2].value).toBe(15000);
    expect(evaluateAutomation(lane, -10)).toBe(1000);
    expect(evaluateAutomation(lane, 960)).toBeCloseTo(2500, 4);
    expect(evaluateAutomation(lane, 5000)).toBe(15000);

    // Upsert within 20 ticks merges instead of duplicating
    upsertAutomationPoint(s, 'melody', 'cutoff', 1930, 5000);
    expect(getAutomationLane(s, 'melody', 'cutoff')?.points).toHaveLength(3);
    expect(evaluateAutomation(getAutomationLane(s, 'melody', 'cutoff'), 1930)).toBe(5000);

    removeAutomationPoint(s, 'melody', 'cutoff', 1);
    expect(getAutomationLane(s, 'melody', 'cutoff')?.points).toHaveLength(2);

    clearAutomationLane(s, 'melody', 'cutoff');
    expect(getAutomationLane(s, 'melody', 'cutoff')).toBeUndefined();
    expect(evaluateAutomation(undefined, 0)).toBeNull();
  });

  it('round-trips user patch bank JSON via localStorage-backed library helpers', () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() { return store.size; },
    };
    try {
      const s = createInitialState();
      const added = addUserPatch('Warm Lead', { ...s.tracks.melody.synth, cutoff: 4321, engine: 'wavetable' });
      expect(loadUserPatches()).toHaveLength(1);
      const bankJson = exportPatchBankJson();
      expect(bankJson).toContain('cadencelab-patch-bank');

      deleteUserPatch(added.id);
      expect(loadUserPatches()).toHaveLength(0);

      const importedCount = importPatchBankJson(bankJson);
      expect(importedCount).toBe(1);
      const restored = loadUserPatches()[0];
      expect(restored.name).toBe('Warm Lead');
      expect(restored.patch.cutoff).toBe(4321);
      expect(restored.patch.engine).toBe('wavetable');
    } finally {
      if (prevStorage === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
      else (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  });

  it('persists automations and sampler metadata across v3 JSON round-trip', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    upsertAutomationPoint(s, 'melody', 'volume', 0, 0.4);
    upsertAutomationPoint(s, 'melody', 'volume', 1920, 0.9);
    s.tracks.melody.synth.engine = 'sampler';
    s.tracks.melody.synth.samplerId = 'smp-test-1';
    s.tracks.melody.synth.samplerName = 'kalimba.wav';
    s.tracks.melody.synth.samplerRootMidi = 64;
    s.tracks.melody.synth.samplerStart01 = 0.1;
    s.tracks.melody.synth.samplerEnd01 = 0.85;
    s.tracks.melody.synth.samplerLoop = true;
    s.tracks.melody.synth.samplerReverse = true;

    const validated = validateProjectJSON(serializeState(s));
    expect(validated.automations).toHaveLength(1);
    expect(validated.automations?.[0].param).toBe('volume');
    expect(validated.automations?.[0].points).toHaveLength(2);
    expect(validated.synths?.melody.engine).toBe('sampler');
    expect(validated.synths?.melody.samplerId).toBe('smp-test-1');
    expect(validated.synths?.melody.samplerName).toBe('kalimba.wav');
    expect(validated.synths?.melody.samplerRootMidi).toBe(64);
    expect(validated.synths?.melody.samplerStart01).toBe(0.1);
    expect(validated.synths?.melody.samplerEnd01).toBe(0.85);
    expect(validated.synths?.melody.samplerLoop).toBe(true);
    expect(validated.synths?.melody.samplerReverse).toBe(true);
  });
});

describe('Bar Reordering, Range Editing & Key/Time Signature Changes', () => {
  it('reorders single bars and multi-bar ranges while preserving chords, notes, keys, and meters', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s); // 4 bars: C, G/B, Am7, Fmaj7
    setTimeSignature({ numerator: 3, denominator: 4 }, 2, s); // Bars 2 & 3 are 3/4
    setKeySignatureChange(2, 'G Major', s); // Bars 2 & 3 are G Major

    const origRoots = [0, 1, 2, 3].map((b) => getChordsForBar(b, s)[0].root);
    // Drop bars 2..3 before bar 0
    const res = moveBarRange(2, 3, 0, s);
    expect(res).toEqual({ newStart: 0, newEnd: 1 });
    expect([0, 1, 2, 3].map((b) => getChordsForBar(b, s)[0].root)).toEqual([origRoots[2], origRoots[3], origRoots[0], origRoots[1]]);
    expect(getBarTimeSig(0, s)).toEqual({ numerator: 3, denominator: 4 });
    expect(getBarTimeSig(1, s)).toEqual({ numerator: 3, denominator: 4 });
    expect(getBarTimeSig(2, s)).toEqual({ numerator: 4, denominator: 4 });
    expect(getBarKeyMode(0, s)).toBe('G Major');
    expect(getBarKeyMode(2, s)).toBe('C Major');

    // Drop inside same range is a no-op
    expect(moveBarRange(0, 1, 1, s)).toBeNull();
    expect(moveBarRange(0, 1, 2, s)).toBeNull();

    // Move bar 0 forward past bar 2 (gap 3)
    const fwd = moveBarRange(0, 0, 3, s);
    expect(fwd).toEqual({ newStart: 2, newEnd: 2 });
    expect(getBarKeyMode(2, s)).toBe('G Major');
    expect(getBarTimeSig(2, s)).toEqual({ numerator: 3, denominator: 4 });

    // Undo restores exact previous state
    expect(undo(s)).toBe(true);
    expect(getBarKeyMode(0, s)).toBe('G Major');
  });

  it('preserves effective key and meter on subsequent bars when deleting the bar that introduced a change', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addBars(2, s); // 6 bars
    setTimeSignature({ numerator: 5, denominator: 4 }, 1, s); // bars 1..5 are 5/4
    setKeySignatureChange(1, 'D Major', s); // bars 1..5 are D Major

    // Delete bar 1 (the bar that originally held the change entry)
    expect(deleteBarAt(1, s)).toBe(true);
    expect(getTotalBars(s)).toBe(5);
    expect(getBarTimeSig(0, s)).toEqual({ numerator: 4, denominator: 4 });
    expect(getBarTimeSig(1, s)).toEqual({ numerator: 5, denominator: 4 });
    expect(getBarKeyMode(1, s)).toBe('D Major');

    // Delete range 2..3
    expect(deleteBarRange(2, 3, s)).toBe(2);
    expect(getTotalBars(s)).toBe(3);

    // Clear range 0..1 removes notes inside bars 0..1 only
    clearBarRange(0, 1, s);
    const bar2Start = getBarStartTick(2, s);
    expect(s.tracks.harmony.notes.some((n) => n.startTick < bar2Start)).toBe(false);
    expect(s.tracks.harmony.notes.some((n) => n.startTick >= bar2Start)).toBe(true);
  });

  it('inserts and duplicates bar ranges in the middle without clobbering later bars', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    setKeySignatureChange(3, 'F Major', s);

    expect(insertBarsAt(1, 2, s)).toBe(2);
    expect(getTotalBars(s)).toBe(6);
    expect(getBarKeyMode(5, s)).toBe('F Major');
    expect(getBarKeyMode(1, s)).toBe('C Major');

    const dup = duplicateBarRangeAt(0, 1, 2, s);
    expect(dup).toEqual({ newStart: 2, newEnd: 3 });
    expect(getTotalBars(s)).toBe(8);
    expect(getBarKeyMode(7, s)).toBe('F Major');

    expect(copyBarRange(0, 1, s)).toBe(2);
    expect(pasteBarRange(4, s)).toBe(true);
    expect(getChordsForBar(4, s)[0].root).toBe(getChordsForBar(0, s)[0].root);
  });

  it('computes key change cancellation naturals, header widths, and scoped transposition', () => {
    expect(formatKeyShort('C Major')).toBe('C Maj');
    expect(formatKeyShort('A Minor')).toBe('Am');
    expect(formatKeyShort('F# Harmonic Minor')).toBe('F♯m(h)');

    // G Major (+1#) -> C Major (0) yields 1 cancellation natural
    const gToC = getKeyChangeAccidentals('G Major', 'C Major');
    expect(gToC).toHaveLength(1);
    expect(gToC[0].sym).toBe('♮');

    // G Major (+1#) -> F Major (-1b) yields 1 natural then 1 flat
    const gToF = getKeyChangeAccidentals('G Major', 'F Major');
    expect(gToF.map((i) => i.sym)).toEqual(['♮', '♭']);

    // D Major (+2#) -> G Major (+1#) yields 1 sharp then 1 cancellation natural
    const dToG = getKeyChangeAccidentals('D Major', 'G Major');
    expect(dToG.map((i) => i.sym)).toEqual(['♯', '♮']);

    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    addBars(2, s); // 6 bars
    setKeySignatureChange(2, 'Eb Major', s);
    setTimeSignature({ numerator: 6, denominator: 8 }, 2, s);
    const m = getBarChangeHeaderMetrics(2, s);
    expect(m.hasKeyChange).toBe(true);
    expect(m.hasTimeChange).toBe(true);
    expect(m.timeOffsetX).toBeGreaterThan(m.keyOffsetX + m.keyWidth);
    expect(m.padLeft).toBeGreaterThan(m.timeOffsetX);
    expect(getBarLayoutWidthPx(2, 204, s)).toBeGreaterThan(getBarLayoutWidthPx(0, 204, s) * 0.7);
    expect(getAllSignatureChanges(s)).toEqual([
      { bar: 2, keyChange: 'Eb Major', timeChange: { numerator: 6, denominator: 8 } },
    ]);

    // Scoped transpose changes bars 2..3 but stops before bar 4's existing key change
    const s2 = createInitialState();
    loadBlueprintIntoState('bright', false, s2);
    addBars(2, s2); // 6 bars
    setKeySignatureChange(4, 'A Minor', s2);
    const bar1Root = getChordsForBar(1, s2)[0].root;
    const bar2OrigRoot = getChordsForBar(2, s2)[0].root;
    const bar4OrigRoot = getChordsForBar(4, s2)[0].root;
    setKeySignatureChange(2, 'D Major', s2, { transpose: true });
    expect(getChordsForBar(1, s2)[0].root).toBe(bar1Root); // bar before unchanged
    expect(getChordsForBar(2, s2)[0].root).not.toBe(bar2OrigRoot); // bar 2 transposed
    expect(getChordsForBar(4, s2)[0].root).toBe(bar4OrigRoot); // later key section untouched
  });

  it('tracks and prunes bar range selections and resolves playback range', () => {
    clearSelectedBarRange();
    expect(getSelectedBarRange()).toBeNull();
    // With no bar selection, playback falls back to loop range
    expect(getPlaybackBarRange({ startBar: 0, endBar: 7 }, 8)).toEqual({
      startBar: 0,
      endBar: 7,
      isSelection: false,
    });
    expect(getPlaybackBarRange({ startBar: 2, endBar: 5 }, 8)).toEqual({
      startBar: 2,
      endBar: 5,
      isSelection: false,
    });

    setSelectedBarRange(4, 1);
    expect(getSelectedBarRange()).toEqual({ start: 1, end: 4 });
    expect(isBarSelected(2)).toBe(true);
    expect(isBarSelected(0)).toBe(false);
    // Selection overrides loop/full song playback range
    expect(getPlaybackBarRange({ startBar: 0, endBar: 7 }, 8)).toEqual({
      startBar: 1,
      endBar: 4,
      isSelection: true,
    });

    // Single selected bar loops only that bar
    setSelectedBarRange(2, 2);
    expect(getPlaybackBarRange({ startBar: 0, endBar: 7 }, 8)).toEqual({
      startBar: 2,
      endBar: 2,
      isSelection: true,
    });

    setSelectedBarRange(1, 4);
    pruneBarSelection(3);
    expect(getSelectedBarRange()).toEqual({ start: 1, end: 2 });
    pruneBarSelection(1);
    expect(getSelectedBarRange()).toBeNull();
  });
});

describe('Deterministic Sequential Note & Rest Placement', () => {
  it('places quarter notes and explicit rests sequentially across a 4/4 bar and rejects when full', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [];

    const r1 = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 60, durationTicks: 480 }, s);
    const r2 = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 64, durationTicks: 480 }, s);
    const r3 = placeSequentialNoteInBar(s.tracks.melody, 0, { durationTicks: 480, isRest: true }, s);
    const r4 = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 67, durationTicks: 480 }, s);
    const historyBeforeFull = s.history.length;
    const r5 = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 72, durationTicks: 480 }, s);

    expect(r1?.note.startTick).toBe(0);
    expect(r2?.note.startTick).toBe(480);
    expect(r3?.note.startTick).toBe(960);
    expect(r3?.note.isRest).toBe(true);
    expect(r4?.note.startTick).toBe(1440);
    expect(r5).toBeNull();
    expect(s.history.length).toBe(historyBeforeFull);
    expect(getNextSequentialSlotInBar(s.tracks.melody, 0, 1, s)).toBeNull();

    // Bar 2 starts deterministically at tick 1920 regardless of Bar 1
    const b2 = placeSequentialNoteInBar(s.tracks.melody, 1, { pitchMidi: 62, durationTicks: 480 }, s);
    expect(b2?.note.startTick).toBe(1920);
  });

  it('fits overflowing durations to remaining space in a bar and respects non-4/4 meters', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [];
    setTimeSignature({ numerator: 3, denominator: 4 }, 0, s); // 1440 ticks

    const a = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 60, durationTicks: 960 }, s);
    expect(a?.fitted).toBe(false);
    expect(a?.note.durationTicks).toBe(960);

    // Only 480 ticks left in 3/4 -> placing a 960t half note fits to 480t
    const b = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 64, durationTicks: 960, tuplet: { actual: 3, normal: 2 } }, s);
    expect(b?.note.startTick).toBe(960);
    expect(b?.note.durationTicks).toBe(480);
    expect(b?.fitted).toBe(true);
    expect(b?.note.tuplet).toBeNull();
    expect(getNextSequentialSlotInBar(s.tracks.melody, 0, 1, s)).toBeNull();
  });

  it('fills interior gaps deterministically, collapses chord tones, and isolates voices', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'n1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.8, voice: 1 },
      { id: 'n3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.8, voice: 1 },
    ];

    const slot = getNextSequentialSlotInBar(s.tracks.melody, 0, 1, s);
    expect(slot).toEqual({ startTick: 480, maxDurationTicks: 480, isGap: true });

    const placed = placeSequentialNoteInBar(s.tracks.melody, 0, { pitchMidi: 64, durationTicks: 480, voice: 1 }, s);
    expect(placed?.note.startTick).toBe(480);
    expect(getNextSequentialSlotInBar(s.tracks.melody, 0, 1, s)).toEqual({
      startTick: 1440,
      maxDurationTicks: 480,
      isGap: false,
    });

    // Voice 2 advances independently from beat 1
    expect(getNextSequentialSlotInBar(s.tracks.melody, 0, 2, s)).toEqual({
      startTick: 0,
      maxDurationTicks: 1920,
      isGap: false,
    });

    // Simultaneous harmony chord tones filling bar 1 count as full
    expect(getNextSequentialSlotInBar(s.tracks.harmony, 0, 1, s)).toBeNull();
    s.tracks.harmony.notes = s.tracks.harmony.notes.filter((n) => n.startTick >= 1920);
    const h1 = placeSequentialNoteInBar(s.tracks.harmony, 0, { pitchMidi: 60, durationTicks: 480 }, s);
    const h2 = placeSequentialNoteInBar(s.tracks.harmony, 0, { pitchMidi: 64, durationTicks: 480 }, s);
    expect(h1?.note.startTick).toBe(0);
    expect(h2?.note.startTick).toBe(480);
  });

  it('gives the dorian blueprint explicit rests with no gaps in any bar', () => {
    const s = createInitialState();
    loadBlueprintIntoState('dorian', false, s);
    for (let b = 0; b < 4; b++) {
      expect(getNextSequentialSlotInBar(s.tracks.melody, b, 1, s)).toBeNull();
    }
    expect(s.tracks.melody.notes.some((n) => n.isRest)).toBe(true);
  });

  it('repairs overlapping staggered quarter notes into equally spaced beats and materializes interior rests', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    // Exact layout from legacy staggered placement:
    // Bar 1: C(0), E(240), G(480), C(1440)  Bar 2: C(1920), B(2160), G(2400), E(2640)  Bar 3: C(3840)
    s.tracks.melody.notes = [
      { id: 'b1n1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'b1n2', pitchMidi: 64, startTick: 240, durationTicks: 480, velocity: 0.85 },
      { id: 'b1n3', pitchMidi: 67, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'b1n4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
      { id: 'b2n1', pitchMidi: 72, startTick: 1920, durationTicks: 480, velocity: 0.85 },
      { id: 'b2n2', pitchMidi: 71, startTick: 2160, durationTicks: 480, velocity: 0.85 },
      { id: 'b2n3', pitchMidi: 67, startTick: 2400, durationTicks: 480, velocity: 0.85 },
      { id: 'b2n4', pitchMidi: 64, startTick: 2640, durationTicks: 480, velocity: 0.85 },
      { id: 'b3n1', pitchMidi: 60, startTick: 3840, durationTicks: 480, velocity: 0.85 },
    ];
    // Bar 4 has a non-overlapping interior gap: C(5760, 480) .. G(6720, 480)
    s.tracks.melody.notes.push(
      { id: 'b4n1', pitchMidi: 60, startTick: 5760, durationTicks: 480, velocity: 0.85 },
      { id: 'b4n2', pitchMidi: 67, startTick: 6720, durationTicks: 480, velocity: 0.85 }
    );

    const harmBefore = s.tracks.harmony.notes.map((n) => n.startTick);
    const res = repairAllPitchedBars(s, { fillGapsWithRests: true });
    expect(res.packed).toBeGreaterThan(0);
    expect(res.restsAdded).toBe(1);

    const b1 = s.tracks.melody.notes.filter((n) => n.startTick < 1920);
    const b2 = s.tracks.melody.notes.filter((n) => n.startTick >= 1920 && n.startTick < 3840);
    const b3 = s.tracks.melody.notes.filter((n) => n.startTick >= 3840 && n.startTick < 5760);
    const b4 = s.tracks.melody.notes.filter((n) => n.startTick >= 5760);

    expect(b1.map((n) => n.startTick)).toEqual([0, 480, 960, 1440]);
    expect(b2.map((n) => n.startTick)).toEqual([1920, 2400, 2880, 3360]);
    expect(b3.map((n) => n.startTick)).toEqual([3840]);
    expect(b4.map((n) => ({ tick: n.startTick, dur: n.durationTicks, rest: Boolean(n.isRest) }))).toEqual([
      { tick: 5760, dur: 480, rest: false },
      { tick: 6240, dur: 480, rest: true },
      { tick: 6720, dur: 480, rest: false },
    ]);
    // Simultaneous chord tones in harmony are preserved
    expect(s.tracks.harmony.notes.map((n) => n.startTick)).toEqual(harmBefore);
  });

  it('turns deleted middle notes into explicit rests, compacts when deleting rests, and removes trailing notes', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'm1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'm2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'm3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'm4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
    ];

    // Deleting m2 (before m3, m4) replaces it with an explicit quarter rest
    const r1 = deleteNotesOnScore(new Set(['m2']), s);
    expect(r1).toEqual({ deleted: 0, rested: 1, reflowed: 0 });
    expect(s.tracks.melody.notes.find((n) => n.id === 'm2')?.isRest).toBe(true);
    expect(s.tracks.melody.notes.find((n) => n.id === 'm3')?.startTick).toBe(960);

    // Deleting the explicit rest removes it and packs m3 & m4 left
    const r2 = deleteNotesOnScore(new Set(['m2']), s);
    expect(r2.deleted).toBe(1);
    expect(r2.reflowed).toBe(2);
    expect(s.tracks.melody.notes.map((n) => n.startTick)).toEqual([0, 480, 960]);

    // Deleting trailing m4 removes it cleanly with no leftover rest
    const r3 = deleteNotesOnScore(new Set(['m4']), s);
    expect(r3).toEqual({ deleted: 1, rested: 0, reflowed: 0 });
    expect(s.tracks.melody.notes.map((n) => n.id)).toEqual(['m1', 'm3']);

    // Selecting all remaining notes clears the bar cleanly
    deleteNotesOnScore(new Set(['m1', 'm3']), s);
    expect(s.tracks.melody.notes).toHaveLength(0);
  });

  it('hard-deletes and compacts gaps with collapse:true, and deep-clones / sequentially pastes & duplicates in score mode', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'c1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85, articulations: ['staccato'] },
      { id: 'c2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'c3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'c4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
    ];

    // Copy c1 & c2, then paste into full Bar 1 in scoreMode -> spills cleanly to Bar 2 without overlap
    expect(copyNotes(new Set(['c1', 'c2']), s)).toBe(2);
    const pasted = pasteNotes(0, undefined, s, { scoreMode: true });
    expect(pasted).toHaveLength(2);
    const pastedNotes = s.tracks.melody.notes.filter((n) => pasted.includes(n.id));
    expect(pastedNotes.map((n) => ({ t: n.startTick, m: n.pitchMidi }))).toEqual([
      { t: 1920, m: 60 },
      { t: 2400, m: 64 },
    ]);
    // Articulations are deep-cloned so mutating pasted note doesn't affect original
    pastedNotes[0].articulations!.push('accent');
    expect(s.tracks.melody.notes.find((n) => n.id === 'c1')?.articulations).toEqual(['staccato']);

    // Duplicate pasted notes in scoreMode -> placed right after them in Bar 2 (2880, 3360)
    const duped = duplicateNotes(new Set(pasted), s, { scoreMode: true });
    expect(duped).toHaveLength(2);
    const dupedNotes = s.tracks.melody.notes.filter((n) => duped.includes(n.id));
    expect(dupedNotes.map((n) => n.startTick)).toEqual([2880, 3360]);

    // Hard delete (collapse: true) removes c2 and compacts c3 & c4 left with no rest
    const hardDel = deleteNotesOnScore(new Set(['c2']), s, { collapse: true });
    expect(hardDel).toEqual({ deleted: 1, rested: 0, reflowed: 2 });
    const bar1 = s.tracks.melody.notes.filter((n) => n.startTick < 1920);
    expect(bar1.some((n) => n.isRest)).toBe(false);
    expect(bar1.map((n) => ({ id: n.id, t: n.startTick }))).toEqual([
      { id: 'c1', t: 0 },
      { id: 'c3', t: 480 },
      { id: 'c4', t: 960 },
    ]);
  });

  it('reflows bar on score duration edits and reverts when growing would overflow the bar', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'd1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'd2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'd3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'd4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
    ];

    // Turning d2 into a half note (960t) would total 2400 > 1920 -> reverted cleanly
    const over = applyScoreDurationMutation(new Set(['d2']), 'set', { baseTicks: 960 }, s);
    expect(over.overflowedBars).toEqual([1]);
    expect(s.tracks.melody.notes.map((n) => ({ t: n.startTick, d: n.durationTicks }))).toEqual([
      { t: 0, d: 480 },
      { t: 480, d: 480 },
      { t: 960, d: 480 },
      { t: 1440, d: 480 },
    ]);

    // Shortening d2 to an eighth note (240t) pulls d3 & d4 left with no gap
    const ok = applyScoreDurationMutation(new Set(['d2']), 'set', { baseTicks: 240 }, s);
    expect(ok.overflowedBars).toEqual([]);
    expect(s.tracks.melody.notes.map((n) => ({ t: n.startTick, d: n.durationTicks }))).toEqual([
      { t: 0, d: 480 },
      { t: 480, d: 240 },
      { t: 720, d: 480 },
      { t: 1200, d: 480 },
    ]);

    // Growing d2 back to quarter note (480t) now fits and pushes d3 & d4 right
    const grow = applyScoreDurationMutation(new Set(['d2']), 'set', { baseTicks: 480 }, s);
    expect(grow.overflowedBars).toEqual([]);
    expect(s.tracks.melody.notes.map((n) => n.startTick)).toEqual([0, 480, 960, 1440]);
    expect(splitDurationIntoRestTicks(720)).toEqual([480, 240]);
    expect(reflowBarVoice(s.tracks.melody, 0, 1, s)).toEqual({ overflowed: false, moved: 0 });
  });

  it('fits duration edits in full bars by absorbing rests first, then trimming tail, and updates chord siblings together', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);

    // Case 1: Full bar of 4 quarter notes -> growing d2 to half removes d4 and shifts d3
    s.tracks.melody.notes = [
      { id: 'd1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'd2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'd3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'd4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
    ];
    const fitHalf = applyScoreDurationMutation(new Set(['d2']), 'set', { baseTicks: 960, overflow: 'fit' }, s);
    expect(fitHalf.overflowedBars).toEqual([]);
    expect(fitHalf.trimmedBars).toEqual([1]);
    expect(fitHalf.clampedBars).toEqual([]);
    expect(s.tracks.melody.notes.map((n) => ({ id: n.id, t: n.startTick, d: n.durationTicks }))).toEqual([
      { id: 'd1', t: 0, d: 480 },
      { id: 'd2', t: 480, d: 960 },
      { id: 'd3', t: 1440, d: 480 },
    ]);

    // Case 2: Undo restores bar; dotting d2 trims trailing note without deleting it
    expect(undo(s)).toBe(true);
    const fitDot = applyScoreDurationMutation(new Set(['d2']), 'dot', { overflow: 'fit' }, s);
    expect(fitDot.overflowedBars).toEqual([]);
    expect(fitDot.trimmedBars).toEqual([1]);
    expect(s.tracks.melody.notes.map((n) => ({ id: n.id, t: n.startTick, d: n.durationTicks }))).toEqual([
      { id: 'd1', t: 0, d: 480 },
      { id: 'd2', t: 480, d: 720 },
      { id: 'd3', t: 1200, d: 480 },
      { id: 'd4', t: 1680, d: 240 },
    ]);

    // Case 3: Rest after target is absorbed before touching pitched notes
    s.tracks.melody.notes = [
      { id: 'a1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'a2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'r1', pitchMidi: 60, startTick: 960, durationTicks: 480, velocity: 0, isRest: true },
      { id: 'a4', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
    ];
    const absorbRest = applyScoreDurationMutation(new Set(['a2']), 'set', { baseTicks: 960, overflow: 'fit' }, s);
    expect(absorbRest.overflowedBars).toEqual([]);
    expect(absorbRest.trimmedBars).toEqual([]);
    expect(s.tracks.melody.notes.map((n) => ({ id: n.id, t: n.startTick, d: n.durationTicks }))).toEqual([
      { id: 'a1', t: 0, d: 480 },
      { id: 'a2', t: 480, d: 960 },
      { id: 'a4', t: 1440, d: 480 },
    ]);

    // Case 4: Setting beat 2 to a whole note trims later notes and clamps to remaining bar length (1440t)
    const clampWhole = applyScoreDurationMutation(new Set(['a2']), 'set', { baseTicks: 1920, overflow: 'fit' }, s);
    expect(clampWhole.overflowedBars).toEqual([]);
    expect(clampWhole.trimmedBars).toEqual([1]);
    expect(clampWhole.clampedBars).toEqual([1]);
    expect(s.tracks.melody.notes.map((n) => ({ id: n.id, t: n.startTick, d: n.durationTicks }))).toEqual([
      { id: 'a1', t: 0, d: 480 },
      { id: 'a2', t: 480, d: 1440 },
    ]);

    // Case 5: Growing the last note in a full bar with no rests reverts cleanly and reports overflow
    s.tracks.melody.notes = [
      { id: 'e1', pitchMidi: 60, startTick: 0, durationTicks: 960, velocity: 0.85 },
      { id: 'e2', pitchMidi: 64, startTick: 960, durationTicks: 960, velocity: 0.85 },
    ];
    const noRoom = applyScoreDurationMutation(new Set(['e2']), 'set', { baseTicks: 1920, overflow: 'fit' }, s);
    expect(noRoom.overflowedBars).toEqual([1]);
    expect(s.tracks.melody.notes.map((n) => ({ id: n.id, t: n.startTick, d: n.durationTicks }))).toEqual([
      { id: 'e1', t: 0, d: 960 },
      { id: 'e2', t: 960, d: 960 },
    ]);

    // Case 6: Selecting one note in a stacked harmony chord changes duration of all chord siblings
    s.tracks.harmony.notes = [
      { id: 'h1', pitchMidi: 60, startTick: 0, durationTicks: 1920, velocity: 0.68 },
      { id: 'h2', pitchMidi: 64, startTick: 0, durationTicks: 1920, velocity: 0.68 },
      { id: 'h3', pitchMidi: 67, startTick: 0, durationTicks: 1920, velocity: 0.68 },
    ];
    const chordRes = applyScoreDurationMutation(new Set(['h2']), 'set', { baseTicks: 960, overflow: 'fit' }, s);
    expect(chordRes.overflowedBars).toEqual([]);
    expect(chordRes.changed).toBe(3);
    expect(s.tracks.harmony.notes.map((n) => n.durationTicks)).toEqual([960, 960, 960]);
  });

  it('strips overflowing rests in 4/4 bars and packs notes from beat 1 without adding bogus leading rests', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    // Bar 1: extra 8th rest + 16th rest + 4 quarter notes (> 1920 ticks)
    // Bar 2: extra 8th rest + 4 quarter notes (2160 > 1920 ticks)
    // Bar 3: 4 quarter notes shifted right by 240 ticks (spills past barEnd, no rests yet)
    s.tracks.melody.notes = [
      { id: 'r1a', pitchMidi: 60, startTick: 0, durationTicks: 240, velocity: 0, isRest: true },
      { id: 'n1a', pitchMidi: 60, startTick: 120, durationTicks: 480, velocity: 0.85 },
      { id: 'n1b', pitchMidi: 64, startTick: 600, durationTicks: 480, velocity: 0.85 },
      { id: 'n1c', pitchMidi: 67, startTick: 1080, durationTicks: 480, velocity: 0.85 },
      { id: 'r1b', pitchMidi: 60, startTick: 1560, durationTicks: 120, velocity: 0, isRest: true },
      { id: 'n1d', pitchMidi: 71, startTick: 1680, durationTicks: 480, velocity: 0.85 },

      { id: 'r2a', pitchMidi: 60, startTick: 1920, durationTicks: 240, velocity: 0, isRest: true },
      { id: 'n2a', pitchMidi: 72, startTick: 2160, durationTicks: 480, velocity: 0.85 },
      { id: 'n2b', pitchMidi: 71, startTick: 2640, durationTicks: 480, velocity: 0.85 },
      { id: 'n2c', pitchMidi: 67, startTick: 3120, durationTicks: 480, velocity: 0.85 },
      { id: 'n2d', pitchMidi: 64, startTick: 3600, durationTicks: 480, velocity: 0.85 },

      { id: 'n3a', pitchMidi: 60, startTick: 4080, durationTicks: 480, velocity: 0.85 },
      { id: 'n3b', pitchMidi: 62, startTick: 4560, durationTicks: 480, velocity: 0.85 },
      { id: 'n3c', pitchMidi: 64, startTick: 5040, durationTicks: 480, velocity: 0.85 },
      { id: 'n3d', pitchMidi: 65, startTick: 5520, durationTicks: 480, velocity: 0.85 },
    ];

    repairAllPitchedBars(s, { fillGapsWithRests: true });

    const b1 = s.tracks.melody.notes.filter((n) => n.startTick < 1920);
    const b2 = s.tracks.melody.notes.filter((n) => n.startTick >= 1920 && n.startTick < 3840);
    const b3 = s.tracks.melody.notes.filter((n) => n.startTick >= 3840 && n.startTick < 5760);

    expect(b1.some((n) => n.isRest)).toBe(false);
    expect(b1.map((n) => n.startTick)).toEqual([0, 480, 960, 1440]);
    expect(b2.some((n) => n.isRest)).toBe(false);
    expect(b2.map((n) => n.startTick)).toEqual([1920, 2400, 2880, 3360]);
    expect(b3.some((n) => n.isRest)).toBe(false);
    expect(b3.map((n) => n.startTick)).toEqual([3840, 4320, 4800, 5280]);
  });
});

describe('Optional Core Tracks (Harmony / Bass / Drums)', () => {
  it('removes and re-adds harmony, bass, and drums cleanly while skipping chord sync for removed tracks', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(getAllTracks(s)).toHaveLength(4);
    expect(getAllPitchedTracks(s)).toHaveLength(3);

    expect(removeCoreTrack('harmony', s)).toBe(true);
    expect(removeCoreTrack('bass', s)).toBe(true);
    expect(removeCoreTrack('rhythm', s)).toBe(true);
    expect(isCoreTrackRemoved('harmony', s)).toBe(true);
    expect(isCoreTrackRemoved('bass', s)).toBe(true);
    expect(isCoreTrackRemoved('rhythm', s)).toBe(true);
    expect(getRemovedCoreTracks(s)).toEqual(['harmony', 'bass', 'rhythm']);
    expect(getAllTracks(s).map((t) => getTrackKey(t))).toEqual(['melody']);
    expect(getAllPitchedTracks(s).map((t) => getTrackKey(t))).toEqual(['melody']);

    // Editing / syncing a chord must not repopulate removed harmony or bass tracks
    s.tracks.harmony.notes = [];
    s.tracks.bass.notes = [];
    syncBarFromChord(0, s);
    expect(s.tracks.harmony.notes).toHaveLength(0);
    expect(s.tracks.bass.notes).toHaveLength(0);

    // Serialization preserves removed tracks
    const raw = serializeState(s);
    const s2 = createInitialState();
    applySerializedProject(JSON.parse(raw), s2);
    expect(getRemovedCoreTracks(s2)).toEqual(['harmony', 'bass', 'rhythm']);
    expect(getAllTracks(s2).map((t) => getTrackKey(t))).toEqual(['melody']);

    // Adding them back restores them cleanly
    expect(addCoreTrack('harmony', s2)).toBe(true);
    expect(addCoreTrack('bass', s2)).toBe(true);
    expect(addCoreTrack('rhythm', s2)).toBe(true);
    expect(getRemovedCoreTracks(s2)).toEqual([]);
    expect(getAllTracks(s2)).toHaveLength(4);
  });

  it('falls back active Sound Lab and Piano Roll lanes when harmony or bass is removed', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.soundLabLane = 'harmony';
    s.activePrLane = 'bass';

    removeCoreTrack('harmony', s);
    expect(s.soundLabLane).toBe('melody');

    removeCoreTrack('bass', s);
    expect(s.activePrLane).toBe('melody');
  });

  it('allows bars without chord symbols, does not stamp fake chords onto blank bars, and clears chordless melody hints safely', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    expect(hasActiveChordTrack(s)).toBe(true);

    // Removing the only chord on bar 0 works and clears auto-synced harmony/bass notes in bar 0
    const bar0Chord = getPrimaryChordForBar(0, s)!;
    expect(removeChordById(bar0Chord.id, s)).toBe(true);
    expect(getChordsForBar(0, s)).toHaveLength(0);
    expect(getPrimaryChordForBar(0, s)).toBeUndefined();
    expect(s.tracks.harmony.notes.some((n) => n.startTick < BAR_TICKS)).toBe(false);
    expect(s.tracks.bass.notes.some((n) => n.startTick < BAR_TICKS)).toBe(false);

    // Inserting a blank bar leaves it chordless
    expect(insertBarAt(1, s)).toBe(true);
    expect(getChordsForBar(1, s)).toHaveLength(0);

    // Removing both harmony and bass marks no chord track active and stops addBars from inventing chords
    removeCoreTrack('harmony', s);
    removeCoreTrack('bass', s);
    expect(hasActiveChordTrack(s)).toBe(false);
    const prevBars = getTotalBars(s);
    expect(addBars(2, s)).toBe(2);
    expect(getChordsForBar(prevBars, s)).toHaveLength(0);
    expect(getChordsForBar(prevBars + 1, s)).toHaveLength(0);

    // Melody hints on a chordless bar must not fall back to another bar's chord
    expect(
      classifyMelodyNote(
        { id: 'nc1', pitchMidi: 61, startTick: 0, durationTicks: 480, velocity: 0.85 },
        s.chords,
        'C Major',
        true,
        { barIdx: 0, chord: undefined, beatTicks: 480 }
      )
    ).toBe('passing');

    // Clear all chord symbols and round-trip JSON cleanly with 0 chords
    expect(clearAllChords(s)).toBe(true);
    expect(s.chords).toHaveLength(0);
    const validated = validateProjectJSON(serializeState(s));
    expect(validated.chords).toHaveLength(0);
    const s2 = createInitialState();
    applySerializedProject(validated, s2);
    expect(s2.chords).toHaveLength(0);
    expect(getTotalBars(s2)).toBe(prevBars + 2);

    // clearBarChords is a safe no-op when already empty
    expect(clearBarChords(0, s2)).toBe(false);
  });
});

describe('Stem, Tie & Slur Direction Engraving Rules', () => {
  const midY = 56; // e.g., staffTop (38) + 18

  it('uses the middle-line rule and farthest-note tie-break in single-voice bars even when voice=1 is stored', () => {
    // Below middle line -> stem up
    expect(resolveStemUp([midY + 9], midY, 1, false)).toBe(true);
    // On middle line -> stem down
    expect(resolveStemUp([midY], midY, 1, false)).toBe(false);
    // Above middle line -> stem down (even though voice=1)
    expect(resolveStemUp([midY - 13.5], midY, 1, false)).toBe(false);
    // Group: farther above -> stem down
    expect(resolveStemUp([midY + 9, midY - 13.5], midY, 1, false)).toBe(false);
    // Group: farther below -> stem up
    expect(resolveStemUp([midY + 18, midY - 9], midY, 1, false)).toBe(true);
    // Group: equidistant from middle line -> stem down
    expect(resolveStemUp([midY + 9, midY - 9], midY, 1, false)).toBe(false);
  });

  it('separates stems strictly by voice in two-voice polyphonic bars', () => {
    expect(resolveStemUp([midY - 18], midY, 1, true)).toBe(true);
    expect(resolveStemUp([midY + 18], midY, 2, true)).toBe(false);
  });

  it('places slurs and ties opposite the stems in single-voice bars and outward in two-voice bars', () => {
    // Single-voice: stems up -> below (+1); stems down or mixed -> above (-1)
    expect(resolveCurveDir([true, true], 1, false)).toBe(1);
    expect(resolveCurveDir([false, false], 1, false)).toBe(-1);
    expect(resolveCurveDir([true, false], 1, false)).toBe(-1);
    // Two-voice: V1 above (-1), V2 below (+1)
    expect(resolveCurveDir([true, true], 1, true)).toBe(-1);
    expect(resolveCurveDir([false, false], 2, true)).toBe(1);
  });

  it('splits chord tie directions outward (lower notes below, upper notes above)', () => {
    // Single note keeps fallback
    expect(resolveChordTieDir(0, 1, -1)).toBe(-1);
    expect(resolveChordTieDir(0, 1, 1)).toBe(1);
    // 2-note chord: bottom below (+1), top above (-1)
    expect(resolveChordTieDir(0, 2, -1)).toBe(1);
    expect(resolveChordTieDir(1, 2, -1)).toBe(-1);
    // 3-note chord: bottom below (+1), middle keeps fallback, top above (-1)
    expect(resolveChordTieDir(0, 3, -1)).toBe(1);
    expect(resolveChordTieDir(1, 3, -1)).toBe(-1);
    expect(resolveChordTieDir(1, 3, 1)).toBe(1);
    expect(resolveChordTieDir(2, 3, 1)).toBe(-1);
    // 4-note chord: lower pair below (+1), upper pair above (-1)
    expect(resolveChordTieDir(0, 4, -1)).toBe(1);
    expect(resolveChordTieDir(1, 4, -1)).toBe(1);
    expect(resolveChordTieDir(2, 4, 1)).toBe(-1);
    expect(resolveChordTieDir(3, 4, 1)).toBe(-1);
  });

  it('ties consecutive selected chord pairs forward without stamping a dangling tie on the trailing chord', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.bass.notes = [
      { id: 'g1', pitchMidi: 55, startTick: 480, durationTicks: 1440, velocity: 0.85 },
      { id: 'b1', pitchMidi: 59, startTick: 480, durationTicks: 1440, velocity: 0.85 },
      { id: 'g2', pitchMidi: 55, startTick: 1920, durationTicks: 1920, velocity: 0.85, tied: true },
      { id: 'b2', pitchMidi: 59, startTick: 1920, durationTicks: 1920, velocity: 0.85, tied: true },
    ];
    const allIds = new Set(['g1', 'b1', 'g2', 'b2']);

    // First toggle: ties bar 1 forward and clears stale dangling ties on bar 2
    toggleNoteTie(allIds, s);
    expect(s.tracks.bass.notes.find((n) => n.id === 'g1')?.tied).toBe(true);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b1')?.tied).toBe(true);
    expect(s.tracks.bass.notes.find((n) => n.id === 'g2')?.tied).toBe(false);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b2')?.tied).toBe(false);

    // Second toggle: unties bar 1 cleanly
    toggleNoteTie(allIds, s);
    expect(s.tracks.bass.notes.find((n) => n.id === 'g1')?.tied).toBe(false);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b1')?.tied).toBe(false);
    expect(s.tracks.bass.notes.find((n) => n.id === 'g2')?.tied).toBe(false);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b2')?.tied).toBe(false);
  });
});

describe('Insert Before Note & Quick Chord Builder', () => {
  it('inserts a rest or note prior to a chord/note, shifts later notes right, absorbs trailing rests, and reverts when full', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.bass.notes = [
      { id: 'b1', pitchMidi: 43, startTick: 0, durationTicks: 480, velocity: 0.82 },
      { id: 'b2', pitchMidi: 47, startTick: 0, durationTicks: 480, velocity: 0.82 },
    ];

    // Insert quarter rest before bass chord at Beat 1 -> shifts both G2 & B2 to Beat 2 (480)
    const r1 = insertEventBeforeNote('b2', { isRest: true, durationTicks: 480 }, s);
    expect(r1.overflowedBar).toBeNull();
    expect(r1.note?.isRest).toBe(true);
    expect(r1.note?.startTick).toBe(0);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b1')?.startTick).toBe(480);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b2')?.startTick).toBe(480);

    // Insert quarter note before b1 -> shifts rest or chord? Inserting before b1 puts new note at 480, chord moves to 960
    const r2 = insertEventBeforeNote('b1', { isRest: false, durationTicks: 480, pitchMidi: 45 }, s);
    expect(r2.overflowedBar).toBeNull();
    expect(r2.note?.startTick).toBe(480);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b1')?.startTick).toBe(960);
    expect(s.tracks.bass.notes.find((n) => n.id === 'b2')?.startTick).toBe(960);

    // Full bar with trailing rest absorbs rest cleanly
    s.tracks.melody.notes = [
      { id: 'm1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'm2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'm3', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'mr', pitchMidi: 60, startTick: 1440, durationTicks: 480, velocity: 0, isRest: true },
    ];
    const r3 = insertEventBeforeNote('m1', { isRest: true, durationTicks: 480 }, s);
    expect(r3.overflowedBar).toBeNull();
    expect(s.tracks.melody.notes.find((n) => n.id === 'm1')?.startTick).toBe(480);
    expect(s.tracks.melody.notes.find((n) => n.id === 'mr')).toBeUndefined();

    // Completely full bar with no rests reverts cleanly and does not add a dead undo snapshot
    const histBefore = s.history.length;
    s.tracks.melody.notes = [
      { id: 'f1', pitchMidi: 60, startTick: 0, durationTicks: 960, velocity: 0.85 },
      { id: 'f2', pitchMidi: 64, startTick: 960, durationTicks: 960, velocity: 0.85 },
    ];
    const r4 = insertEventBeforeNote('f1', { isRest: true, durationTicks: 480 }, s);
    expect(r4.overflowedBar).toBe(1);
    expect(r4.note).toBeNull();
    expect(s.history.length).toBe(histBefore);
    expect(s.tracks.melody.notes.map((n) => n.startTick)).toEqual([0, 960]);

    // Fit mode inserts into a completely full bar by trimming the trailing event cleanly
    const r5 = insertEventBeforeNote('f2', { isRest: true, durationTicks: 480, overflow: 'fit' }, s);
    expect(r5.overflowedBar).toBeNull();
    expect(r5.trimmed).toBe(true);
    expect(r5.note?.startTick).toBe(960);
    expect(r5.note?.isRest).toBe(true);
    expect(s.tracks.melody.notes.find((n) => n.id === 'f2')?.startTick).toBe(1440);
    expect(s.tracks.melody.notes.find((n) => n.id === 'f2')?.durationTicks).toBe(480);
  });

  it('inserts notes/rests after a note or chord and steps adjacent events cleanly', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'n1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'n1b', pitchMidi: 64, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'n2', pitchMidi: 67, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'n3', pitchMidi: 72, startTick: 960, durationTicks: 960, velocity: 0.85 },
    ];

    // Adjacent stepping skips chord siblings and respects track boundaries
    expect(getAdjacentNoteId('n1', -1, s)).toBeNull();
    expect(getAdjacentNoteId('n1', 1, s)?.noteId).toBe('n2');
    expect(getAdjacentNoteId('n1b', 1, s)?.noteId).toBe('n2');
    expect(getAdjacentNoteId('n2', -1, s)?.note.startTick).toBe(0);
    expect(getAdjacentNoteId('n3', 1, s)).toBeNull();

    // Insert quarter note after chord n1/n1b in full bar with fit -> trims n3 from 960 to 480
    const afterRes = insertEventAfterNote('n1', { isRest: false, pitchMidi: 62, durationTicks: 480, overflow: 'fit' }, s);
    expect(afterRes.overflowedBar).toBeNull();
    expect(afterRes.trimmed).toBe(true);
    expect(afterRes.note?.startTick).toBe(480);
    expect(s.tracks.melody.notes.find((n) => n.id === 'n2')?.startTick).toBe(960);
    expect(s.tracks.melody.notes.find((n) => n.id === 'n3')?.startTick).toBe(1440);
    expect(s.tracks.melody.notes.find((n) => n.id === 'n3')?.durationTicks).toBe(480);

    // Insert rest after the very last note in a full bar with fit -> trims trailing note cleanly
    const endRes = insertEventAfterNote('n3', { isRest: true, durationTicks: 240, overflow: 'fit' }, s);
    expect(endRes.overflowedBar).toBeNull();
    expect(endRes.trimmed).toBe(true);
    expect(endRes.note?.startTick).toBe(1680);
    expect(endRes.note?.durationTicks).toBe(240);
    expect(s.tracks.melody.notes.find((n) => n.id === 'n3')?.durationTicks).toBe(240);
  });

  it('reorders events within a full bar and moves events across bars with undoable fit', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'a', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'b', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
      { id: 'c', pitchMidi: 67, startTick: 960, durationTicks: 480, velocity: 0.85 },
      { id: 'd', pitchMidi: 72, startTick: 1440, durationTicks: 480, velocity: 0.85 },
      { id: 'e', pitchMidi: 62, startTick: 1920, durationTicks: 480, velocity: 0.85 },
      { id: 'f', pitchMidi: 65, startTick: 2400, durationTicks: 480, velocity: 0.85 },
    ];

    // Same-bar reorder in a completely full bar never trims or overflows: [a, b, c, d] -> [a, c, b, d]
    const sameRes = moveEventsToSlot(['b'], { barIdx: 0, beforeNoteId: 'd' }, { overflow: 'fit' }, s);
    expect(sameRes.overflowedBar).toBeNull();
    expect(sameRes.trimmed).toBe(false);
    expect(sameRes.moved).toBe(1);
    const bar0Order = s.tracks.melody.notes.filter((n) => n.startTick < 1920).map((n) => [n.id, n.startTick]);
    expect(bar0Order).toEqual([['a', 0], ['c', 480], ['b', 960], ['d', 1440]]);

    // No-op drop back at same position does not push undo snapshot
    const histBefore = s.history.length;
    const noopRes = moveEventsToSlot(['b'], { barIdx: 0, beforeNoteId: 'd' }, { overflow: 'fit' }, s);
    expect(noopRes.moved).toBe(0);
    expect(s.history.length).toBe(histBefore);

    // Cross-bar move: move 'd' from Bar 1 before 'e' in Bar 2 -> Bar 1 compacts, Bar 2 becomes [d, e, f]
    const crossRes = moveEventsToSlot(['d'], { barIdx: 1, beforeNoteId: 'e' }, { overflow: 'fit' }, s);
    expect(crossRes.overflowedBar).toBeNull();
    expect(crossRes.trimmed).toBe(false);
    expect(s.tracks.melody.notes.filter((n) => n.startTick < 1920).map((n) => [n.id, n.startTick])).toEqual([
      ['a', 0], ['c', 480], ['b', 960],
    ]);
    expect(s.tracks.melody.notes.filter((n) => n.startTick >= 1920 && n.startTick < 3840).map((n) => [n.id, n.startTick])).toEqual([
      ['d', 1920], ['e', 2400], ['f', 2880],
    ]);
  });

  it('copies and pastes notes and single-track measures across instruments and defaults clefs to instrument primary clef', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);

    // Adding instruments defaults clef to their primary clef
    const cello = addExtraTrack('cello', undefined, s)!;
    const viola = addExtraTrack('viola', undefined, s)!;
    const flute = addExtraTrack('flute', undefined, s)!;
    expect(cello.clef).toBe('bass');
    expect(viola.clef).toBe('alto');
    expect(flute.clef).toBe('treble');

    // Switching instrument updates clef to the new instrument's primary clef
    setTrackInstrument(flute.id!, 'trombone', true, s);
    expect(flute.clef).toBe('bass');
    setTrackInstrument('melody', 'viola', true, s);
    expect(s.tracks.melody.clef).toBe('alto');

    // Copy/paste single-track measures from Melody Bar 1 onto Cello Bar 2
    s.tracks.melody.notes = [
      { id: 'm1', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85 },
      { id: 'm2', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.85 },
    ];
    cello.notes = [
      { id: 'old', pitchMidi: 48, startTick: 1920, durationTicks: 960, velocity: 0.8 },
    ];
    const copiedCount = copyTrackBarRange('melody', 0, 0, s);
    expect(copiedCount).toBe(2);
    const pasteRes = pasteTrackBarRange(cello.id!, 1, s);
    expect(pasteRes.blockedReason).toBeNull();
    expect(pasteRes.pastedNotes).toBe(2);
    expect(cello.notes.map((n) => [n.pitchMidi, n.startTick])).toEqual([[60, 1920], [64, 2400]]);

    // Block pasting pitched measures onto drum track
    const blockedRes = pasteTrackBarRange('rhythm', 0, s);
    expect(blockedRes.blockedReason).toBeTruthy();

    // Copy/paste selected notes from Melody onto Viola
    copyNotes(new Set(['m1', 'm2']), s);
    const pastedIds = pasteNotes(0, viola.id!, s, { scoreMode: true });
    expect(pastedIds.length).toBe(2);
    expect(viola.notes.map((n) => [n.pitchMidi, n.startTick])).toEqual([[60, 0], [64, 480]]);

    // Block pasting pitched notes onto drum track
    expect(pasteNotes(0, 'rhythm', s, { scoreMode: true })).toEqual([]);

    // clearTrackBarRange only clears the targeted track's bar, leaving other tracks untouched
    s.tracks.bass.notes = [{ id: 'bkeep', pitchMidi: 36, startTick: 1920, durationTicks: 480, velocity: 0.85 }];
    const cleared = clearTrackBarRange(cello.id!, 1, 1, s);
    expect(cleared).toBe(2);
    expect(cello.notes.filter((n) => n.startTick >= 1920 && n.startTick < 3840).length).toBe(0);
    expect(s.tracks.bass.notes.length).toBe(1);
  });

  it('hits notes by head or stem and hits rests across their full vertical glyph height', () => {
    const notes = [
      { id: 'n1', trackKey: 'melody', x: 120, y: 60, sysIdx: 0, isRest: false, yMin: 39, yMax: 60 },
      { id: 'r1', trackKey: 'melody', x: 170, y: 56, sysIdx: 0, isRest: true, yMin: 40, yMax: 72 },
    ];
    expect(findNoteAtSvgPoint(notes, 0, 122, 62)).toBe('n1'); // notehead
    expect(findNoteAtSvgPoint(notes, 0, 120, 42, false)).toBeNull(); // Draw mode: stem stays open for chord stacking
    expect(findNoteAtSvgPoint(notes, 0, 120, 51, false)).toBeNull(); // Draw mode: a 3rd above (9px) stays open for chord stacking
    expect(findNoteAtSvgPoint(notes, 0, 120, 42, true)).toBe('n1'); // Select mode: stem hits select the note
    expect(findNoteAtSvgPoint(notes, 0, 170, 41)).toBe('r1'); // top of rest glyph
    expect(findNoteAtSvgPoint(notes, 0, 170, 71)).toBe('r1'); // bottom of rest glyph
    expect(findNoteAtSvgPoint(notes, 0, 145, 56)).toBeNull(); // empty gap between them
  });

  it('stacks chord tones cleanly onto existing notes without duplicating pitches or leaving dead undo entries', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.melody.notes = [
      { id: 'root', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85, voice: 1, tuplet: { actual: 3, normal: 2 } },
    ];
    const r1 = stackNoteOnTick(s.tracks.melody, 0, 1, { pitchMidi: 64 }, s);
    expect(r1.alreadyExists).toBe(false);
    expect(r1.note?.durationTicks).toBe(480);
    expect(r1.note?.tuplet).toEqual({ actual: 3, normal: 2 });
    expect(r1.chordPitches).toEqual([60, 64]);

    const histBefore = s.history.length;
    const dup = stackNoteOnTick(s.tracks.melody, 0, 1, { pitchMidi: 64 }, s);
    expect(dup.alreadyExists).toBe(true);
    expect(dup.note).toBeNull();
    expect(s.history.length).toBe(histBefore);

    const r2 = stackNoteOnTick(s.tracks.melody, 0, 1, { pitchMidi: 67 }, s);
    expect(r2.chordPitches).toEqual([60, 64, 67]);
    expect(s.tracks.melody.notes.length).toBe(3);
  });

  it('builds and switches chords cleanly from the selected note root without duplicating tones or changing voice', () => {
    const s = createInitialState();
    loadBlueprintIntoState('bright', false, s);
    s.tracks.bass.notes = [
      { id: 'root', pitchMidi: 48, startTick: 0, durationTicks: 480, velocity: 0.85, voice: 1 },
    ];

    // Build Major triad on C3 -> [48, 52, 55]
    const maj = buildChordOnSelectedNotes(new Set(['root']), 'maj', s);
    expect(maj.chordNoteIds).toHaveLength(3);
    expect(s.tracks.bass.notes.map((n) => n.pitchMidi).sort((a, b) => a - b)).toEqual([48, 52, 55]);
    expect(s.tracks.bass.notes.every((n) => (n.voice ?? 1) === 1)).toBe(true);

    // Switching to Min7 replaces siblings cleanly -> [48, 51, 55, 58]
    const min7 = buildChordOnSelectedNotes(new Set(maj.chordNoteIds), 'min7', s);
    expect(min7.chordNoteIds).toHaveLength(4);
    expect(s.tracks.bass.notes.map((n) => n.pitchMidi).sort((a, b) => a - b)).toEqual([48, 51, 55, 58]);

    // Harmonizing with an existing tone (+3rd in C Major = E, not duplicated if already present)
    s.tracks.bass.notes = [
      { id: 'hroot', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.85, voice: 1 },
    ];
    expect(harmonizeSelectedNotes(new Set(['hroot']), 2, s)).toHaveLength(1);
    expect(harmonizeSelectedNotes(new Set(['hroot']), 2, s)).toHaveLength(0);
  });

  it('uses instrument name as primary track identifier with optional persisted custom name', () => {
    const s = createInitialState();
    // All default lines start unnamed and display their instrument / drum kit
    expect(getTrackCustomName(s.tracks.melody)).toBe('');
    expect(getTrackDisplayName(s.tracks.melody, s)).toBe('Warm Electric Piano');
    expect(getTrackDisplayName(s.tracks.harmony, s)).toBe('Warm Synth Pad');
    expect(getTrackDisplayName(s.tracks.bass, s)).toBe('Classic Synth Bass');
    expect(getTrackDisplayName(s.tracks.rhythm, s)).toBe('Studio Acoustic');
    expect(getTrackSubLabel(s.tracks.melody, s)).toBe('');

    // Adding an extra track without a custom name leaves it unnamed (no "LAYER 1")
    const extra = addExtraTrack('violin', undefined, s)!;
    expect(extra.name).toBe('');
    expect(getTrackDisplayName(extra, s)).toBe('Violin');

    // Setting a custom name preserves casing and exposes the instrument as subtitle
    renameTrack('melody', 'Main Hook', s);
    renameTrack(getTrackKey(extra), 'Verse Strings', s);
    expect(getTrackDisplayName(s.tracks.melody, s)).toBe('Main Hook');
    expect(getTrackSubLabel(s.tracks.melody, s)).toBe('Warm Electric Piano');
    expect(getTrackDisplayName(extra, s)).toBe('Verse Strings');
    expect(getTrackSubLabel(extra, s)).toBe('Violin');

    // Serialized JSON round-trips custom names on both core and extra tracks
    const raw = JSON.parse(serializeState(s)) as SerializedProject;
    expect(raw.trackNames?.melody).toBe('Main Hook');
    expect(raw.trackNames?.bass).toBeUndefined();
    const s2 = createInitialState();
    applySerializedProject(raw, s2);
    expect(getTrackDisplayName(s2.tracks.melody, s2)).toBe('Main Hook');
    expect(getTrackDisplayName(s2.tracks.bass, s2)).toBe('Classic Synth Bass');
    expect(getTrackDisplayName(s2.extraTracks[0], s2)).toBe('Verse Strings');

    // Legacy auto-generated labels (LAYER N, MELODY, DRUMS, etc.) are cleared on load
    const legacy = JSON.parse(serializeState(s)) as SerializedProject;
    legacy.trackNames = { melody: 'MELODY', harmony: 'Keep Me', bass: 'BASS', rhythm: 'DRUMS' };
    legacy.extraTracks![0].name = 'LAYER 1';
    const s3 = createInitialState();
    applySerializedProject(legacy, s3);
    expect(s3.tracks.melody.name).toBe('');
    expect(s3.tracks.harmony.name).toBe('Keep Me');
    expect(s3.tracks.bass.name).toBe('');
    expect(s3.tracks.rhythm.name).toBe('');
    expect(s3.extraTracks[0].name).toBe('');
    expect(getTrackDisplayName(s3.extraTracks[0], s3)).toBe('Violin');

    // Passing blank clears a custom name back to the instrument name
    renameTrack('melody', '   ', s);
    expect(s.tracks.melody.name).toBe('');
    expect(getTrackDisplayName(s.tracks.melody, s)).toBe('Warm Electric Piano');
    expect(undo(s)).toBe(true);
    expect(s.tracks.melody.name).toBe('Main Hook');

    // Linter range warning uses the instrument name when unnamed
    const picc = addExtraTrack('piccolo', undefined, s)!;
    picc.notes.push({ id: 'p-low', pitchMidi: 60, startTick: 0, durationTicks: 480, velocity: 0.8 });
    const issue = runLinter(s).find((i) => i.type === 'range' && i.trackId === getTrackKey(picc));
    expect(issue?.title).toContain('Piccolo');
  });

  it('reorders track rows via moveTrackInOrder and persists custom order cleanly', () => {
    const s = createInitialState();
    expect(getAllTracks(s).map((t) => getTrackKey(t))).toEqual(['melody', 'harmony', 'bass', 'rhythm']);

    // Default order is omitted from serialized JSON
    const initialJson = JSON.parse(serializeState(s)) as SerializedProject;
    expect(initialJson.trackOrder).toBeUndefined();

    // Move bass before melody, then rhythm after bass
    expect(moveTrackInOrder('bass', 'melody', 'before', s)).toBe(true);
    expect(moveTrackInOrder('rhythm', 'bass', 'after', s)).toBe(true);
    expect(getAllTracks(s).map((t) => getTrackKey(t))).toEqual(['bass', 'rhythm', 'melody', 'harmony']);
    expect(getAllPitchedTracks(s).map((t) => getTrackKey(t))).toEqual(['bass', 'melody', 'harmony']);

    // Round-trip through JSON
    const saved = JSON.parse(serializeState(s)) as SerializedProject;
    expect(saved.trackOrder).toEqual(['bass', 'rhythm', 'melody', 'harmony']);
    const restored = createInitialState();
    applySerializedProject(saved, restored);
    expect(getAllTracks(restored).map((t) => getTrackKey(t))).toEqual(['bass', 'rhythm', 'melody', 'harmony']);

    // Removing and restoring a track preserves its slot
    removeCoreTrack('rhythm', restored);
    expect(getAllTracks(restored).map((t) => getTrackKey(t))).toEqual(['bass', 'melody', 'harmony']);
    addCoreTrack('rhythm', restored);
    expect(getAllTracks(restored).map((t) => getTrackKey(t))).toEqual(['bass', 'rhythm', 'melody', 'harmony']);

    // Extra tracks integrate cleanly and undo reverts reorder
    const extra = addExtraTrack('violin', undefined, s)!;
    const ek = getTrackKey(extra);
    expect(getAllTracks(s).map((t) => getTrackKey(t))).toEqual(['bass', 'rhythm', 'melody', 'harmony', ek]);
    expect(moveTrackInOrder(ek, 'bass', 'before', s)).toBe(true);
    expect(getAllTracks(s).map((t) => getTrackKey(t))[0]).toBe(ek);
    expect(undo(s)).toBe(true);
    expect(getAllTracks(s).map((t) => getTrackKey(t))[4]).toBe(ek);

    // Moving back to default clears trackOrder
    const s2 = createInitialState();
    moveTrackInOrder('bass', 'melody', 'before', s2);
    expect(s2.trackOrder).toBeDefined();
    moveTrackInOrder('bass', 'harmony', 'after', s2);
    expect(s2.trackOrder).toBeUndefined();
  });
});

describe('Whole note centering, unlimited tracks & proportional score zoom', () => {
  it('centers full-bar whole notes and whole-note chords, while keeping partial/multi-event bars on beat 1', () => {
    const bg44 = { bar: 0, x: 88, w: 204, startTick: 0, durTicks: 1920, sysIdx: 0 };
    const center = getBarCenterX(bg44);
    const beat1 = xForTickInBar(0, bg44);
    expect(center).toBeGreaterThan(beat1 + 60);

    // Single whole note filling 4/4
    const singleWhole = [{ id: 'w1', pitchMidi: 60, startTick: 0, durationTicks: 1920, velocity: 0.8 }];
    expect(isCenteredWholeEventInBar(singleWhole, 0, bg44)).toBe(true);
    expect(xForBarNoteTick(0, bg44, singleWhole)).toBeCloseTo(center, 5);

    // Whole-note chord (harmony or stacked melody) filling 4/4
    const wholeChord = [
      { id: 'c1', pitchMidi: 60, startTick: 0, durationTicks: 1920, velocity: 0.7 },
      { id: 'c2', pitchMidi: 64, startTick: 0, durationTicks: 1920, velocity: 0.7 },
      { id: 'c3', pitchMidi: 67, startTick: 0, durationTicks: 1920, velocity: 0.7 },
    ];
    expect(isCenteredWholeEventInBar(wholeChord, 0, bg44)).toBe(true);
    expect(xForBarNoteTick(0, bg44, wholeChord)).toBeCloseTo(center, 5);

    // Whole note in 4/4 + second voice quarters -> NOT centered (avoids collision)
    const twoVoice = [
      { id: 'v1w', pitchMidi: 67, startTick: 0, durationTicks: 1920, velocity: 0.8, voice: 1 as const },
      { id: 'v2q', pitchMidi: 60, startTick: 480, durationTicks: 480, velocity: 0.8, voice: 2 as const },
    ];
    expect(isCenteredWholeEventInBar(twoVoice, 0, bg44)).toBe(false);
    expect(xForBarNoteTick(0, bg44, twoVoice)).toBeCloseTo(beat1, 5);

    // Partial whole note in 5/4 (1920 < 2400) -> NOT centered
    const bg54 = { bar: 0, x: 88, w: 255, startTick: 0, durTicks: 2400, sysIdx: 0 };
    expect(isCenteredWholeEventInBar(singleWhole, 0, bg54)).toBe(false);
    expect(xForBarNoteTick(0, bg54, singleWhole)).toBeCloseTo(xForTickInBar(0, bg54), 5);

    // Single whole rest filling 4/4 -> centered
    const wholeRest = [{ id: 'wr1', pitchMidi: 60, startTick: 0, durationTicks: 1920, velocity: 0, isRest: true }];
    expect(isCenteredWholeEventInBar(wholeRest, 0, bg44)).toBe(true);
    expect(xForBarNoteTick(0, bg44, wholeRest)).toBeCloseTo(center, 5);

    // Full-bar rest filling 3/4 -> centered
    const bg34 = { bar: 0, x: 88, w: 153, startTick: 0, durTicks: 1440, sysIdx: 0 };
    const fullRest34 = [{ id: 'wr34', pitchMidi: 60, startTick: 0, durationTicks: 1440, velocity: 0, isRest: true }];
    expect(isCenteredWholeEventInBar(fullRest34, 0, bg34)).toBe(true);
    expect(xForBarNoteTick(0, bg34, fullRest34)).toBeCloseTo(getBarCenterX(bg34), 5);

    // Whole rest + another event in 4/4 -> NOT centered (avoids collision)
    const restWithNote = [
      { id: 'wr2', pitchMidi: 60, startTick: 0, durationTicks: 1920, velocity: 0, isRest: true, voice: 1 as const },
      { id: 'v2n', pitchMidi: 64, startTick: 480, durationTicks: 480, velocity: 0.8, voice: 2 as const },
    ];
    expect(isCenteredWholeEventInBar(restWithNote, 0, bg44)).toBe(false);
    expect(xForBarNoteTick(0, bg44, restWithNote)).toBeCloseTo(beat1, 5);

    // Partial rest in 4/4 (960 < 1920) -> NOT centered
    const halfRest = [{ id: 'hr1', pitchMidi: 60, startTick: 0, durationTicks: 960, velocity: 0, isRest: true }];
    expect(isCenteredWholeEventInBar(halfRest, 0, bg44)).toBe(false);
    expect(xForBarNoteTick(0, bg44, halfRest)).toBeCloseTo(beat1, 5);
  });

  it('allows adding more than 6 extra tracks and preserves them across serialization and import', () => {
    const s = createInitialState();
    for (let i = 0; i < 10; i++) {
      const added = addExtraTrack('violin', `EXTRA ${i + 1}`, s);
      expect(added).not.toBeNull();
    }
    expect(s.extraTracks).toHaveLength(10);
    expect(getAllTracks(s)).toHaveLength(14);

    // Round-trip via JSON serialization preserves all 10 extra tracks
    const parsed = JSON.parse(serializeState(s));
    const restored = createInitialState();
    applySerializedProject(parsed, restored);
    expect(restored.extraTracks).toHaveLength(10);
    expect(restored.extraTracks[9].name).toBe('EXTRA 10');

    // Importing >10 tracks keeps all extra tracks
    const imported = assignImportedTracks(
      Array.from({ length: 12 }, (_, i) => ({
        name: `Part ${i + 1}`,
        isDrum: false,
        isBassHint: false,
        notes: [{ id: `n-${i}`, pitchMidi: 60 + (i % 12), startTick: 0, durationTicks: 480, velocity: 0.8 }],
      })),
      'MIDI'
    );
    expect(imported.extraTracks).toHaveLength(10);
  });

  it('scales score zoom uniformly using DEFAULT_SCORE_ZOOM and wraps systems by scaled width', () => {
    const prevZoom = state.scoreZoom;
    try {
      state.scoreZoom = DEFAULT_SCORE_ZOOM;
      expect(getScoreZoomScale()).toBeCloseTo(1, 5);
      const sys1 = getScoreSystems();
      const barW1 = sys1[0].bars[0].w;

      // Zooming in increases scale factor while keeping internal SVG coordinates proportional
      state.scoreZoom = DEFAULT_SCORE_ZOOM * 1.5;
      expect(getScoreZoomScale()).toBeCloseTo(1.5, 5);
      const sysBig = getScoreSystems();
      expect(sysBig[0].bars[0].w).toBe(barW1); // uniform SVG viewBox scale, not horizontal-only stretch
      expect(sysBig[0].viewH).toBe(sys1[0].viewH);

      // Zooming out decreases scale factor and fits more bars per system
      state.scoreZoom = 108;
      expect(getScoreZoomScale()).toBeLessThan(0.6);
      const sysSmall = getScoreSystems();
      expect(sysSmall[0].bars.length).toBeGreaterThanOrEqual(sysBig[0].bars.length);
    } finally {
      state.scoreZoom = prevZoom;
    }
  });

  it('defaults pointer tool to select and temporarily switches to draw while Shift is held', () => {
    expect(getPointerTool()).toBe('select');
    expect(getEffectivePointerTool()).toBe('select');
    expect(getEffectivePointerTool(true)).toBe('draw');

    setShiftDrawActive(true);
    expect(isShiftDrawActive()).toBe(true);
    expect(getEffectivePointerTool()).toBe('draw');
    setShiftDrawActive(false);
    expect(getEffectivePointerTool()).toBe('select');

    // When explicitly in Draw mode, Shift does not flip back to Select
    setPointerTool('draw');
    expect(getEffectivePointerTool(true)).toBe('draw');
    expect(getEffectivePointerTool(false)).toBe('draw');
    setPointerTool('select');
  });

  it('counts and clears mute and solo across core and extra tracks', () => {
    const s = createInitialState();
    const extra = addExtraTrack('violin', 'Violins', s);
    expect(extra).not.toBeNull();
    expect(getMuteSoloCounts(s)).toEqual({ mutedCount: 0, soloCount: 0 });
    expect(clearAllMutes(s)).toBe(0);
    expect(clearAllSolos(s)).toBe(0);

    s.tracks.melody.muted = true;
    s.tracks.bass.muted = true;
    extra!.solo = true;
    s.tracks.rhythm.solo = true;
    expect(getMuteSoloCounts(s)).toEqual({ mutedCount: 2, soloCount: 2 });

    expect(clearAllMutes(s)).toBe(2);
    expect(getMuteSoloCounts(s)).toEqual({ mutedCount: 0, soloCount: 2 });

    expect(clearAllSolos(s)).toBe(2);
    expect(getMuteSoloCounts(s)).toEqual({ mutedCount: 0, soloCount: 0 });
  });
});
