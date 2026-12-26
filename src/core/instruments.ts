import { midiToName } from './theory';
import type {
  InstrumentDef,
  InstrumentFamily,
  InstrumentRange,
  LfoTarget,
  NoteEvent,
  PitchedRole,
  SynthPatch,
  WaveformType,
} from './types';

export interface InstrumentFamilyMeta {
  id: InstrumentFamily;
  label: string;
}

export const INSTRUMENT_FAMILIES: InstrumentFamilyMeta[] = [
  { id: 'keys', label: 'Keys & Mallets' },
  { id: 'plucked', label: 'Guitars & Plucked' },
  { id: 'strings', label: 'Bowed Strings' },
  { id: 'woodwinds', label: 'Woodwinds' },
  { id: 'brass', label: 'Brass' },
  { id: 'voices', label: 'Voices / Choir' },
  { id: 'world', label: 'World & Folk' },
  { id: 'synth', label: 'Synths & Textures' },
];

export const DEFAULT_INSTRUMENT_IDS: Record<PitchedRole, string> = {
  melody: 'electric-piano',
  harmony: 'warm-pad',
  bass: 'synth-bass',
};

interface PatchOpts {
  engine?: SynthPatch['engine'];
  wave: WaveformType;
  wave2?: WaveformType;
  o2Mix?: number;
  unisonVoices?: number;
  subMix?: number;
  detune: number;
  glide?: number;
  filterType?: SynthPatch['filterType'];
  cutoff: number;
  res: number;
  att: number;
  dec: number;
  sus: number;
  rel: number;
  lfoWave?: SynthPatch['lfoWave'];
  lfoTarget?: LfoTarget;
  lfoRate?: number;
  lfoDepth?: number;
  space?: number;
  o2Semitones?: number;
  filterEnvAmt?: number;
  filterEnvDec?: number;
  pitchEnvAmt?: number;
  pitchEnvDec?: number;
  noiseAmount?: number;
  noiseContinuous?: boolean;
  fmRatio?: number;
  fmDepth?: number;
  fmDecay?: number;
  drawbars?: [number, number, number, number, number, number];
  pluckDamping?: number;
  formantVowel?: SynthPatch['formantVowel'];
  vowelMorph?: number;
  unisonSpread?: number;
  pulseWidth?: number;
  voiceMode?: SynthPatch['voiceMode'];
  filterSlope?: SynthPatch['filterSlope'];
  drivePosition?: SynthPatch['drivePosition'];
  wtTable?: SynthPatch['wtTable'];
  wtPosition?: number;
  fm4Algorithm?: SynthPatch['fm4Algorithm'];
  fm4Feedback?: number;
  fm4Ops?: SynthPatch['fm4Ops'];
  wavefold?: number;
  ringModMix?: number;
  ringModRatio?: number;
  noiseColor?: SynthPatch['noiseColor'];
  lfoSync?: boolean;
  lfoDivision?: SynthPatch['lfoDivision'];
  lfo2Wave?: SynthPatch['lfo2Wave'];
  lfo2Rate?: number;
  lfo2Depth?: number;
  lfo2Sync?: boolean;
  lfo2Division?: SynthPatch['lfo2Division'];
  modMatrix?: SynthPatch['modMatrix'];
  drive?: number;
  chorus?: number;
  delaySend?: number;
}

function makePatch(o: PatchOpts): SynthPatch {
  const brightness = Math.round(
    Math.max(0, Math.min(100, (Math.log(Math.max(200, o.cutoff) / 200) / Math.log(55)) * 100))
  );
  const tightness = Math.round(Math.max(0, Math.min(100, ((0.24 - Math.min(0.24, o.att)) / 0.23) * 100)));
  const warmth = Math.round(Math.max(0, Math.min(100, (o.detune / 26) * 100)));
  const motion = Math.round(Math.max(0, Math.min(100, o.lfoDepth ?? 0)));
  const space = Math.round(Math.max(0, Math.min(100, o.space ?? 24)));

  return {
    ...(o.engine ? { engine: o.engine } : {}),
    wave: o.wave,
    ...(o.wave2 ? { wave2: o.wave2 } : {}),
    ...(o.o2Mix !== undefined ? { o2Mix: o.o2Mix } : {}),
    ...(o.unisonVoices ? { unisonVoices: o.unisonVoices } : {}),
    ...(o.subMix ? { subMix: o.subMix } : {}),
    detune: o.detune,
    ...(o.glide ? { glide: o.glide } : {}),
    ...(o.filterType ? { filterType: o.filterType } : {}),
    cutoff: o.cutoff,
    res: o.res,
    att: o.att,
    dec: o.dec,
    sus: o.sus,
    rel: o.rel,
    lfoWave: o.lfoWave ?? 'sine',
    lfoTarget: o.lfoTarget ?? 'filter',
    lfoRate: o.lfoRate ?? 2.8,
    lfoDepth: o.lfoDepth ?? 0,
    ...(o.o2Semitones ? { o2Semitones: o.o2Semitones } : {}),
    ...(o.filterEnvAmt ? { filterEnvAmt: o.filterEnvAmt } : {}),
    ...(o.filterEnvDec ? { filterEnvDec: o.filterEnvDec } : {}),
    ...(o.pitchEnvAmt ? { pitchEnvAmt: o.pitchEnvAmt } : {}),
    ...(o.pitchEnvDec ? { pitchEnvDec: o.pitchEnvDec } : {}),
    ...(o.noiseAmount ? { noiseAmount: o.noiseAmount } : {}),
    ...(o.noiseContinuous ? { noiseContinuous: o.noiseContinuous } : {}),
    ...(o.fmRatio !== undefined ? { fmRatio: o.fmRatio } : {}),
    ...(o.fmDepth !== undefined ? { fmDepth: o.fmDepth } : {}),
    ...(o.fmDecay !== undefined ? { fmDecay: o.fmDecay } : {}),
    ...(o.drawbars ? { drawbars: o.drawbars } : {}),
    ...(o.pluckDamping !== undefined ? { pluckDamping: o.pluckDamping } : {}),
    ...(o.formantVowel ? { formantVowel: o.formantVowel } : {}),
    ...(o.vowelMorph !== undefined ? { vowelMorph: o.vowelMorph } : {}),
    ...(o.unisonSpread !== undefined ? { unisonSpread: o.unisonSpread } : {}),
    ...(o.pulseWidth !== undefined ? { pulseWidth: o.pulseWidth } : {}),
    ...(o.voiceMode ? { voiceMode: o.voiceMode } : {}),
    ...(o.filterSlope ? { filterSlope: o.filterSlope } : {}),
    ...(o.drivePosition ? { drivePosition: o.drivePosition } : {}),
    ...(o.wtTable ? { wtTable: o.wtTable } : {}),
    ...(o.wtPosition !== undefined ? { wtPosition: o.wtPosition } : {}),
    ...(o.fm4Algorithm ? { fm4Algorithm: o.fm4Algorithm } : {}),
    ...(o.fm4Feedback !== undefined ? { fm4Feedback: o.fm4Feedback } : {}),
    ...(o.fm4Ops ? { fm4Ops: o.fm4Ops } : {}),
    ...(o.wavefold ? { wavefold: o.wavefold } : {}),
    ...(o.ringModMix ? { ringModMix: o.ringModMix } : {}),
    ...(o.ringModRatio !== undefined ? { ringModRatio: o.ringModRatio } : {}),
    ...(o.noiseColor ? { noiseColor: o.noiseColor } : {}),
    ...(o.lfoSync ? { lfoSync: o.lfoSync } : {}),
    ...(o.lfoDivision ? { lfoDivision: o.lfoDivision } : {}),
    ...(o.lfo2Wave ? { lfo2Wave: o.lfo2Wave } : {}),
    ...(o.lfo2Rate !== undefined ? { lfo2Rate: o.lfo2Rate } : {}),
    ...(o.lfo2Depth !== undefined ? { lfo2Depth: o.lfo2Depth } : {}),
    ...(o.lfo2Sync ? { lfo2Sync: o.lfo2Sync } : {}),
    ...(o.lfo2Division ? { lfo2Division: o.lfo2Division } : {}),
    ...(o.modMatrix ? { modMatrix: o.modMatrix } : {}),
    ...(o.drive ? { drive: o.drive } : {}),
    ...(o.chorus ? { chorus: o.chorus } : {}),
    ...(o.delaySend ? { delaySend: o.delaySend } : {}),
    macros: { brightness, tightness, warmth, motion, space },
  };
}

