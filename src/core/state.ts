import { BAR_TICKS, PPQ, SCALES, STEP_TICKS, TOTAL_BARS, TOTAL_TICKS, makeSynthPatch } from './constants';
import { buildBlueprint } from './blueprints';
import {
  buildChordPitches,
  getShortestRootShift,
  mapChordBetweenKeys,
  mapMidiBetweenKeys,
  moveMidiByScaleSteps,
  transposeRootName,
  uid,
} from './theory';
import type { AppState, BlueprintName, LinterIssue, SerializedProject, SynthPatch, TrackRole } from './types';

const STORAGE_KEY = 'cadencelab_project_v1';
const MAX_HISTORY = 50;

export function createInitialState(): AppState {
  return {
    bpm: 108,
    keyMode: 'C Major',
    swing: 12,
    masterVolume: 0.84,
    timingMode: 'expressive',
    metronome: false,
    mode: 'sketch',
    drawerTab: 'grid',
    activeBar: 0,
    activePrLane: 'melody',
    activeBlueprint: 'bright',
    selectedChordBar: 0,
    drawDuration: 480,
    mentorOverlay: true,
    soundLabLane: 'melody',
    sidechainDepth: 35,
    chords: [],
    tracks: {
      melody:  { role: 'melody',  name: 'MELODY',  sub: 'Main Tune',    muted: false, solo: false, volume: 0.85, notes: [], synth: makeSynthPatch('melody') },
      harmony: { role: 'harmony', name: 'HARMONY', sub: 'Chords / Pad', muted: false, solo: false, volume: 0.62, notes: [], synth: makeSynthPatch('harmony') },
      bass:    { role: 'bass',    name: 'BASS',    sub: 'Deep Groove',  muted: false, solo: false, volume: 0.82, notes: [], synth: makeSynthPatch('bass') },
      rhythm:  { role: 'rhythm',  name: 'DRUMS',   sub: 'Beat Kit',     muted: false, solo: false, volume: 0.85, notes: [] },
    },
    history: [],
    future: [],
  };
}

export const state: AppState = createInitialState();

export function clonePatch(patch: SynthPatch): SynthPatch {
  return { ...patch, macros: { ...patch.macros } };
}

export function syncBarFromChord(barIdx: number, targetState: AppState = state): void {
  const chord = targetState.chords[barIdx];
  if (!chord) return;
  const start = barIdx * BAR_TICKS;
  const end = start + BAR_TICKS;

  targetState.tracks.harmony.notes = targetState.tracks.harmony.notes.filter(
    (n) => n.startTick < start || n.startTick >= end
  );
  targetState.tracks.bass.notes = targetState.tracks.bass.notes.filter(
    (n) => n.startTick < start || n.startTick >= end
  );

  const pitches = buildChordPitches(chord, 3);
  pitches.forEach((p) => {
    targetState.tracks.harmony.notes.push({
      id: uid(),
      pitchMidi: p,
      startTick: start,
      durationTicks: BAR_TICKS,
      velocity: 0.68,
    });
  });

  const bassMidi = 36 + (((pitches[0] % 12) + 12) % 12);
  targetState.tracks.bass.notes.push(
    { id: uid(), pitchMidi: bassMidi, startTick: start, durationTicks: PPQ * 2, velocity: 0.86 },
    { id: uid(), pitchMidi: bassMidi, startTick: start + PPQ * 2, durationTicks: PPQ * 1.5, velocity: 0.8 },
    {
      id: uid(),
      pitchMidi: bassMidi + 7 <= 55 ? bassMidi + 7 : bassMidi,
      startTick: start + PPQ * 3.5,
      durationTicks: PPQ * 0.5,
      velocity: 0.72,
    }
  );
}

