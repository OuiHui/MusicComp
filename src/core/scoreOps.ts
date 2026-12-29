import { NOTE_NAMES, NOTE_NAMES_FLAT, NOTE_NAMES_SHARP, SCALES } from './constants';
import { getInstrumentById } from './instruments';
import {
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getEffectiveEntryDuration,
  getSongTotalTicks,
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
import { applyAccidentalToMidi, moveMidiByScaleSteps, rootToPc, toggleEnharmonicOfNote, uid } from './theory';
import { changeProjectKey } from './transforms';
import type {
  AccidentalType,
  AppState,
  ArticulationType,
  BarlineType,
  DynamicLevel,
  HairpinType,
  NavMarker,
  NoteEvent,
  OrnamentType,
  TimeSignature,
  Track,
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
  saveSnapshot(targetState);
  const prevKey = getBarKeyMode(barIdx - 1, targetState);
  const oldBarKey = getBarKeyMode(barIdx, targetState);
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

// Note-level notation mutators
function forEachSelectedNote(
  ids: Set<string>,
  fn: (track: Track, note: NoteEvent) => boolean,
  targetState: AppState = state
): number {
  if (!ids.size) return 0;
  let changed = 0;
  let saved = false;
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (!ids.has(note.id)) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      if (fn(track, note)) changed++;
    });
  });
  return changed;
}

export function setNoteAccidental(ids: Set<string>, acc: AccidentalType, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    Object.assign(note, applyAccidentalToMidi(note.pitchMidi, acc, key));
    return true;
  }, targetState);
}

export function toggleEnharmonicSpelling(ids: Set<string>, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    const key = getBarKeyMode(getBarAtTick(note.startTick, targetState), targetState);
    Object.assign(note, toggleEnharmonicOfNote(note, key));
    return true;
  }, targetState);
}

export function setNoteDuration(
  ids: Set<string>,
  baseTicks: number,
  dotted = false,
  triplet = false,
  targetState: AppState = state
): number {
  const totalTicks = getSongTotalTicks(targetState);
  const eff = getEffectiveEntryDuration(baseTicks, dotted, triplet);
  return forEachSelectedNote(ids, (_track, note) => {
    note.durationTicks = Math.max(30, Math.min(totalTicks - note.startTick, eff));
    note.tuplet = triplet ? { actual: 3, normal: 2 } : null;
    return true;
  }, targetState);
}

export function toggleNoteDot(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  const standards = [60, 120, 240, 480, 960, 1920];
  return forEachSelectedNote(ids, (_track, note) => {
    const dottedMatch = standards.find((b) => Math.abs(note.durationTicks - b * 1.5) <= 6);
    note.durationTicks = dottedMatch
      ? dottedMatch
      : Math.min(totalTicks - note.startTick, Math.round(note.durationTicks * 1.5));
    return true;
  }, targetState);
}

export function toggleNoteTriplet(ids: Set<string>, targetState: AppState = state): number {
  const totalTicks = getSongTotalTicks(targetState);
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.tuplet) {
      note.durationTicks = Math.min(totalTicks - note.startTick, Math.round((note.durationTicks * note.tuplet.actual) / note.tuplet.normal));
      note.tuplet = null;
    } else {
      note.durationTicks = Math.max(20, Math.round((note.durationTicks * 2) / 3));
      note.tuplet = { actual: 3, normal: 2 };
    }
    return true;
  }, targetState);
}

export function toggleNoteTie(ids: Set<string>, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.isRest) return false;
    note.tied = !note.tied;
    return true;
  }, targetState);
}

export function toggleNoteSlur(ids: Set<string>, targetState: AppState = state): number {
  const ordered: NoteEvent[] = [];
  getAllTracks(targetState).forEach((track) => {
    track.notes.forEach((note) => {
      if (ids.has(note.id) && !note.isRest) ordered.push(note);
    });
  });
  if (!ordered.length) return 0;
  saveSnapshot(targetState);
  ordered.sort((a, b) => a.startTick - b.startTick);
  if (ordered.length === 1) {
    const n = ordered[0];
    if (n.slurStart) { n.slurStart = false; n.slurEnd = false; }
    else { n.slurStart = true; }
    return 1;
  }
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const clearing = Boolean(first.slurStart && last.slurEnd);
  first.slurStart = !clearing;
  last.slurEnd = !clearing;
  return ordered.length;
}

export function toggleNoteArticulation(ids: Set<string>, art: ArticulationType, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    if (note.isRest) return false;
    const list = note.articulations ? [...note.articulations] : [];
    const idx = list.indexOf(art);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(art);
    note.articulations = list.length ? list : undefined;
    return true;
  }, targetState);
}

export function setNoteOrnament(ids: Set<string>, ornament: OrnamentType | null, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (track, note) => {
    if (track.role === 'rhythm' || note.isRest) return false;
    note.ornament = note.ornament === ornament ? null : ornament;
    return true;
  }, targetState);
}

export function setNoteLyric(noteId: string, lyric: string, targetState: AppState = state): boolean {
  for (const track of getAllTracks(targetState)) {
    const note = track.notes.find((n) => n.id === noteId);
    if (note) {
      saveSnapshot(targetState);
      note.lyric = lyric.trim() || undefined;
      return true;
    }
  }
  return false;
}

export function setNoteVoice(ids: Set<string>, voice: 1 | 2, targetState: AppState = state): number {
  return forEachSelectedNote(ids, (_track, note) => {
    note.voice = voice;
    return true;
  }, targetState);
}

export function harmonizeSelectedNotes(ids: Set<string>, scaleSteps: number, targetState: AppState = state): string[] {
  const newIds: string[] = [];
  let saved = false;
  getAllPitchedTracks(targetState).forEach((track) => {
    const toAdd: NoteEvent[] = [];
    track.notes.forEach((n) => {
      if (!ids.has(n.id) || n.isRest) return;
      if (!saved) { saveSnapshot(targetState); saved = true; }
      const key = getBarKeyMode(getBarAtTick(n.startTick, targetState), targetState);
      const harmPitch = moveMidiByScaleSteps(n.pitchMidi, scaleSteps, key);
      if (harmPitch === n.pitchMidi) return;
      const id = uid();
      toAdd.push({
        id,
        pitchMidi: harmPitch,
        startTick: n.startTick,
        durationTicks: n.durationTicks,
        velocity: Math.max(0.25, +(n.velocity * 0.85).toFixed(2)),
        voice: scaleSteps < 0 ? 2 : 1,
      });
      newIds.push(id);
    });
    track.notes.push(...toAdd);
  });
  return newIds;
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
