import { CHORD_PROGRESSIONS, PPQ, SCALES, STEP_TICKS } from './constants';
import { generateEuclideanPattern } from './grooves';
import { getInstrumentById } from './instruments';
import { getBarAtTick, getBarDurationTicks, getBarKeyMode, getBarStartTick, getSongTotalTicks } from './meter';
import {
  fitTrackNotesToRange,
  getAllPitchedTracks,
  getPitchedTrackById,
  getTotalBars,
  saveSnapshot,
  state,
  syncBarFromChord,
} from './state';
import { getShortestRootShift, isPitchInKey, mapChordBetweenKeys, mapMidiBetweenKeys, transposeRootName, uid } from './theory';
import type { AppState, LinterIssue, PitchedRole } from './types';

function snapMidiToScale(midi: number, key: string, maxOffset = 2): number | null {
  if (isPitchInKey(midi, key)) return null;
  const scale = SCALES[key] ?? SCALES['C Major'];
  for (let d = 1; d <= maxOffset; d++) {
    if (scale.intervals.includes(((midi - d - scale.root) % 12 + 12) % 12)) return midi - d;
    if (scale.intervals.includes(((midi + d - scale.root) % 12 + 12) % 12)) return midi + d;
  }
  return null;
}

export function applyChordProgression(progId: string, startBar = 0, targetState: AppState = state): boolean {
  const prog = CHORD_PROGRESSIONS.find((p) => p.id === progId);
  if (!prog) return false;
  saveSnapshot(targetState);
  const rootShift = getShortestRootShift('C Major', targetState.keyMode);
  const span = Math.min(4, getTotalBars(targetState) - startBar);
  for (let i = 0; i < span; i++) {
    const b = startBar + i;
    const tpl = prog.chords[i % prog.chords.length];
    const mapped = mapChordBetweenKeys(
      { id: 'tmp', bar: b, root: tpl.root, quality: tpl.quality, voicing: tpl.voicing ?? 'close', inversion: tpl.inversion ?? 0, strum: 18 },
      'C Major',
      targetState.keyMode,
      rootShift
    );
    targetState.chords = targetState.chords.filter((c) => c.bar !== b);
    targetState.chords.push({
      id: uid(),
      bar: b,
      beatOffsetTicks: 0,
      root: mapped.root,
      quality: mapped.quality,
      voicing: tpl.voicing ?? 'close',
      inversion: tpl.inversion ?? 0,
      strum: 18,
    });
    syncBarFromChord(b, targetState);
  }
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
  return true;
}

export function applyEuclideanDrumRow(
  midi: number,
  hits: number,
  steps = 16,
  rotation = 0,
  barIdx = 0,
  targetState: AppState = state
): number {
  saveSnapshot(targetState);
  const pattern = generateEuclideanPattern(hits, steps, rotation);
  const targetBars =
    barIdx < 0
      ? Array.from({ length: getTotalBars(targetState) }, (_, i) => i)
      : [Math.max(0, Math.min(getTotalBars(targetState) - 1, barIdx))];

  targetBars.forEach((b) => {
    const s = getBarStartTick(b, targetState);
    const dur = getBarDurationTicks(b, targetState);
    const barSteps = Math.max(2, Math.round(dur / STEP_TICKS));
    targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
      (n) => !(n.pitchMidi === midi && n.startTick >= s && n.startTick < s + dur)
    );
    pattern.forEach((stepIdx, i) => {
      const slot = Math.round((stepIdx / Math.max(1, steps)) * barSteps) % barSteps;
      targetState.tracks.rhythm.notes.push({
        id: uid(),
        pitchMidi: midi,
        startTick: s + slot * STEP_TICKS,
        durationTicks: STEP_TICKS,
        velocity: i === 0 || slot % 4 === 0 ? 0.9 : 0.68,
        isGhostNote: false,
      });
    });
  });
  return pattern.length;
}