export function serializeState(targetState: AppState = state): string {
  const payload: SerializedProject = {
    version: 1,
    bpm: targetState.bpm,
    keyMode: targetState.keyMode,
    swing: targetState.swing,
    sidechainDepth: targetState.sidechainDepth,
    activeBlueprint: targetState.activeBlueprint,
    chords: targetState.chords,
    tracks: {
      melody: targetState.tracks.melody.notes,
      harmony: targetState.tracks.harmony.notes,
      bass: targetState.tracks.bass.notes,
      rhythm: targetState.tracks.rhythm.notes,
    },
    synths: {
      melody: clonePatch(targetState.tracks.melody.synth),
      harmony: clonePatch(targetState.tracks.harmony.synth),
      bass: clonePatch(targetState.tracks.bass.synth),
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function applySerializedProject(data: SerializedProject, targetState: AppState = state): void {
  targetState.bpm = Math.max(60, Math.min(180, Number(data.bpm) || 108));
  targetState.keyMode = SCALES[data.keyMode] ? data.keyMode : 'C Major';
  targetState.swing = Math.max(0, Math.min(60, Number(data.swing) || 0));
  if (typeof data.sidechainDepth === 'number') {
    targetState.sidechainDepth = Math.max(0, Math.min(100, data.sidechainDepth));
  }
  if (data.activeBlueprint) {
    targetState.activeBlueprint = data.activeBlueprint;
  }
  targetState.chords = data.chords.map((c, i) => ({
    ...c,
    id: c.id || uid(),
    bar: typeof c.bar === 'number' ? c.bar : i,
    strum: typeof c.strum === 'number' ? c.strum : 18,
    inversion: typeof c.inversion === 'number' ? c.inversion : 0,
  }));
  targetState.tracks.melody.notes = data.tracks.melody.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.harmony.notes = data.tracks.harmony.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.bass.notes = data.tracks.bass.map((n) => ({ ...n, id: n.id || uid() }));
  targetState.tracks.rhythm.notes = data.tracks.rhythm.map((n) => ({ ...n, id: n.id || uid() }));

  if (data.synths) {
    if (data.synths.melody) targetState.tracks.melody.synth = { ...makeSynthPatch('melody'), ...clonePatch(data.synths.melody) };
    if (data.synths.harmony) targetState.tracks.harmony.synth = { ...makeSynthPatch('harmony'), ...clonePatch(data.synths.harmony) };
    if (data.synths.bass) targetState.tracks.bass.synth = { ...makeSynthPatch('bass'), ...clonePatch(data.synths.bass) };
  }
}

export function saveSnapshot(targetState: AppState = state): void {
  targetState.history.push(serializeState(targetState));
  if (targetState.history.length > MAX_HISTORY) targetState.history.shift();
  targetState.future = [];
}

export function restoreSnapshot(snapshot: string, targetState: AppState = state): void {
  const parsed = JSON.parse(snapshot) as SerializedProject;
  applySerializedProject(parsed, targetState);
}

export function undo(targetState: AppState = state): boolean {
  if (!targetState.history.length) return false;
  targetState.future.push(serializeState(targetState));
  const prev = targetState.history.pop();
  if (prev) restoreSnapshot(prev, targetState);
  return true;
}

export function redo(targetState: AppState = state): boolean {
  if (!targetState.future.length) return false;
  targetState.history.push(serializeState(targetState));
  const next = targetState.future.pop();
  if (next) restoreSnapshot(next, targetState);
  return true;
}

export function loadBlueprintIntoState(name: BlueprintName, pushHistory = true, targetState: AppState = state): void {
  if (pushHistory) saveSnapshot(targetState);
  const bp = buildBlueprint(name);
  targetState.activeBlueprint = name;
  targetState.bpm = bp.bpm;
  targetState.keyMode = bp.keyMode;
  targetState.chords = bp.chords;
  targetState.tracks.melody.notes = bp.melody;
  targetState.tracks.rhythm.notes = bp.rhythm;
  for (let b = 0; b < TOTAL_BARS; b++) syncBarFromChord(b, targetState);
}

export function transposeProject(semitones: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.chords.forEach((c) => {
    c.root = transposeRootName(c.root, semitones);
  });
  (['melody', 'harmony', 'bass'] as const).forEach((role) => {
    targetState.tracks[role].notes.forEach((n) => {
      n.pitchMidi = Math.max(28, Math.min(92, n.pitchMidi + semitones));
    });
  });
}

/**
 * Change the song's key and immediately adapt all chords, melody, harmony, and bass
 * notes to fit the new key/mode (so the audio changes live while playing).
 */
export function changeProjectKey(newKey: string, targetState: AppState = state): boolean {
  if (!SCALES[newKey] || newKey === targetState.keyMode) return false;
  saveSnapshot(targetState);

  const oldKey = targetState.keyMode;
  const rootShift = getShortestRootShift(oldKey, newKey);
  targetState.keyMode = newKey;

  targetState.chords.forEach((c) => {
    const mapped = mapChordBetweenKeys(c, oldKey, newKey, rootShift);
    c.root = mapped.root;
    c.quality = mapped.quality;
  });

  const ranges: Record<'melody' | 'harmony' | 'bass', { min: number; max: number }> = {
    melody: { min: 57, max: 83 },
    harmony: { min: 45, max: 76 },
    bass: { min: 33, max: 57 },
  };

  (['melody', 'harmony', 'bass'] as const).forEach((role) => {
    const notes = targetState.tracks[role].notes;
    if (!notes.length) return;
    const mapped = notes.map((n) => mapMidiBetweenKeys(n.pitchMidi, oldKey, newKey, rootShift));
    const minP = Math.min(...mapped);
    const maxP = Math.max(...mapped);
    let octShift = 0;
    if (minP < ranges[role].min && maxP + 12 <= ranges[role].max) octShift = 12;
    else if (maxP > ranges[role].max && minP - 12 >= ranges[role].min) octShift = -12;

    notes.forEach((n, idx) => {
      n.pitchMidi = Math.max(28, Math.min(92, mapped[idx] + octShift));
    });
  });

  return true;
}

export function invertMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const pivot = notes[0].pitchMidi;
  notes.forEach((n) => {
    n.pitchMidi = Math.max(57, Math.min(83, pivot - (n.pitchMidi - pivot)));
  });
  return true;
}

export function retrogradeMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (notes.length < 2) return false;
  saveSnapshot(targetState);
  notes.forEach((n) => {
    const newStart = TOTAL_TICKS - (n.startTick + n.durationTicks);
    n.startTick = Math.max(0, Math.min(TOTAL_TICKS - 120, Math.round(newStart / 120) * 120));
  });
  notes.sort((a, b) => a.startTick - b.startTick);
  return true;
}

export function shiftMelodyRhythm(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (!notes.length) return false;
  saveSnapshot(targetState);
  notes.forEach((n) => {
    n.startTick = (n.startTick + 240) % TOTAL_TICKS;
  });
  return true;
}

export function embellishMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const scale = SCALES[targetState.keyMode] ?? SCALES['C Major'];
  notes.forEach((n, i) => {
    if (i % 2 === 1) {
      let cand = Math.max(60, Math.min(81, n.pitchMidi + (Math.random() > 0.5 ? 2 : -2)));
      let guard = 0;
      while (!scale.intervals.includes((cand - scale.root + 12) % 12) && guard < 12) {
        cand++;
        guard++;
      }
      n.pitchMidi = cand;
    }
  });
  return true;
}