/**
 * Curated instrument collection with standard concert-pitch musical ranges,
 * comfortable sweet spots, General MIDI program numbers, and tailored Web Audio patches.
 * MIDI reference: C1=24, C2=36, C3=48, C4=60 (Middle C), C5=72, C6=84, C7=96, C8=108.
 */
export const INSTRUMENTS: InstrumentDef[] = [
  // =========================================================================
  // KEYS & MALLETS
  // =========================================================================
  {
    id: 'grand-piano',
    name: 'Grand Piano',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony', 'bass'],
    range: { minMidi: 21, maxMidi: 108, sweetMinMidi: 48, sweetMaxMidi: 84 }, // A0–C8
    gmProgram: 0,
    description: 'Full 88-key acoustic piano with crisp hammer attack and warm sustain.',
    patch: makePatch({
      wave: 'triangle', detune: 5, cutoff: 2600, res: 1.0,
      att: 0.006, dec: 0.62, sus: 0.28, rel: 0.48,
      lfoTarget: 'amp', lfoRate: 1.5, lfoDepth: 0, space: 30,
      o2Semitones: 12, filterEnvAmt: 2.2, noiseAmount: 0.14,
    }),
  },
  {
    id: 'electric-piano',
    name: 'Warm Electric Piano',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony', 'bass'],
    range: { minMidi: 28, maxMidi: 100, sweetMinMidi: 48, sweetMaxMidi: 84 }, // E1–E7 (73-key)
    gmProgram: 4,
    description: 'Gentle tine-style electric keys with a soft, singing top end.',
    patch: makePatch({
      wave: 'triangle', detune: 6, cutoff: 3600, res: 1.6,
      att: 0.012, dec: 0.28, sus: 0.42, rel: 0.34,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 3.2, lfoDepth: 14, space: 28,
      filterEnvAmt: 0.8,
    }),
  },
  {
    id: 'harpsichord',
    name: 'Harpsichord',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 29, maxMidi: 89, sweetMinMidi: 48, sweetMaxMidi: 79 }, // F1–F6
    gmProgram: 6,
    description: 'Bright baroque plucked keyboard with crisp metallic definition.',
    patch: makePatch({
      wave: 'sawtooth', detune: 4, cutoff: 4200, res: 2.2,
      att: 0.005, dec: 0.45, sus: 0.12, rel: 0.18,
      space: 24, o2Semitones: 12, filterEnvAmt: 1.6, noiseAmount: 0.18,
    }),
  },
  {
    id: 'pipe-organ',
    name: 'Pipe Organ',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['harmony', 'bass', 'melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 19,
    description: 'Rich sustained harmonic pipes ideal for stately chords and counter-melodies.',
    patch: makePatch({
      wave: 'triangle', detune: 7, cutoff: 3100, res: 1.1,
      att: 0.035, dec: 0.12, sus: 0.96, rel: 0.22,
      lfoTarget: 'amp', lfoRate: 5.2, lfoDepth: 6, space: 52, o2Semitones: 12,
    }),
  },
  {
    id: 'celesta',
    name: 'Celesta',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 60, maxMidi: 108, sweetMinMidi: 60, sweetMaxMidi: 96 }, // C4–C8
    gmProgram: 8,
    description: 'Sparkling bell-like keyboard for delicate, fairy-tale top lines.',
    patch: makePatch({
      wave: 'sine', detune: 6, cutoff: 8200, res: 1.4,
      att: 0.005, dec: 0.55, sus: 0.1, rel: 0.65,
      space: 52, o2Semitones: 12, noiseAmount: 0.06,
    }),
  },
  {
    id: 'vibraphone',
    name: 'Vibraphone',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 53, maxMidi: 89, sweetMinMidi: 57, sweetMaxMidi: 84 }, // F3–F6
    gmProgram: 11,
    description: 'Warm metallic bars with a gentle shimmering motor tremolo.',
    patch: makePatch({
      wave: 'sine', detune: 3, cutoff: 4600, res: 1.2,
      att: 0.008, dec: 0.72, sus: 0.22, rel: 0.7,
      lfoWave: 'sine', lfoTarget: 'amp', lfoRate: 4.8, lfoDepth: 28, space: 44,
    }),
  },
  {
    id: 'marimba',
    name: 'Marimba',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 48, maxMidi: 96, sweetMinMidi: 55, sweetMaxMidi: 79 }, // C3–C7 (4-oct concert)
    gmProgram: 12,
    description: 'Woody, resonant mallet bars (standard 4-octave concert range).',
    patch: makePatch({
      wave: 'sine', detune: 2, cutoff: 1850, res: 1.6,
      att: 0.005, dec: 0.24, sus: 0.05, rel: 0.18,
      space: 26, filterEnvAmt: 1.8, noiseAmount: 0.16,
    }),
  },

  // =========================================================================
  // GUITARS & PLUCKED
  // =========================================================================
  {
    id: 'nylon-guitar',
    name: 'Nylon Guitar',
    family: 'plucked',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 40, maxMidi: 83, sweetMinMidi: 52, sweetMaxMidi: 76 }, // E2–B5 concert
    transpositionSemitones: -12,
    transpositionLabel: 'Sounds 8vb',
    gmProgram: 24,
    description: 'Mellow classical guitar with rounded, intimate plucked decay.',
    patch: makePatch({
      wave: 'triangle', detune: 3, cutoff: 1950, res: 1.1,
      att: 0.006, dec: 0.42, sus: 0.16, rel: 0.34,
      space: 32, filterEnvAmt: 2.0, noiseAmount: 0.12,
    }),
  },
  {
    id: 'steel-guitar',
    name: 'Steel Acoustic Guitar',
    family: 'plucked',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 40, maxMidi: 88, sweetMinMidi: 45, sweetMaxMidi: 79 }, // E2–E6 concert
    transpositionSemitones: -12,
    transpositionLabel: 'Sounds 8vb',
    gmProgram: 25,
    description: 'Crisp folk guitar with bright transient chime and ringing body.',
    patch: makePatch({
      wave: 'sawtooth', detune: 5, cutoff: 2600, res: 1.4,
      att: 0.005, dec: 0.46, sus: 0.18, rel: 0.36,
      space: 28, filterEnvAmt: 2.4, noiseAmount: 0.18,
    }),
  },
  {
    id: 'electric-guitar',
    name: 'Clean Electric Guitar',
    family: 'plucked',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 40, maxMidi: 88, sweetMinMidi: 45, sweetMaxMidi: 84 }, // E2–E6 (24-fret)
    transpositionSemitones: -12,
    transpositionLabel: 'Sounds 8vb',
    gmProgram: 27,
    description: 'Balanced clean electric guitar great for arpeggios and lead hooks.',
    patch: makePatch({
      wave: 'triangle', detune: 7, cutoff: 3100, res: 1.8,
      att: 0.008, dec: 0.48, sus: 0.36, rel: 0.32,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.5, lfoDepth: 8, space: 34,
      filterEnvAmt: 1.4, noiseAmount: 0.1,
    }),
  },
  {
    id: 'electric-bass',
    name: 'Electric Bass',
    family: 'plucked',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 28, maxMidi: 67, sweetMinMidi: 28, sweetMaxMidi: 55 }, // E1–G4 (4-string)
    transpositionSemitones: -12,
    transpositionLabel: 'Sounds 8vb',
    gmProgram: 33,
    description: 'Punchy fingerstyle 4-string bass anchoring the low end.',
    patch: makePatch({
      wave: 'triangle', detune: 2, cutoff: 580, res: 1.8,
      att: 0.007, dec: 0.32, sus: 0.48, rel: 0.22,
      space: 6, filterEnvAmt: 2.2, noiseAmount: 0.08,
    }),
  },
  {
    id: 'concert-harp',
    name: 'Concert Harp',
    family: 'plucked',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 24, maxMidi: 103, sweetMinMidi: 48, sweetMaxMidi: 84 }, // C1–G7 (47-string)
    gmProgram: 46,
    description: 'Expansive 47-string pedal harp with lush, glowing resonance.',
    patch: makePatch({
      wave: 'triangle', detune: 4, cutoff: 3200, res: 1.0,
      att: 0.008, dec: 0.85, sus: 0.2, rel: 0.85,
      space: 54, filterEnvAmt: 1.4, noiseAmount: 0.07,
    }),
  },

  // =========================================================================
  // BOWED STRINGS
  // =========================================================================
  {
    id: 'violin',
    name: 'Violin',
    family: 'strings',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 55, maxMidi: 105, sweetMinMidi: 55, sweetMaxMidi: 88 }, // G3–A7
    gmProgram: 40,
    description: 'Expressive high string voice with singing sustain and vibrato.',
    patch: makePatch({
      wave: 'sawtooth', detune: 8, cutoff: 3200, res: 1.6,
      att: 0.11, dec: 0.25, sus: 0.82, rel: 0.38,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.4, lfoDepth: 16, space: 42,
      noiseAmount: 0.08,
    }),
  },
  {
    id: 'viola',
    name: 'Viola',
    family: 'strings',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 48, maxMidi: 88, sweetMinMidi: 48, sweetMaxMidi: 81 }, // C3–E6
    gmProgram: 41,
    description: 'Darker, velvety middle string voice sitting gracefully under violin.',
    patch: makePatch({
      wave: 'sawtooth', detune: 9, cutoff: 2100, res: 1.5,
      att: 0.13, dec: 0.28, sus: 0.8, rel: 0.44,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.9, lfoDepth: 14, space: 42,
      noiseAmount: 0.08,
    }),
  },
  {
    id: 'cello',
    name: 'Cello',
    family: 'strings',
    clef: 'bass',
    recommendedRoles: ['bass', 'melody', 'harmony'],
    range: { minMidi: 36, maxMidi: 84, sweetMinMidi: 36, sweetMaxMidi: 67 }, // C2–C6
    gmProgram: 42,
    description: 'Deep, soulful bowed string spanning rich bass to soaring tenor melody.',
    patch: makePatch({
      wave: 'sawtooth', detune: 8, cutoff: 1450, res: 1.6,
      att: 0.14, dec: 0.32, sus: 0.84, rel: 0.48,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.4, lfoDepth: 14, space: 40,
      noiseAmount: 0.09,
    }),
  },
  {
    id: 'contrabass',
    name: 'Contrabass',
    family: 'strings',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 28, maxMidi: 67, sweetMinMidi: 28, sweetMaxMidi: 50 }, // E1–G4 concert
    transpositionSemitones: -12,
    transpositionLabel: 'Sounds 8vb',
    gmProgram: 43,
    description: 'Foundational orchestral double bass (4-string standard range).',
    patch: makePatch({
      wave: 'sawtooth', detune: 6, cutoff: 680, res: 1.4,
      att: 0.11, dec: 0.3, sus: 0.8, rel: 0.38,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 3.6, lfoDepth: 8, space: 22,
      noiseAmount: 0.08,
    }),
  },
  {
    id: 'string-ensemble',
    name: 'String Ensemble',
    family: 'strings',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 105, sweetMinMidi: 48, sweetMaxMidi: 88 }, // C2–A7
    gmProgram: 48,
    description: 'Lush full string section covering cello warmth through soaring violins.',
    patch: makePatch({
      wave: 'sawtooth', detune: 16, cutoff: 2300, res: 1.2,
      att: 0.22, dec: 0.45, sus: 0.86, rel: 0.68,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.2, lfoDepth: 12, space: 56,
    }),
  },

  // =========================================================================
  // WOODWINDS
  // =========================================================================
  {
    id: 'piccolo',
    name: 'Piccolo',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 74, maxMidi: 108, sweetMinMidi: 79, sweetMaxMidi: 103 }, // D5–C8 concert
    transpositionSemitones: 12,
    transpositionLabel: 'Sounds 8va',
    gmProgram: 72,
    description: 'Piercing, airy top-octave flute that floats brightly above the ensemble.',
    patch: makePatch({
      wave: 'sine', detune: 3, cutoff: 6800, res: 1.2,
      att: 0.04, dec: 0.16, sus: 0.84, rel: 0.22,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 6.2, lfoDepth: 12, space: 36,
      noiseAmount: 0.2,
    }),
  },
  {
    id: 'flute',
    name: 'Concert Flute',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 60, maxMidi: 96, sweetMinMidi: 64, sweetMaxMidi: 91 }, // C4–C7
    gmProgram: 73,
    description: 'Pure, breathy soprano woodwind ideal for agile and lyrical melodies.',
    patch: makePatch({
      wave: 'sine', detune: 4, cutoff: 4200, res: 1.1,
      att: 0.055, dec: 0.2, sus: 0.86, rel: 0.28,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.5, lfoDepth: 13, space: 40,
      noiseAmount: 0.22,
    }),
  },
  {
    id: 'oboe',
    name: 'Oboe',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 58, maxMidi: 91, sweetMinMidi: 62, sweetMaxMidi: 84 }, // Bb3–G6
    gmProgram: 68,
    description: 'Poignant double-reed voice with focused nasal clarity.',
    patch: makePatch({
      wave: 'square', detune: 4, cutoff: 2150, res: 3.4,
      att: 0.045, dec: 0.22, sus: 0.84, rel: 0.24,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.3, lfoDepth: 14, space: 34,
      noiseAmount: 0.1,
    }),
  },
  {
    id: 'clarinet',
    name: 'Clarinet (B♭)',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 50, maxMidi: 94, sweetMinMidi: 53, sweetMaxMidi: 84 }, // D3–Bb6 concert
    transpositionSemitones: -2,
    transpositionLabel: 'B♭ · written +2',
    gmProgram: 71,
    description: 'Smooth hollow woodwind spanning smoky lows to bright ringing highs.',
    patch: makePatch({
      wave: 'square', detune: 3, cutoff: 1700, res: 1.4,
      att: 0.04, dec: 0.2, sus: 0.88, rel: 0.26,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.8, lfoDepth: 7, space: 34,
      noiseAmount: 0.12,
    }),
  },
  {
    id: 'bassoon',
    name: 'Bassoon',
    family: 'woodwinds',
    clef: 'bass',
    recommendedRoles: ['bass', 'melody'],
    range: { minMidi: 34, maxMidi: 75, sweetMinMidi: 36, sweetMaxMidi: 67 }, // Bb1–Eb5
    gmProgram: 70,
    description: 'Warm, characterful bass double-reed equally good at humor and poise.',
    patch: makePatch({
      wave: 'sawtooth', detune: 4, cutoff: 1050, res: 2.2,
      att: 0.055, dec: 0.26, sus: 0.8, rel: 0.28,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.4, lfoDepth: 8, space: 26,
      noiseAmount: 0.08,
    }),
  },
  {
    id: 'alto-sax',
    name: 'Alto Saxophone (E♭)',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 49, maxMidi: 80, sweetMinMidi: 53, sweetMaxMidi: 76 }, // Db3–Ab5 concert
    transpositionSemitones: -9,
    transpositionLabel: 'E♭ · written +9',
    gmProgram: 65,
    description: 'Soulful, expressive single-reed voice built for jazz and pop leads.',
    patch: makePatch({
      wave: 'sawtooth', detune: 6, cutoff: 2050, res: 2.4,
      att: 0.038, dec: 0.24, sus: 0.82, rel: 0.26,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.2, lfoDepth: 16, space: 32,
      filterEnvAmt: 0.7, noiseAmount: 0.14,
    }),
  },
  {
    id: 'tenor-sax',
    name: 'Tenor Saxophone (B♭)',
    family: 'woodwinds',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 44, maxMidi: 76, sweetMinMidi: 48, sweetMaxMidi: 72 }, // Ab2–E5 concert
    transpositionSemitones: -14,
    transpositionLabel: 'B♭ · written +14',
    gmProgram: 66,
    description: 'Velvety, full-bodied sax with warm mid-range grit.',
    patch: makePatch({
      wave: 'sawtooth', detune: 7, cutoff: 1450, res: 2.2,
      att: 0.045, dec: 0.28, sus: 0.82, rel: 0.3,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.8, lfoDepth: 15, space: 34,
      filterEnvAmt: 0.6, noiseAmount: 0.16,
    }),
  },

  // =========================================================================
  // BRASS
  // =========================================================================
  {
    id: 'trumpet',
    name: 'Trumpet (B♭)',
    family: 'brass',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 52, maxMidi: 84, sweetMinMidi: 55, sweetMaxMidi: 79 }, // E3–C6 concert
    transpositionSemitones: -2,
    transpositionLabel: 'B♭ · written +2',
    gmProgram: 56,
    description: 'Heroic, brilliant soprano brass with crisp attack and punch.',
    patch: makePatch({
      wave: 'sawtooth', detune: 6, cutoff: 2600, res: 2.1,
      att: 0.032, dec: 0.22, sus: 0.8, rel: 0.22,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.5, lfoDepth: 10, space: 30,
      filterEnvAmt: 1.5, noiseAmount: 0.12,
    }),
  },
  {
    id: 'french-horn',
    name: 'French Horn (F)',
    family: 'brass',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 35, maxMidi: 77, sweetMinMidi: 48, sweetMaxMidi: 72 }, // B1–F5 concert
    transpositionSemitones: -7,
    transpositionLabel: 'F · written +7',
    gmProgram: 60,
    description: 'Noble, golden brass voice bridging woodwinds, strings, and brass.',
    patch: makePatch({
      wave: 'sawtooth', detune: 9, cutoff: 1350, res: 1.5,
      att: 0.085, dec: 0.3, sus: 0.82, rel: 0.42,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.5, lfoDepth: 8, space: 48,
      filterEnvAmt: 0.9,
    }),
  },
  {
    id: 'trombone',
    name: 'Tenor Trombone',
    family: 'brass',
    clef: 'bass',
    recommendedRoles: ['bass', 'harmony', 'melody'],
    range: { minMidi: 40, maxMidi: 70, sweetMinMidi: 41, sweetMaxMidi: 65 }, // E2–Bb4
    gmProgram: 57,
    description: 'Broad, resonant tenor-bass brass ideal for warm chord stabs and fanfares.',
    patch: makePatch({
      wave: 'sawtooth', detune: 7, cutoff: 1550, res: 1.8,
      att: 0.05, dec: 0.28, sus: 0.82, rel: 0.32,
      space: 34, filterEnvAmt: 1.2, noiseAmount: 0.08,
    }),
  },
  {
    id: 'euphonium',
    name: 'Euphonium',
    family: 'brass',
    clef: 'bass',
    recommendedRoles: ['bass', 'melody', 'harmony'],
    range: { minMidi: 34, maxMidi: 70, sweetMinMidi: 41, sweetMaxMidi: 65 }, // Bb1–Bb4
    gmProgram: 57,
    description: 'Silky, mellow conical brass with lyrical cello-like warmth.',
    patch: makePatch({
      wave: 'sawtooth', detune: 6, cutoff: 1120, res: 1.3,
      att: 0.06, dec: 0.28, sus: 0.84, rel: 0.34,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.6, lfoDepth: 10, space: 36,
      filterEnvAmt: 0.8,
    }),
  },
  {
    id: 'tuba',
    name: 'Tuba',
    family: 'brass',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 26, maxMidi: 65, sweetMinMidi: 29, sweetMaxMidi: 58 }, // D1–F4
    gmProgram: 58,
    description: 'Deep, massive brass foundation holding down orchestral and band bass lines.',
    patch: makePatch({
      wave: 'sawtooth', detune: 4, cutoff: 620, res: 1.5,
      att: 0.065, dec: 0.28, sus: 0.84, rel: 0.32,
      space: 22, filterEnvAmt: 0.9,
    }),
  },

  // =========================================================================
  // VOICES / CHOIR
  // =========================================================================
  {
    id: 'soprano-voice',
    name: 'Soprano Voice',
    family: 'voices',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 60, maxMidi: 81, sweetMinMidi: 64, sweetMaxMidi: 77 }, // C4–A5
    gmProgram: 52,
    description: 'Clear, radiant high vocal range (standard choral soprano).',
    patch: makePatch({
      wave: 'triangle', detune: 11, cutoff: 2600, res: 2.2,
      att: 0.14, dec: 0.32, sus: 0.82, rel: 0.52,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.2, lfoDepth: 16, space: 52,
      noiseAmount: 0.12,
    }),
  },
  {
    id: 'alto-voice',
    name: 'Alto Voice',
    family: 'voices',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 53, maxMidi: 74, sweetMinMidi: 57, sweetMaxMidi: 71 }, // F3–D5
    gmProgram: 52,
    description: 'Rich, warm lower treble vocal range (standard choral alto).',
    patch: makePatch({
      wave: 'triangle', detune: 12, cutoff: 1850, res: 2.0,
      att: 0.15, dec: 0.34, sus: 0.82, rel: 0.54,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.8, lfoDepth: 14, space: 50,
      noiseAmount: 0.1,
    }),
  },
  {
    id: 'tenor-voice',
    name: 'Tenor Voice',
    family: 'voices',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 48, maxMidi: 67, sweetMinMidi: 52, sweetMaxMidi: 64 }, // C3–G4
    gmProgram: 53,
    description: 'Lyrical, warm mid-register vocal range (standard choral tenor).',
    patch: makePatch({
      wave: 'sawtooth', detune: 11, cutoff: 1380, res: 1.9,
      att: 0.14, dec: 0.32, sus: 0.8, rel: 0.5,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.7, lfoDepth: 14, space: 48,
      noiseAmount: 0.08,
    }),
  },
  {
    id: 'bass-voice',
    name: 'Bass Voice',
    family: 'voices',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 40, maxMidi: 60, sweetMinMidi: 43, sweetMaxMidi: 57 }, // E2–C4
    gmProgram: 53,
    description: 'Grounded, resonant lowest choral vocal range (standard choral bass).',
    patch: makePatch({
      wave: 'sawtooth', detune: 10, cutoff: 880, res: 1.7,
      att: 0.13, dec: 0.34, sus: 0.82, rel: 0.48,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.1, lfoDepth: 10, space: 44,
    }),
  },

  // =========================================================================
  // SYNTHS & PADS
  // =========================================================================
  {
    id: 'warm-pad',
    name: 'Warm Synth Pad',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony'],
    range: { minMidi: 36, maxMidi: 84, sweetMinMidi: 48, sweetMaxMidi: 72 }, // C2–C6
    gmProgram: 89,
    description: 'Smooth triangle chord bed designed to sit gently beneath any melody.',
    patch: makePatch({
      wave: 'triangle', detune: 11, cutoff: 1900, res: 1.4,
      att: 0.05, dec: 0.42, sus: 0.72, rel: 0.55,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 1.8, lfoDepth: 18, space: 42,
    }),
  },
  {
    id: 'analog-lead',
    name: 'Analog Synth Lead',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 60, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 81,
    description: 'Focused sawtooth synth lead that cuts cleanly through dense mixes.',
    patch: makePatch({
      wave: 'sawtooth', detune: 10, cutoff: 3800, res: 2.6,
      att: 0.015, dec: 0.24, sus: 0.7, rel: 0.26,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.0, lfoDepth: 10, space: 28,
      filterEnvAmt: 0.8,
    }),
  },
  {
    id: 'glass-bell',
    name: 'Archival Glass Bell',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 48, maxMidi: 96, sweetMinMidi: 60, sweetMaxMidi: 84 }, // C3–C7
    gmProgram: 98,
    description: 'Crystalline chime synth with wide shimmer and long glassy decay.',
    patch: makePatch({
      wave: 'sine', detune: 14, cutoff: 7600, res: 2.8,
      att: 0.005, dec: 0.68, sus: 0.12, rel: 0.75,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.5, lfoDepth: 8, space: 58,
      o2Semitones: 12,
    }),
  },
  {
    id: 'tape-pad',
    name: 'Lo-Fi Tape Pad',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony'],
    range: { minMidi: 36, maxMidi: 84, sweetMinMidi: 48, sweetMaxMidi: 72 }, // C2–C6
    gmProgram: 90,
    description: 'Nostalgic detuned pad with slow swell and subtle tape pitch drift.',
    patch: makePatch({
      wave: 'sawtooth', detune: 18, cutoff: 1400, res: 1.2,
      att: 0.18, dec: 0.55, sus: 0.78, rel: 0.85,
      lfoWave: 'triangle', lfoTarget: 'pitch', lfoRate: 1.4, lfoDepth: 22, space: 56,
    }),
  },
  {
    id: 'acid-pluck',
    name: 'Analog Pluck',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody', 'bass'],
    range: { minMidi: 36, maxMidi: 84, sweetMinMidi: 48, sweetMaxMidi: 72 }, // C2–C6
    gmProgram: 80,
    description: 'Snappy retro square pluck with resonant filter movement.',
    patch: makePatch({
      wave: 'square', detune: 4, cutoff: 2600, res: 4.8,
      att: 0.006, dec: 0.18, sus: 0.2, rel: 0.16,
      lfoWave: 'sawtooth', lfoTarget: 'filter', lfoRate: 6.2, lfoDepth: 28, space: 18,
      filterEnvAmt: 1.2,
    }),
  },
  {
    id: 'brass-lead',
    name: 'Muted Synth Brass',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 84, sweetMinMidi: 55, sweetMaxMidi: 79 }, // C2–C6
    gmProgram: 62,
    description: 'Warm 80s analog poly-brass with gentle vibrato and smooth attack.',
    patch: makePatch({
      wave: 'sawtooth', detune: 12, cutoff: 2200, res: 2.0,
      att: 0.06, dec: 0.26, sus: 0.7, rel: 0.28,
      lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 5.0, lfoDepth: 10, space: 26,
      filterEnvAmt: 1.1,
    }),
  },
  {
    id: 'synth-bass',
    name: 'Classic Synth Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 60, sweetMinMidi: 28, sweetMaxMidi: 55 }, // C1–C4
    gmProgram: 38,
    description: 'Punchy analog sawtooth bass with warm low-pass grit.',
    patch: makePatch({
      wave: 'sawtooth', detune: 5, cutoff: 640, res: 2.2,
      att: 0.01, dec: 0.24, sus: 0.65, rel: 0.22,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 2.0, lfoDepth: 8, space: 8,
    }),
  },
  {
    id: 'deep-sub',
    name: 'Deep Sub Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 48, sweetMinMidi: 28, sweetMaxMidi: 48 }, // C1–C3
    gmProgram: 39,
    description: 'Pure sine sub-bass focused strictly on floor-shaking low notes.',
    patch: makePatch({
      wave: 'sine', detune: 2, cutoff: 380, res: 0.8,
      att: 0.008, dec: 0.18, sus: 0.82, rel: 0.16,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 1.2, lfoDepth: 0, space: 0,
    }),
  },

  // =========================================================================
  // NEW MULTI-ENGINE INSTRUMENTS (FM, ADDITIVE, PLUCK, FORMANT, PAD, WORLD)
  // =========================================================================
  {
    id: 'fm-dx-ep',
    name: 'DX7 FM Electric Piano',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 28, maxMidi: 100, sweetMinMidi: 48, sweetMaxMidi: 84 }, // E1–E7
    gmProgram: 5,
    description: '80s crystalline 2-operator FM tines with glassy bell attack.',
    patch: makePatch({
      engine: 'fm', wave: 'sine', detune: 5, cutoff: 7800, res: 1.0,
      att: 0.005, dec: 0.85, sus: 0.25, rel: 0.55,
      fmRatio: 1, fmDepth: 340, fmDecay: 0.42, space: 36, chorus: 24,
    }),
  },
  {
    id: 'hammond-organ',
    name: 'Hammond Drawbar Organ',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody', 'bass'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 16,
    description: '6-harmonic additive tonewheel organ with warm rotary vibrato.',
    patch: makePatch({
      engine: 'additive', wave: 'sine', detune: 5, cutoff: 4600, res: 1.1,
      att: 0.01, dec: 0.1, sus: 0.96, rel: 0.12,
      drawbars: [1.0, 0.72, 0.65, 0.3, 0.2, 0.1],
      lfoWave: 'sine', lfoTarget: 'amp', lfoRate: 6.1, lfoDepth: 22, space: 28, drive: 18,
    }),
  },
  {
    id: 'tubular-bells',
    name: 'Tubular Bells',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 60, maxMidi: 89, sweetMinMidi: 60, sweetMaxMidi: 84 }, // C4–F6
    gmProgram: 14,
    description: 'Metallic inharmonic FM orchestral chimes with long cathedral decay.',
    patch: makePatch({
      engine: 'fm', wave: 'sine', detune: 4, cutoff: 9000, res: 1.0,
      att: 0.005, dec: 1.6, sus: 0.08, rel: 1.5,
      fmRatio: 3.5, fmDepth: 520, fmDecay: 1.1, space: 68,
    }),
  },
  {
    id: 'kalimba',
    name: 'Kalimba (Thumb Piano)',
    family: 'world',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 60, maxMidi: 91, sweetMinMidi: 60, sweetMaxMidi: 84 }, // C4–G6
    gmProgram: 108,
    description: 'Sparkling African thumb piano synthesized with physical pluck modeling.',
    patch: makePatch({
      engine: 'pluck', wave: 'sine', detune: 2, cutoff: 4200, res: 1.0,
      att: 0.005, dec: 0.75, sus: 0.05, rel: 0.45,
      pluckDamping: 0.45, space: 40, delaySend: 18,
    }),
  },
  {
    id: 'koto',
    name: 'Japanese Koto',
    family: 'world',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 50, maxMidi: 86, sweetMinMidi: 55, sweetMaxMidi: 81 }, // D3–D6
    gmProgram: 107,
    description: 'Bright silk-string zither pluck with crisp bridge resonance.',
    patch: makePatch({
      engine: 'pluck', wave: 'triangle', detune: 3, cutoff: 5800, res: 1.2,
      att: 0.005, dec: 0.9, sus: 0.06, rel: 0.52,
      pluckDamping: 0.78, space: 36, delaySend: 22,
    }),
  },
  {
    id: 'sitar-pluck',
    name: 'Sitar Resonance',
    family: 'world',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 48, maxMidi: 84, sweetMinMidi: 55, sweetMaxMidi: 79 }, // C3–C6
    gmProgram: 104,
    description: 'Buzzing harmonic plucked drone string with shimmering metallic edge.',
    patch: makePatch({
      engine: 'pluck', wave: 'sawtooth', detune: 12, cutoff: 6400, res: 3.2,
      att: 0.005, dec: 1.15, sus: 0.14, rel: 0.65,
      pluckDamping: 0.88, drive: 20, space: 46,
    }),
  },
  {
    id: 'steel-drum',
    name: 'Steel Drum (Pan)',
    family: 'world',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 55, maxMidi: 91, sweetMinMidi: 60, sweetMaxMidi: 84 }, // G3–G6
    gmProgram: 114,
    description: 'Sunny Caribbean pitched metal pan powered by harmonic FM synthesis.',
    patch: makePatch({
      engine: 'fm', wave: 'sine', detune: 3, cutoff: 5400, res: 1.2,
      att: 0.006, dec: 0.36, sus: 0.08, rel: 0.28,
      fmRatio: 2, fmDepth: 280, fmDecay: 0.18, space: 30,
    }),
  },
  {
    id: 'pizzicato',
    name: 'Pizzicato Strings',
    family: 'strings',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony', 'bass'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 45,
    description: 'Playful plucked orchestral strings modeled with damped Karplus-Strong body.',
    patch: makePatch({
      engine: 'pluck', wave: 'triangle', detune: 6, cutoff: 3400, res: 1.2,
      att: 0.005, dec: 0.32, sus: 0.04, rel: 0.2,
      pluckDamping: 0.52, space: 34,
    }),
  },
  {
    id: 'choir-aah',
    name: 'Cathedral Choir (Aah)',
    family: 'voices',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 43, maxMidi: 84, sweetMinMidi: 48, sweetMaxMidi: 77 }, // G2–C6
    gmProgram: 52,
    description: 'Lush formant-filtered vocal choir singing open "Aah" vowels.',
    patch: makePatch({
      engine: 'formant', wave: 'sawtooth', detune: 16, cutoff: 2800, res: 4.5,
      att: 0.24, dec: 0.45, sus: 0.88, rel: 0.85,
      formantVowel: 'a', lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.6, lfoDepth: 12,
      space: 66, chorus: 40,
    }),
  },
  {
    id: 'choir-ooh',
    name: 'Velvet Choir (Ooh)',
    family: 'voices',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 40, maxMidi: 81, sweetMinMidi: 48, sweetMaxMidi: 72 }, // E2–A5
    gmProgram: 53,
    description: 'Soft dark "Ooh" vocal formant choir ideal for cinematic beds.',
    patch: makePatch({
      engine: 'formant', wave: 'sawtooth', detune: 14, cutoff: 1800, res: 4.2,
      att: 0.28, dec: 0.5, sus: 0.86, rel: 0.9,
      formantVowel: 'o', lfoWave: 'sine', lfoTarget: 'pitch', lfoRate: 4.2, lfoDepth: 10,
      space: 68, chorus: 38,
    }),
  },
  {
    id: 'supersaw-lead',
    name: 'EDM Supersaw Lead',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 55, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 81,
    description: 'Massive 5-voice detuned unison saw stack built for soaring anthems.',
    patch: makePatch({
      engine: 'analog', wave: 'sawtooth', wave2: 'sawtooth', unisonVoices: 5,
      detune: 28, cutoff: 6200, res: 1.8, subMix: 0.22,
      att: 0.015, dec: 0.25, sus: 0.82, rel: 0.35,
      space: 44, chorus: 32, delaySend: 26, filterEnvAmt: 0.9,
    }),
  },
  {
    id: 'bass-808',
    name: '808 Glide Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 55, sweetMinMidi: 28, sweetMaxMidi: 48 }, // C1–G3
    gmProgram: 39,
    description: 'Booming pitched-punch 808 sub bass with smooth glide and warm saturation.',
    patch: makePatch({
      engine: 'analog', wave: 'sine', wave2: 'triangle', o2Mix: 0.22, subMix: 0.35,
      detune: 1, glide: 0.065, cutoff: 460, res: 1.0,
      pitchEnvAmt: 14, pitchEnvDec: 0.045,
      att: 0.006, dec: 0.95, sus: 0.35, rel: 0.42,
      drive: 34, space: 4,
    }),
  },
  {
    id: 'acid-303',
    name: 'Acid 303 Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass', 'melody'],
    range: { minMidi: 28, maxMidi: 72, sweetMinMidi: 36, sweetMaxMidi: 60 }, // E1–C5
    gmProgram: 38,
    description: 'Squelchy resonant sawtooth acid bassline synth with snappy filter bite.',
    patch: makePatch({
      engine: 'analog', wave: 'sawtooth', wave2: 'square', o2Mix: 0.28,
      detune: 3, glide: 0.04, cutoff: 480, res: 11.5,
      filterEnvAmt: 3.4, filterEnvDec: 0.2,
      att: 0.005, dec: 0.22, sus: 0.18, rel: 0.14,
      drive: 42, delaySend: 18, space: 10,
    }),
  },
  {
    id: 'fm-metallic-bass',
    name: 'FM Slap Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 60, sweetMinMidi: 28, sweetMaxMidi: 52 }, // C1–E3
    gmProgram: 36,
    description: 'Snappy punchy FM synth bass with bright metallic slap attack.',
    patch: makePatch({
      engine: 'fm', wave: 'sine', detune: 2, cutoff: 3400, res: 1.4,
      att: 0.005, dec: 0.32, sus: 0.3, rel: 0.16,
      fmRatio: 1, fmDepth: 620, fmDecay: 0.14, drive: 14, space: 6,
    }),
  },
  {
    id: 'shimmer-pad',
    name: 'Shimmer Ethereal Pad',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 }, // C2–C7
    gmProgram: 91,
    description: 'Wide atmospheric fifth-and-octave shimmer pad for filmic soundscapes.',
    patch: makePatch({
      engine: 'pad', wave: 'sawtooth', wave2: 'triangle', detune: 24,
      unisonSpread: 82, cutoff: 2600, res: 1.5,
      att: 0.45, dec: 0.85, sus: 0.88, rel: 1.45,
      lfoWave: 'sine', lfoTarget: 'filter', lfoRate: 0.6, lfoDepth: 34,
      space: 78, chorus: 55, delaySend: 38,
    }),
  },
  // Tier 1 Showcase Presets
  {
    id: 'wt-vocal-pad',
    name: 'Wavetable Vocal Morph',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 79 },
    gmProgram: 54,
    description: 'Morphing formant wavetable sweeping smoothly across vowel harmonics.',
    patch: makePatch({
      engine: 'wavetable', wtTable: 'vocal', wtPosition: 0.35, unisonVoices: 3, unisonSpread: 70,
      wave: 'sawtooth', detune: 14, filterSlope: 24, cutoff: 3400, res: 2.0,
      att: 0.22, dec: 0.55, sus: 0.84, rel: 0.9,
      lfoWave: 'sine', lfoTarget: 'wtPos', lfoSync: true, lfoDivision: '1/2', lfoDepth: 55,
      space: 62, chorus: 38,
    }),
  },
  {
    id: 'wt-growl-bass',
    name: 'Wavetable Wobble Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 60, sweetMinMidi: 28, sweetMaxMidi: 48 },
    gmProgram: 39,
    description: 'Aggressive BPM-synced growl bass with 24dB filter wobble and pre-drive.',
    patch: makePatch({
      engine: 'wavetable', wtTable: 'growl', wtPosition: 0.55, unisonVoices: 3, unisonSpread: 38,
      wave: 'sawtooth', detune: 12, voiceMode: 'mono', glide: 0.05,
      filterSlope: 24, drivePosition: 'pre', drive: 48, cutoff: 980, res: 5.5,
      att: 0.008, dec: 0.25, sus: 0.78, rel: 0.16,
      lfoWave: 'triangle', lfoTarget: 'filter', lfoSync: true, lfoDivision: '1/8', lfoDepth: 72,
      modMatrix: [{ source: 'lfo1', target: 'wtPos', amount: 65 }],
      space: 10,
    }),
  },
  {
    id: 'stereo-supersaw',
    name: 'Wide Stereo Supersaw',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 },
    gmProgram: 90,
    description: '5-voice detuned stereo supersaw lead/chord stack with 24dB polish.',
    patch: makePatch({
      engine: 'analog', wave: 'sawtooth', wave2: 'sawtooth', unisonVoices: 5, unisonSpread: 92,
      detune: 24, filterSlope: 24, cutoff: 6200, res: 1.4,
      att: 0.015, dec: 0.3, sus: 0.85, rel: 0.45,
      space: 44, chorus: 42, delaySend: 24,
    }),
  },
  {
    id: 'pwm-juno-lead',
    name: 'Vintage PWM Polysynth',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['harmony', 'melody'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 },
    gmProgram: 80,
    description: 'Classic analog pulse-width modulated square wave with warm chorus.',
    patch: makePatch({
      engine: 'analog', wave: 'square', pulseWidth: 0.3, unisonVoices: 2, unisonSpread: 55,
      detune: 9, filterSlope: 24, cutoff: 3400, res: 1.6,
      att: 0.025, dec: 0.38, sus: 0.72, rel: 0.42,
      lfoWave: 'triangle', lfoTarget: 'pwm', lfoRate: 1.9, lfoDepth: 52,
      space: 38, chorus: 50,
    }),
  },
  {
    id: 'fm4-dx-bass',
    name: '4-Op FM Crunch Bass',
    family: 'synth',
    clef: 'bass',
    recommendedRoles: ['bass'],
    range: { minMidi: 24, maxMidi: 60, sweetMinMidi: 28, sweetMaxMidi: 50 },
    gmProgram: 38,
    description: 'Punchy 4-operator DX-style bass with self-feedback bite.',
    patch: makePatch({
      engine: 'fm4', fm4Algorithm: 'serial', fm4Feedback: 0.35,
      fm4Ops: [
        { ratio: 1, level: 1.0, decay: 0.65 },
        { ratio: 2, level: 0.65, decay: 0.22 },
        { ratio: 1, level: 0.45, decay: 0.14 },
        { ratio: 3, level: 0.3, decay: 0.1 },
      ],
      voiceMode: 'mono', glide: 0.03, wave: 'sine', detune: 2, cutoff: 4200, res: 1.2,
      att: 0.005, dec: 0.28, sus: 0.48, rel: 0.18, drive: 18, space: 8,
    }),
  },
  {
    id: 'fm4-crystal-ep',
    name: '4-Op DX Crystal Keys',
    family: 'keys',
    clef: 'treble',
    recommendedRoles: ['melody', 'harmony'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 84 },
    gmProgram: 5,
    description: 'Classic 80s 2x2 stacked 4-operator FM bell electric piano.',
    patch: makePatch({
      engine: 'fm4', fm4Algorithm: 'stack2x2', fm4Feedback: 0.1,
      fm4Ops: [
        { ratio: 1, level: 1.0, decay: 1.2 },
        { ratio: 1, level: 0.4, decay: 0.45 },
        { ratio: 1, level: 0.35, decay: 0.6 },
        { ratio: 7, level: 0.55, decay: 0.18 },
      ],
      wave: 'sine', detune: 5, cutoff: 7800, res: 1.0,
      att: 0.005, dec: 0.65, sus: 0.24, rel: 0.62, chorus: 36, space: 48,
    }),
  },
  {
    id: 'buchla-fold-pluck',
    name: 'Buchla Wavefold Pluck',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody', 'bass'],
    range: { minMidi: 36, maxMidi: 96, sweetMinMidi: 48, sweetMaxMidi: 79 },
    gmProgram: 98,
    description: 'West-Coast sine wavefolded timbre with woody, liquid harmonics.',
    patch: makePatch({
      engine: 'analog', wave: 'sine', unisonVoices: 1, wavefold: 68,
      detune: 0, filterSlope: 12, cutoff: 4800, res: 2.0,
      att: 0.005, dec: 0.28, sus: 0.14, rel: 0.28,
      filterEnvAmt: 2.2, filterEnvDec: 0.16, delaySend: 32, space: 36,
    }),
  },
  {
    id: 'ringmod-bell',
    name: 'Ring-Mod Sci-Fi Bell',
    family: 'synth',
    clef: 'treble',
    recommendedRoles: ['melody'],
    range: { minMidi: 48, maxMidi: 96, sweetMinMidi: 60, sweetMaxMidi: 88 },
    gmProgram: 14,
    description: 'Inharmonic ring-modulated crystalline chime for cinematic tension.',
    patch: makePatch({
      engine: 'analog', wave: 'sine', unisonVoices: 2, unisonSpread: 45,
      ringModMix: 78, ringModRatio: 3.5, detune: 6, cutoff: 9000, res: 1.8,
      att: 0.005, dec: 0.9, sus: 0.08, rel: 1.1,
      lfoWave: 'sh', lfoTarget: 'pan', lfoSync: true, lfoDivision: '1/8', lfoDepth: 48,
      delaySend: 42, space: 64,
    }),
  },
];