export function transposeProject(semitones: number, targetState: AppState = state): void {
  if (semitones === 0) return;
  saveSnapshot(targetState);
  targetState.chords.forEach((c) => {
    c.root = transposeRootName(c.root, semitones);
    if (c.bassNote) c.bassNote = transposeRootName(c.bassNote, semitones);
  });
  getAllPitchedTracks(targetState).forEach((track) => {
    const inst = getInstrumentById(track.instrumentId, track.role);
    track.notes.forEach((n) => {
      if (n.isRest) return;
      n.pitchMidi = Math.max(Math.min(21, inst.range.minMidi), Math.min(Math.max(108, inst.range.maxMidi), n.pitchMidi + semitones));
      if (n.accidental && n.accidental !== 'auto') n.accidental = 'auto';
    });
  });
}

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
    if (c.bassNote) c.bassNote = transposeRootName(c.bassNote, rootShift);
  });

  const fallbackRanges: Record<PitchedRole, { min: number; max: number }> = {
    melody: { min: 57, max: 83 },
    harmony: { min: 45, max: 76 },
    bass: { min: 33, max: 57 },
  };

  getAllPitchedTracks(targetState).forEach((track) => {
    const pitched = track.notes.filter((n) => !n.isRest);
    if (!pitched.length) return;
    const inst = getInstrumentById(track.instrumentId, track.role);
    const minBound = Math.max(inst.range.minMidi, fallbackRanges[track.role].min);
    const maxBound = Math.min(inst.range.maxMidi, fallbackRanges[track.role].max);
    const range = minBound <= maxBound ? { min: minBound, max: maxBound } : { min: inst.range.minMidi, max: inst.range.maxMidi };
    const mapped = pitched.map((n) => mapMidiBetweenKeys(n.pitchMidi, oldKey, newKey, rootShift));
    const minP = Math.min(...mapped);
    const maxP = Math.max(...mapped);
    const octShift = minP < range.min && maxP + 12 <= range.max ? 12 : maxP > range.max && minP - 12 >= range.min ? -12 : 0;

    pitched.forEach((n, idx) => {
      n.pitchMidi = Math.max(21, Math.min(108, mapped[idx] + octShift));
    });
  });

  return true;
}

export function quantizeTrackNotes(
  trackId: string,
  snapTicks = state.prSnapTicks,
  ids?: Set<string>,
  targetState: AppState = state
): number {
  const track = getPitchedTrackById(trackId, targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const targets = ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes;
  let changed = 0;
  let saved = false;
  targets.forEach((n) => {
    const nextStart = Math.max(0, Math.min(totalTicks - snapTicks, Math.round(n.startTick / snapTicks) * snapTicks));
    if (nextStart !== n.startTick) {
      if (!saved) { saveSnapshot(targetState); saved = true; }
      n.startTick = nextStart;
      changed++;
    }
  });
  return changed;
}

export function humanizeTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = (ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes).filter((n) => !n.isRest);
  if (!targets.length) return 0;
  saveSnapshot(targetState);
  targets.forEach((n, idx) => {
    const hash = Math.sin(idx * 19.37 + n.startTick * 0.013) * 43758.5453;
    const dv = ((hash - Math.floor(hash)) - 0.5) * 0.24;
    const onBeat = n.startTick % PPQ === 0 ? 0.06 : -0.02;
    n.velocity = +Math.max(0.28, Math.min(1, n.velocity + dv + onBeat)).toFixed(2);
  });
  return targets.length;
}

export function legatoTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const sorted = [...(ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes)].sort(
    (a, b) => a.startTick - b.startTick
  );
  if (!sorted.length) return 0;
  saveSnapshot(targetState);
  sorted.forEach((n, i) => {
    let nextStart = totalTicks;
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].startTick > n.startTick) { nextStart = sorted[j].startTick; break; }
    }
    n.durationTicks = Math.max(STEP_TICKS, Math.min(totalTicks - n.startTick, nextStart - n.startTick));
  });
  return sorted.length;
}

export function scaleSnapTrackNotes(trackId: string, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = (ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes).filter((n) => !n.isRest);
  let fixed = 0;
  let saved = false;
  targets.forEach((n) => {
    const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
    const snapped = snapMidiToScale(n.pitchMidi, key, 2);
    if (snapped === null) return;
    if (!saved) { saveSnapshot(targetState); saved = true; }
    n.pitchMidi = snapped;
    fixed++;
  });
  return fixed;
}

export function shiftTrackOctave(trackId: string, octaves: number, ids?: Set<string>, targetState: AppState = state): number {
  const track = getPitchedTrackById(trackId, targetState);
  const targets = (ids && ids.size ? track.notes.filter((n) => ids.has(n.id)) : track.notes).filter((n) => !n.isRest);
  if (!targets.length) return 0;
  saveSnapshot(targetState);
  const delta = octaves * 12;
  targets.forEach((n) => { n.pitchMidi = Math.max(21, Math.min(108, n.pitchMidi + delta)); });
  return targets.length;
}

export function invertMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes.filter((n) => !n.isRest);
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const pivot = notes[0].pitchMidi;
  notes.forEach((n) => { n.pitchMidi = Math.max(55, Math.min(86, pivot - (n.pitchMidi - pivot))); });
  return true;
}

export function retrogradeMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (notes.length < 2) return false;
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  notes.forEach((n) => {
    const newStart = totalTicks - (n.startTick + n.durationTicks);
    n.startTick = Math.max(0, Math.min(totalTicks - 60, Math.round(newStart / 60) * 60));
  });
  notes.sort((a, b) => a.startTick - b.startTick);
  return true;
}

export function shiftMelodyRhythm(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes;
  if (!notes.length) return false;
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  notes.forEach((n) => { n.startTick = (n.startTick + 240) % totalTicks; });
  return true;
}

