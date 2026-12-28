import { MAX_BARS, STEP_TICKS } from './constants';
import { getBarDurationTicks, getBarStartTick, getBarTimeSig, getSongTotalTicks, timeSigEquals } from './meter';
import {
  clampIndicesAfterResize,
  getAllPitchedTracks,
  getAllTracks,
  getChordsForBar,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getTotalBars,
  getTrackKey,
  saveSnapshot,
  state,
  syncBarFromChord,
} from './state';
import { uid } from './theory';
import type { AppState, ChordEvent, NoteEvent, Track } from './types';

function shiftRecordKeysFromBar<T>(rec: Record<number, T>, fromBar: number, delta: number): Record<number, T> {
  const out: Record<number, T> = {};
  Object.entries(rec).forEach(([k, v]) => {
    const b = Number(k);
    if (b >= fromBar) {
      const nb = b + delta;
      if (nb >= fromBar && nb >= 0) out[nb] = v;
    } else {
      out[b] = v;
    }
  });
  return out;
}

function shiftBarAnnotations(s: AppState, fromBar: number, delta: number, removedBar?: number): void {
  const mapBar = (b: number) => (b >= fromBar ? b + delta : b);
  s.sections = s.sections
    .filter((sec) => sec.bar !== removedBar)
    .map((sec) => ({ ...sec, bar: mapBar(sec.bar) }));
  s.dynamics = s.dynamics
    .filter((d) => d.bar !== removedBar)
    .map((d) => ({ ...d, bar: mapBar(d.bar) }));
  s.hairpins = s.hairpins
    .filter((h) => !(removedBar !== undefined && h.startBar === removedBar && h.endBar === removedBar))
    .map((h) => ({
      ...h,
      startBar: h.startBar >= fromBar ? h.startBar + delta : h.startBar,
      endBar: removedBar !== undefined
        ? (h.endBar >= removedBar ? Math.max(0, h.endBar - 1) : h.endBar)
        : (h.endBar >= fromBar ? h.endBar + delta : h.endBar),
    }));
  s.textMarks = s.textMarks
    .filter((t) => t.bar !== removedBar)
    .map((t) => ({ ...t, bar: mapBar(t.bar) }));
  s.repeatStarts = s.repeatStarts
    .filter((b) => b !== removedBar)
    .map(mapBar);
  s.timeSigChanges = shiftRecordKeysFromBar(s.timeSigChanges, fromBar, delta);
  s.keyChanges = shiftRecordKeysFromBar(s.keyChanges, fromBar, delta);
  s.tempoChanges = shiftRecordKeysFromBar(s.tempoChanges, fromBar, delta);
  s.barlines = shiftRecordKeysFromBar(s.barlines, fromBar, delta);
  s.voltas = shiftRecordKeysFromBar(s.voltas, fromBar, delta);
  s.navMarkers = shiftRecordKeysFromBar(s.navMarkers, fromBar, delta);
}

export function addBars(count = 1, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  const actual = Math.min(count, MAX_BARS - current);
  if (actual <= 0) return 0;
  saveSnapshot(targetState);

  for (let i = 0; i < actual; i++) {
    const newBarIdx = targetState.totalBars;
    const tpl = getPrimaryChordForBar(Math.max(0, newBarIdx - 1), targetState);
    targetState.chords.push({
      id: uid(),
      bar: newBarIdx,
      beatOffsetTicks: 0,
      root: tpl?.root ?? 'C',
      quality: tpl?.quality ?? 'maj',
      voicing: tpl?.voicing ?? 'close',
      inversion: tpl?.inversion ?? 0,
      strum: tpl?.strum ?? 18,
    });
    targetState.totalBars = newBarIdx + 1;
    syncBarFromChord(newBarIdx, targetState);
  }
  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return actual;
}

export function insertBarAt(barIdx: number, targetState: AppState = state): boolean {
  const current = getTotalBars(targetState);
  if (current >= MAX_BARS) return false;
  saveSnapshot(targetState);
  const idx = Math.max(0, Math.min(current, barIdx));
  const insertStart = getBarStartTick(idx, targetState);
  const insertDur = getBarDurationTicks(Math.max(0, idx - 1), targetState);

  getAllTracks(targetState).forEach((t) => {
    t.notes.forEach((n) => {
      if (n.startTick >= insertStart) n.startTick += insertDur;
    });
  });

  targetState.chords.forEach((c) => {
    if (c.bar >= idx) c.bar += 1;
  });
  const tpl = getPrimaryChordForBar(Math.max(0, idx - 1), targetState);
  targetState.chords.push({
    id: uid(),
    bar: idx,
    beatOffsetTicks: 0,
    root: tpl?.root ?? 'C',
    quality: tpl?.quality ?? 'maj',
    voicing: tpl?.voicing ?? 'close',
    inversion: tpl?.inversion ?? 0,
    strum: tpl?.strum ?? 18,
  });
  targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));

  shiftBarAnnotations(targetState, idx, 1);
  targetState.totalBars = current + 1;
  syncBarFromChord(idx, targetState);
  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return true;
}

