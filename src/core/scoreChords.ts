import { getInstrumentById } from './instruments';
import { getBarAtTick, getBarKeyMode, getSongTotalTicks } from './meter';
import { getAllPitchedTracks, getAllTracks, saveSnapshot, state } from './state';
import { moveMidiByScaleSteps, uid } from './theory';
import type {
  AccidentalType,
  AppState,
  ArticulationType,
  NoteEvent,
  Track,
} from './types';

export type QuickChordKind =
  | 'diatonic'
  | 'diatonic7'
  | 'maj'
  | 'min'
  | 'maj7'
  | 'min7'
  | 'dom7'
  | '5'
  | 'sus2'
  | 'sus4'
  | 'dim'
  | 'aug';

const QUICK_CHORD_SEMITONES: Partial<Record<QuickChordKind, number[]>> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  '5': [0, 7],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
};

/**
 * Builds a chord directly on each selected note (using the lowest selected note at each tick/voice
 * as root). Replaces existing chord siblings at the same (startTick, voice) cleanly.
 */
export function buildChordOnSelectedNotes(
  ids: Set<string>,
  kind: QuickChordKind,
  targetState: AppState = state
): { chordNoteIds: string[]; rootPitches: number[]; track: Track | null } {
  if (!ids.size) return { chordNoteIds: [], rootPitches: [], track: null };
  const chordNoteIds: string[] = [];
  const rootPitches: number[] = [];
  let firstTrack: Track | null = null;
  let saved = false;

  getAllPitchedTracks(targetState).forEach((track) => {
    const selected = track.notes.filter((n) => ids.has(n.id) && !n.isRest);
    if (!selected.length) return;
    if (!firstTrack) firstTrack = track;

    const rootsBySlot = new Map<string, NoteEvent>();
    selected.forEach((n) => {
      const slotKey = `${n.startTick}:${n.voice ?? 1}`;
      const existing = rootsBySlot.get(slotKey);
      if (!existing || n.pitchMidi < existing.pitchMidi) rootsBySlot.set(slotKey, n);
    });

    if (!saved) { saveSnapshot(targetState); saved = true; }
    const toRemove = new Set<string>();
    const toAdd: NoteEvent[] = [];

    rootsBySlot.forEach((root) => {
      const voice = (root.voice ?? 1) as 1 | 2;
      const key = getBarKeyMode(getBarAtTick(root.startTick, targetState), targetState);

      track.notes.forEach((n) => {
        if (n.id !== root.id && !n.isRest && n.startTick === root.startTick && (n.voice ?? 1) === voice) {
          toRemove.add(n.id);
        }
      });

      const pitches = kind === 'diatonic'
        ? [0, 2, 4].map((st) => moveMidiByScaleSteps(root.pitchMidi, st, key))
        : kind === 'diatonic7'
        ? [0, 2, 4, 6].map((st) => moveMidiByScaleSteps(root.pitchMidi, st, key))
        : (QUICK_CHORD_SEMITONES[kind] ?? [0, 4, 7]).map((semi) => Math.max(21, Math.min(108, root.pitchMidi + semi)));

      const uniquePitches = [...new Set(pitches)].sort((a, b) => a - b);
      chordNoteIds.push(root.id);
      rootPitches.push(...uniquePitches);
      uniquePitches.forEach((midi) => {
        if (midi === root.pitchMidi) return;
        const id = uid();
        toAdd.push({
          id,
          pitchMidi: midi,
          startTick: root.startTick,
          durationTicks: root.durationTicks,
          velocity: Math.max(0.25, +(root.velocity * 0.9).toFixed(2)),
          tuplet: root.tuplet ? { ...root.tuplet } : null,
          voice,
        });
        chordNoteIds.push(id);
      });
    });

    if (toRemove.size) track.notes = track.notes.filter((n) => !toRemove.has(n.id));
    if (toAdd.length) track.notes.push(...toAdd);
    track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  });

  return { chordNoteIds, rootPitches, track: firstTrack };
}

export function harmonizeSelectedNotes(ids: Set<string>, scaleSteps: number, targetState: AppState = state): string[] {
  const newIds: string[] = [];
  let saved = false;
  getAllPitchedTracks(targetState).forEach((track) => {
    const toAdd: NoteEvent[] = [];
    track.notes.forEach((n) => {
      if (!ids.has(n.id) || n.isRest) return;
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const harmPitch = moveMidiByScaleSteps(n.pitchMidi, scaleSteps, key);
      if (harmPitch === n.pitchMidi) return;
      const voice = (n.voice ?? 1) as 1 | 2;
      const exists =
        track.notes.some((ex) => !ex.isRest && ex.startTick === n.startTick && (ex.voice ?? 1) === voice && ex.pitchMidi === harmPitch) ||
        toAdd.some((ex) => ex.startTick === n.startTick && (ex.voice ?? 1) === voice && ex.pitchMidi === harmPitch);
      if (exists) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      const id = uid();
      toAdd.push({
        id,
        pitchMidi: harmPitch,
        startTick: n.startTick,
        durationTicks: n.durationTicks,
        velocity: Math.max(0.25, +(n.velocity * 0.85).toFixed(2)),
        tuplet: n.tuplet ? { ...n.tuplet } : null,
        voice,
      });
      newIds.push(id);
    });
    track.notes.push(...toAdd);
  });
  return newIds;
}

