import {
  BAR_TICKS,
  CHORD_INTERVALS,
  NOTE_NAMES,
  NOTE_NAMES_FLAT,
  NOTE_NAMES_SHARP,
  PPQ,
  SCALES,
} from './constants';
import type { ChordEvent, ChordQuality, NoteEvent } from './types';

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
  return Math.max(0, NOTE_NAMES.indexOf(root as (typeof NOTE_NAMES)[number]));
}

export function isPitchInKey(midi: number, keyMode: string): boolean {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const pc = ((midi % 12) + 12) % 12;
  return scale.intervals.includes((pc - scale.root + 12) % 12);
}

/**
 * Compute staff spelling (diatonic step index + accidental symbol) for a MIDI pitch
 * taking the current key's sharp/flat preference and key signature into account.
 */
export interface SpelledPitch {
  diatonicStep: number; // C0 = 0, D0 = 1, ...
  accidental: '' | '#' | 'b' | 'n';
  name: string;
}

const DIATONIC_SHARP: Array<{ deg: number; acc: '' | '#' }> = [
  { deg: 0, acc: '' },  // C
  { deg: 0, acc: '#' }, // C#
  { deg: 1, acc: '' },  // D
  { deg: 1, acc: '#' }, // D#
  { deg: 2, acc: '' },  // E
  { deg: 3, acc: '' },  // F
  { deg: 3, acc: '#' }, // F#
  { deg: 4, acc: '' },  // G
  { deg: 4, acc: '#' }, // G#
  { deg: 5, acc: '' },  // A
  { deg: 5, acc: '#' }, // A#
  { deg: 6, acc: '' },  // B
];

const DIATONIC_FLAT: Array<{ deg: number; acc: '' | 'b' }> = [
  { deg: 0, acc: '' },  // C
  { deg: 1, acc: 'b' }, // Db
  { deg: 1, acc: '' },  // D
  { deg: 2, acc: 'b' }, // Eb
  { deg: 2, acc: '' },  // E
  { deg: 3, acc: '' },  // F
  { deg: 4, acc: 'b' }, // Gb
  { deg: 4, acc: '' },  // G
  { deg: 5, acc: 'b' }, // Ab
  { deg: 5, acc: '' },  // A
  { deg: 6, acc: 'b' }, // Bb
  { deg: 6, acc: '' },  // B
];

/** Key signature altered pitch classes mapped by diatonic degree (0=C..6=B) */
export function getKeySigMap(keyMode: string): Partial<Record<number, '#' | 'b'>> {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const map: Partial<Record<number, '#' | 'b'>> = {};
  const sharpOrder = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
  const flatOrder = [6, 2, 5, 1, 4, 0, 3];  // B E A D G C F
  if (scale.fifths > 0) {
    for (let i = 0; i < scale.fifths; i++) map[sharpOrder[i]] = '#';
  } else if (scale.fifths < 0) {
    for (let i = 0; i < -scale.fifths; i++) map[flatOrder[i]] = 'b';
  }
  return map;
}

export function spellMidiForKey(midi: number, keyMode: string): SpelledPitch {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const pc = ((midi % 12) + 12) % 12;
  // Use standard scientific pitch octave (C4 = MIDI 60 -> oct 4, E4 -> 4*7+2 = 30)
  const oct = Math.floor(midi / 12) - 1;
  const table = scale.preferFlats ? DIATONIC_FLAT : DIATONIC_SHARP;
  const entry = table[pc];
  const sigMap = getKeySigMap(keyMode);
  const sigAcc = sigMap[entry.deg] ?? '';

  let accidental: '' | '#' | 'b' | 'n' = '';
  if (entry.acc !== sigAcc) {
    accidental = entry.acc === '' ? 'n' : entry.acc;
  }

  return {
    diatonicStep: oct * 7 + entry.deg,
    accidental,
    name: midiToName(midi, scale.preferFlats),
  };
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
  return pitches.sort((a, b) => a - b);
}

export function formatChordSymbol(chord: ChordEvent): string {
  const qMap: Record<string, string> = {
    maj: '',
    min: 'm',
    maj7: 'maj7',
    min7: 'm7',
    dom7: '7',
    sus2: 'sus2',
    sus4: 'sus4',
    dim: 'dim',
  };
  const pitches = buildChordPitches(chord, 3);
  const bassPc = ((pitches[0] % 12) + 12) % 12;
  const rootPc = rootToPc(chord.root);
  const slash = bassPc !== rootPc ? '/' + NOTE_NAMES[bassPc] : '';
  return `${chord.root}${qMap[chord.quality] ?? ''}${slash}`;
}