export function deleteBarAt(barIdx: number, targetState: AppState = state): boolean {
  const current = getTotalBars(targetState);
  if (current <= 1 || barIdx < 0 || barIdx >= current) return false;
  saveSnapshot(targetState);

  const barStart = getBarStartTick(barIdx, targetState);
  const barDur = getBarDurationTicks(barIdx, targetState);
  const barEnd = barStart + barDur;

  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes
      .filter((n) => n.startTick < barStart || n.startTick >= barEnd)
      .map((n) => (n.startTick >= barEnd ? { ...n, startTick: n.startTick - barDur } : n));
  });

  targetState.chords = targetState.chords
    .filter((c) => c.bar !== barIdx)
    .map((c) => (c.bar > barIdx ? { ...c, bar: c.bar - 1 } : c));

  shiftBarAnnotations(targetState, barIdx + 1, -1, barIdx);
  targetState.totalBars = current - 1;
  clampIndicesAfterResize(targetState);
  return true;
}

export function clearBar(barIdx: number, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes.filter((n) => n.startTick < start || n.startTick >= end);
  });
}

export function removeLastBars(count = 1, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  const nextBars = Math.max(1, current - count);
  const removed = current - nextBars;
  if (removed <= 0) return 0;
  saveSnapshot(targetState);

  const limitTick = getBarStartTick(nextBars, targetState);
  targetState.totalBars = nextBars;
  targetState.chords = targetState.chords.filter((c) => c.bar < nextBars);
  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes.filter((n) => n.startTick < limitTick);
  });
  clampIndicesAfterResize(targetState);
  return removed;
}

export function duplicateBarRange(startBar: number, endBar: number, targetState: AppState = state): number {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, startBar));
  const eB = Math.max(sB, Math.min(total - 1, endBar));
  const copyCount = Math.min(eB - sB + 1, MAX_BARS - total);
  if (copyCount <= 0) return 0;

  saveSnapshot(targetState);
  const destStartBar = total;
  const srcTickStart = getBarStartTick(sB, targetState);
  const srcTickEnd = getBarStartTick(sB + copyCount, targetState);
  const tickOffset = getSongTotalTicks(targetState) - srcTickStart;

  for (let i = 0; i < copyCount; i++) {
    const srcBar = sB + i;
    const destBar = destStartBar + i;
    const srcTs = getBarTimeSig(srcBar, targetState);
    if (!timeSigEquals(srcTs, getBarTimeSig(destBar - 1, targetState))) {
      targetState.timeSigChanges[destBar] = { ...srcTs };
    }
    const barChords = getChordsForBar(srcBar, targetState);
    if (barChords.length) {
      barChords.forEach((sc) => targetState.chords.push({ ...sc, id: uid(), bar: destBar }));
    } else {
      targetState.chords.push({
        id: uid(), bar: destBar, beatOffsetTicks: 0, root: 'C', quality: 'maj', voicing: 'close', inversion: 0, strum: 18,
      });
    }
  }

  getAllTracks(targetState).forEach((t) => {
    const clones = t.notes
      .filter((n) => n.startTick >= srcTickStart && n.startTick < srcTickEnd)
      .map((n) => ({ ...n, id: uid(), startTick: n.startTick + tickOffset }));
    t.notes.push(...clones);
  });

  targetState.sections.push(
    ...targetState.sections
      .filter((sec) => sec.bar >= sB && sec.bar < sB + copyCount)
      .map((sec) => ({ ...sec, id: uid(), bar: destStartBar + (sec.bar - sB) }))
  );

  targetState.totalBars = total + copyCount;
  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return copyCount;
}

export function setLoopRange(startBar: number, endBar: number, enabled: boolean, targetState: AppState = state): void {
  const maxBar = Math.max(0, getTotalBars(targetState) - 1);
  const sB = Math.max(0, Math.min(maxBar, startBar));
  targetState.loopStartBar = sB;
  targetState.loopEndBar = Math.max(sB, Math.min(maxBar, endBar));
  targetState.loopEnabled = enabled;
}

