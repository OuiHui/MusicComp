import { MAX_BARS, STEP_TICKS } from './constants';
import {
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getSongTotalTicks,
  timeSigEquals,
} from './meter';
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
import type {
  AppState,
  BarlineType,
  ChordEvent,
  DynamicMark,
  NavMarker,
  NoteEvent,
  SongSection,
  TempoChange,
  TextMark,
  TimeSignature,
  Track,
} from './types';

interface BarSnapshot {
  origIndex: number; // -1 for newly inserted blank bars
  timeSig: TimeSignature;
  keyMode: string;
  tempoChange?: TempoChange;
  barline?: BarlineType;
  repeatStart: boolean;
  volta?: 1 | 2;
  navMarker?: NavMarker;
  sections: SongSection[];
  dynamics: DynamicMark[];
  textMarks: TextMark[];
  chords: ChordEvent[];
  notesByTrack: Record<string, Array<{ note: NoteEvent; relTick: number }>>;
}

function captureBarSnapshots(s: AppState): BarSnapshot[] {
  const total = getTotalBars(s);
  const tracks = getAllTracks(s);
  const out: BarSnapshot[] = [];
  let barStart = 0;

  for (let b = 0; b < total; b++) {
    const dur = getBarDurationTicks(b, s);
    const barEnd = barStart + dur;
    const notesByTrack: Record<string, Array<{ note: NoteEvent; relTick: number }>> = {};
    tracks.forEach((t) => {
      const tk = getTrackKey(t);
      notesByTrack[tk] = t.notes
        .filter((n) => n.startTick >= barStart && n.startTick < barEnd)
        .map((n) => ({ note: { ...n }, relTick: n.startTick - barStart }));
    });
    out.push({
      origIndex: b,
      timeSig: { ...getBarTimeSig(b, s) },
      keyMode: getBarKeyMode(b, s),
      tempoChange: s.tempoChanges?.[b] ? { ...s.tempoChanges[b] } : undefined,
      barline: s.barlines?.[b],
      repeatStart: s.repeatStarts.includes(b),
      volta: s.voltas?.[b],
      navMarker: s.navMarkers?.[b],
      sections: s.sections.filter((sec) => sec.bar === b).map((sec) => ({ ...sec })),
      dynamics: s.dynamics.filter((d) => d.bar === b).map((d) => ({ ...d })),
      textMarks: s.textMarks.filter((tm) => tm.bar === b).map((tm) => ({ ...tm })),
      chords: getChordsForBar(b, s).map((c) => ({ ...c })),
      notesByTrack,
    });
    barStart = barEnd;
  }
  return out;
}

function makeBlankBarSnapshot(template: BarSnapshot | undefined): BarSnapshot {
  const tplChord = template?.chords[0];
  return {
    origIndex: -1,
    timeSig: template ? { ...template.timeSig } : { numerator: 4, denominator: 4 },
    keyMode: template?.keyMode ?? 'C Major',
    repeatStart: false,
    sections: [],
    dynamics: [],
    textMarks: [],
    chords: [
      {
        id: uid(),
        bar: 0,
        beatOffsetTicks: 0,
        root: tplChord?.root ?? 'C',
        quality: tplChord?.quality ?? 'maj',
        voicing: tplChord?.voicing ?? 'close',
        inversion: tplChord?.inversion ?? 0,
        strum: tplChord?.strum ?? 18,
      },
    ],
    notesByTrack: {},
  };
}

function cloneBarSnapshot(src: BarSnapshot): BarSnapshot {
  const notesByTrack: Record<string, Array<{ note: NoteEvent; relTick: number }>> = {};
  Object.entries(src.notesByTrack).forEach(([k, list]) => {
    notesByTrack[k] = list.map((item) => ({ note: { ...item.note, id: uid() }, relTick: item.relTick }));
  });
  return {
    origIndex: -1,
    timeSig: { ...src.timeSig },
    keyMode: src.keyMode,
    tempoChange: src.tempoChange ? { ...src.tempoChange } : undefined,
    barline: src.barline,
    repeatStart: src.repeatStart,
    volta: src.volta,
    navMarker: src.navMarker,
    sections: src.sections.map((sec) => ({ ...sec, id: uid() })),
    dynamics: src.dynamics.map((d) => ({ ...d, id: uid() })),
    textMarks: src.textMarks.map((tm) => ({ ...tm, id: uid() })),
    chords: src.chords.map((c) => ({ ...c, id: uid() })),
    notesByTrack,
  };
}