export interface StackNoteOptions {
  pitchMidi: number;
  velocity?: number;
  accidental?: AccidentalType;
  preferredSpelling?: 'sharp' | 'flat';
  articulations?: ArticulationType[];
}

/**
 * Stacks a new chord tone directly onto an existing pitched note group at (startTick, voice),
 * matching the group's duration and tuplet.
 */
export function stackNoteOnTick(
  track: Track,
  startTick: number,
  voice: 1 | 2,
  opts: StackNoteOptions,
  targetState: AppState = state,
  pushHistory = true
): { note: NoteEvent | null; chordPitches: number[]; alreadyExists: boolean } {
  if (track.role === 'rhythm') return { note: null, chordPitches: [], alreadyExists: false };
  const existing = track.notes.filter(
    (n) => !n.isRest && n.startTick === startTick && (n.voice ?? 1) === voice
  );
  if (!existing.length) return { note: null, chordPitches: [], alreadyExists: false };
  const pitchMidi = Math.max(21, Math.min(108, Math.round(opts.pitchMidi)));
  if (existing.some((n) => n.pitchMidi === pitchMidi)) {
    return { note: null, chordPitches: existing.map((n) => n.pitchMidi).sort((a, b) => a - b), alreadyExists: true };
  }
  const durationTicks = Math.max(20, ...existing.map((n) => n.durationTicks));
  const tupletSource = existing.find((n) => n.tuplet)?.tuplet ?? null;
  const baseVel = existing[0].velocity || 0.82;
  if (pushHistory) saveSnapshot(targetState);
  const note: NoteEvent = {
    id: uid(),
    pitchMidi,
    startTick,
    durationTicks,
    velocity: opts.velocity ?? Math.max(0.25, +(baseVel * 0.94).toFixed(2)),
    ...(opts.accidental && opts.accidental !== 'auto' ? { accidental: opts.accidental } : {}),
    ...(opts.preferredSpelling ? { preferredSpelling: opts.preferredSpelling } : {}),
    ...(opts.articulations?.length ? { articulations: [...opts.articulations] } : {}),
    tuplet: tupletSource ? { ...tupletSource } : null,
    voice,
  };
  track.notes.push(note);
  track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  const chordPitches = [...existing.map((n) => n.pitchMidi), pitchMidi].sort((a, b) => a - b);
  return { note, chordPitches, alreadyExists: false };
}

export function scaleSelectedRhythm(ids: Set<string>, factor: number, targetState: AppState = state): number {
  const hits: NoteEvent[] = [];
  getAllTracks(targetState).forEach((t) => t.notes.forEach((n) => { if (ids.has(n.id)) hits.push(n); }));
  if (!hits.length) return 0;
  saveSnapshot(targetState);
  const anchor = Math.min(...hits.map((n) => n.startTick));
  const totalTicks = getSongTotalTicks(targetState);
  hits.forEach((n) => {
    n.startTick = Math.max(0, Math.min(totalTicks - 30, Math.round(anchor + (n.startTick - anchor) * factor)));
    n.durationTicks = Math.max(30, Math.min(totalTicks - n.startTick, Math.round(n.durationTicks * factor)));
  });
  return hits.length;
}

export function moveSelectedNotes(
  ids: Set<string>,
  opts: { deltaTicks?: number; deltaScaleSteps?: number; deltaSemitones?: number },
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  const dTicks = opts.deltaTicks ?? 0;
  const dScale = opts.deltaScaleSteps ?? 0;
  const dSemi = opts.deltaSemitones ?? 0;
  if (!dTicks && !dScale && !dSemi) return 0;

  const totalTicks = getSongTotalTicks(targetState);
  let moved = 0;
  let saved = false;

  getAllTracks(targetState).forEach((track) => {
    const isRhythm = track.role === 'rhythm';
    const inst = isRhythm ? null : getInstrumentById(track.instrumentId, track.role);
    const minM = isRhythm ? 0 : Math.min(track.role === 'bass' ? 24 : track.role === 'harmony' ? 36 : 48, inst!.range.minMidi);
    const maxM = isRhythm ? 127 : Math.max(track.role === 'bass' ? 60 : 88, inst!.range.maxMidi);
    track.notes.forEach((n) => {
      if (!ids.has(n.id)) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      if (dTicks !== 0) n.startTick = Math.max(0, Math.min(Math.max(0, totalTicks - 60), n.startTick + dTicks));
      if (!isRhythm && !n.isRest) {
        if (dSemi !== 0) {
          n.pitchMidi = Math.max(minM, Math.min(maxM, n.pitchMidi + dSemi));
          n.accidental = undefined;
        } else if (dScale !== 0) {
          const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
          n.pitchMidi = Math.max(minM, Math.min(maxM, moveMidiByScaleSteps(n.pitchMidi, dScale, key)));
        }
      }
      moved++;
    });
  });
  return moved;
}
