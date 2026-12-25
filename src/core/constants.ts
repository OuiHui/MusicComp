import type { ChordQuality, DrumRowDef, PitchedRole, ScaleDef, SynthPatch } from './types';

export const PPQ = 480;
export const BEATS_PER_BAR = 4;
export const BAR_TICKS = PPQ * BEATS_PER_BAR;   // 1920
export const TOTAL_BARS = 4;
export const TOTAL_TICKS = BAR_TICKS * TOTAL_BARS; // 7680
export const STEP_TICKS = PPQ / 4;              // 120 (16th note)
export const TOTAL_STEPS = TOTAL_BARS * 16;     // 64

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
/** Canonical root list matching the chord root dropdown */
export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const SCALES: Record<string, ScaleDef> = {
  'C Major':      { root: 0,  intervals: [0, 2, 4, 5, 7, 9, 11], fifths: 0,  preferFlats: false },
  'G Major':      { root: 7,  intervals: [0, 2, 4, 5, 7, 9, 11], fifths: 1,  preferFlats: false },
  'F Major':      { root: 5,  intervals: [0, 2, 4, 5, 7, 9, 11], fifths: -1, preferFlats: true  },
  'A Minor':      { root: 9,  intervals: [0, 2, 3, 5, 7, 8, 10], fifths: 0,  preferFlats: false },
  'D Minor':      { root: 2,  intervals: [0, 2, 3, 5, 7, 8, 10], fifths: -1, preferFlats: true  },
  'E Minor':      { root: 4,  intervals: [0, 2, 3, 5, 7, 8, 10], fifths: 1,  preferFlats: false },
  'D Dorian':     { root: 2,  intervals: [0, 2, 3, 5, 7, 9, 10], fifths: 0,  preferFlats: true  },
  'F Lydian':     { root: 5,  intervals: [0, 2, 4, 6, 7, 9, 11], fifths: 0,  preferFlats: false },
  'G Mixolydian': { root: 7,  intervals: [0, 2, 4, 5, 7, 9, 10], fifths: 0,  preferFlats: false },
};

