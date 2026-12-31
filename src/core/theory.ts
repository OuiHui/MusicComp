import {
  BAR_TICKS,
  CHORD_INTERVALS,
  NOTE_NAMES,
  NOTE_NAMES_FLAT,
  NOTE_NAMES_SHARP,
  PPQ,
  SCALES,
} from './constants';
import type {
  AccidentalType,
  ChordEvent,
  ChordQuality,
  ClefType,
  InstrumentDef,
  NoteEvent,
} from './types';

export const uid = (): string => Math.random().toString(36).slice(2, 9);

export const midiToFreq = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

export function midiToName(midi: number, preferFlats = true): string {
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${names[pc]}${oct}`;
}

export function rootToPc(root: string): number {
  const idxSharp = NOTE_NAMES_SHARP.indexOf(root as (typeof NOTE_NAMES_SHARP)[number]);
  if (idxSharp >= 0) return idxSharp;
  const idxFlat = NOTE_NAMES_FLAT.indexOf(root as (typeof NOTE_NAMES_FLAT)[number]);
  if (idxFlat >= 0) return idxFlat;
  // Support enharmonic roots like Cb, E#, Fb, B#
  const map: Record<string, number> = { Cb: 11, 'E#': 5, Fb: 4, 'B#': 0 };
  if (root in map) return map[root];
  return Math.max(0, NOTE_NAMES.indexOf(root as (typeof NOTE_NAMES)[number]));
}

export function isPitchInKey(midi: number, keyMode: string): boolean {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const pc = ((midi % 12) + 12) % 12;
  return scale.intervals.includes((pc - scale.root + 12) % 12);
}

/** Diatonic bottom-line step for every clef (used by SVG engraving & hit-testing) */
export function getClefRefStep(clef: ClefType): number {
  switch (clef) {
    case 'bass':      return 2 * 7 + 4; // G2 = 18
    case 'alto':      return 3 * 7 + 3; // F3 = 24 (middle line = C4 = 28)
    case 'tenor':     return 3 * 7 + 1; // D3 = 22 (4th line = C4 = 28)
    case 'treble8va': return 5 * 7 + 2; // E5 = 37 (written octave higher -> shifts down? wait: 8va writes octave LOWER than sounding!)
    case 'treble8vb': return 3 * 7 + 2; // E3 = 23 (written octave higher than sounding)
    case 'treble':
    default:          return 4 * 7 + 2; // E4 = 30
  }
}

/** Sounding-to-written semitone offset for transposing score display */
export function getScoreTranspositionOffset(inst: InstrumentDef | null, concertPitch: boolean): number {
  if (concertPitch || !inst?.transpositionSemitones) return 0;
  // transpositionSemitones is concert-minus-written, so written = concert - transpositionSemitones
  return -inst.transpositionSemitones;
}

/**
 * Compute staff spelling (diatonic step index + accidental symbol) for a MIDI pitch
 * taking key signature, explicit accidental overrides, enharmonic spelling, and
 * optional bar-local accidental memory into account!
 */
export interface SpelledPitch {
  diatonicStep: number; // C0 = 0, D0 = 1, ...
  deg: number;          // 0=C..6=B
  octave: number;
  alter: number;        // -2..+2
  accidental: '' | 'bb' | 'b' | 'n' | '#' | '##';
  name: string;
}

const DIATONIC_LETTERS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

const DIATONIC_SHARP: Array<{ deg: number; alter: number }> = [
  { deg: 0, alter: 0 }, // C
  { deg: 0, alter: 1 }, // C#
  { deg: 1, alter: 0 }, // D
  { deg: 1, alter: 1 }, // D#
  { deg: 2, alter: 0 }, // E
  { deg: 3, alter: 0 }, // F
  { deg: 3, alter: 1 }, // F#
  { deg: 4, alter: 0 }, // G
  { deg: 4, alter: 1 }, // G#
  { deg: 5, alter: 0 }, // A
  { deg: 5, alter: 1 }, // A#
  { deg: 6, alter: 0 }, // B
];

const DIATONIC_FLAT: Array<{ deg: number; alter: number }> = [
  { deg: 0, alter: 0 },  // C
  { deg: 1, alter: -1 }, // Db
  { deg: 1, alter: 0 },  // D
  { deg: 2, alter: -1 }, // Eb
  { deg: 2, alter: 0 },  // E
  { deg: 3, alter: 0 },  // F
  { deg: 4, alter: -1 }, // Gb
  { deg: 4, alter: 0 },  // G
  { deg: 5, alter: -1 }, // Ab
  { deg: 5, alter: 0 },  // A
  { deg: 6, alter: -1 }, // Bb
  { deg: 6, alter: 0 },  // B
];

const ALTER_TO_ACC: Record<number, '' | 'bb' | 'b' | 'n' | '#' | '##'> = {
  [-2]: 'bb',
  [-1]: 'b',
  [0]: 'n',
  [1]: '#',
  [2]: '##',
};

const ACC_TO_ALTER: Record<string, number> = {
  bb: -2,
  b: -1,
  n: 0,
  '#': 1,
  '##': 2,
};

/** Key signature altered pitch classes mapped by diatonic degree (0=C..6=B) */
export function getKeySigMap(keyMode: string): Partial<Record<number, '#' | 'b'>> {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const map: Partial<Record<number, '#' | 'b'>> = {};
  const sharpOrder = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
  const flatOrder = [6, 2, 5, 1, 4, 0, 3];  // B E A D G C F
  if (scale.fifths > 0) {
    for (let i = 0; i < Math.min(7, scale.fifths); i++) map[sharpOrder[i]] = '#';
  } else if (scale.fifths < 0) {
    for (let i = 0; i < Math.min(7, -scale.fifths); i++) map[flatOrder[i]] = 'b';
  }
  return map;
}

export function getKeySigAlter(deg: number, keyMode: string): number {
  const a = getKeySigMap(keyMode)[deg];
  if (a === '#') return 1;
  if (a === 'b') return -1;
  return 0;
}

/** Find a valid (octave, deg, alter) spelling for a MIDI pitch that realizes the target alter (-2..+2) */
function findSpellingForAlter(midi: number, targetAlter: number): { oct: number; deg: number; alter: number } | null {
  const naturalPc = ((midi - targetAlter) % 12 + 12) % 12;
  const deg = DIATONIC_LETTERS.indexOf(naturalPc);
  if (deg < 0) return null;
  const oct = Math.floor((midi - targetAlter) / 12) - 1;
  return { oct, deg, alter: targetAlter };
}

export function spellMidiForKey(
  midi: number,
  keyMode: string,
  opts?: {
    explicitAccidental?: AccidentalType;
    preferredSpelling?: 'sharp' | 'flat';
    barAlterations?: Map<number, number>;
  }
): SpelledPitch {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const pc = ((midi % 12) + 12) % 12;
  let oct = Math.floor(midi / 12) - 1;
  let deg = 0;
  let alter = 0;

  const explicit = opts?.explicitAccidental;
  if (explicit && explicit !== 'auto') {
    const targetAlter = ACC_TO_ALTER[explicit] ?? 0;
    const match = findSpellingForAlter(midi, targetAlter);
    if (match) {
      oct = match.oct;
      deg = match.deg;
      alter = match.alter;
    } else {
      const useFlat = explicit === 'b' || explicit === 'bb' || (explicit === 'n' && scale.preferFlats);
      const entry = (useFlat ? DIATONIC_FLAT : DIATONIC_SHARP)[pc];
      deg = entry.deg;
      alter = entry.alter;
    }
  } else {
    const useFlat = opts?.preferredSpelling ? opts.preferredSpelling === 'flat' : scale.preferFlats;
    const entry = (useFlat ? DIATONIC_FLAT : DIATONIC_SHARP)[pc];
    deg = entry.deg;
    alter = entry.alter;
  }

  const diatonicStep = oct * 7 + deg;
  const keyAlter = getKeySigAlter(deg, keyMode);
  const barAlter = opts?.barAlterations?.has(diatonicStep) ? opts.barAlterations.get(diatonicStep)! : keyAlter;

  let accidental: '' | 'bb' | 'b' | 'n' | '#' | '##' = '';
  if (explicit && explicit !== 'auto' && ALTER_TO_ACC[alter] === explicit && alter !== barAlter) {
    accidental = ALTER_TO_ACC[alter];
  } else if (explicit && explicit !== 'auto' && alter !== keyAlter && !opts?.barAlterations) {
    accidental = ALTER_TO_ACC[alter];
  } else if (alter !== barAlter) {
    accidental = ALTER_TO_ACC[alter] ?? '';
  }

  if (opts?.barAlterations) {
    opts.barAlterations.set(diatonicStep, alter);
  }

  const accText = alter === -2 ? 'bb' : alter === -1 ? 'b' : alter === 1 ? '#' : alter === 2 ? '##' : '';
  return {
    diatonicStep,
    deg,
    octave: oct,
    alter,
    accidental,
    name: `${LETTER_NAMES[deg]}${accText}${oct}`,
  };
}

/** Shift a MIDI note chromatically to match a desired accidental on the same diatonic letter */
export function applyAccidentalToMidi(
  midi: number,
  acc: AccidentalType,
  keyMode: string,
  opts?: { explicitAccidental?: AccidentalType; preferredSpelling?: 'sharp' | 'flat' }
): { pitchMidi: number; accidental: AccidentalType; preferredSpelling?: 'sharp' | 'flat' } {
  if (acc === 'auto') {
    const sp = spellMidiForKey(midi, keyMode, opts);
    return { pitchMidi: diatonicStepToMidiInKey(sp.diatonicStep, keyMode), accidental: 'auto' };
  }
  const sp = spellMidiForKey(midi, keyMode, opts);
  const baseNatural = (sp.octave + 1) * 12 + DIATONIC_LETTERS[sp.deg];
  const alter = ACC_TO_ALTER[acc] ?? 0;
  const nextMidi = Math.max(21, Math.min(108, baseNatural + alter));
  return {
    pitchMidi: nextMidi,
    accidental: acc,
    preferredSpelling: alter < 0 ? 'flat' : alter > 0 ? 'sharp' : undefined,
  };
}

/** Toggle enharmonic spelling between sharp and flat spellings for a note */
export function toggleEnharmonicOfNote(
  note: NoteEvent,
  keyMode: string
): { preferredSpelling?: 'sharp' | 'flat'; accidental: AccidentalType } {
  const sp = spellMidiForKey(note.pitchMidi, keyMode, {
    explicitAccidental: note.accidental,
    preferredSpelling: note.preferredSpelling,
  });
  const pc = ((note.pitchMidi % 12) + 12) % 12;
  // White keys E/F/B/C can flip to Fb/E#/Cb/B#
  if (sp.alter === 0) {
    if (pc === 4) return { preferredSpelling: 'flat', accidental: 'b' };   // E -> Fb
    if (pc === 5) return { preferredSpelling: 'sharp', accidental: '#' };  // F -> E#
    if (pc === 11) return { preferredSpelling: 'flat', accidental: 'b' };  // B -> Cb
    if (pc === 0) return { preferredSpelling: 'sharp', accidental: '#' };  // C -> B#
    return { preferredSpelling: 'sharp', accidental: '##' };
  }
  if (sp.alter > 0) return { preferredSpelling: 'flat', accidental: 'b' };
  return { preferredSpelling: 'sharp', accidental: '#' };
}

export function buildChordPitches(chord: ChordEvent, baseOctave = 3): number[] {
  const rootPc = rootToPc(chord.root);
  const raw = (CHORD_INTERVALS[chord.quality] ?? CHORD_INTERVALS.maj).slice();
  const pitches = raw.map((iv) => (baseOctave + 1) * 12 + rootPc + iv);

  const inv = Math.max(0, Math.min(3, chord.inversion || 0));
  for (let i = 0; i < inv; i++) {
    const low = pitches.shift();
    if (low !== undefined) pitches.push(low + 12);
  }

  if (chord.voicing === 'open' && pitches.length >= 3) {
    pitches[1] += 12;
  } else if (chord.voicing === 'spread' && pitches.length >= 3) {
    pitches[0] -= 12;
    pitches[pitches.length - 1] += 12;
  } else if (chord.voicing === 'drop2' && pitches.length >= 3) {
    pitches[pitches.length - 2] -= 12;
  }

  if (chord.bassNote) {
    const bassPc = rootToPc(chord.bassNote);
    const lowest = Math.min(...pitches);
    let bassMidi = (baseOctave) * 12 + bassPc;
    while (bassMidi >= lowest) bassMidi -= 12;
    while (bassMidi < 28) bassMidi += 12;
    if (!pitches.some((p) => p % 12 === bassPc && p === bassMidi)) {
      pitches.unshift(bassMidi);
    }
  }

  return pitches.sort((a, b) => a - b);
}

export function formatChordSymbol(chord: ChordEvent): string {
  const qMap: Record<ChordQuality, string> = {
    maj: '',
    min: 'm',
    aug: 'aug',
    dim: 'dim',
    maj7: 'maj7',
    min7: 'm7',
    dom7: '7',
    dim7: 'dim7',
    m7b5: 'ø7',
    mMaj7: 'm(maj7)',
    maj9: 'maj9',
    min9: 'm9',
    dom9: '9',
    '6': '6',
    min6: 'm6',
    add9: 'add9',
    sus2: 'sus2',
    sus4: 'sus4',
    '7sus4': '7sus4',
    '5': '5',
  };
  let slash = '';
  if (chord.bassNote) {
    slash = '/' + chord.bassNote;
  } else {
    const pitches = buildChordPitches(chord, 3);
    const bassPc = ((pitches[0] % 12) + 12) % 12;
    const rootPc = rootToPc(chord.root);
    slash = bassPc !== rootPc ? '/' + NOTE_NAMES[bassPc] : '';
  }
  return `${chord.root}${qMap[chord.quality] ?? ''}${slash}`;
}

export function computeRoman(chord: ChordEvent, keyMode: string): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const rel = (rootToPc(chord.root) - scale.root + 12) % 12;
  let deg = scale.intervals.indexOf(rel);
  let prefix = '';

  if (deg < 0) {
    const flatMatch = scale.intervals.indexOf((rel + 1) % 12);
    const sharpMatch = scale.intervals.indexOf((rel + 11) % 12);
    if (flatMatch >= 0) {
      deg = flatMatch;
      prefix = '♭';
    } else if (sharpMatch >= 0) {
      deg = sharpMatch;
      prefix = '♯';
    }
  }

  const nums = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const isLower =
    chord.quality === 'min' ||
    chord.quality === 'min7' ||
    chord.quality === 'min9' ||
    chord.quality === 'min6' ||
    chord.quality === 'mMaj7' ||
    chord.quality === 'm7b5' ||
    chord.quality === 'dim' ||
    chord.quality === 'dim7';

  let r = deg >= 0 ? prefix + (isLower ? nums[deg].toLowerCase() : nums[deg]) : '?';
  if (chord.quality === 'aug') r += '+';
  if (chord.quality === 'maj7') r += 'maj7';
  if (chord.quality === 'min7' || chord.quality === 'dom7') r += '7';
  if (chord.quality === 'maj9') r += 'maj9';
  if (chord.quality === 'min9' || chord.quality === 'dom9') r += '9';
  if (chord.quality === '6' || chord.quality === 'min6') r += '6';
  if (chord.quality === 'add9') r += 'add9';
  if (chord.quality === 'mMaj7') r += '(maj7)';
  if (chord.quality === 'sus2') r += 'sus2';
  if (chord.quality === 'sus4') r += 'sus4';
  if (chord.quality === '7sus4') r += '7sus4';
  if (chord.quality === 'dim') r += '°';
  if (chord.quality === 'dim7') r += '°7';
  if (chord.quality === 'm7b5') r += 'ø7';
  if (chord.quality === '5') r += '5';
  return r;
}

export type MelodyToneClass = 'chord' | 'passing' | 'tension';

export function classifyMelodyNote(
  note: NoteEvent,
  chords: ChordEvent[],
  keyMode: string,
  mentorOverlay: boolean,
  opts?: { barIdx?: number; chord?: ChordEvent; beatTicks?: number }
): MelodyToneClass {
  if (!mentorOverlay || note.isRest) return 'passing';
  let chord = opts?.chord;
  if (!chord && !(opts && ('chord' in opts || opts.barIdx !== undefined))) {
    const maxBar = Math.max(0, chords.length - 1);
    const barIdx = Math.min(maxBar, Math.max(0, Math.floor(note.startTick / BAR_TICKS)));
    chord = chords.find((c) => c.bar === barIdx);
  }
  if (!chord) return 'passing';

  const chordPcs = buildChordPitches(chord, 3).map((p) => ((p % 12) + 12) % 12);
  const pc = ((note.pitchMidi % 12) + 12) % 12;
  if (chordPcs.includes(pc)) return 'chord';

  const inScale = isPitchInKey(note.pitchMidi, keyMode);
  const beatTicks = Math.max(60, opts?.beatTicks ?? PPQ);
  const isStrongBeat = note.startTick % beatTicks === 0;
  if (!inScale || isStrongBeat) return 'tension';
  return 'passing';
}

export function transposeRootName(root: string, semitones: number): string {
  const pc = rootToPc(root);
  return NOTE_NAMES[((pc + semitones) % 12 + 12) % 12];
}

/**
 * Convert a diatonic staff step (C4=28, E4=30, G2=18, ...) to a MIDI pitch that actually
 * belongs to the given key/mode (e.g. F -> F# in G Major, B -> Bb in F Major).
 */
export function diatonicStepToMidiInKey(step: number, keyMode: string): number {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const deg = ((step % 7) + 7) % 7;
  const oct = Math.floor(step / 7);
  const scalePcs = scale.intervals.map((iv) => (scale.root + iv) % 12);
  const basePc = DIATONIC_LETTERS[deg];

  let diff = 0;
  if (!scalePcs.includes(basePc)) {
    const sigAcc = getKeySigMap(keyMode)[deg];
    if (sigAcc === '#') {
      diff = 1;
    } else if (sigAcc === 'b') {
      diff = -1;
    } else {
      const naturalSet = new Set(DIATONIC_LETTERS);
      const match = scalePcs.find(
        (pc) => !naturalSet.has(pc) && Math.abs(((pc - basePc + 18) % 12) - 6) === 1
      );
      if (match !== undefined) {
        diff = ((match - basePc + 18) % 12) - 6;
      }
    }
  }
  return (oct + 1) * 12 + basePc + diff;
}

/**
 * Move a MIDI pitch up or down by `steps` notes inside the active key/mode scale.
 */
export function moveMidiByScaleSteps(midi: number, steps: number, keyMode: string): number {
  if (steps === 0) return midi;
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const scalePcs = scale.intervals.map((iv) => (scale.root + iv) % 12);

  const inKey: number[] = [];
  for (let m = 21; m <= 108; m++) {
    if (scalePcs.includes(m % 12)) inKey.push(m);
  }
  if (!inKey.length) return midi;

  const exactIdx = inKey.indexOf(midi);
  if (exactIdx >= 0) {
    const nextIdx = Math.max(0, Math.min(inKey.length - 1, exactIdx + steps));
    return inKey[nextIdx];
  }

  if (steps > 0) {
    const nextAbove = inKey.findIndex((m) => m > midi);
    if (nextAbove < 0) return inKey[inKey.length - 1];
    return inKey[Math.min(inKey.length - 1, nextAbove + steps - 1)];
  }
  let nextBelow = -1;
  for (let i = inKey.length - 1; i >= 0; i--) {
    if (inKey[i] < midi) {
      nextBelow = i;
      break;
    }
  }
  if (nextBelow < 0) return inKey[0];
  return inKey[Math.max(0, nextBelow + steps + 1)];
}

/** Shortest semitone shift from oldKey's root to newKey's root, wrapped into [-5..+6]. */
export function getShortestRootShift(oldKey: string, newKey: string): number {
  const oldScale = SCALES[oldKey] ?? SCALES['C Major'];
  const newScale = SCALES[newKey] ?? SCALES['C Major'];
  const raw = (newScale.root - oldScale.root + 12) % 12;
  return raw > 6 ? raw - 12 : raw;
}

export function mapMidiBetweenKeys(midi: number, oldKey: string, newKey: string, rootShift: number): number {
  const oldScale = SCALES[oldKey] ?? SCALES['C Major'];
  const newScale = SCALES[newKey] ?? SCALES['C Major'];
  const sameShape =
    oldScale.intervals.length === newScale.intervals.length &&
    oldScale.intervals.every((v, idx) => v === newScale.intervals[idx]);
  if (sameShape) return midi + rootShift;

  const rel = ((midi - oldScale.root) % 12 + 12) % 12;
  const deg = oldScale.intervals.indexOf(rel);
  if (deg < 0 || oldScale.intervals.length !== 7 || newScale.intervals.length !== 7) {
    return midi + rootShift;
  }

  const oldRootBelow = midi - rel;
  return oldRootBelow + rootShift + newScale.intervals[deg];
}

export function mapChordBetweenKeys(
  chord: ChordEvent,
  oldKey: string,
  newKey: string,
  rootShift: number
): { root: string; quality: ChordQuality } {
  const oldScale = SCALES[oldKey] ?? SCALES['C Major'];
  const newScale = SCALES[newKey] ?? SCALES['C Major'];
  const sameShape =
    oldScale.intervals.length === newScale.intervals.length &&
    oldScale.intervals.every((v, idx) => v === newScale.intervals[idx]);
  if (sameShape) {
    return { root: transposeRootName(chord.root, rootShift), quality: chord.quality };
  }

  const rel = (rootToPc(chord.root) - oldScale.root + 12) % 12;
  const deg = oldScale.intervals.indexOf(rel);
  if (deg < 0 || oldScale.intervals.length !== 7 || newScale.intervals.length !== 7) {
    return { root: transposeRootName(chord.root, rootShift), quality: chord.quality };
  }

  const newRootPc = (newScale.root + newScale.intervals[deg]) % 12;
  const newRoot = NOTE_NAMES[newRootPc];

  if (chord.quality === 'sus2' || chord.quality === 'sus4' || chord.quality === '7sus4' || chord.quality === '5') {
    return { root: newRoot, quality: chord.quality };
  }

  const third = (newScale.intervals[(deg + 2) % 7] - newScale.intervals[deg] + 12) % 12;
  const fifth = (newScale.intervals[(deg + 4) % 7] - newScale.intervals[deg] + 12) % 12;
  const seventh = (newScale.intervals[(deg + 6) % 7] - newScale.intervals[deg] + 12) % 12;

  const isSeventh = chord.quality === 'maj7' || chord.quality === 'min7' || chord.quality === 'dom7';
  let quality: ChordQuality;
  if (isSeventh) {
    if (third === 3 && fifth === 7) quality = 'min7';
    else if (third === 4 && seventh === 11) quality = 'maj7';
    else if (third === 4 && seventh === 10) quality = 'dom7';
    else if (third === 3 && fifth === 6) quality = 'm7b5';
    else quality = 'min7';
  } else {
    if (third === 3 && fifth === 6) quality = 'dim';
    else if (third === 4 && fifth === 8) quality = 'aug';
    else if (third === 3) quality = 'min';
    else quality = 'maj';
  }

  return { root: newRoot, quality };
}
