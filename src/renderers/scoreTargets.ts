import { SCALES } from '../core/constants';
import { getBarKeyMode } from '../core/meter';
import { getAllTracks, getTrackKey, state } from '../core/state';
import { midiToName } from '../core/theory';
import type { ClefType, NoteEvent, Track } from '../core/types';
import {
  findNoteAtSvgPoint,
  getScoreSystems,
  renderedNotes,
  xForBarNoteTick,
  xForTickInBar,
  yToMidi,
  type BarGeometry,
  type ScoreSystem,
} from './scoreDraw';

export const DEFAULT_READOUT =
  'Click note: select · Click above/below note: stack chord · Shift+3/5/7: interval · Drag ↕/↔: pitch/move · Click gap: insert';

export interface StackTarget {
  startTick: number;
  x: number;
  anchorLabel: string;
  anchorPitches: number[];
}

export interface InsertGapTarget {
  anchorNote: NoteEvent;
  insertX: number;
  anchorLabel: string;
  willTrim: boolean;
}

export interface DropTargetInfo {
  barIdx: number;
  beforeNoteId: string | null;
  afterNoteId: string | null;
  caretX: number;
  label: string;
  willTrim: boolean;
}

export function getSvgFromEvent(target: EventTarget | null): { svg: SVGSVGElement; sysIdx: number; sys: ScoreSystem } | null {
  if (!(target instanceof Element)) return null;
  const svg = target.closest<SVGSVGElement>('.score-system-svg');
  if (!svg) return null;
  const sysIdx = Number(svg.dataset.sysIdx);
  const systems = getScoreSystems();
  const sys = systems[sysIdx];
  if (!sys) return null;
  return { svg, sysIdx, sys };
}

export function getSvgCoords(svg: SVGSVGElement, sys: ScoreSystem, e: MouseEvent): { sx: number; sy: number } {
  const rect = svg.getBoundingClientRect();
  return {
    sx: ((e.clientX - rect.left) / Math.max(1, rect.width)) * sys.viewW,
    sy: ((e.clientY - rect.top) / Math.max(1, rect.height)) * sys.viewH,
  };
}

export function findNoteById(id: string): { track: Track; trackKey: string; note: NoteEvent } | null {
  for (const track of getAllTracks(state)) {
    const note = track.notes.find((n) => n.id === id);
    if (note) return { track, trackKey: getTrackKey(track), note };
  }
  return null;
}

export function findHitNoteId(target: EventTarget | null, sysIdx: number, sx: number, sy: number, generous: boolean): string | null {
  if (target instanceof Element) {
    const direct = target.closest('[data-note-id]')?.getAttribute('data-note-id');
    if (direct) return direct;
  }
  return findNoteAtSvgPoint(renderedNotes, sysIdx, sx, sy, generous);
}

export function resolveEntryMidi(
  sy: number,
  staffTop: number,
  clef: ClefType,
  barKey: string,
  altKey: boolean
): number {
  let m = yToMidi(
    sy,
    staffTop,
    clef,
    barKey,
    clef === 'bass' ? 28 : 45,
    clef === 'bass' ? 60 : 88,
    altKey || state.entryAccidental !== 'auto'
  );
  if (state.entryAccidental === '#') m = Math.min(108, m + 1);
  else if (state.entryAccidental === '##') m = Math.min(108, m + 2);
  else if (state.entryAccidental === 'b') m = Math.max(21, m - 1);
  else if (state.entryAccidental === 'bb') m = Math.max(21, m - 2);
  return m;
}

export function formatAnchorLabel(note: NoteEvent, barKey: string): string {
  if (note.isRest) return 'Rest';
  const scale = SCALES[barKey] ?? SCALES['C Major'];
  return midiToName(note.pitchMidi, note.preferredSpelling ? note.preferredSpelling === 'flat' : scale.preferFlats);
}

/**
 * Detects when the cursor sits vertically above/below an existing non-rest note column
 * inside a bar/voice so clicking stacks a new chord tone at the exact same startTick.
 */