export function clearRhythmBar(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barIdx < 0) {
    targetState.tracks.rhythm.notes = [];
    return;
  }
  const start = barIdx * BAR_TICKS;
  const end = start + BAR_TICKS;
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
    (n) => n.startTick < start || n.startTick >= end
  );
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

  let moved = 0;
  let saved = false;

  (['melody', 'harmony', 'bass', 'rhythm'] as TrackRole[]).forEach((role) => {
    const minM = role === 'bass' ? 28 : role === 'harmony' ? 40 : 48;
    const maxM = role === 'bass' ? 60 : 88;
    targetState.tracks[role].notes.forEach((n) => {
      if (!ids.has(n.id)) return;
      if (!saved) {
        saveSnapshot(targetState);
        saved = true;
      }
      if (dTicks !== 0) {
        const snap = role === 'rhythm' ? STEP_TICKS : STEP_TICKS;
        const maxStart = Math.max(0, TOTAL_TICKS - snap);
        n.startTick = Math.max(0, Math.min(maxStart, n.startTick + dTicks));
      }
      if (role !== 'rhythm') {
        if (dSemi !== 0) {
          n.pitchMidi = Math.max(minM, Math.min(maxM, n.pitchMidi + dSemi));
        } else if (dScale !== 0) {
          const movedPitch = moveMidiByScaleSteps(n.pitchMidi, dScale, targetState.keyMode);
          n.pitchMidi = Math.max(minM, Math.min(maxM, movedPitch));
        }
      }
      moved++;
    });
  });

  return moved;
}

