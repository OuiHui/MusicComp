import { BAR_TICKS, STEP_TICKS } from './constants';
import { uid } from './theory';
import type { BlueprintName, ChordEvent, ChordQuality, NoteEvent, VoicingLayout } from './types';

export interface BlueprintData {
  name: BlueprintName;
  label: string;
  description: string;
  bpm: number;
  keyMode: string;
  chords: ChordEvent[];
  melody: NoteEvent[];
  rhythm: NoteEvent[];
}

const mkChord = (
  bar: number,
  root: string,
  quality: ChordQuality,
  voicing: VoicingLayout = 'close',
  inversion = 0,
  strum = 18
): ChordEvent => ({ id: uid(), bar, root, quality, voicing, inversion, strum });

const mkNote = (pitchMidi: number, startTick: number, durationTicks: number, velocity: number): NoteEvent => ({
  id: uid(),
  pitchMidi,
  startTick,
  durationTicks,
  velocity,
});

const mkRest = (startTick: number, durationTicks: number): NoteEvent => ({
  id: uid(),
  pitchMidi: 60,
  startTick,
  durationTicks,
  velocity: 0,
  isRest: true,
});

const mkDrum = (bar: number, step: number, midi: number, vel = 0.85, ghost = false): NoteEvent => ({
  id: uid(),
  pitchMidi: midi,
  startTick: bar * BAR_TICKS + step * STEP_TICKS,
  durationTicks: STEP_TICKS,
  velocity: ghost ? 0.28 : vel,
  isGhostNote: ghost,
});

export const BLUEPRINT_DESCRIPTIONS: Record<BlueprintName, string> = {
  bright:
    'The classic happy pop progression (C → G → Am → F). Listen to how the bass steps smoothly downward from C to A, while the melody lands on steady chord notes on the main beats.',
  bach:
    'Broken-chord patterns inspired by classical music. Instead of holding big chords at once, the melody plays one note at a time to spell out each chord cleanly.',
  melancholic:
    'A slower, emotional minor-key loop. Wide chords and long, singing melody notes give it a reflective, bittersweet feeling.',
  dorian:
    'An upbeat, groovy loop with a steady kick drum on every beat. One lifted note in the chord gives it that soulful, funky flavor.',
  lydian:
    'An airy, dreamlike movie-score progression. Spacious chords and a bright, floating melody remove the usual sense of urgency so the music feels like it hovers.',
};

