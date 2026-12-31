import { MAX_BARS, STEP_TICKS } from './constants';
import {
  getBarAtTick,
  getBarDurationTicks,
  getBarKeyMode,
  getBarStartTick,
  getBarTimeSig,
  getSongTotalTicks,
  timeSigEquals,
} from './meter';
import { getNextSequentialSlotInBar } from './scoreOps';
import {
  clampIndicesAfterResize,
  getAllPitchedTracks,
  getAllTracks,
  getChordsForBar,
  getPitchedTrackById,
  getPrimaryChordForBar,
  getTotalBars,
  getTrackDisplayName,
  getTrackKey,
  hasActiveChordTrack,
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
  return {
    origIndex: -1,
    timeSig: template ? { ...template.timeSig } : { numerator: 4, denominator: 4 },
    keyMode: template?.keyMode ?? 'C Major',
    repeatStart: false,
    sections: [],
    dynamics: [],
    textMarks: [],
    chords: [],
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

  const syncChords = hasActiveChordTrack(targetState);
  for (let i = 0; i < actual; i++) {
    const newBarIdx = targetState.totalBars;
    targetState.totalBars = newBarIdx + 1;
    if (syncChords) {
      const tpl = getPrimaryChordForBar(Math.max(0, newBarIdx - 1), targetState);
      if (tpl) {
        targetState.chords.push({
          id: uid(),
          bar: newBarIdx,
          beatOffsetTicks: 0,
          root: tpl.root,
          quality: tpl.quality,
          voicing: tpl.voicing,
          inversion: tpl.inversion,
          strum: tpl.strum,
        });
        syncBarFromChord(newBarIdx, targetState);
      }
    }
  }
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

export function clearTrackBarRange(
  trackKey: string,
  startBar: number,
  endBar: number,
  targetState: AppState = state
): number {
  const track = getAllTracks(targetState).find((t) => getTrackKey(t) === trackKey);
  if (!track) return 0;
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  const start = getBarStartTick(sB, targetState);
  const end = getBarStartTick(eB, targetState) + getBarDurationTicks(eB, targetState);
  const before = track.notes.length;
  if (!track.notes.some((n) => n.startTick >= start && n.startTick < end)) return 0;
  saveSnapshot(targetState);
  track.notes = track.notes.filter((n) => n.startTick < start || n.startTick >= end);
  return before - track.notes.length;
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
      if (!src) continue;
      targetState.chords.push({
        id: uid(),
        bar: sec.bar + i,
        beatOffsetTicks: 0,
        root: src.root,
        quality: src.quality,
        voicing: sec.name === 'Chorus' ? 'spread' : sec.name === 'Intro' ? 'open' : src.voicing,
        inversion: src.inversion,
        strum: src.strum,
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

  targetState.activeBar = 0;
  targetState.selectedChordBar = 0;
}

// Bar, Track-Measure & Note Clipboard
interface TrackBarClipboard {
  sourceTrackKey: string;
  sourceTrackName: string;
  isRhythm: boolean;
  bars: Array<Array<{ note: NoteEvent; relTick: number }>>;
}

let barClipboard: BarSnapshot[] | null = null;
let trackBarClipboard: TrackBarClipboard | null = null;
let noteClipboard: Array<{ trackKey: string; note: NoteEvent; relTick: number }> = [];
let lastClipboardKind: 'notes' | 'bars' | 'track-bars' | null = null;

function cloneNoteData(n: NoteEvent): NoteEvent {
  return {
    ...n,
    ...(n.tuplet ? { tuplet: { ...n.tuplet } } : {}),
    ...(n.articulations ? { articulations: [...n.articulations] } : {}),
  };
}

export function getLastClipboardKind(): 'notes' | 'bars' | 'track-bars' | null {
  return lastClipboardKind;
}

export function hasNoteClipboard(): boolean {
  return noteClipboard.length > 0;
}

export function hasBarClipboard(): boolean {
  return barClipboard !== null && barClipboard.length > 0;
}

export function hasTrackBarClipboard(): boolean {
  return trackBarClipboard !== null && trackBarClipboard.bars.length > 0;
}

export function getTrackBarClipboardInfo(): {
  sourceTrackKey: string;
  sourceTrackName: string;
  isRhythm: boolean;
  barCount: number;
  noteCount: number;
} | null {
  if (!trackBarClipboard) return null;
  return {
    sourceTrackKey: trackBarClipboard.sourceTrackKey,
    sourceTrackName: trackBarClipboard.sourceTrackName,
    isRhythm: trackBarClipboard.isRhythm,
    barCount: trackBarClipboard.bars.length,
    noteCount: trackBarClipboard.bars.reduce((s, b) => s + b.length, 0),
  };
}

export function getNoteClipboardCount(): number {
  return noteClipboard.length;
}

export function getNoteClipboardSourceTrackKey(): string | null {
  return noteClipboard[0]?.trackKey ?? null;
}

export function copyTrackBarRange(
  trackKey: string,
  startBar: number,
  endBar: number,
  targetState: AppState = state
): number {
  const track = getAllTracks(targetState).find((t) => getTrackKey(t) === trackKey);
  if (!track) return 0;
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  const bars: Array<Array<{ note: NoteEvent; relTick: number }>> = [];
  let count = 0;

  for (let b = sB; b <= eB; b++) {
    const bs = getBarStartTick(b, targetState);
    const be = bs + getBarDurationTicks(b, targetState);
    const barNotes = track.notes
      .filter((n) => n.startTick >= bs && n.startTick < be)
      .sort((a, b2) => a.startTick - b2.startTick || a.pitchMidi - b2.pitchMidi)
      .map((n) => ({ note: cloneNoteData(n), relTick: n.startTick - bs }));
    count += barNotes.length;
    bars.push(barNotes);
  }

  trackBarClipboard = {
    sourceTrackKey: trackKey,
    sourceTrackName: getTrackDisplayName(track, targetState),
    isRhythm: track.role === 'rhythm',
    bars,
  };
  lastClipboardKind = 'track-bars';
  return count;
}

export function pasteTrackBarRange(
  targetTrackKey: string,
  targetStartBar: number,
  targetState: AppState = state
): { pastedNotes: number; barsCovered: number; blockedReason: string | null } {
  if (!trackBarClipboard || !trackBarClipboard.bars.length) {
    return { pastedNotes: 0, barsCovered: 0, blockedReason: 'empty' };
  }
  const track = getAllTracks(targetState).find((t) => getTrackKey(t) === targetTrackKey);
  if (!track) return { pastedNotes: 0, barsCovered: 0, blockedReason: 'missing-track' };
  const targetIsRhythm = track.role === 'rhythm';
  if (trackBarClipboard.isRhythm !== targetIsRhythm) {
    return {
      pastedNotes: 0,
      barsCovered: 0,
      blockedReason: targetIsRhythm
        ? 'Cannot paste pitched notes onto a drum track.'
        : 'Cannot paste drum hits onto a pitched instrument.',
    };
  }
  const total = getTotalBars(targetState);
  if (targetStartBar < 0 || targetStartBar >= total) {
    return { pastedNotes: 0, barsCovered: 0, blockedReason: 'out-of-range' };
  }

  saveSnapshot(targetState);
  const avail = Math.min(trackBarClipboard.bars.length, total - targetStartBar);
  const rangeStart = getBarStartTick(targetStartBar, targetState);
  const lastBar = targetStartBar + avail - 1;
  const rangeEnd = getBarStartTick(lastBar, targetState) + getBarDurationTicks(lastBar, targetState);

  track.notes = track.notes.filter((n) => n.startTick < rangeStart || n.startTick >= rangeEnd);

  let pastedNotes = 0;
  for (let i = 0; i < avail; i++) {
    const dstBar = targetStartBar + i;
    const bs = getBarStartTick(dstBar, targetState);
    const barDur = getBarDurationTicks(dstBar, targetState);
    for (const item of trackBarClipboard.bars[i]) {
      const rel = Math.max(0, Math.min(Math.max(0, barDur - 30), item.relTick));
      const dur = Math.max(20, Math.min(item.note.durationTicks, barDur - rel));
      track.notes.push({
        ...cloneNoteData(item.note),
        id: uid(),
        startTick: bs + rel,
        durationTicks: dur,
      });
      pastedNotes++;
    }
  }
  track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  return { pastedNotes, barsCovered: avail, blockedReason: null };
}

export function copyBarRange(startBar: number, endBar: number, targetState: AppState = state): number {
  const total = getTotalBars(targetState);
  const sB = Math.max(0, Math.min(total - 1, Math.min(startBar, endBar)));
  const eB = Math.max(sB, Math.min(total - 1, Math.max(startBar, endBar)));
  const snaps = captureBarSnapshots(targetState);
  barClipboard = snaps.slice(sB, eB + 1).map(cloneBarSnapshot);
  if (barClipboard.length > 0) lastClipboardKind = 'bars';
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

function placeNoteItemsSequentially(
  track: Track,
  items: Array<{ note: NoteEvent; relTick: number }>,
  startBar: number,
  targetState: AppState
): string[] {
  const totalBars = getTotalBars(targetState);
  const byRelTick = new Map<number, NoteEvent[]>();
  items.forEach((it) => {
    const list = byRelTick.get(it.relTick);
    if (list) list.push(it.note);
    else byRelTick.set(it.relTick, [it.note]);
  });
  const orderedGroups = [...byRelTick.entries()].sort((a, b) => a[0] - b[0]);
  const createdIds: string[] = [];
  let curBar = Math.max(0, Math.min(totalBars - 1, startBar));

  for (const [, group] of orderedGroups) {
    const groupDur = Math.max(20, ...group.map((n) => n.durationTicks));
    const voice = (group[0].voice ?? 1) as 1 | 2;
    let placedSlot: ReturnType<typeof getNextSequentialSlotInBar> = null;
    while (curBar < totalBars) {
      const slot = getNextSequentialSlotInBar(track, curBar, voice, targetState);
      if (slot && (slot.maxDurationTicks >= groupDur || curBar === totalBars - 1)) {
        placedSlot = slot;
        break;
      }
      curBar++;
    }
    if (!placedSlot) break;
    group.forEach((n) => {
      const id = uid();
      track.notes.push({
        ...cloneNoteData(n),
        id,
        startTick: placedSlot!.startTick,
        durationTicks: Math.max(20, Math.min(n.durationTicks, placedSlot!.maxDurationTicks)),
        voice,
      });
      createdIds.push(id);
    });
  }
  track.notes.sort((a, b) => a.startTick - b.startTick || a.pitchMidi - b.pitchMidi);
  return createdIds;
}

export function copyNotes(ids: Set<string>, targetState: AppState = state): number {
  const hits: Array<{ trackKey: string; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    const key = getTrackKey(t);
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ trackKey: key, note: cloneNoteData(n) });
    });
  });
  if (!hits.length) return 0;
  const minTick = Math.min(...hits.map((h) => h.note.startTick));
  noteClipboard = hits.map((h) => ({ ...h, relTick: h.note.startTick - minTick }));
  lastClipboardKind = 'notes';
  return noteClipboard.length;
}

