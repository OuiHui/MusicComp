import {
  classifyDurationTicks,
  getBarDurationTicks,
  getBarLayoutWidthPx,
} from '../core/meter';
import { getAllTracks, getTotalBars, state } from '../core/state';
import { diatonicStepToMidiInKey, getClefRefStep, spellMidiForKey } from '../core/theory';
import type { ClefType, NoteEvent } from '../core/types';

export const SCORE_LEFT = 88;
export const ROW_STRIDE = 104;
export const HEADER_COL_W = 184;
export const DEFAULT_SCORE_ZOOM = 204;
export const MIN_SCORE_ZOOM = 108;
export const MAX_SCORE_ZOOM = 348;
export const SCORE_ZOOM_STEP = 24;
export const STAFF_PAD_TOP = 38;
export const LINE_GAP = 9;
export const STEP_PX = LINE_GAP / 2;

export function getScoreZoomScale(): number {
  const z = Math.max(MIN_SCORE_ZOOM, Math.min(MAX_SCORE_ZOOM, state.scoreZoom || DEFAULT_SCORE_ZOOM));
  return z / DEFAULT_SCORE_ZOOM;
}

const NOTE_LABELS_KEY = 'cadencelab_note_labels_v1';
let showNoteNames = true;
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(NOTE_LABELS_KEY) === 'false') showNoteNames = false;
} catch { /* Ignore */ }

export function getShowNoteNames(): boolean { return showNoteNames; }
export function setShowNoteNames(v: boolean): void {
  showNoteNames = v;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(NOTE_LABELS_KEY, String(v));
  } catch { /* Ignore */ }
}

const CHORD_SYMBOLS_KEY = 'cadencelab_chord_symbols_v1';
let showChordSymbols = true;
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(CHORD_SYMBOLS_KEY) === 'false') showChordSymbols = false;
} catch { /* Ignore */ }

export function getShowChordSymbols(): boolean { return showChordSymbols; }
export function setShowChordSymbols(v: boolean): void {
  showChordSymbols = v;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CHORD_SYMBOLS_KEY, String(v));
  } catch { /* Ignore */ }
}

export interface BarGeometry {
  bar: number;
  x: number;
  w: number;
  startTick: number;
  durTicks: number;
  sysIdx: number;
}

export interface ScoreSystem {
  sysIdx: number;
  startBar: number;
  endBar: number;
  bars: BarGeometry[];
  scoreW: number;
  viewW: number;
  viewH: number;
  startTick: number;
  endTick: number;
}

export interface RenderedNotePos {
  id: string;
  trackKey: string;
  x: number;
  y: number;
  sysIdx: number;
  isRest?: boolean;
  yMin?: number;
  yMax?: number;
}

export let renderedNotes: RenderedNotePos[] = [];

export function resetRenderedNotes(): void {
  renderedNotes = [];
}

/**
 * Finds the best matching note or rest near an SVG coordinate (handles noteheads,
 * stems, and full vertical height of rest glyphs so clicking directly always selects).
 */
export function findNoteAtSvgPoint(
  notes: RenderedNotePos[],
  sysIdx: number,
  sx: number,
  sy: number,
  generous = false
): string | null {
  let bestId: string | null = null;
  let bestScore = Infinity;
  const headHalfW = generous ? 13 : 7.5;
  const headHalfH = generous ? 12 : 4.2;
  const stemHalfW = 7;
  const restHalfW = generous ? 13 : 11;

  for (const rn of notes) {
    if (rn.sysIdx !== sysIdx) continue;
    const dx = Math.abs(sx - rn.x);
    const dy = Math.abs(sy - rn.y);

    if (rn.isRest) {
      const yMin = rn.yMin ?? rn.y - 16;
      const yMax = rn.yMax ?? rn.y + 16;
      if (dx <= restHalfW && sy >= yMin - 3 && sy <= yMax + 3) {
        const score = Math.hypot(dx, dy * 0.4);
        if (score < bestScore) { bestScore = score; bestId = rn.id; }
      }
      continue;
    }

    if (generous ? Math.hypot(dx, dy) <= headHalfW : (dx <= headHalfW && dy <= headHalfH)) {
      const dist = Math.hypot(dx, dy);
      if (dist < bestScore) { bestScore = dist; bestId = rn.id; }
      continue;
    }

    if (generous && rn.yMin !== undefined && rn.yMax !== undefined && dx <= stemHalfW && sy >= rn.yMin - 2 && sy <= rn.yMax + 2) {
      const score = dx + 6;
      if (score < bestScore) { bestScore = score; bestId = rn.id; }
    }
  }
  return bestId;
}

