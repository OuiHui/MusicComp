import type {
  ArticulationType,
  ChordQuality,
  ClefType,
  DrumRowDef,
  DynamicLevel,
  PitchedRole,
  ScaleDef,
  SynthPatch,
  TimeSignature,
} from './types';

export const PPQ = 480;
export const BEATS_PER_BAR = 4;
export const BAR_TICKS = PPQ * BEATS_PER_BAR;   // 1920 (default 4/4 bar)
export const TOTAL_BARS = 4;
export const MAX_BARS = 64;
export const TOTAL_TICKS = BAR_TICKS * TOTAL_BARS; // 7680
export const STEP_TICKS = PPQ / 4;              // 120 (16th note)
export const TOTAL_STEPS = TOTAL_BARS * 16;     // 64
export const MAX_EXTRA_TRACKS = 6;

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
/** Canonical root list matching the chord root dropdown */
export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const TIME_SIGNATURE_PRESETS: TimeSignature[] = [
  { numerator: 2, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 4, denominator: 4 },
  { numerator: 5, denominator: 4 },
  { numerator: 6, denominator: 4 },
  { numerator: 7, denominator: 4 },
  { numerator: 2, denominator: 2 },
  { numerator: 3, denominator: 8 },
  { numerator: 5, denominator: 8 },
  { numerator: 6, denominator: 8 },
  { numerator: 7, denominator: 8 },
  { numerator: 9, denominator: 8 },
  { numerator: 12, denominator: 8 },
];

export const DYNAMIC_VELOCITY: Record<DynamicLevel, number> = {
  ppp: 0.22,
  pp: 0.34,
  p: 0.46,
  mp: 0.58,
  mf: 0.72,
  f: 0.84,
  ff: 0.94,
  fff: 1.0,
};

export const DYNAMIC_LEVELS: DynamicLevel[] = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];

export const ARTICULATION_LIST: Array<{ id: ArticulationType; label: string; symbol: string }> = [
  { id: 'staccato',      label: 'Staccato',      symbol: '•' },
  { id: 'staccatissimo', label: 'Staccatissimo', symbol: '▾' },
  { id: 'tenuto',        label: 'Tenuto',        symbol: '–' },
  { id: 'accent',        label: 'Accent',        symbol: '>' },
  { id: 'marcato',       label: 'Marcato',       symbol: '^' },
  { id: 'fermata',       label: 'Fermata',       symbol: '𝄐' },
];

export const CLEF_OPTIONS: Array<{ id: ClefType; label: string; short: string }> = [
  { id: 'treble',    label: 'Treble (G)',     short: 'Treble' },
  { id: 'bass',      label: 'Bass (F)',       short: 'Bass' },
  { id: 'alto',      label: 'Alto (C)',       short: 'Alto' },
  { id: 'tenor',     label: 'Tenor (C)',      short: 'Tenor' },
  { id: 'treble8va', label: 'Treble 8va',     short: '8va' },
  { id: 'treble8vb', label: 'Treble 8vb',     short: '8vb' },
];

// All 12 keys for Major & Natural Minor, plus rich modes & exotic/jazz scales!
const MAJOR_ROOTS: Array<{ name: string; root: number; fifths: number; flats: boolean }> = [
  { name: 'C',  root: 0,  fifths: 0,  flats: false },
  { name: 'G',  root: 7,  fifths: 1,  flats: false },
  { name: 'D',  root: 2,  fifths: 2,  flats: false },
  { name: 'A',  root: 9,  fifths: 3,  flats: false },
  { name: 'E',  root: 4,  fifths: 4,  flats: false },
  { name: 'B',  root: 11, fifths: 5,  flats: false },
  { name: 'F#', root: 6,  fifths: 6,  flats: false },
  { name: 'Gb', root: 6,  fifths: -6, flats: true  },
  { name: 'Db', root: 1,  fifths: -5, flats: true  },
  { name: 'Ab', root: 8,  fifths: -4, flats: true  },
  { name: 'Eb', root: 3,  fifths: -3, flats: true  },
  { name: 'Bb', root: 10, fifths: -2, flats: true  },
  { name: 'F',  root: 5,  fifths: -1, flats: true  },
];

