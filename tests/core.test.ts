import { describe, expect, it } from 'vitest';
import { BAR_TICKS, PPQ } from '../src/core/constants';
import { buildMidiBytes, validateProjectJSON, writeVLQ } from '../src/core/io';
import { runLinter } from '../src/core/linter';
import {
  applyLinterFix,
  changeProjectKey,
  createInitialState,
  deleteNotesByIds,
  invertMelody,
  loadBlueprintIntoState,
  moveSelectedNotes,
  redo,
  retrogradeMelody,
  saveSnapshot,
  serializeState,
  transposeProject,
  undo,
} from '../src/core/state';
import {
  buildChordPitches,
  classifyMelodyNote,
  computeRoman,
  diatonicStepToMidiInKey,
  formatChordSymbol,
  isPitchInKey,
  moveMidiByScaleSteps,
  spellMidiForKey,
} from '../src/core/theory';
import type { ChordEvent } from '../src/core/types';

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