export function cutNotes(ids: Set<string>, targetState: AppState = state): number {
  const count = copyNotes(ids, targetState);
  if (count > 0) deleteNotesByIds(ids, targetState);
  return count;
}

export function pasteNotes(
  targetTick: number,
  fallbackTrackKey?: string,
  targetState: AppState = state,
  opts?: { scoreMode?: boolean }
): string[] {
  if (!noteClipboard.length) return [];
  const totalTicks = getSongTotalTicks(targetState);
  const createdIds: string[] = [];
  let saved = false;
  const ensureSaved = () => {
    if (!saved) { saveSnapshot(targetState); saved = true; }
  };

  const resolveTargetTrack = (tKey: string, srcTrackKey: string): Track | null => {
    const srcIsRhythm = srcTrackKey === 'rhythm';
    const track =
      tKey === 'rhythm'
        ? targetState.tracks.rhythm
        : getAllPitchedTracks(targetState).find((tr) => getTrackKey(tr) === tKey) ?? getPitchedTrackById(tKey, targetState);
    if (!track) return null;
    if ((track.role === 'rhythm') !== srcIsRhythm) return null;
    return track;
  };

  if (opts?.scoreMode) {
    const byTrack = new Map<string, Array<{ srcKey: string; note: NoteEvent; relTick: number }>>();
    noteClipboard.forEach((item) => {
      const tKey = fallbackTrackKey ?? item.trackKey;
      const list = byTrack.get(tKey);
      if (list) list.push({ srcKey: item.trackKey, note: item.note, relTick: item.relTick });
      else byTrack.set(tKey, [{ srcKey: item.trackKey, note: item.note, relTick: item.relTick }]);
    });
    const targetBar = getBarAtTick(targetTick, targetState);
    byTrack.forEach((items, tKey) => {
      const compatible = items.filter((it) => resolveTargetTrack(tKey, it.srcKey) !== null);
      if (!compatible.length) return;
      const track = resolveTargetTrack(tKey, compatible[0].srcKey);
      if (!track) return;
      ensureSaved();
      if (track.role === 'rhythm') {
        compatible.forEach((item) => {
          const startTick = Math.max(0, Math.min(totalTicks - 60, targetTick + item.relTick));
          const exists = track.notes.some((n) => n.startTick === startTick && n.pitchMidi === item.note.pitchMidi);
          if (exists) return;
          const newId = uid();
          track.notes.push({ ...cloneNoteData(item.note), id: newId, startTick });
          createdIds.push(newId);
        });
      } else {
        createdIds.push(...placeNoteItemsSequentially(track, compatible.map(({ note, relTick }) => ({ note, relTick })), targetBar, targetState));
      }
    });
    return createdIds;
  }

  noteClipboard.forEach((item) => {
    const tKey = fallbackTrackKey ?? item.trackKey;
    const track = resolveTargetTrack(tKey, item.trackKey);
    if (!track) return;
    ensureSaved();
    const startTick = Math.max(0, Math.min(totalTicks - 60, targetTick + item.relTick));
    const newId = uid();
    track.notes.push({ ...cloneNoteData(item.note), id: newId, startTick });
    createdIds.push(newId);
  });
  return createdIds;
}