const MINOR_ROOTS: Array<{ name: string; root: number; fifths: number; flats: boolean }> = [
  { name: 'A',  root: 9,  fifths: 0,  flats: false },
  { name: 'E',  root: 4,  fifths: 1,  flats: false },
  { name: 'B',  root: 11, fifths: 2,  flats: false },
  { name: 'F#', root: 6,  fifths: 3,  flats: false },
  { name: 'C#', root: 1,  fifths: 4,  flats: false },
  { name: 'G#', root: 8,  fifths: 5,  flats: false },
  { name: 'Eb', root: 3,  fifths: -6, flats: true  },
  { name: 'Bb', root: 10, fifths: -5, flats: true  },
  { name: 'F',  root: 5,  fifths: -4, flats: true  },
  { name: 'C',  root: 0,  fifths: -3, flats: true  },
  { name: 'G',  root: 7,  fifths: -2, flats: true  },
  { name: 'D',  root: 2,  fifths: -1, flats: true  },
];

function buildScales(): Record<string, ScaleDef> {
  const map: Record<string, ScaleDef> = {};
  MAJOR_ROOTS.forEach((k) => {
    map[`${k.name} Major`] = {
      root: k.root,
      intervals: [0, 2, 4, 5, 7, 9, 11],
      fifths: k.fifths,
      preferFlats: k.flats,
      category: 'Major',
    };
  });
  MINOR_ROOTS.forEach((k) => {
    map[`${k.name} Minor`] = {
      root: k.root,
      intervals: [0, 2, 3, 5, 7, 8, 10],
      fifths: k.fifths,
      preferFlats: k.flats,
      category: 'Minor',
    };
    map[`${k.name} Harmonic Minor`] = {
      root: k.root,
      intervals: [0, 2, 3, 5, 7, 8, 11],
      fifths: k.fifths,
      preferFlats: k.flats,
      category: 'Minor',
    };
    map[`${k.name} Melodic Minor`] = {
      root: k.root,
      intervals: [0, 2, 3, 5, 7, 9, 11],
      fifths: k.fifths,
      preferFlats: k.flats,
      category: 'Minor',
    };
  });
  // Modes (preserve exact legacy fifths/preferFlats for existing tests!)
  const extraModes: Array<[string, ScaleDef]> = [
    ['D Dorian',     { root: 2,  intervals: [0, 2, 3, 5, 7, 9, 10], fifths: 0,  preferFlats: true,  category: 'Mode' }],
    ['E Dorian',     { root: 4,  intervals: [0, 2, 3, 5, 7, 9, 10], fifths: 2,  preferFlats: false, category: 'Mode' }],
    ['G Dorian',     { root: 7,  intervals: [0, 2, 3, 5, 7, 9, 10], fifths: -1, preferFlats: true,  category: 'Mode' }],
    ['A Dorian',     { root: 9,  intervals: [0, 2, 3, 5, 7, 9, 10], fifths: 1,  preferFlats: false, category: 'Mode' }],
    ['E Phrygian',   { root: 4,  intervals: [0, 1, 3, 5, 7, 8, 10], fifths: 0,  preferFlats: false, category: 'Mode' }],
    ['D Phrygian',   { root: 2,  intervals: [0, 1, 3, 5, 7, 8, 10], fifths: -2, preferFlats: true,  category: 'Mode' }],
    ['A Phrygian',   { root: 9,  intervals: [0, 1, 3, 5, 7, 8, 10], fifths: -1, preferFlats: true,  category: 'Mode' }],
    ['F Lydian',     { root: 5,  intervals: [0, 2, 4, 6, 7, 9, 11], fifths: 0,  preferFlats: false, category: 'Mode' }],
    ['C Lydian',     { root: 0,  intervals: [0, 2, 4, 6, 7, 9, 11], fifths: 1,  preferFlats: false, category: 'Mode' }],
    ['G Lydian',     { root: 7,  intervals: [0, 2, 4, 6, 7, 9, 11], fifths: 2,  preferFlats: false, category: 'Mode' }],
    ['G Mixolydian', { root: 7,  intervals: [0, 2, 4, 5, 7, 9, 10], fifths: 0,  preferFlats: false, category: 'Mode' }],
    ['D Mixolydian', { root: 2,  intervals: [0, 2, 4, 5, 7, 9, 10], fifths: 1,  preferFlats: false, category: 'Mode' }],
    ['A Mixolydian', { root: 9,  intervals: [0, 2, 4, 5, 7, 9, 10], fifths: 2,  preferFlats: false, category: 'Mode' }],
    ['C Mixolydian', { root: 0,  intervals: [0, 2, 4, 5, 7, 9, 10], fifths: -1, preferFlats: true,  category: 'Mode' }],
    ['B Locrian',    { root: 11, intervals: [0, 1, 3, 5, 6, 8, 10], fifths: 0,  preferFlats: true,  category: 'Mode' }],
    ['C Pentatonic Major', { root: 0, intervals: [0, 2, 4, 7, 9],      fifths: 0,  preferFlats: false, category: 'Pentatonic / Blues' }],
    ['G Pentatonic Major', { root: 7, intervals: [0, 2, 4, 7, 9],      fifths: 1,  preferFlats: false, category: 'Pentatonic / Blues' }],
    ['A Pentatonic Minor', { root: 9, intervals: [0, 3, 5, 7, 10],     fifths: 0,  preferFlats: false, category: 'Pentatonic / Blues' }],
    ['E Pentatonic Minor', { root: 4, intervals: [0, 3, 5, 7, 10],     fifths: 1,  preferFlats: false, category: 'Pentatonic / Blues' }],
    ['C Blues',            { root: 0, intervals: [0, 3, 5, 6, 7, 10],  fifths: 0,  preferFlats: true,  category: 'Pentatonic / Blues' }],
    ['A Blues',            { root: 9, intervals: [0, 3, 5, 6, 7, 10],  fifths: 0,  preferFlats: true,  category: 'Pentatonic / Blues' }],
    ['E Blues',            { root: 4, intervals: [0, 3, 5, 6, 7, 10],  fifths: 1,  preferFlats: false, category: 'Pentatonic / Blues' }],
  ];
  extraModes.forEach(([k, v]) => {
    map[k] = v;
  });
  return map;
}