// Lightweight state-diff tracker so we only animate genuine add/remove changes
let lastKnownContainerW = 1080;
let prevTrackKeysForAnim: string[] | null = null;
let prevBarCountForAnim: number | null = null;
let prevSysCountForAnim: number | null = null;
const newlyAddedTrackKeys = new Set<string>();
let newlyAddedBarStart = -1;
let newlyAddedSysStart = -1;
let animClearTimer: number | null = null;

export function markTrackAddedForAnim(key: string): void {
  newlyAddedTrackKeys.add(key);
}

export function getNewlyAddedTrackKeys(): Set<string> {
  return newlyAddedTrackKeys;
}

export function getNewlyAddedBarStart(): number {
  return newlyAddedBarStart;
}

export function getNewlyAddedSysStart(): number {
  return newlyAddedSysStart;
}

export function computeAnimationDiff(trackKeys: string[]): void {
  const systems = getScoreSystems();
  const totalBars = getTotalBars(state);

  if (prevTrackKeysForAnim !== null) {
    trackKeys.forEach((k) => {
      if (!prevTrackKeysForAnim!.includes(k)) newlyAddedTrackKeys.add(k);
    });
  }
  newlyAddedBarStart = prevBarCountForAnim !== null && totalBars > prevBarCountForAnim ? prevBarCountForAnim : -1;
  newlyAddedSysStart = prevSysCountForAnim !== null && systems.length > prevSysCountForAnim ? prevSysCountForAnim : -1;

  prevTrackKeysForAnim = trackKeys;
  prevBarCountForAnim = totalBars;
  prevSysCountForAnim = systems.length;

  if (typeof window !== 'undefined' && (newlyAddedTrackKeys.size > 0 || newlyAddedBarStart >= 0 || newlyAddedSysStart >= 0)) {
    if (animClearTimer) window.clearTimeout(animClearTimer);
    animClearTimer = window.setTimeout(() => {
      newlyAddedTrackKeys.clear();
      newlyAddedBarStart = -1;
      newlyAddedSysStart = -1;
      animClearTimer = null;
    }, 360);
  }
}

export function getAvailableBarsWidth(): number {
  if (typeof document !== 'undefined') {
    const scroller = document.getElementById('score-scroll');
    if (scroller && scroller.clientWidth > 120) {
      lastKnownContainerW = scroller.clientWidth;
    }
  }
  const s = getScoreZoomScale();
  const screenUsableW = lastKnownContainerW - 22 - HEADER_COL_W - SCORE_LEFT * s - 14 * s;
  return Math.max(DEFAULT_SCORE_ZOOM, screenUsableW / s);
}

export function getScoreBarGeometries(): BarGeometry[] {
  return getScoreSystems().flatMap((sys) => sys.bars);
}

export function getScoreSystems(): ScoreSystem[] {
  const totalBars = getTotalBars(state);
  const baseBarW = DEFAULT_SCORE_ZOOM;
  const usableW = getAvailableBarsWidth();
  const tracks = getAllTracks(state);
  const viewH = Math.max(148, STAFF_PAD_TOP + Math.max(1, tracks.length) * ROW_STRIDE + 8);

  const rawBars: Array<{ bar: number; w: number; startTick: number; durTicks: number }> = [];
  let startTick = 0;
  for (let b = 0; b < totalBars; b++) {
    const durTicks = getBarDurationTicks(b, state);
    const w = getBarLayoutWidthPx(b, baseBarW, state);
    rawBars.push({ bar: b, w, startTick, durTicks });
    startTick += durTicks;
  }

  const systems: ScoreSystem[] = [];
  let current: typeof rawBars = [];
  let usedW = 0;

  const flush = () => {
    if (!current.length) return;
    const sysIdx = systems.length;
    let x = SCORE_LEFT;
    const bars: BarGeometry[] = current.map((rb) => {
      const bg: BarGeometry = { bar: rb.bar, x, w: rb.w, startTick: rb.startTick, durTicks: rb.durTicks, sysIdx };
      x += rb.w;
      return bg;
    });
    const scoreW = bars.reduce((sum, b) => sum + b.w, 0);
    systems.push({
      sysIdx,
      startBar: bars[0].bar,
      endBar: bars[bars.length - 1].bar,
      bars,
      scoreW,
      viewW: SCORE_LEFT + scoreW + 14,
      viewH,
      startTick: bars[0].startTick,
      endTick: bars[bars.length - 1].startTick + bars[bars.length - 1].durTicks,
    });
    current = [];
    usedW = 0;
  };

  for (const rb of rawBars) {
    if (current.length > 0 && usedW + rb.w > usableW) {
      flush();
    }
    current.push(rb);
    usedW += rb.w;
  }
  flush();

  return systems;
}