const INSTRUMENT_MAP = new Map<string, InstrumentDef>(INSTRUMENTS.map((i) => [i.id, i]));

export function getInstrumentById(id?: string, fallbackRole: PitchedRole = 'melody'): InstrumentDef {
  if (id) {
    const found = INSTRUMENT_MAP.get(id);
    if (found) return found;
  }
  const defId = DEFAULT_INSTRUMENT_IDS[fallbackRole];
  return INSTRUMENT_MAP.get(defId) ?? INSTRUMENTS[0];
}

export function getInstrumentsByFamily(family: InstrumentFamily): InstrumentDef[] {
  return INSTRUMENTS.filter((i) => i.family === family);
}

export function formatRangeLabel(inst: InstrumentDef, preferFlats = true): string {
  return `${midiToName(inst.range.minMidi, preferFlats)}–${midiToName(inst.range.maxMidi, preferFlats)}`;
}

export function formatSweetSpotLabel(inst: InstrumentDef, preferFlats = true): string {
  return `${midiToName(inst.range.sweetMinMidi, preferFlats)}–${midiToName(inst.range.sweetMaxMidi, preferFlats)}`;
}

export function isMidiInRange(midi: number, range: InstrumentRange): boolean {
  return midi >= range.minMidi && midi <= range.maxMidi;
}

export function isMidiInSweetSpot(midi: number, range: InstrumentRange): boolean {
  return midi >= range.sweetMinMidi && midi <= range.sweetMaxMidi;
}

export function getOutOfRangeNotes(notes: NoteEvent[], inst: InstrumentDef): NoteEvent[] {
  return notes.filter((n) => !isMidiInRange(n.pitchMidi, inst.range));
}

/**
 * Shift a MIDI note by whole octaves to land inside the instrument's playable range
 * when possible, preserving its pitch class; otherwise clamp to the nearest playable edge.
 */
export function fitMidiToRange(midi: number, range: InstrumentRange): number {
  if (midi >= range.minMidi && midi <= range.maxMidi) return midi;
  if (range.maxMidi - range.minMidi < 12) {
    return midi < range.minMidi ? range.minMidi : range.maxMidi;
  }
  let m = midi;
  while (m < range.minMidi) m += 12;
  while (m > range.maxMidi) m -= 12;
  if (m < range.minMidi) return range.minMidi;
  if (m > range.maxMidi) return range.maxMidi;
  return m;
}