export function detectStackTargetInBar(
  track: Track,
  barIdx: number,
  voice: 1 | 2,
  sx: number,
  bg: BarGeometry
): StackTarget | null {
  if (track.role === 'rhythm') return null;
  const barStart = bg.startTick;
  const barEnd = bg.startTick + bg.durTicks;
  const bvNotes = track.notes.filter(
    (n) => !n.isRest && (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
  );
  if (!bvNotes.length) return null;

  const byTick = new Map<number, NoteEvent[]>();
  for (const n of bvNotes) {
    const list = byTick.get(n.startTick);
    if (list) list.push(n);
    else byTick.set(n.startTick, [n]);
  }

  const barAllNotes = track.notes.filter((n) => n.startTick >= barStart && n.startTick < barEnd);
  let best: { startTick: number; x: number; dx: number; notes: NoteEvent[] } | null = null;
  for (const [startTick, notes] of byTick.entries()) {
    const x = xForBarNoteTick(startTick, bg, barAllNotes);
    const dx = Math.abs(sx - x);
    if (dx <= 9.5 && (!best || dx < best.dx)) {
      best = { startTick, x, dx, notes };
    }
  }
  if (!best) return null;
  const barKey = getBarKeyMode(barIdx, state);
  const sorted = [...best.notes].sort((a, b) => a.pitchMidi - b.pitchMidi);
  return {
    startTick: best.startTick,
    x: best.x,
    anchorLabel: sorted.map((n) => formatAnchorLabel(n, barKey)).join('+'),
    anchorPitches: sorted.map((n) => n.pitchMidi),
  };
}

/**
 * Detects when the cursor sits before the first event or between two existing events
 * in a bar/voice so clicking directly inserts a note/rest there (shifting later notes right).
 */
export function detectInsertGapInBar(
  track: Track,
  barIdx: number,
  voice: 1 | 2,
  sx: number,
  bg: BarGeometry,
  effDur: number
): InsertGapTarget | null {
  if (track.role === 'rhythm') return null;
  const barStart = bg.startTick;
  const barEnd = bg.startTick + bg.durTicks;
  const bvNotes = track.notes.filter(
    (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd
  );
  if (!bvNotes.length) return null;

  const byTick = new Map<number, NoteEvent[]>();
  for (const n of bvNotes) {
    const list = byTick.get(n.startTick);
    if (list) list.push(n);
    else byTick.set(n.startTick, [n]);
  }
  const barAllNotes = track.notes.filter((n) => n.startTick >= barStart && n.startTick < barEnd);
  const groups = [...byTick.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startTick, notes]) => ({
      startTick,
      durationTicks: Math.max(1, ...notes.map((n) => n.durationTicks)),
      allRests: notes.every((n) => n.isRest),
      anchor: notes[0],
      x: xForBarNoteTick(startTick, bg, barAllNotes),
    }));

  const totalDur = groups.reduce((s, g) => s + g.durationTicks, 0);
  let trailingRestDur = 0;
  for (let i = groups.length - 1; i >= 0 && groups[i].allRests; i--) {
    trailingRestDur += groups[i].durationTicks;
  }
  const willTrim = totalDur + Math.min(effDur, bg.durTicks) - trailingRestDur > bg.durTicks;
  const barKey = getBarKeyMode(barIdx, state);

  const first = groups[0];
  if (sx >= bg.x + 2 && sx < first.x - 5) {
    const insertX = Math.max(bg.x + 6, first.x - Math.min(13, Math.max(6, (first.x - bg.x) * 0.45)));
    return { anchorNote: first.anchor, insertX, anchorLabel: formatAnchorLabel(first.anchor, barKey), willTrim };
  }

  for (let i = 0; i < groups.length - 1; i++) {
    const prev = groups[i];
    const next = groups[i + 1];
    const gapPx = next.x - prev.x;
    const dead = Math.min(7, Math.max(3, gapPx * 0.2));
    if (sx > prev.x + dead && sx < next.x - dead) {
      return {
        anchorNote: next.anchor,
        insertX: (prev.x + next.x) / 2,
        anchorLabel: formatAnchorLabel(next.anchor, barKey),
        willTrim,
      };
    }
  }

  return null;
}

/**
 * Computes the exact drop slot for horizontally dragging pitched note(s)/rest(s)
 * inside a target bar (same bar reorder or cross-bar move).
 */
