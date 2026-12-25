import {
  BAR_TICKS,
  CHORD_INTERVALS,
  NOTE_NAMES,
  NOTE_NAMES_FLAT,
  NOTE_NAMES_SHARP,
  PPQ,
  SCALES,
} from './constants';
import type { ChordEvent, NoteEvent } from './types';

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
  const oct = Math.floor(midi / 12);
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