function applyBarSnapshots(s: AppState, bars: BarSnapshot[], syncBlankBars = false): void {
  if (!bars.length) return;
  const oldHairpins = s.hairpins.map((h) => ({ ...h }));
  const origToNew = new Map<number, number>();
  bars.forEach((b, idx) => {
    if (b.origIndex >= 0 && !origToNew.has(b.origIndex)) origToNew.set(b.origIndex, idx);
  });

  s.totalBars = bars.length;
  s.timeSignature = { ...bars[0].timeSig };
  s.keyMode = bars[0].keyMode;
  s.timeSigChanges = {};
  s.keyChanges = {};
  s.tempoChanges = {};
  s.barlines = {};
  s.repeatStarts = [];
  s.voltas = {};
  s.navMarkers = {};
  s.sections = [];
  s.dynamics = [];
  s.textMarks = [];
  s.chords = [];

  const tracks = getAllTracks(s);
  const newNotesByTrack: Record<string, NoteEvent[]> = {};
  tracks.forEach((t) => { newNotesByTrack[getTrackKey(t)] = []; });

  let barStart = 0;
  const blankIndices: number[] = [];

  bars.forEach((b, idx) => {
    const dur = getBarDurationTicks(idx, {
      timeSignature: s.timeSignature,
      timeSigChanges: idx === 0 ? {} : { [idx]: b.timeSig },
    });
    if (idx > 0 && !timeSigEquals(b.timeSig, bars[idx - 1].timeSig)) {
      s.timeSigChanges[idx] = { ...b.timeSig };
    }
    if (idx > 0 && b.keyMode !== bars[idx - 1].keyMode) {
      s.keyChanges[idx] = b.keyMode;
    }
    if (b.tempoChange) s.tempoChanges[idx] = { ...b.tempoChange };
    if (b.barline) s.barlines[idx] = b.barline;
    if (b.repeatStart) s.repeatStarts.push(idx);
    if (b.volta) s.voltas[idx] = b.volta;
    if (b.navMarker) s.navMarkers[idx] = b.navMarker;

    b.sections.forEach((sec) => s.sections.push({ ...sec, bar: idx }));
    b.dynamics.forEach((d) => s.dynamics.push({ ...d, bar: idx }));
    b.textMarks.forEach((tm) => s.textMarks.push({ ...tm, bar: idx }));
    b.chords.forEach((c) => s.chords.push({ ...c, bar: idx }));

    if (b.origIndex === -1 && Object.keys(b.notesByTrack).length === 0) {
      blankIndices.push(idx);
    }

    tracks.forEach((t) => {
      const tk = getTrackKey(t);
      const list = b.notesByTrack[tk] ?? [];
      list.forEach(({ note, relTick }) => {
        const clampedRel = Math.max(0, Math.min(Math.max(0, dur - 60), relTick));
        newNotesByTrack[tk].push({ ...note, startTick: barStart + clampedRel });
      });
    });

    barStart += dur;
  });

  // Remap hairpins cleanly using origIndex -> newIndex
  s.hairpins = oldHairpins
    .map((h) => {
      const mappedStart = origToNew.get(h.startBar);
      const mappedEnd = origToNew.get(h.endBar);
      if (mappedStart !== undefined && mappedEnd !== undefined) {
        if (mappedEnd < mappedStart) return null;
        return { ...h, startBar: mappedStart, endBar: mappedEnd };
      }
      if (mappedStart !== undefined) {
        return { ...h, startBar: mappedStart, endBar: mappedStart };
      }
      if (mappedEnd !== undefined) {
        return { ...h, startBar: mappedEnd, endBar: mappedEnd };
      }
      return null;
    })
    .filter((h): h is NonNullable<typeof h> => h !== null);

  tracks.forEach((t) => {
    const tk = getTrackKey(t);
    t.notes = (newNotesByTrack[tk] ?? []).sort((a, b) => a.startTick - b.startTick);
  });

  s.sections.sort((a, b) => a.bar - b.bar);
  s.chords.sort((a, b) => a.bar - b.bar || (a.beatOffsetTicks ?? 0) - (b.beatOffsetTicks ?? 0));

  if (syncBlankBars) {
    blankIndices.forEach((idx) => syncBarFromChord(idx, s));
  }

  clampIndicesAfterResize(s);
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

export function insertBarsAt(barIdx: number, count = 1, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  const actual = Math.min(Math.max(1, count), MAX_BARS - current);
  if (actual <= 0) return 0;
  saveSnapshot(targetState);

  const bars = captureBarSnapshots(targetState);
  const idx = Math.max(0, Math.min(bars.length, barIdx));
  const template = bars[Math.max(0, idx - 1)] ?? bars[0];
  const blanks = Array.from({ length: actual }, () => makeBlankBarSnapshot(template));
  bars.splice(idx, 0, ...blanks);
  applyBarSnapshots(targetState, bars, true);

  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return actual;
}

export function insertBarAt(barIdx: number, targetState: AppState = state): boolean {
  return insertBarsAt(barIdx, 1, targetState) > 0;
}

export function deleteBarRange(startBar: number, endBar: number, targetState: AppState = state): number {
  const current = getTotalBars(targetState);
  if (current <= 1) return 0;
  const sB = Math.max(0, Math.min(current - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(current - 1, Math.max(startBar, endBar)));
  const maxRemovable = current - 1;
  const removeCount = Math.min(eB - sB + 1, maxRemovable);
  if (removeCount <= 0) return 0;

  saveSnapshot(targetState);
  const bars = captureBarSnapshots(targetState);
  bars.splice(sB, removeCount);
  applyBarSnapshots(targetState, bars, false);
  return removeCount;
}

export function deleteBarAt(barIdx: number, targetState: AppState = state): boolean {
  if (barIdx < 0 || barIdx >= getTotalBars(targetState)) return false;
  return deleteBarRange(barIdx, barIdx, targetState) > 0;
}

export function moveBarRange(
  fromStart: number,
  fromEnd: number,
  targetIndex: number,
  targetState: AppState = state
): { newStart: number; newEnd: number } | null {
  const current = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(current - 1, Math.min(fromStart, fromEnd)));
  const eB = Math.max(sB, Math.min(current - 1, Math.max(fromStart, fromEnd)));
  const count = eB - sB + 1;
  const gap = Math.max(0, Math.min(current, targetIndex));
  if (gap >= sB && gap <= eB + 1) return null;

  saveSnapshot(targetState);
  const bars = captureBarSnapshots(targetState);
  const moved = bars.splice(sB, count);
  const insertPos = gap > eB ? gap - count : gap;
  bars.splice(insertPos, 0, ...moved);
  applyBarSnapshots(targetState, bars, false);

  return { newStart: insertPos, newEnd: insertPos + count - 1 };
}

export function clearBarRange(startBar: number, endBar: number, targetState: AppState = state): void {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  saveSnapshot(targetState);
  const start = getBarStartTick(sB, targetState);
  const end = getBarStartTick(eB, targetState) + getBarDurationTicks(eB, targetState);
  getAllTracks(targetState).forEach((t) => {
    t.notes = t.notes.filter((n) => n.startTick < start || n.startTick >= end);
  });
}

export function clearBar(barIdx: number, targetState: AppState = state): void {
  clearBarRange(barIdx, barIdx, targetState);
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

export function duplicateBarRangeAt(
  startBar: number,
  endBar: number,
  insertAtBar: number,
  targetState: AppState = state
): { newStart: number; newEnd: number } | null {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  const copyCount = Math.min(eB - sB + 1, MAX_BARS - total);
  if (copyCount <= 0) return null;

  saveSnapshot(targetState);
  const bars = captureBarSnapshots(targetState);
  const clones = bars.slice(sB, sB + copyCount).map(cloneBarSnapshot);
  const dest = Math.max(0, Math.min(bars.length, insertAtBar));
  bars.splice(dest, 0, ...clones);
  applyBarSnapshots(targetState, bars, false);
  if (!targetState.loopEnabled) targetState.loopEndBar = targetState.totalBars - 1;
  return { newStart: dest, newEnd: dest + copyCount - 1 };
}

export function duplicateBarRange(startBar: number, endBar: number, targetState: AppState = state): number {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, startBar));
  const eB = Math.max(sB, Math.min(total - 1, endBar));
  const copyCount = Math.min(eB - sB + 1, MAX_BARS - total);
  if (copyCount <= 0) return 0;

  const res = duplicateBarRangeAt(sB, eB, total, targetState);
  return res ? res.newEnd - res.newStart + 1 : 0;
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
let barClipboard: BarSnapshot[] | null = null;
let noteClipboard: Array<{ trackKey: string; note: NoteEvent; relTick: number }> = [];

export function hasNoteClipboard(): boolean {
  return noteClipboard.length > 0;
}

export function hasBarClipboard(): boolean {
  return barClipboard !== null && barClipboard.length > 0;
}

export function copyBarRange(startBar: number, endBar: number, targetState: AppState = state): number {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  const snaps = captureBarSnapshots(targetState);
  barClipboard = snaps.slice(sB, eB + 1).map(cloneBarSnapshot);
  return barClipboard.length;
}

export function pasteBarRange(targetBar: number, targetState: AppState = state): boolean {
  if (!barClipboard || !barClipboard.length) return false;
  const total = getTotalBars(targetState);
  if (targetBar < 0 || targetBar >= total) return false;
  saveSnapshot(targetState);
  const snaps = captureBarSnapshots(targetState);
  const avail = Math.min(barClipboard.length, snaps.length - targetBar);
  for (let i = 0; i < avail; i++) {
    snaps[targetBar + i] = cloneBarSnapshot(barClipboard[i]);
  }
  applyBarSnapshots(targetState, snaps, false);
  return true;
}

export function copyBar(barIdx: number, targetState: AppState = state): boolean {
  return copyBarRange(barIdx, barIdx, targetState) > 0;
}

export function pasteBar(barIdx: number, targetState: AppState = state): boolean {
  return pasteBarRange(barIdx, targetState);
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