export function buildBlueprint(name: BlueprintName): BlueprintData {
  const rhythm: NoteEvent[] = [];
  const addDrum = (b: number, s: number, m: number, v = 0.85, g = false) => rhythm.push(mkDrum(b, s, m, v, g));

  if (name === 'melancholic') {
    for (let b = 0; b < 4; b++) {
      [0, 10].forEach((s) => addDrum(b, s, 36, 0.88));
      [4, 12].forEach((s) => addDrum(b, s, 38, 0.78));
      addDrum(b, 7, 38, 0.28, true);
      [0, 2, 4, 6, 8, 10, 12, 14].forEach((s) => addDrum(b, s, 42, s % 4 === 0 ? 0.58 : 0.36));
    }
    return {
      name,
      label: 'Melancholic Minor',
      description: BLUEPRINT_DESCRIPTIONS.melancholic,
      bpm: 90,
      keyMode: 'A Minor',
      chords: [
        mkChord(0, 'A', 'min7', 'open', 0, 26),
        mkChord(1, 'F', 'maj7', 'close', 0, 24),
        mkChord(2, 'C', 'maj', 'drop2', 1, 24),
        mkChord(3, 'G', 'sus2', 'open', 0, 28),
      ],
      melody: [
        mkNote(72, 0, 720, 0.80),
        mkNote(71, 720, 240, 0.74),
        mkNote(69, 960, 960, 0.82),
        mkNote(64, 1920, 480, 0.76),
        mkNote(69, 2400, 960, 0.84),
        mkNote(67, 3360, 480, 0.74),
        mkNote(67, 3840, 960, 0.80),
        mkNote(64, 4800, 960, 0.75),
        mkNote(62, 5760, 960, 0.78),
        mkNote(64, 6720, 960, 0.76),
      ],
      rhythm,
    };
  }

  if (name === 'dorian') {
    for (let b = 0; b < 4; b++) {
      [0, 4, 8, 12].forEach((s) => addDrum(b, s, 36, 0.95));
      [4, 12].forEach((s) => addDrum(b, s, 38, 0.84));
      [2, 6, 10, 14].forEach((s) => addDrum(b, s, 42, 0.72));
      [3, 11].forEach((s) => addDrum(b, s, 37, 0.56));
    }
    return {
      name,
      label: 'Driving Dorian',
      description: BLUEPRINT_DESCRIPTIONS.dorian,
      bpm: 122,
      keyMode: 'D Dorian',
      chords: [
        mkChord(0, 'D', 'min7', 'close', 0, 10),
        mkChord(1, 'G', 'dom7', 'drop2', 1, 10),
        mkChord(2, 'D', 'min7', 'close', 0, 10),
        mkChord(3, 'C', 'maj', 'open', 0, 12),
      ],
      melody: [
        mkNote(62, 0, 240, 0.86),
        mkRest(240, 240),
        mkNote(65, 480, 240, 0.84),
        mkRest(720, 240),
        mkNote(69, 960, 480, 0.90),
        mkRest(1440, 480),
        mkNote(67, 1920, 480, 0.84),
        mkRest(2400, 480),
        mkNote(65, 2880, 480, 0.80),
        mkRest(3360, 480),
        mkNote(62, 3840, 240, 0.86),
        mkRest(4080, 240),
        mkNote(69, 4320, 480, 0.88),
        mkNote(72, 4800, 480, 0.90),
        mkRest(5280, 480),
        mkNote(71, 5760, 960, 0.84),
        mkNote(69, 6720, 960, 0.80),
      ],
      rhythm,
    };
  }

  if (name === 'lydian') {
    for (let b = 0; b < 4; b++) {
      [0, 6].forEach((s) => addDrum(b, s, 36, 0.84));
      [12].forEach((s) => addDrum(b, s, 37, 0.65));
      [0, 4, 8, 12, 14].forEach((s) => addDrum(b, s, 42, 0.45));
    }
    return {
      name,
      label: 'Floating Lydian',
      description: BLUEPRINT_DESCRIPTIONS.lydian,
      bpm: 98,
      keyMode: 'F Lydian',
      chords: [
        mkChord(0, 'F', 'maj7', 'spread', 0, 28),
        mkChord(1, 'G', 'maj', 'open', 0, 24),
        mkChord(2, 'D', 'min7', 'close', 0, 24),
        mkChord(3, 'C', 'maj7', 'open', 0, 26),
      ],
      melody: [
        mkNote(69, 0, 480, 0.82),
        mkNote(71, 480, 480, 0.86),
        mkNote(72, 960, 960, 0.88),
        mkNote(74, 1920, 960, 0.84),
        mkNote(71, 2880, 960, 0.80),
        mkNote(69, 3840, 720, 0.82),
        mkNote(67, 4560, 240, 0.76),
        mkNote(65, 4800, 960, 0.80),
        mkNote(64, 5760, 1440, 0.82),
        mkNote(67, 7200, 480, 0.75),
      ],
      rhythm,
    };
  }

  if (name === 'bach') {
    for (let b = 0; b < 4; b++) {
      [0, 8].forEach((s) => addDrum(b, s, 36, 0.76));
      [4, 12].forEach((s) => addDrum(b, s, 37, 0.55));
    }
    const arp = [
      [64, 67, 72, 67, 64, 67, 72, 76],
      [65, 69, 74, 69, 65, 69, 74, 72],
      [67, 71, 74, 71, 67, 71, 74, 77],
      [76, 72, 67, 64, 67, 72, 76, 72],
    ];
    const melody: NoteEvent[] = [];
    arp.forEach((barNotes, b) => {
      barNotes.forEach((p, i) => {
        melody.push(mkNote(p, b * BAR_TICKS + i * 240, 240, i % 4 === 0 ? 0.86 : 0.72));
      });
    });
    return {
      name,
      label: 'Bach-Style Arpeggio',
      description: BLUEPRINT_DESCRIPTIONS.bach,
      bpm: 96,
      keyMode: 'C Major',
      chords: [
        mkChord(0, 'C', 'maj', 'close', 0, 12),
        mkChord(1, 'D', 'min7', 'close', 1, 12),
        mkChord(2, 'G', 'dom7', 'close', 1, 12),
        mkChord(3, 'C', 'maj', 'close', 0, 12),
      ],
      melody,
      rhythm,
    };
  }

  // Default: bright I–V–vi–IV
  for (let b = 0; b < 4; b++) {
    [0, 6, 10].forEach((s) => addDrum(b, s, 36, s === 0 ? 0.94 : 0.82));
    [4, 12].forEach((s) => addDrum(b, s, 38, 0.86));
    addDrum(b, 15, 38, 0.28, true);
    [0, 2, 4, 6, 8, 10, 12, 14].forEach((s) => addDrum(b, s, 42, s % 4 === 0 ? 0.68 : 0.46));
    if (b % 2 === 1) addDrum(b, 14, 37, 0.62);
  }
  return {
    name: 'bright',
    label: 'Bright Pop I-V-vi-IV',
    description: BLUEPRINT_DESCRIPTIONS.bright,
    bpm: 108,
    keyMode: 'C Major',
    chords: [
      mkChord(0, 'C', 'maj', 'close', 0, 18),
      mkChord(1, 'G', 'maj', 'drop2', 1, 18),
      mkChord(2, 'A', 'min7', 'close', 0, 18),
      mkChord(3, 'F', 'maj7', 'open', 0, 22),
    ],
    melody: [
      mkNote(64, 0, 480, 0.86),
      mkNote(67, 480, 240, 0.82),
      mkNote(72, 720, 720, 0.90),
      mkNote(71, 1440, 480, 0.80),
      mkNote(67, 1920, 480, 0.84),
      mkNote(69, 2400, 240, 0.78),
      mkNote(71, 2640, 720, 0.88),
      mkNote(67, 3360, 480, 0.78),
      mkNote(69, 3840, 480, 0.85),
      mkNote(72, 4320, 240, 0.84),
      mkNote(76, 4560, 720, 0.92),
      mkNote(74, 5280, 480, 0.82),
      mkNote(72, 5760, 960, 0.88),
      mkNote(69, 6720, 480, 0.80),
      mkNote(67, 7200, 480, 0.76),
    ],
    rhythm,
  };
}