export function computeRoman(chord: ChordEvent, keyMode: string): string {
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const rel = (rootToPc(chord.root) - scale.root + 12) % 12;
  let deg = scale.intervals.indexOf(rel);
  let prefix = '';

  if (deg < 0) {
    // Handle chromatic alterations (e.g., bVII, bIII, bVI, #IV)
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
  let r = deg >= 0 ? prefix + nums[deg] : '?';
  if (chord.quality === 'min' || chord.quality === 'min7' || chord.quality === 'dim') {
    r = prefix + (deg >= 0 ? nums[deg].toLowerCase() : '?');
  }
  if (chord.quality === 'maj7') r += 'maj7';
  if (chord.quality === 'min7' || chord.quality === 'dom7') r += '7';
  if (chord.quality === 'sus2') r += 'sus2';
  if (chord.quality === 'sus4') r += 'sus4';
  if (chord.quality === 'dim') r += '°';
  return r;
}

export type MelodyToneClass = 'chord' | 'passing' | 'tension';

export function classifyMelodyNote(
  note: NoteEvent,
  chords: ChordEvent[],
  keyMode: string,
  mentorOverlay: boolean
): MelodyToneClass {
  if (!mentorOverlay) return 'passing';
  const barIdx = Math.min(3, Math.max(0, Math.floor(note.startTick / BAR_TICKS)));
  const chord = chords[barIdx];
  if (!chord) return 'passing';

  const chordPcs = buildChordPitches(chord, 3).map((p) => ((p % 12) + 12) % 12);
  const pc = ((note.pitchMidi % 12) + 12) % 12;
  if (chordPcs.includes(pc)) return 'chord';

  const inScale = isPitchInKey(note.pitchMidi, keyMode);
  const isStrongBeat = note.startTick % PPQ === 0;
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
  const diatonicLetters = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
  const basePc = diatonicLetters[deg];

  // Prefer natural letter if in scale; otherwise use key signature alteration or non-natural scale pitch
  let diff = 0;
  if (!scalePcs.includes(basePc)) {
    const sigAcc = getKeySigMap(keyMode)[deg];
    if (sigAcc === '#') {
      diff = 1;
    } else if (sigAcc === 'b') {
      diff = -1;
    } else {
      const naturalSet = new Set(diatonicLetters);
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
 * If the starting note is outside the scale, snaps to the nearest scale degree in the requested direction.
 */
export function moveMidiByScaleSteps(midi: number, steps: number, keyMode: string): number {
  if (steps === 0) return midi;
  const scale = SCALES[keyMode] ?? SCALES['C Major'];
  const scalePcs = scale.intervals.map((iv) => (scale.root + iv) % 12);

  // Build ordered list of all in-key MIDI notes across playable range
  const inKey: number[] = [];
  for (let m = 24; m <= 96; m++) {
    if (scalePcs.includes(m % 12)) inKey.push(m);
  }
  if (!inKey.length) return midi;

  const exactIdx = inKey.indexOf(midi);
  if (exactIdx >= 0) {
    const nextIdx = Math.max(0, Math.min(inKey.length - 1, exactIdx + steps));
    return inKey[nextIdx];
  }

  // Starting note is chromatic (outside scale): pick nearest note in movement direction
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

/**
 * Map a MIDI note from oldKey into newKey so changing the key dropdown immediately
 * updates the music (pure transposition for matching scale types; diatonic mode
 * translation when switching between Major/Minor/Dorian/Lydian/Mixolydian).
 */
export function mapMidiBetweenKeys(midi: number, oldKey: string, newKey: string, rootShift: number): number {
  const oldScale = SCALES[oldKey] ?? SCALES['C Major'];
  const newScale = SCALES[newKey] ?? SCALES['C Major'];
  const sameShape = oldScale.intervals.every((v, idx) => v === newScale.intervals[idx]);
  if (sameShape) return midi + rootShift;

  const rel = ((midi - oldScale.root) % 12 + 12) % 12;
  const deg = oldScale.intervals.indexOf(rel);
  if (deg < 0) return midi + rootShift; // Preserve chromatic/outside-key color

  const oldRootBelow = midi - rel;
  return oldRootBelow + rootShift + newScale.intervals[deg];
}

/**
 * Adapt a chord's root & quality from oldKey into newKey so the chord track matches
 * the adapted notes and sounds genuinely Major/Minor/Dorian/Lydian immediately.
 */
export function mapChordBetweenKeys(
  chord: ChordEvent,
  oldKey: string,
  newKey: string,
  rootShift: number
): { root: string; quality: ChordQuality } {
  const oldScale = SCALES[oldKey] ?? SCALES['C Major'];
  const newScale = SCALES[newKey] ?? SCALES['C Major'];
  const sameShape = oldScale.intervals.every((v, idx) => v === newScale.intervals[idx]);
  if (sameShape) {
    return {
      root: transposeRootName(chord.root, rootShift),
      quality: chord.quality,
    };
  }

  const rel = (rootToPc(chord.root) - oldScale.root + 12) % 12;
  const deg = oldScale.intervals.indexOf(rel);
  if (deg < 0) {
    return {
      root: transposeRootName(chord.root, rootShift),
      quality: chord.quality,
    };
  }

  const newRootPc = (newScale.root + newScale.intervals[deg]) % 12;
  const newRoot = NOTE_NAMES[newRootPc];

  if (chord.quality === 'sus2' || chord.quality === 'sus4') {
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
    else if (third === 3 && fifth === 6) quality = 'dim';
    else quality = 'min7';
  } else {
    if (third === 3 && fifth === 6) quality = 'dim';
    else if (third === 3) quality = 'min';
    else quality = 'maj';
  }

  return { root: newRoot, quality };
}