export function deleteNotesByIds(ids: Set<string>, targetState: AppState = state): number {
  if (!ids.size) return 0;
  let removed = 0;
  let saved = false;
  (['melody', 'harmony', 'bass', 'rhythm'] as TrackRole[]).forEach((role) => {
    const before = targetState.tracks[role].notes.length;
    if (before === 0) return;
    const hasMatch = targetState.tracks[role].notes.some((n) => ids.has(n.id));
    if (!hasMatch) return;
    if (!saved) {
      saveSnapshot(targetState);
      saved = true;
    }
    targetState.tracks[role].notes = targetState.tracks[role].notes.filter((n) => !ids.has(n.id));
    removed += before - targetState.tracks[role].notes.length;
  });
  return removed;
}

export function generateBar4Fill(targetState: AppState = state): void {
  saveSnapshot(targetState);
  const s4 = 3 * BAR_TICKS;
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
    (n) => !(n.startTick >= s4 + 8 * STEP_TICKS && (n.pitchMidi === 38 || n.pitchMidi === 37))
  );
  [8, 10, 12, 13, 14, 15].forEach((step, idx) => {
    targetState.tracks.rhythm.notes.push({
      id: uid(),
      pitchMidi: idx === 5 ? 37 : 38,
      startTick: s4 + step * STEP_TICKS,
      durationTicks: STEP_TICKS,
      velocity: Math.min(1, 0.42 + idx * 0.11),
      isGhostNote: idx === 0,
    });
  });
  targetState.activeBar = 3;
}

export function applyLinterFix(issue: LinterIssue, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (issue.type === 'mud') {
    const s = issue.bar * BAR_TICKS;
    const e = s + BAR_TICKS;
    targetState.tracks.harmony.notes.forEach((n) => {
      if (n.startTick >= s && n.startTick < e && n.pitchMidi < 48) {
        n.pitchMidi += 12;
      }
    });
  } else if (issue.type === 'clash') {
    const s = issue.bar * BAR_TICKS;
    const e = s + BAR_TICKS;
    const harmNotes = targetState.tracks.harmony.notes.filter((n) => n.startTick >= s && n.startTick < e);
    const canDropSafely = harmNotes.every((n) => n.pitchMidi - 12 >= 45);
    if (canDropSafely) {
      harmNotes.forEach((n) => {
        n.pitchMidi -= 12;
      });
    } else {
      targetState.tracks.melody.notes.forEach((n) => {
        if (n.startTick >= s && n.startTick < e && n.pitchMidi + 12 <= 84) {
          n.pitchMidi += 12;
        }
      });
    }
  } else if (issue.type === 'flat') {
    targetState.tracks.rhythm.notes.forEach((n) => {
      const onBeat = n.startTick % PPQ === 0;
      n.velocity = onBeat ? 0.88 : +(0.42 + Math.random() * 0.28).toFixed(2);
      n.isGhostNote = n.velocity < 0.35;
    });
  } else if (issue.type === 'tension' && issue.noteId) {
    const note = targetState.tracks.melody.notes.find((n) => n.id === issue.noteId);
    const scale = SCALES[targetState.keyMode] ?? SCALES['C Major'];
    if (note) {
      let down = note.pitchMidi;
      let up = note.pitchMidi;
      for (let i = 1; i <= 3; i++) {
        if (scale.intervals.includes(((down - i - scale.root) % 12 + 12) % 12)) {
          note.pitchMidi = down - i;
          break;
        }
        if (scale.intervals.includes(((up + i - scale.root) % 12 + 12) % 12)) {
          note.pitchMidi = up + i;
          break;
        }
      }
    }
  } else if (issue.type === 'leap' && issue.noteId) {
    const sorted = [...targetState.tracks.melody.notes].sort((a, b) => a.startTick - b.startTick);
    const idx = sorted.findIndex((n) => n.id === issue.noteId);
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const curr = sorted[idx];
      while (curr.pitchMidi - prev.pitchMidi > 12) curr.pitchMidi -= 12;
      while (prev.pitchMidi - curr.pitchMidi > 12) curr.pitchMidi += 12;
    }
  } else if (issue.type === 'parallel') {
    const s = issue.bar * BAR_TICKS;
    const e = s + BAR_TICKS;
    targetState.tracks.harmony.notes.forEach((n) => {
      if (n.startTick >= s && n.startTick < e && n.pitchMidi >= 60) {
        n.pitchMidi -= 12;
      }
    });
  }
}

export function persistToLocalStorage(): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeState(state));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function restoreFromLocalStorage(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as SerializedProject;
    if (!parsed || !Array.isArray(parsed.chords) || !parsed.tracks) return false;
    applySerializedProject(parsed, state);
    return true;
  } catch {
    return false;
  }
}