export function getScoreLayout() {
  const systems = getScoreSystems();
  const bars = systems.flatMap((s) => s.bars);
  const totalBars = bars.length;
  const totalTicks = bars.reduce((s, b) => s + b.durTicks, 0);
  const tracks = getAllTracks(state);
  const viewH = systems[0]?.viewH ?? Math.max(148, STAFF_PAD_TOP + Math.max(1, tracks.length) * ROW_STRIDE + 8);
  const maxViewW = systems.reduce((m, s) => Math.max(m, s.viewW), SCORE_LEFT + 220);
  return {
    systems,
    bars,
    totalBars,
    totalTicks,
    scoreW: maxViewW - SCORE_LEFT - 14,
    viewW: maxViewW,
    viewH,
    tracks,
  };
}

export function xForTickInLayout(tick: number, bars: BarGeometry[]): number {
  if (!bars.length) return SCORE_LEFT;
  for (const bg of bars) {
    if (tick >= bg.startTick && tick < bg.startTick + bg.durTicks) {
      return bg.x + ((tick - bg.startTick) / Math.max(1, bg.durTicks)) * bg.w;
    }
  }
  const last = bars[bars.length - 1];
  return tick >= last.startTick + last.durTicks ? last.x + last.w : SCORE_LEFT;
}

export function tickForXInLayout(x: number, bars: BarGeometry[]): number {
  if (!bars.length) return 0;
  for (const bg of bars) {
    if (x >= bg.x && x < bg.x + bg.w) return bg.startTick + ((x - bg.x) / Math.max(1, bg.w)) * bg.durTicks;
  }
  if (x < bars[0].x) return bars[0].startTick;
  const last = bars[bars.length - 1];
  return last.startTick + last.durTicks - 60;
}

export function staffTopForIndex(idx: number): number {
  return STAFF_PAD_TOP + idx * ROW_STRIDE;
}

export function yForPitch(midi: number, staffTop: number, clef: ClefType, keyMode: string, explicitAcc?: NoteEvent['accidental'], pref?: 'sharp' | 'flat'): number {
  const sp = spellMidiForKey(midi, keyMode, { explicitAccidental: explicitAcc, preferredSpelling: pref });
  return staffTop + 36 - (sp.diatonicStep - getClefRefStep(clef)) * STEP_PX;
}

export function yToMidi(y: number, staffTop: number, clef: ClefType, keyMode: string, minM: number, maxM: number, chromatic = false): number {
  const step = getClefRefStep(clef) + Math.round((staffTop + 36 - y) / STEP_PX);
  if (chromatic) {
    const naturals = [0, 2, 4, 5, 7, 9, 11];
    return Math.max(minM, Math.min(maxM, (Math.floor(step / 7) + 1) * 12 + naturals[((step % 7) + 7) % 7]));
  }
  return Math.max(minM, Math.min(maxM, diatonicStepToMidiInKey(step, keyMode)));
}

export function resolveStemUp(
  ys: number[],
  midY: number,
  voice: 1 | 2 | undefined,
  hasTwoVoices: boolean
): boolean {
  if (hasTwoVoices) {
    if (voice === 2) return false;
    if (voice === 1) return true;
  }
  if (!ys.length) return true;
  let maxDist = -1;
  let farthestY = midY;
  for (const y of ys) {
    const d = Math.abs(y - midY);
    if (d > maxDist || (d === maxDist && y < farthestY)) {
      maxDist = d;
      farthestY = y;
    }
  }
  return farthestY > midY;
}

export function resolveCurveDir(
  stemUps: boolean[],
  voice: 1 | 2 | undefined,
  hasTwoVoices: boolean
): 1 | -1 {
  if (hasTwoVoices) {
    if (voice === 2) return 1;
    if (voice === 1) return -1;
  }
  if (stemUps.length && stemUps.every(Boolean)) return 1;
  return -1;
}

export function resolveChordTieDir(
  indexInChord: number,
  chordSize: number,
  fallbackDir: 1 | -1
): 1 | -1 {
  if (chordSize <= 1) return fallbackDir;
  const half = Math.floor(chordSize / 2);
  if (indexInChord < half) return 1;
  if (indexInChord >= chordSize - half) return -1;
  return fallbackDir;
}

export function isCenteredWholeEventInBar(
  barNotes: NoteEvent[],
  startTick: number,
  bg: BarGeometry
): boolean {
  if (startTick !== bg.startTick || !barNotes.length) return false;
  for (const n of barNotes) {
    if (n.startTick !== bg.startTick) return false;
    if (n.durationTicks < bg.durTicks) return false;
    if (!n.isRest && classifyDurationTicks(n.durationTicks).type !== 'whole') return false;
  }
  return true;
}