export function embellishMelody(targetState: AppState = state): boolean {
  const notes = targetState.tracks.melody.notes.filter((n) => !n.isRest);
  if (!notes.length) return false;
  saveSnapshot(targetState);
  notes.forEach((n, i) => {
    if (i % 2 === 1) {
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const scale = SCALES[key] ?? SCALES['C Major'];
      let cand = Math.max(58, Math.min(84, n.pitchMidi + (Math.random() > 0.5 ? 2 : -2)));
      let guard = 0;
      while (!scale.intervals.includes((cand - scale.root + 12) % 12) && guard < 12) { cand++; guard++; }
      n.pitchMidi = cand;
    }
  });
  return true;
}

export function clearRhythmBar(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barIdx < 0) { targetState.tracks.rhythm.notes = []; return; }
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter((n) => n.startTick < start || n.startTick >= end);
}

export function generateBar4Fill(barIdx?: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const targetBar =
    typeof barIdx === 'number' && barIdx >= 0
      ? Math.min(getTotalBars(targetState) - 1, barIdx)
      : getTotalBars(targetState) - 1;
  const sBar = getBarStartTick(targetBar, targetState);
  const dur = getBarDurationTicks(targetBar, targetState);
  const totalSteps = Math.max(4, Math.round(dur / STEP_TICKS));
  const fillStart = Math.max(0, totalSteps - 8);
  targetState.tracks.rhythm.notes = targetState.tracks.rhythm.notes.filter(
    (n) => !(n.startTick >= sBar + fillStart * STEP_TICKS && n.startTick < sBar + dur && (n.pitchMidi === 38 || n.pitchMidi === 37 || n.pitchMidi === 50 || n.pitchMidi === 45))
  );
  const offsets = [
    { off: 0, midi: 38, vel: 0.48, ghost: true },
    { off: 2, midi: 50, vel: 0.68 },
    { off: 4, midi: 50, vel: 0.78 },
    { off: 5, midi: 45, vel: 0.84 },
    { off: 6, midi: 38, vel: 0.9 },
    { off: 7, midi: 39, vel: 0.95 },
  ];
  offsets.forEach((h) => {
    const step = fillStart + h.off;
    if (step < totalSteps) {
      targetState.tracks.rhythm.notes.push({
        id: uid(),
        pitchMidi: h.midi,
        startTick: sBar + step * STEP_TICKS,
        durationTicks: STEP_TICKS,
        velocity: h.vel,
        isGhostNote: Boolean(h.ghost),
      });
    }
  });
  targetState.activeBar = targetBar;
}

export function applyLinterFix(issue: LinterIssue, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const s = getBarStartTick(issue.bar, targetState);
  const e = s + getBarDurationTicks(issue.bar, targetState);
  if (issue.type === 'mud') {
    targetState.tracks.harmony.notes.forEach((n) => {
      if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi < 48) n.pitchMidi += 12;
    });
  } else if (issue.type === 'clash') {
    const harmNotes = targetState.tracks.harmony.notes.filter((n) => !n.isRest && n.startTick >= s && n.startTick < e);
    if (harmNotes.every((n) => n.pitchMidi - 12 >= 45)) {
      harmNotes.forEach((n) => { n.pitchMidi -= 12; });
    } else {
      targetState.tracks.melody.notes.forEach((n) => {
        if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi + 12 <= 84) n.pitchMidi += 12;
      });
    }
  } else if (issue.type === 'flat') {
    targetState.tracks.rhythm.notes.forEach((n) => {
      n.velocity = n.startTick % PPQ === 0 ? 0.88 : +(0.42 + Math.random() * 0.28).toFixed(2);
      n.isGhostNote = n.velocity < 0.35;
    });
  } else if (issue.type === 'tension' && issue.noteId) {
    const note = targetState.tracks.melody.notes.find((n) => n.id === issue.noteId);
    if (note) {
      const snapped = snapMidiToScale(note.pitchMidi, getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState), 3);
      if (snapped !== null) note.pitchMidi = snapped;
    }
  } else if (issue.type === 'leap' && issue.noteId) {
    const sorted = [...targetState.tracks.melody.notes].filter((n) => !n.isRest).sort((a, b) => a.startTick - b.startTick);
    const idx = sorted.findIndex((n) => n.id === issue.noteId);
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const curr = sorted[idx];
      while (curr.pitchMidi - prev.pitchMidi > 12) curr.pitchMidi -= 12;
      while (prev.pitchMidi - curr.pitchMidi > 12) curr.pitchMidi += 12;
    }
  } else if (issue.type === 'parallel') {
    targetState.tracks.harmony.notes.forEach((n) => {
      if (!n.isRest && n.startTick >= s && n.startTick < e && n.pitchMidi >= 60) n.pitchMidi -= 12;
    });
  } else if (issue.type === 'range' && (issue.trackId || issue.role)) {
    fitTrackNotesToRange(issue.trackId ?? issue.role!, false, targetState);
  }
}