export function computeDropTarget(
  track: Track,
  barIdx: number,
  voice: 1 | 2,
  sx: number,
  bg: BarGeometry,
  movingIds: Set<string>,
  movingDur: number,
  sameBar: boolean
): DropTargetInfo {
  const barKey = getBarKeyMode(barIdx, state);
  const barStart = bg.startTick;
  const barEnd = bg.startTick + bg.durTicks;
  const remainingNotes = track.notes.filter(
    (n) => (n.voice ?? 1) === voice && n.startTick >= barStart && n.startTick < barEnd && !movingIds.has(n.id)
  );
  const byTick = new Map<number, NoteEvent[]>();
  for (const n of remainingNotes) {
    const list = byTick.get(n.startTick);
    if (list) list.push(n);
    else byTick.set(n.startTick, [n]);
  }
  const remAllNotes = track.notes.filter(
    (n) => n.startTick >= barStart && n.startTick < barEnd && !movingIds.has(n.id)
  );
  const groups = [...byTick.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startTick, notes]) => ({
      startTick,
      durationTicks: Math.max(1, ...notes.map((n) => n.durationTicks)),
      allRests: notes.every((n) => n.isRest),
      anchor: notes[0],
      x: xForBarNoteTick(startTick, bg, remAllNotes),
    }));

  let willTrim = false;
  if (!sameBar) {
    const remDur = groups.reduce((s, g) => s + g.durationTicks, 0);
    let trailingRestDur = 0;
    for (let i = groups.length - 1; i >= 0 && groups[i].allRests; i--) {
      trailingRestDur += groups[i].durationTicks;
    }
    willTrim = remDur + Math.min(movingDur, bg.durTicks) - trailingRestDur > bg.durTicks;
  }

  if (!groups.length) {
    return {
      barIdx,
      beforeNoteId: null,
      afterNoteId: null,
      caretX: xForTickInBar(barStart, bg),
      label: `Bar ${barIdx + 1}, Beat 1`,
      willTrim,
    };
  }

  const first = groups[0];
  if (sx < first.x) {
    return {
      barIdx,
      beforeNoteId: first.anchor.id,
      afterNoteId: null,
      caretX: Math.max(bg.x + 6, first.x - Math.min(13, Math.max(6, (first.x - bg.x) * 0.45))),
      label: `before ${formatAnchorLabel(first.anchor, barKey)} (Bar ${barIdx + 1})`,
      willTrim,
    };
  }

  for (let i = 1; i < groups.length; i++) {
    const prev = groups[i - 1];
    const next = groups[i];
    if (sx < next.x) {
      return {
        barIdx,
        beforeNoteId: next.anchor.id,
        afterNoteId: null,
        caretX: (prev.x + next.x) / 2,
        label: `before ${formatAnchorLabel(next.anchor, barKey)} (Bar ${barIdx + 1})`,
        willTrim,
      };
    }
  }

  const last = groups[groups.length - 1];
  return {
    barIdx,
    beforeNoteId: null,
    afterNoteId: last.anchor.id,
    caretX: Math.min(bg.x + bg.w - 7, last.x + 14),
    label: `end of Bar ${barIdx + 1}`,
    willTrim,
  };
}

export function updateInsertCaret(
  svg: SVGSVGElement,
  show: boolean,
  x = 0,
  staffTop = 0,
  headY = 0,
  isRest = false,
  mode: 'insert' | 'move' | 'stack' = 'insert'
): void {
  const caret = svg.querySelector('.svg-insert-caret');
  if (!caret) return;
  if (!show) {
    caret.setAttribute('opacity', '0');
    return;
  }
  const color = mode === 'move' ? '#E5A23A' : mode === 'stack' ? '#A78BFA' : isRest ? '#5A9BD4' : '#4FA88B';
  const txtColor = mode === 'move' ? '#FFE2A8' : mode === 'stack' ? '#DDD6FE' : isRest ? '#9ED1FF' : '#9FE4CB';
  const topY = staffTop - 10;
  const botY = staffTop + 46;
  const line = caret.querySelector('.svg-insert-line');
  const triTop = caret.querySelector('.svg-insert-top');
  const triBot = caret.querySelector('.svg-insert-bot');
  const head = caret.querySelector('.svg-insert-head');
  const pillBg = caret.querySelector('.svg-insert-pill-bg');
  const pillTxt = caret.querySelector('.svg-insert-pill-txt');

  line?.setAttribute('x1', String(x));
  line?.setAttribute('x2', String(x));
  line?.setAttribute('y1', String(topY));
  line?.setAttribute('y2', String(botY));
  line?.setAttribute('stroke', color);
  triTop?.setAttribute('points', `${x},${topY} ${x - 3.6},${topY - 5.2} ${x + 3.6},${topY - 5.2}`);
  triTop?.setAttribute('fill', color);
  triBot?.setAttribute('points', `${x},${botY} ${x - 3.6},${botY + 5.2} ${x + 3.6},${botY + 5.2}`);
  triBot?.setAttribute('fill', color);
  head?.setAttribute('cx', String(x));
  head?.setAttribute('cy', String(headY));
  head?.setAttribute('fill', color);
  pillBg?.setAttribute('x', String(x - 10));
  pillBg?.setAttribute('y', String(topY - 19));
  pillBg?.setAttribute('stroke', color);
  pillTxt?.setAttribute('x', String(x));
  pillTxt?.setAttribute('y', String(topY - 10.5));
  pillTxt?.setAttribute('fill', txtColor);
  if (pillTxt) pillTxt.textContent = mode === 'move' ? '⇄' : mode === 'stack' ? '+C' : isRest ? '+R' : '+N';
  caret.setAttribute('opacity', '1');
}

export function hideAllGhosts(): void {
  document.querySelectorAll('.svg-hover-ghost').forEach((g) => g.setAttribute('opacity', '0'));
  document.querySelectorAll('.svg-insert-caret').forEach((c) => c.setAttribute('opacity', '0'));
  document.querySelectorAll('.svg-hover-lane').forEach((l) => l.setAttribute('opacity', '0'));
}
