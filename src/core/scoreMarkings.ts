import { NOTE_NAMES, NOTE_NAMES_FLAT, NOTE_NAMES_SHARP, SCALES } from './constants';
import {
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  normalizeTimeSig,
  timeSigEquals,
} from './meter';
import {
  getAllPitchedTracks,
  getAllTracks,
  getTotalBars,
  saveSnapshot,
  state,
  syncBarFromChord,
} from './state';
import { rootToPc, uid } from './theory';
import { changeProjectKey } from './transforms';
import type {
  AppState,
  BarlineType,
  DynamicLevel,
  HairpinType,
  NavMarker,
  NoteEvent,
  TimeSignature,
} from './types';

function captureBarRelativeNotes(s: AppState): Array<{ note: NoteEvent; bar: number; tickInBar: number }> {
  const total = getTotalBars(s);
  const barStarts = Array.from({ length: total }, (_, b) => getBarStartTick(b, s));
  const out: Array<{ note: NoteEvent; bar: number; tickInBar: number }> = [];
  getAllTracks(s).forEach((track) => {
    track.notes.forEach((note) => {
      const bar = getBarAtTick(note.startTick, s);
      out.push({ note, bar, tickInBar: Math.max(0, note.startTick - barStarts[bar]) });
    });
  });
  return out;
}

function reapplyBarRelativeNotes(
  captured: Array<{ note: NoteEvent; bar: number; tickInBar: number }>,
  s: AppState
): void {
  const total = getTotalBars(s);
  captured.forEach(({ note, bar, tickInBar }) => {
    const safeBar = Math.max(0, Math.min(total - 1, bar));
    const barStart = getBarStartTick(safeBar, s);
    const barDur = getBarDurationTicks(safeBar, s);
    note.startTick = barStart + Math.min(Math.max(0, barDur - 60), tickInBar);
    if (tickInBar === 0 && note.durationTicks > barDur && !note.tied) note.durationTicks = barDur;
  });
}

export function setTimeSignature(ts: TimeSignature, barIdx?: number, targetState: AppState = state): void {
  const nextTs = normalizeTimeSig(ts);
  if (barIdx === undefined || barIdx <= 0) {
    if (timeSigEquals(normalizeTimeSig(targetState.timeSignature), nextTs) && !targetState.timeSigChanges[0]) {
      return;
    }
  } else if (timeSigEquals(getBarTimeSig(barIdx, targetState), nextTs)) {
    return;
  }
  saveSnapshot(targetState);
  const captured = captureBarRelativeNotes(targetState);

  if (barIdx === undefined || barIdx <= 0) {
    targetState.timeSignature = nextTs;
    delete targetState.timeSigChanges[0];
  } else if (timeSigEquals(getBarTimeSig(barIdx - 1, targetState), nextTs)) {
    delete targetState.timeSigChanges[barIdx];
  } else {
    targetState.timeSigChanges[barIdx] = nextTs;
  }

  reapplyBarRelativeNotes(captured, targetState);

  const total = getTotalBars(targetState);
  const startSync = barIdx === undefined || barIdx <= 0 ? 0 : barIdx;
  for (let b = startSync; b < total; b++) {
    const bs = getBarStartTick(b, targetState);
    const be = bs + getBarDurationTicks(b, targetState);
    const barHarm = targetState.tracks.harmony.notes.filter((n) => n.startTick >= bs && n.startTick < be);
    if (barHarm.length > 0 && barHarm.every((n) => n.startTick === bs)) syncBarFromChord(b, targetState);
  }
}