export function setSectionAtBar(bar: number, name: string, color: string, targetState: AppState = state): void {
  saveSnapshot(targetState);
  const existing = targetState.sections.find((sec) => sec.bar === bar);
  if (existing) {
    existing.name = name;
    existing.color = color;
  } else {
    targetState.sections.push({ id: uid(), name, bar, color });
    targetState.sections.sort((a, b) => a.bar - b.bar);
  }
}

export function removeSectionAtBar(bar: number, targetState: AppState = state): void {
  if (!targetState.sections.some((sec) => sec.bar === bar)) return;
  saveSnapshot(targetState);
  targetState.sections = targetState.sections.filter((sec) => sec.bar !== bar);
}

export function buildFullSongArrangement(targetState: AppState = state): void {
  saveSnapshot(targetState);
  const baseBars = Math.min(4, getTotalBars(targetState));
  const srcTickEnd = getBarStartTick(baseBars, targetState);

  const baseChords = Array.from({ length: baseBars }, (_, i) => getPrimaryChordForBar(i, targetState));
  const baseNotes = new Map<string, NoteEvent[]>();
  getAllTracks(targetState).forEach((t) => {
    baseNotes.set(getTrackKey(t), t.notes.filter((n) => n.startTick < srcTickEnd).map((n) => ({ ...n })));
  });

  targetState.chords = [];
  targetState.timeSigChanges = {};
  getAllTracks(targetState).forEach((t) => { t.notes = []; });
  targetState.totalBars = 16;

  const sections = [
    { name: 'Intro',  bar: 0,  color: '#5A9BD4', energy: 0.55, octaveLift: 0,  sparse: true },
    { name: 'Verse',  bar: 4,  color: '#4FA88B', energy: 0.85, octaveLift: 0,  sparse: false },
    { name: 'Chorus', bar: 8,  color: '#E05A3A', energy: 1.0,  octaveLift: 12, sparse: false },
    { name: 'Bridge', bar: 12, color: '#E5A23A', energy: 0.72, octaveLift: 0,  sparse: true },
  ];
  targetState.sections = sections.map((sec) => ({ id: uid(), name: sec.name, bar: sec.bar, color: sec.color }));

  sections.forEach((sec) => {
    for (let i = 0; i < 4; i++) {
      const src = baseChords[i % baseChords.length];
      targetState.chords.push({
        id: uid(),
        bar: sec.bar + i,
        beatOffsetTicks: 0,
        root: src?.root ?? 'C',
        quality: src?.quality ?? 'maj',
        voicing: sec.name === 'Chorus' ? 'spread' : sec.name === 'Intro' ? 'open' : (src?.voicing ?? 'close'),
        inversion: src?.inversion ?? 0,
        strum: src?.strum ?? 18,
      });
    }

    const tickOffset = getBarStartTick(sec.bar, targetState);
    getAllTracks(targetState).forEach((t) => {
      (baseNotes.get(getTrackKey(t)) ?? []).forEach((n) => {
        if (sec.sparse && t.role === 'rhythm' && n.pitchMidi !== 42 && n.pitchMidi !== 36 && n.pitchMidi !== 37) return;
        if (sec.sparse && t.role === 'melody' && sec.name === 'Intro') return;
        t.notes.push({
          ...n,
          id: uid(),
          pitchMidi: t.role === 'melody' ? Math.min(96, n.pitchMidi + sec.octaveLift) : n.pitchMidi,
          startTick: n.startTick + tickOffset,
          velocity: +Math.max(0.2, Math.min(1, n.velocity * sec.energy)).toFixed(2),
        });
      });
    });

    if (sec.name === 'Chorus' || sec.name === 'Intro') {
      for (let i = 0; i < 4; i++) syncBarFromChord(sec.bar + i, targetState);
    }
  });

  targetState.loopEnabled = false;
  targetState.loopStartBar = 0;
  targetState.loopEndBar = 15;
  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
}

// Bar & Note Clipboard
let barClipboard: { chords: ChordEvent[]; notesByTrack: Record<string, NoteEvent[]> } | null = null;
let noteClipboard: Array<{ trackKey: string; note: NoteEvent; relTick: number }> = [];

export function hasNoteClipboard(): boolean {
  return noteClipboard.length > 0;
}