export const SCALES: Record<string, ScaleDef> = buildScales();

export const CHORD_INTERVALS: Record<ChordQuality, number[]> = {
  maj:   [0, 4, 7],
  min:   [0, 3, 7],
  aug:   [0, 4, 8],
  dim:   [0, 3, 6],
  maj7:  [0, 4, 7, 11],
  min7:  [0, 3, 7, 10],
  dom7:  [0, 4, 7, 10],
  dim7:  [0, 3, 6, 9],
  m7b5:  [0, 3, 6, 10],
  mMaj7: [0, 3, 7, 11],
  maj9:  [0, 4, 7, 11, 14],
  min9:  [0, 3, 7, 10, 14],
  dom9:  [0, 4, 7, 10, 14],
  '6':   [0, 4, 7, 9],
  min6:  [0, 3, 7, 9],
  add9:  [0, 4, 7, 14],
  sus2:  [0, 2, 7],
  sus4:  [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  '5':   [0, 7],
};

export const CHORD_QUALITY_OPTIONS: Array<{ value: ChordQuality; label: string; symbol: string }> = [
  { value: 'maj',   label: 'Major',      symbol: '' },
  { value: 'min',   label: 'Minor',      symbol: 'm' },
  { value: 'aug',   label: 'Augmented',  symbol: 'aug' },
  { value: 'dim',   label: 'Diminished', symbol: 'dim' },
  { value: 'maj7',  label: 'Maj7',       symbol: 'maj7' },
  { value: 'min7',  label: 'Min7',       symbol: 'm7' },
  { value: 'dom7',  label: 'Dom 7',      symbol: '7' },
  { value: 'dim7',  label: 'Dim7',       symbol: 'dim7' },
  { value: 'm7b5',  label: 'Half-Dim ø7',symbol: 'ø7' },
  { value: 'mMaj7', label: 'Min(Maj7)',  symbol: 'm(maj7)' },
  { value: 'maj9',  label: 'Maj9',       symbol: 'maj9' },
  { value: 'min9',  label: 'Min9',       symbol: 'm9' },
  { value: 'dom9',  label: 'Dom 9',      symbol: '9' },
  { value: '6',     label: 'Major 6',    symbol: '6' },
  { value: 'min6',  label: 'Minor 6',    symbol: 'm6' },
  { value: 'add9',  label: 'Add9',       symbol: 'add9' },
  { value: 'sus2',  label: 'Sus2',       symbol: 'sus2' },
  { value: 'sus4',  label: 'Sus4',       symbol: 'sus4' },
  { value: '7sus4', label: '7sus4',      symbol: '7sus4' },
  { value: '5',     label: 'Power (5)',  symbol: '5' },
];

export const DRUM_ROWS: DrumRowDef[] = [
  { id: 'crash',   label: 'CRASH',    midi: 49, staffY: 314, head: 'x' },
  { id: 'ride',    label: 'RIDE',     midi: 51, staffY: 316, head: 'x' },
  { id: 'hat',     label: 'HI-HAT',   midi: 42, staffY: 318, head: 'x' },
  { id: 'openhat', label: 'OPEN HH',  midi: 46, staffY: 318, head: 'x' },
  { id: 'shaker',  label: 'SHAKER',   midi: 70, staffY: 322, head: 'x' },
  { id: 'cowbell', label: 'COWBELL',  midi: 56, staffY: 324, head: 'x' },
  { id: 'clap',    label: 'CLAP',     midi: 39, staffY: 325, head: 'x' },
  { id: 'perc',    label: 'RIM/PERC', midi: 37, staffY: 329, head: 'x' },
  { id: 'hightom', label: 'HI TOM',   midi: 50, staffY: 332, head: 'o' },
  { id: 'snare',   label: 'SNARE',    midi: 38, staffY: 338, head: 'o' },
  { id: 'lowtom',  label: 'LOW TOM',  midi: 45, staffY: 347, head: 'o' },
  { id: 'kick',    label: 'KICK',     midi: 36, staffY: 356, head: 'o' },
];

export interface DrumKitDef {
  id: 'acoustic' | '808' | 'lofi' | 'pop' | 'cinematic';
  label: string;
  desc: string;
  kickFreq: number;
  kickEnd: number;
  kickDecay: number;
  snareFreq: number;
  snareTone: number;
  hatCut: number;
  hatDecay: number;
  drive: number;
}

export const DRUM_KITS: DrumKitDef[] = [
  { id: 'acoustic',  label: 'Studio Acoustic', desc: 'Balanced modern studio drum kit',      kickFreq: 145, kickEnd: 42, kickDecay: 0.30, snareFreq: 185, snareTone: 1350, hatCut: 7600, hatDecay: 0.044, drive: 0 },
  { id: '808',       label: '808 Sub Boom',    desc: 'Deep booming trap/hip-hop electronics', kickFreq: 120, kickEnd: 33, kickDecay: 0.58, snareFreq: 210, snareTone: 1900, hatCut: 8800, hatDecay: 0.036, drive: 18 },
  { id: 'lofi',      label: 'Dusty Lo-Fi',     desc: 'Warm muffled vinyl bedroom kit',       kickFreq: 128, kickEnd: 46, kickDecay: 0.24, snareFreq: 162, snareTone: 980,  hatCut: 5200, hatDecay: 0.038, drive: 26 },
  { id: 'pop',       label: 'Crisp Pop/House', desc: 'Tight punchy club & radio drums',      kickFreq: 165, kickEnd: 44, kickDecay: 0.26, snareFreq: 215, snareTone: 2200, hatCut: 9400, hatDecay: 0.048, drive: 10 },
  { id: 'cinematic', label: 'Cinematic Big',   desc: 'Massive epic booming drums & hits',    kickFreq: 112, kickEnd: 30, kickDecay: 0.65, snareFreq: 155, snareTone: 1150, hatCut: 6200, hatDecay: 0.070, drive: 22 },
];

export const SECTION_PRESETS: Array<{ name: string; color: string }> = [
  { name: 'Intro',      color: '#5A9BD4' },
  { name: 'Verse',      color: '#4FA88B' },
  { name: 'Pre-Chorus', color: '#8F7AD6' },
  { name: 'Chorus',     color: '#E05A3A' },
  { name: 'Bridge',     color: '#E5A23A' },
  { name: 'Drop',       color: '#D94F7B' },
  { name: 'Outro',      color: '#7A8394' },
];

export const EXTRA_TRACK_COLORS = ['#A78BFA', '#F472B6', '#38BDF8', '#FB923C', '#34D399', '#FACC15'];

export const CHORD_PROGRESSIONS: Array<{
  id: string;
  label: string;
  mood: string;
  chords: Array<{ root: string; quality: ChordQuality; voicing?: 'close' | 'open' | 'spread' | 'drop2'; inversion?: number }>;
}> = [
  { id: 'pop',       label: 'Pop Anthem (I–V–vi–IV)',         mood: 'Bright',    chords: [{ root: 'C', quality: 'maj' }, { root: 'G', quality: 'maj', inversion: 1 }, { root: 'A', quality: 'min7' }, { root: 'F', quality: 'maj7', voicing: 'open' }] },
  { id: 'jazz',      label: 'Jazz Turnaround (ii–V–I–vi)',    mood: 'Smooth',    chords: [{ root: 'D', quality: 'min7', voicing: 'drop2' }, { root: 'G', quality: 'dom7', voicing: 'open' }, { root: 'C', quality: 'maj7', voicing: 'open' }, { root: 'A', quality: 'min7', voicing: 'close' }] },
  { id: 'sad',       label: 'Epic Minor (i–VI–III–VII)',      mood: 'Emotional', chords: [{ root: 'A', quality: 'min7', voicing: 'open' }, { root: 'F', quality: 'maj7' }, { root: 'C', quality: 'maj', voicing: 'drop2', inversion: 1 }, { root: 'G', quality: 'sus2', voicing: 'open' }] },
  { id: 'royal',     label: 'Royal Road (IV–V–iii–vi)',       mood: 'Anime/Pop', chords: [{ root: 'F', quality: 'maj7', voicing: 'open' }, { root: 'G', quality: 'dom7' }, { root: 'E', quality: 'min7', voicing: 'close' }, { root: 'A', quality: 'min7', voicing: 'open' }] },
  { id: 'andalusian',label: 'Andalusian (i–VII–VI–V)',        mood: 'Dramatic',  chords: [{ root: 'A', quality: 'min' }, { root: 'G', quality: 'maj' }, { root: 'F', quality: 'maj7' }, { root: 'E', quality: 'dom7' }] },
  { id: 'neosoul',   label: 'Lo-Fi / Neo-Soul (ii9–V9–Imaj9)',mood: 'Chill',     chords: [{ root: 'D', quality: 'min9', voicing: 'spread' }, { root: 'G', quality: '7sus4', voicing: 'open' }, { root: 'C', quality: 'maj9', voicing: 'spread' }, { root: 'F', quality: 'maj7', voicing: 'drop2' }] },
  { id: 'cinematic', label: 'Cinematic Rise (vi–IV–I–V)',     mood: 'Wide',      chords: [{ root: 'A', quality: 'min', voicing: 'spread' }, { root: 'F', quality: 'maj7', voicing: 'spread' }, { root: 'C', quality: 'maj', voicing: 'open' }, { root: 'G', quality: 'sus4', voicing: 'open' }] },
  { id: 'blues',     label: 'Bluesy Groove (I7–IV7–I7–V7)',   mood: 'Groovy',    chords: [{ root: 'C', quality: 'dom7' }, { root: 'F', quality: 'dom7' }, { root: 'C', quality: 'dom7' }, { root: 'G', quality: 'dom7' }] },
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