export const CHORD_INTERVALS: Record<ChordQuality, number[]> = {
  maj:  [0, 4, 7],
  min:  [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim:  [0, 3, 6],
};

export const DRUM_ROWS: DrumRowDef[] = [
  { id: 'hat',   label: 'HI-HAT', midi: 42, staffY: 320, head: 'x' },
  { id: 'perc',  label: 'PERC',   midi: 37, staffY: 329, head: 'x' },
  { id: 'snare', label: 'SNARE',  midi: 38, staffY: 338, head: 'o' },
  { id: 'kick',  label: 'KICK',   midi: 36, staffY: 356, head: 'o' },
];

export const TRACK_ROLES: PitchedRole[] = ['melody', 'harmony', 'bass'];

/** Default synth patch factory for each pitched lane */
export function makeSynthPatch(role: PitchedRole): SynthPatch {
  if (role === 'bass') {
    return {
      wave: 'sawtooth',
      detune: 5,
      cutoff: 640,
      res: 2.2,
      att: 0.01,
      dec: 0.24,
      sus: 0.65,
      rel: 0.22,
      lfoWave: 'sine',
      lfoTarget: 'filter',
      lfoRate: 2.0,
      lfoDepth: 8,
      macros: { brightness: 26, tightness: 66, warmth: 19, motion: 8, space: 8 },
    };
  }
  if (role === 'harmony') {
    return {
      wave: 'triangle',
      detune: 11,
      cutoff: 1900,
      res: 1.4,
      att: 0.05,
      dec: 0.42,
      sus: 0.72,
      rel: 0.55,
      lfoWave: 'sine',
      lfoTarget: 'filter',
      lfoRate: 1.8,
      lfoDepth: 18,
      macros: { brightness: 48, tightness: 32, warmth: 42, motion: 18, space: 42 },
    };
  }
  return {
    wave: 'triangle',
    detune: 6,
    cutoff: 3600,
    res: 1.6,
    att: 0.012,
    dec: 0.28,
    sus: 0.42,
    rel: 0.34,
    lfoWave: 'sine',
    lfoTarget: 'filter',
    lfoRate: 3.2,
    lfoDepth: 14,
    macros: { brightness: 64, tightness: 60, warmth: 23, motion: 14, space: 28 },
  };
}

export interface SynthPreset {
  id: string;
  label: string;
  patch: SynthPatch;
}

export const SYNTH_PRESETS: SynthPreset[] = [
  {
    id: 'ep-warm',
    label: 'Warm Electric Piano',
    patch: {
      wave: 'triangle', detune: 6, cutoff: 3400, res: 1.5,
      att: 0.01, dec: 0.34, sus: 0.38, rel: 0.36,
      lfoWave: 'sine', lfoTarget: 'amp', lfoRate: 4.6, lfoDepth: 16,
      macros: { brightness: 62, tightness: 56, warmth: 23, motion: 16, space: 32 },
    },
  },
  {
    id: 'glass-bell',
    label: 'Archival Glass Bell',
    patch: {
      wave: 'sine', detune: 14, cutoff: 7600, res: 2.8,
      att: 0.005, dec: 0.68, sus: 0.12, rel: 0.75,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.5, lfoDepth: 8,
      macros: { brightness: 84, tightness: 35, warmth: 54, motion: 8, space: 58 },
    },
  },
  {
    id: 'tape-pad',
    label: 'Lo-Fi Tape Pad',
    patch: {
      wave: 'sawtooth', detune: 18, cutoff: 1400, res: 1.2,
      att: 0.18, dec: 0.55, sus: 0.78, rel: 0.85,
      lfoWave: 'triangle', lfoTarget: 'pitch', lfoRate: 1.4, lfoDepth: 22,
      macros: { brightness: 38, tightness: 15, warmth: 69, motion: 22, space: 56 },
    },
  },
  {
    id: 'acid-pluck',
    label: 'Analog Pluck',
    patch: {
      wave: 'square', detune: 4, cutoff: 2600, res: 4.8,
      att: 0.006, dec: 0.18, sus: 0.2, rel: 0.16,
      lfoWave: 'sawtooth', lfoTarget: 'filter', lfoRate: 6.2, lfoDepth: 28,
      macros: { brightness: 54, tightness: 86, warmth: 15, motion: 28, space: 18 },
    },
  },
  {
    id: 'deep-sub',
    label: 'Deep Sub Bass',
    patch: {
      wave: 'sine', detune: 2, cutoff: 380, res: 0.8,
      att: 0.008, dec: 0.18, sus: 0.82, rel: 0.16,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 1.2, lfoDepth: 0,
      macros: { brightness: 12, tightness: 78, warmth: 8, motion: 0, space: 0 },
    },
  },
  {
    id: 'brass-lead',
    label: 'Muted Synth Brass',
    patch: {
      wave: 'sawtooth', detune: 12, cutoff: 2200, res: 2.0,
      att: 0.06, dec: 0.26, sus: 0.7, rel: 0.28,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.0, lfoDepth: 10,
      macros: { brightness: 52, tightness: 50, warmth: 46, motion: 10, space: 26 },
    },
  },
];

/** Computer keyboard to MIDI mapping (C4 row) */
export const KEYBOARD_NOTE_MAP: Record<string, number> = {
  a: 60, // C4
  w: 61, // C#4
  s: 62, // D4
  e: 63, // Eb4
  d: 64, // E4
  f: 65, // F4
  t: 66, // F#4
  g: 67, // G4
  y: 68, // Ab4
  h: 69, // A4
  u: 70, // Bb4
  j: 71, // B4
  k: 72, // C5
  o: 73, // C#5
  l: 74, // D5
};