export function copyBar(barIdx: number, targetState: AppState = state): boolean {
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  const chords = getChordsForBar(barIdx, targetState).map((c) => ({ ...c }));
  const notesByTrack: Record<string, NoteEvent[]> = {};
  getAllTracks(targetState).forEach((t) => {
    notesByTrack[getTrackKey(t)] = t.notes
      .filter((n) => n.startTick >= start && n.startTick < end)
      .map((n) => ({ ...n, startTick: n.startTick - start }));
  });
  barClipboard = { chords, notesByTrack };
  return true;
}

export function pasteBar(barIdx: number, targetState: AppState = state): boolean {
  if (!barClipboard || barIdx < 0 || barIdx >= getTotalBars(targetState)) return false;
  saveSnapshot(targetState);
  const start = getBarStartTick(barIdx, targetState);
  const end = start + getBarDurationTicks(barIdx, targetState);
  if (barClipboard.chords.length) {
    targetState.chords = targetState.chords.filter((c) => c.bar !== barIdx);
    barClipboard.chords.forEach((c) => targetState.chords.push({ ...c, id: uid(), bar: barIdx }));
    targetState.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));
  }
  getAllTracks(targetState).forEach((t) => {
    const key = getTrackKey(t);
    t.notes = t.notes.filter((n) => n.startTick < start || n.startTick >= end);
    (barClipboard!.notesByTrack[key] ?? []).forEach((n) => {
      if (n.startTick < end - start) t.notes.push({ ...n, id: uid(), startTick: start + n.startTick });
    });
  });
  return true;
}

export function copyNotes(ids: Set<string>, targetState: AppState = state): number {
  const hits: Array<{ trackKey: string; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    const key = getTrackKey(t);
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ trackKey: key, note: { ...n } });
    });
  });
  if (!hits.length) return 0;
  const minTick = Math.min(...hits.map((h) => h.note.startTick));
  noteClipboard = hits.map((h) => ({ ...h, relTick: h.note.startTick - minTick }));
  return noteClipboard.length;
}

export function cutNotes(ids: Set<string>, targetState: AppState = state): number {
  const count = copyNotes(ids, targetState);
  if (count > 0) deleteNotesByIds(ids, targetState);
  return count;
}

export function pasteNotes(targetTick: number, fallbackTrackKey?: string, targetState: AppState = state): string[] {
  if (!noteClipboard.length) return [];
  saveSnapshot(targetState);
  const totalTicks = getSongTotalTicks(targetState);
  const createdIds: string[] = [];
  noteClipboard.forEach((item) => {
    const tKey = fallbackTrackKey ?? item.trackKey;
    const track =
      tKey === 'rhythm'
        ? targetState.tracks.rhythm
        : getAllPitchedTracks(targetState).find((tr) => getTrackKey(tr) === tKey) ?? getPitchedTrackById(item.trackKey, targetState);
    const startTick = Math.max(0, Math.min(totalTicks - 60, targetTick + item.relTick));
    const newId = uid();
    track.notes.push({ ...item.note, id: newId, startTick });
    createdIds.push(newId);
  });
  return createdIds;
}

export function duplicateNotes(ids: Set<string>, targetState: AppState = state): string[] {
  if (!ids.size) return [];
  const hits: Array<{ track: Track; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ track: t, note: n });
    });
  });
  if (!hits.length) return [];
  saveSnapshot(targetState);
  const minStart = Math.min(...hits.map((h) => h.note.startTick));
  const maxEnd = Math.max(...hits.map((h) => h.note.startTick + h.note.durationTicks));
  const offset = Math.max(STEP_TICKS, maxEnd - minStart);
  const totalTicks = getSongTotalTicks(targetState);
  const newIds: string[] = [];
  hits.forEach(({ track, note }) => {
    const startTick = Math.min(totalTicks - 60, note.startTick + offset);
    const id = uid();
    track.notes.push({ ...note, id, startTick });
    newIds.push(id);
  });
  return newIds;
}

export function deleteNotesByIds(ids: Set<string>, targetState: AppState = state): number {
  if (!ids.size) return 0;
  let removed = 0;
  let saved = false;
  getAllTracks(targetState).forEach((track) => {
    const before = track.notes.length;
    if (before === 0 || !track.notes.some((n) => ids.has(n.id))) return;
    if (!saved) { saveSnapshot(targetState); saved = true; }
    track.notes = track.notes.filter((n) => !ids.has(n.id));
    removed += before - track.notes.length;
  });
  return removed;
}