export function setKeySignatureChange(
  barIdx: number,
  keyMode: string | null,
  targetState: AppState = state,
  opts?: { transpose?: boolean }
): void {
  if (barIdx <= 0) {
    if (keyMode && SCALES[keyMode]) changeProjectKey(keyMode, targetState);
    return;
  }
  const prevKey = getBarKeyMode(barIdx - 1, targetState);
  const oldBarKey = getBarKeyMode(barIdx, targetState);
  const nextEffective = !keyMode || !SCALES[keyMode] || prevKey === keyMode ? prevKey : keyMode;
  if (oldBarKey === nextEffective && !opts?.transpose) {
    return;
  }
  saveSnapshot(targetState);
  if (!keyMode || !SCALES[keyMode] || prevKey === keyMode) {
    delete targetState.keyChanges[barIdx];
    return;
  }
  targetState.keyChanges[barIdx] = keyMode;

  if (opts?.transpose) {
    const oldScale = SCALES[oldBarKey] ?? SCALES['C Major'];
    const newScale = SCALES[keyMode];
    let delta = ((newScale.root - oldScale.root) % 12 + 12) % 12;
    if (delta > 6) delta -= 12;
    if (delta !== 0) {
      const total = getTotalBars(targetState);
      let endBar = total - 1;
      for (let b = barIdx + 1; b < total; b++) {
        if (targetState.keyChanges[b]) { endBar = b - 1; break; }
      }
      const tickStart = getBarStartTick(barIdx, targetState);
      const tickEnd = getBarStartTick(endBar, targetState) + getBarDurationTicks(endBar, targetState);
      const names = newScale.preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
      targetState.chords.forEach((c) => {
        if (c.bar >= barIdx && c.bar <= endBar) {
          c.root = names[((rootToPc(c.root) + delta) % 12 + 12) % 12] ?? NOTE_NAMES[((rootToPc(c.root) + delta) % 12 + 12) % 12];
          if (c.bassNote) {
            c.bassNote = names[((rootToPc(c.bassNote) + delta) % 12 + 12) % 12];
          }
        }
      });
      getAllPitchedTracks(targetState).forEach((t) => {
        t.notes.forEach((n) => {
          if (!n.isRest && n.startTick >= tickStart && n.startTick < tickEnd) {
            n.pitchMidi = Math.max(21, Math.min(108, n.pitchMidi + delta));
            n.accidental = undefined;
            n.preferredSpelling = undefined;
          }
        });
      });
    }
  }
}

export function setTempoChange(
  barIdx: number,
  bpm: number | null,
  label?: string,
  ramp?: 'rit' | 'accel',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  if (bpm === null) {
    delete targetState.tempoChanges[barIdx];
    return;
  }
  const safe = Math.max(40, Math.min(240, Math.round(bpm)));
  if (barIdx <= 0 && !label && !ramp) {
    targetState.bpm = safe;
    delete targetState.tempoChanges[0];
    return;
  }
  targetState.tempoChanges[barIdx] = { bpm: safe, label: label?.trim() || undefined, ramp };
}

export function setBarline(barIdx: number, barline: BarlineType, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (barline === 'single') delete targetState.barlines[barIdx];
  else targetState.barlines[barIdx] = barline;
}

export function toggleRepeatStart(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const idx = targetState.repeatStarts.indexOf(barIdx);
  if (idx >= 0) targetState.repeatStarts.splice(idx, 1);
  else targetState.repeatStarts.push(barIdx);
}

export function setVolta(barIdx: number, volta: 1 | 2 | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (volta === null) delete targetState.voltas[barIdx];
  else targetState.voltas[barIdx] = volta;
}

export function setNavMarker(barIdx: number, marker: NavMarker | null, targetState: AppState = state): void {
  saveSnapshot(targetState);
  if (marker === null) delete targetState.navMarkers[barIdx];
  else targetState.navMarkers[barIdx] = marker;
}

export function addDynamicMark(
  bar: number,
  beat: number,
  level: DynamicLevel,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  const existing = targetState.dynamics.find(
    (d) => d.bar === bar && Math.abs(d.beat - beat) < 0.01 && d.trackKey === trackKey
  );
  if (existing) existing.level = level;
  else targetState.dynamics.push({ id: uid(), bar, beat, trackKey, level });
}

export function removeDynamicMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.dynamics = targetState.dynamics.filter((d) => d.id !== id);
}

export function addHairpin(
  startBar: number,
  startBeat: number,
  endBar: number,
  endBeat: number,
  type: HairpinType,
  trackKey = 'all',
  targetState: AppState = state
): void {
  saveSnapshot(targetState);
  targetState.hairpins.push({
    id: uid(),
    startBar: Math.max(0, startBar),
    startBeat: Math.max(0, startBeat),
    endBar: Math.max(startBar, endBar),
    endBeat: Math.max(0, endBeat),
    trackKey,
    type,
  });
}

export function removeHairpin(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.hairpins = targetState.hairpins.filter((h) => h.id !== id);
}

export function addTextMark(
  bar: number,
  beat: number,
  text: string,
  kind: 'expression' | 'rehearsal',
  targetState: AppState = state
): void {
  const clean = text.trim().slice(0, 32);
  if (!clean) return;
  saveSnapshot(targetState);
  targetState.textMarks.push({ id: uid(), bar, beat, text: clean, kind });
}

export function removeTextMark(id: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  targetState.textMarks = targetState.textMarks.filter((t) => t.id !== id);
}