export function duplicateNotes(
  ids: Set<string>,
  targetState: AppState = state,
  opts?: { scoreMode?: boolean }
): string[] {
  if (!ids.size) return [];
  const hits: Array<{ track: Track; note: NoteEvent }> = [];
  getAllTracks(targetState).forEach((t) => {
    t.notes.forEach((n) => {
      if (ids.has(n.id)) hits.push({ track: t, note: n });
    });
  });
  if (!hits.length) return [];
  saveSnapshot(targetState);

  if (opts?.scoreMode) {
    const newIds: string[] = [];
    const byTrack = new Map<Track, NoteEvent[]>();
    hits.forEach(({ track, note }) => {
      const list = byTrack.get(track);
      if (list) list.push(note);
      else byTrack.set(track, [note]);
    });
    const totalTicks = getSongTotalTicks(targetState);
    byTrack.forEach((notes, track) => {
      const minStart = Math.min(...notes.map((n) => n.startTick));
      if (track.role === 'rhythm') {
        const maxEnd = Math.max(...notes.map((n) => n.startTick + n.durationTicks));
        const offset = Math.max(STEP_TICKS, maxEnd - minStart);
        notes.forEach((note) => {
          const startTick = Math.min(totalTicks - 60, note.startTick + offset);
          const id = uid();
          track.notes.push({ ...cloneNoteData(note), id, startTick });
          newIds.push(id);
        });
      } else {
        const maxBar = getBarAtTick(Math.max(...notes.map((n) => n.startTick)), targetState);
        const items = notes.map((n) => ({ note: cloneNoteData(n), relTick: n.startTick - minStart }));
        newIds.push(...placeNoteItemsSequentially(track, items, maxBar, targetState));
      }
    });
    return newIds;
  }

  const minStart = Math.min(...hits.map((h) => h.note.startTick));
  const maxEnd = Math.max(...hits.map((h) => h.note.startTick + h.note.durationTicks));
  const offset = Math.max(STEP_TICKS, maxEnd - minStart);
  const totalTicks = getSongTotalTicks(targetState);
  const newIds: string[] = [];
  hits.forEach(({ track, note }) => {
    const startTick = Math.min(totalTicks - 60, note.startTick + offset);
    const id = uid();
    track.notes.push({ ...cloneNoteData(note), id, startTick });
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
